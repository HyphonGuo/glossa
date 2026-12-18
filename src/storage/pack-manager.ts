import { gunzipSync, strFromU8 } from 'fflate';
import {
  getDb,
  type EnDictRecord,
  type GlossaDB,
  type JaDictRecord,
  type OfflinePackId,
  type PackRecord,
  type ZhDictRecord,
} from './db';
import { getOfflinePackSpec, OFFLINE_PACK_CATALOG } from './offline-catalog';
import {
  buildJaReadingIndexFromPitchZip,
  cedictRecordToStandardized,
  ecdictRecordToStandardized,
  extractYomitanGlossText,
  mergeKaikkiEnJaZip,
  parseCedictText,
  parseEcdictCsvRow,
  parseEjdictTxtZip,
  parseKaikkiEnIpaZip,
  parseKanjidicZip,
  parseKanjiumPitchZip,
  parseMoedictRevisedEntries,
  parseOewnZip,
  parseYomitanArchiveToStandardized,
  parseYomitanZipToJa,
  parseYomitanZipToZh,
  type RawCedictStarterRow,
  type RawEcdictStarterRow,
} from './offline-parsers';

export { extractYomitanGlossText };

const CHUNK_SIZE = 3500;
const DELETE_CHUNK_SIZE = 10_000;

export const BUNDLED_STARTER_PACKS = [
  {
    packId: 'en-zh' as const,
    version: '1.0.0-starter',
    assetPath: 'packs/ecdict-core.jsonl.gz',
    kind: 'ecdict' as const,
  },
  {
    packId: 'zh-en' as const,
    version: '1.0.0-starter',
    assetPath: 'packs/cedict-full.jsonl.gz',
    kind: 'cedict' as const,
  },
];

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function fetchBytesWithProgress(
  url: string,
  signal: AbortSignal,
  approxUncompressedBytes: number | undefined,
  onProgress: (loaded: number, total: number | null, estimated: boolean) => void,
): Promise<{ chunks: Uint8Array[]; byteLength: number }> {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${new URL(url).hostname}`);
  }
  const encoding = res.headers.get('content-encoding');
  const contentLengthHeader = res.headers.get('content-length');
  const rawLen = contentLengthHeader ? Number(contentLengthHeader) : null;
  const isEncodedText = Boolean(encoding && encoding !== 'identity');
  const total =
    !isEncodedText && rawLen && rawLen > 0
      ? rawLen
      : approxUncompressedBytes ?? (rawLen && rawLen > 0 ? rawLen : null);
  const estimated = isEncodedText || !rawLen;

  if (!res.body) {
    const arr = new Uint8Array(await res.arrayBuffer());
    onProgress(arr.byteLength, arr.byteLength, false);
    return { chunks: [arr], byteLength: arr.byteLength };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let lastEmit = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      const now = Date.now();
      if (now - lastEmit >= 120) {
        lastEmit = now;
        onProgress(loaded, total, estimated);
      }
    }
  }
  onProgress(loaded, loaded, false);
  return { chunks, byteLength: loaded };
}

function concatChunks(chunks: Uint8Array[], byteLength: number): Uint8Array {
  if (chunks.length === 1) return chunks[0]!;
  const combined = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export class DictionaryPackManager {
  private hydrating = false;
  private activeDownloads = new Map<string, AbortController>();
  private activeDeletions = new Set<string>();

  constructor(
    private readonly dbProvider: () => GlossaDB = getDb,
    private readonly onProgress?: (record: PackRecord) => void,
  ) {}

  async getStatus(): Promise<{ packs: PackRecord[] }> {
    const db = this.dbProvider();
    const packs = await db.dictionary_packs.orderBy('priority').toArray();

    const normalizedPacks = packs.map((p) => {
      if (
        (p.status === 'downloading' ||
          p.status === 'parsing' ||
          p.status === 'indexing' ||
          p.status === 'deleting') &&
        !this.activeDownloads.has(p.packId) &&
        !this.activeDeletions.has(p.packId) &&
        !this.hydrating
      ) {
        return {
          ...p,
          status: 'error' as const,
          errorMessage:
            p.status === 'deleting'
              ? 'Deletion interrupted — retry.'
              : 'Download interrupted — retry.',
        };
      }
      return p;
    });

    return { packs: normalizedPacks };
  }

  private async upsertCatalogPackMeta(
    packId: OfflinePackId,
    patch: Partial<PackRecord> & { status: PackRecord['status'] },
  ): Promise<PackRecord> {
    const db = this.dbProvider();
    const spec = getOfflinePackSpec(packId);
    const prev = await db.dictionary_packs.get(packId);
    const catalogIndex = OFFLINE_PACK_CATALOG.findIndex((c) => c.packId === packId);

    const record: PackRecord = {
      packId,
      title: patch.title ?? spec?.title ?? prev?.title ?? packId,
      origin: 'catalog',
      category: spec?.category ?? prev?.category ?? 'dictionary',
      sourceLang: spec?.sourceBase ?? prev?.sourceLang ?? 'en',
      targetLang: spec?.targetBase ?? prev?.targetLang,
      version: patch.version ?? prev?.version ?? '1.0.0',
      tier: patch.tier ?? prev?.tier,
      enabled: patch.enabled ?? prev?.enabled ?? true,
      priority: patch.priority ?? prev?.priority ?? (catalogIndex >= 0 ? catalogIndex + 100 : 200),
      status: patch.status,
      downloadPct: 'downloadPct' in patch ? patch.downloadPct : prev?.downloadPct,
      downloadDetail: 'downloadDetail' in patch ? patch.downloadDetail : prev?.downloadDetail,
      indexPct: 'indexPct' in patch ? patch.indexPct : prev?.indexPct,
      indexDetail: 'indexDetail' in patch ? patch.indexDetail : prev?.indexDetail,
      deletePct: 'deletePct' in patch ? patch.deletePct : prev?.deletePct,
      deleteDetail: 'deleteDetail' in patch ? patch.deleteDetail : prev?.deleteDetail,
      entryCount: patch.entryCount ?? prev?.entryCount ?? 0,
      byteSize: patch.byteSize ?? prev?.byteSize,
      attribution:
        patch.attribution ??
        prev?.attribution ??
        (spec ? `${spec.title} (${spec.license})` : undefined),
      installedAt: patch.installedAt ?? prev?.installedAt ?? Date.now(),
      errorMessage: 'errorMessage' in patch ? patch.errorMessage : prev?.errorMessage,
    };

    await db.dictionary_packs.put(record);
    this.onProgress?.(record);
    return record;
  }

  /**
   * Hydrates the tiny bundled starter seeds for EN->ZH and ZH->EN into standardized
   * `dict_en` / `dict_zh` tables on first install (never overwrites a downloaded Full pack).
   */
  async hydrateBundledCorePacks(): Promise<void> {
    if (this.hydrating) return;
    this.hydrating = true;
    try {
      const db = this.dbProvider();
      for (const starter of BUNDLED_STARTER_PACKS) {
        const existing = await db.dictionary_packs.get(starter.packId);
        if (existing && existing.status === 'ready') {
          continue;
        }

        await this.upsertCatalogPackMeta(starter.packId, {
          version: starter.version,
          tier: 'starter',
          status: 'indexing',
          downloadPct: 100,
          downloadDetail: 'Bundled',
          indexPct: 10,
          indexDetail: 'Indexing bundled starter pack…',
          entryCount: 0,
          errorMessage: undefined,
        });

        try {
          const url = chrome.runtime.getURL(starter.assetPath);
          const res = await fetch(url);
          if (!res.ok) throw new Error(`Starter fetch failed (${res.status})`);
          const gzBytes = new Uint8Array(await res.arrayBuffer());
          const rawText = strFromU8(gunzipSync(gzBytes));
          const lines = rawText.split('\n').map((l) => l.trim()).filter(Boolean);

          let count = 0;
          if (starter.kind === 'ecdict') {
            await db.dict_en.where('packId').equals('en-zh').delete();
            const batch: EnDictRecord[] = [];
            for (const line of lines) {
              const rec = ecdictRecordToStandardized(JSON.parse(line) as RawEcdictStarterRow, 'en-zh');
              if (rec) batch.push(rec);
            }
            if (batch.length > 0) await db.dict_en.bulkAdd(batch);
            count = batch.length;
          } else {
            await db.dict_zh.where('packId').equals('zh-en').delete();
            const batch: ZhDictRecord[] = [];
            for (const line of lines) {
              const rec = cedictRecordToStandardized(JSON.parse(line) as RawCedictStarterRow, 'zh-en');
              if (rec) batch.push(rec);
            }
            if (batch.length > 0) await db.dict_zh.bulkAdd(batch);
            count = batch.length;
          }

          await this.upsertCatalogPackMeta(starter.packId, {
            version: starter.version,
            tier: 'starter',
            status: 'ready',
            downloadPct: 100,
            downloadDetail: undefined,
            indexPct: 100,
            indexDetail: undefined,
            entryCount: count,
            byteSize: gzBytes.byteLength,
            installedAt: Date.now(),
            errorMessage: undefined,
          });
        } catch (err) {
          await this.upsertCatalogPackMeta(starter.packId, {
            version: starter.version,
            tier: 'starter',
            status: 'error',
            errorMessage: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } finally {
      this.hydrating = false;
    }
  }

  cancelDownload(packId: string): void {
    const ctrl = this.activeDownloads.get(packId);
    if (ctrl) {
      ctrl.abort(new Error('Cancelled by user'));
      this.activeDownloads.delete(packId);
    }
  }

  /**
   * Uniformly deletes any catalog dictionary, enrichment pack, or user-imported archive
   * across all provider-agnostic IndexedDB tables in chunks with live 0–100% progress.
   */
  async deletePack(packId: string): Promise<void> {
    this.cancelDownload(packId);
    if (this.activeDeletions.has(packId)) return;
    this.activeDeletions.add(packId);

    const db = this.dbProvider();
    try {
      const existing = await db.dictionary_packs.get(packId);
      const emitDeleteProgress = async (pct: number, detail: string) => {
        if (!existing) return;
        const updated: PackRecord = {
          ...existing,
          status: 'deleting',
          deletePct: pct,
          deleteDetail: detail,
          errorMessage: undefined,
        };
        await db.dictionary_packs.put(updated);
        this.onProgress?.(updated);
      };

      await emitDeleteProgress(0, 'Preparing removal…');

      const tables = [
        db.dict_en,
        db.dict_zh,
        db.dict_ja,
        db.en_phonetics,
        db.ja_pitch_accents,
        db.ja_kanji,
        db.word_frequencies,
      ];

      const counts = await Promise.all(
        tables.map((t) => t.where('packId').equals(packId).count()),
      );
      const totalRows = counts.reduce((sum, n) => sum + n, 0);

      if (totalRows > 0) {
        let removed = 0;
        await emitDeleteProgress(1, `Removing 0 / ${totalRows.toLocaleString()} entries…`);

        for (let i = 0; i < tables.length; i++) {
          if (counts[i]! === 0) continue;
          const table = tables[i]!;
          while (true) {
            const keys = await table
              .where('packId')
              .equals(packId)
              .limit(DELETE_CHUNK_SIZE)
              .primaryKeys();
            if (keys.length === 0) break;
            await table.bulkDelete(keys as number[]);
            removed += keys.length;
            const pct = Math.min(99, Math.round((removed / totalRows) * 100));
            await emitDeleteProgress(
              pct,
              `Removing ${Math.min(removed, totalRows).toLocaleString()} / ${totalRows.toLocaleString()} entries…`,
            );
          }
        }
      }

      await db.dictionary_packs.delete(packId);
    } finally {
      this.activeDeletions.delete(packId);
    }
  }

  async setPackEnabled(packId: string, enabled: boolean): Promise<void> {
    await this.dbProvider().dictionary_packs.update(packId, { enabled });
  }

  /**
   * Direct upstream download (Step 1: 0–100%) followed by one-time normalization &
   * chunked indexing (Step 2: 0–100%) into Glossa's provider-agnostic IndexedDB tables.
   */
  async downloadPack(packId: OfflinePackId): Promise<PackRecord> {
    const spec = getOfflinePackSpec(packId);
    if (!spec) throw new Error(`Unknown offline pack: ${packId}`);

    if (this.activeDownloads.has(packId)) {
      const existing = await this.dbProvider().dictionary_packs.get(packId);
      if (existing) return existing;
    }

    const controller = new AbortController();
    this.activeDownloads.set(packId, controller);

    const db = this.dbProvider();
    const version = new Date().toISOString().slice(0, 10);

    await this.upsertCatalogPackMeta(packId, {
      version,
      tier: 'full',
      status: 'downloading',
      downloadPct: 0,
      downloadDetail: 'Connecting…',
      indexPct: 0,
      indexDetail: 'Waiting for download…',
      errorMessage: undefined,
    });

    try {
      let entryCount = 0;
      let totalBytes = 0;

      if (spec.format === 'ecdict-csv') {
        const dl = await this.downloadChunksWithStatus(
          packId,
          spec.downloadUrls[0]!,
          controller.signal,
          spec.approxUncompressedBytes,
        );
        totalBytes = dl.byteLength;
        await this.markDownloadComplete(packId, totalBytes, 'Normalizing CSV rows…');
        entryCount = await this.indexEcdictChunks(packId, dl.chunks, dl.byteLength, controller.signal);
      } else if (spec.format === 'oewn-json-zip') {
        const dl = await this.downloadChunksWithStatus(packId, spec.downloadUrls[0]!, controller.signal);
        totalBytes = dl.byteLength;
        await this.markDownloadComplete(packId, totalBytes, 'Decompressing & normalizing WordNet…');
        const records = parseOewnZip(concatChunks(dl.chunks, dl.byteLength), packId);
        await db.dict_en.where('packId').equals(packId).delete();
        entryCount = await this.bulkAddChunked(packId, records, (batch) => db.dict_en.bulkAdd(batch));
      } else if (spec.format === 'ejdict-plus-kty-en-ja') {
        const ejDl = await this.downloadChunksWithStatus(
          packId,
          spec.downloadUrls[0]!,
          controller.signal,
          undefined,
          0,
          34,
          'Part 1/2 (EJDict)',
        );
        const ktyDl = await this.downloadChunksWithStatus(
          packId,
          spec.downloadUrls[1]!,
          controller.signal,
          undefined,
          34,
          100,
          'Part 2/2 (Kaikki)',
        );
        totalBytes = ejDl.byteLength + ktyDl.byteLength;
        await this.markDownloadComplete(packId, totalBytes, 'Merging & normalizing EN→JA…');
        const baseMap = parseEjdictTxtZip(concatChunks(ejDl.chunks, ejDl.byteLength), packId);
        const merged = mergeKaikkiEnJaZip(baseMap, concatChunks(ktyDl.chunks, ktyDl.byteLength), packId);
        await db.dict_en.where('packId').equals(packId).delete();
        entryCount = await this.bulkAddChunked(packId, merged, (batch) => db.dict_en.bulkAdd(batch));
      } else if (spec.format === 'cedict-gz') {
        const dl = await this.downloadChunksWithStatus(packId, spec.downloadUrls[0]!, controller.signal);
        totalBytes = dl.byteLength;
        await this.markDownloadComplete(packId, totalBytes, 'Decompressing & normalizing CC-CEDICT…');
        const rawText = strFromU8(gunzipSync(concatChunks(dl.chunks, dl.byteLength)));
        const records = parseCedictText(rawText, packId);
        await db.dict_zh.where('packId').equals(packId).delete();
        entryCount = await this.bulkAddChunked(packId, records, (batch) => db.dict_zh.bulkAdd(batch));
      } else if (spec.format === 'moedict-revised-json') {
        const dl = await this.downloadChunksWithStatus(
          packId,
          spec.downloadUrls[0]!,
          controller.signal,
          spec.approxUncompressedBytes,
        );
        totalBytes = dl.byteLength;
        await this.markDownloadComplete(packId, totalBytes, 'Parsing & normalizing Moedict…');
        const parsed = JSON.parse(strFromU8(concatChunks(dl.chunks, dl.byteLength)));
        const records = parseMoedictRevisedEntries(parsed, packId);
        await db.dict_zh.where('packId').equals(packId).delete();
        entryCount = await this.bulkAddChunked(packId, records, (batch) => db.dict_zh.bulkAdd(batch));
      } else if (spec.format === 'yomitan-zh') {
        const dl = await this.downloadChunksWithStatus(packId, spec.downloadUrls[0]!, controller.signal);
        totalBytes = dl.byteLength;
        await this.markDownloadComplete(packId, totalBytes, 'Decompressing & normalizing ZH→JA…');
        const records = parseYomitanZipToZh(concatChunks(dl.chunks, dl.byteLength), packId, 'ja');
        await db.dict_zh.where('packId').equals(packId).delete();
        entryCount = await this.bulkAddChunked(packId, records, (batch) => db.dict_zh.bulkAdd(batch));
      } else if (spec.format === 'yomitan-ja') {
        const targetLang = spec.targetBase as 'en' | 'zh' | 'ja';
        const dl = await this.downloadChunksWithStatus(packId, spec.downloadUrls[0]!, controller.signal);
        totalBytes = dl.byteLength;
        await this.markDownloadComplete(packId, totalBytes, `Decompressing & normalizing ${spec.title}…`);
        const records: JaDictRecord[] = parseYomitanZipToJa(
          concatChunks(dl.chunks, dl.byteLength),
          packId,
          targetLang,
        );
        await db.dict_ja.where('packId').equals(packId).delete();
        entryCount = await this.bulkAddChunked(packId, records, (batch) => db.dict_ja.bulkAdd(batch));
      } else if (spec.format === 'yomitan-ja-with-readings') {
        const targetLang = spec.targetBase as 'en' | 'zh' | 'ja';
        const dictDl = await this.downloadChunksWithStatus(
          packId,
          spec.downloadUrls[0]!,
          controller.signal,
          undefined,
          0,
          87,
          'Part 1/2 (Dictionary)',
        );
        const readingDl = await this.downloadChunksWithStatus(
          packId,
          spec.downloadUrls[1]!,
          controller.signal,
          undefined,
          87,
          100,
          'Part 2/2 (Kana Readings)',
        );
        totalBytes = dictDl.byteLength + readingDl.byteLength;
        await this.markDownloadComplete(packId, totalBytes, `Normalizing ${spec.title} + Kana readings…`);
        const readingIndex = buildJaReadingIndexFromPitchZip(
          concatChunks(readingDl.chunks, readingDl.byteLength),
        );
        const records: JaDictRecord[] = parseYomitanZipToJa(
          concatChunks(dictDl.chunks, dictDl.byteLength),
          packId,
          targetLang,
          readingIndex,
        );
        await db.dict_ja.where('packId').equals(packId).delete();
        entryCount = await this.bulkAddChunked(packId, records, (batch) => db.dict_ja.bulkAdd(batch));
      } else if (spec.format === 'kanjium-pitch-zip') {
        const dl = await this.downloadChunksWithStatus(packId, spec.downloadUrls[0]!, controller.signal);
        totalBytes = dl.byteLength;
        await this.markDownloadComplete(packId, totalBytes, 'Decompressing & normalizing pitch accents…');
        const records = parseKanjiumPitchZip(concatChunks(dl.chunks, dl.byteLength), packId);
        await db.ja_pitch_accents.where('packId').equals(packId).delete();
        entryCount = await this.bulkAddChunked(packId, records, (batch) => db.ja_pitch_accents.bulkAdd(batch));
      } else if (spec.format === 'kanjidic-zip') {
        const dl = await this.downloadChunksWithStatus(packId, spec.downloadUrls[0]!, controller.signal);
        totalBytes = dl.byteLength;
        await this.markDownloadComplete(packId, totalBytes, 'Decompressing & normalizing Kanji metadata…');
        const records = parseKanjidicZip(concatChunks(dl.chunks, dl.byteLength), packId);
        await db.ja_kanji.where('packId').equals(packId).delete();
        entryCount = await this.bulkAddChunked(packId, records, (batch) => db.ja_kanji.bulkAdd(batch));
      } else if (spec.format === 'kty-en-ipa-zip') {
        const dl = await this.downloadChunksWithStatus(packId, spec.downloadUrls[0]!, controller.signal);
        totalBytes = dl.byteLength;
        await this.markDownloadComplete(packId, totalBytes, 'Decompressing & normalizing English IPA…');
        const records = parseKaikkiEnIpaZip(concatChunks(dl.chunks, dl.byteLength), packId);
        await db.en_phonetics.where('packId').equals(packId).delete();
        entryCount = await this.bulkAddChunked(packId, records, (batch) => db.en_phonetics.bulkAdd(batch));
      }

      return await this.upsertCatalogPackMeta(packId, {
        version,
        tier: 'full',
        status: 'ready',
        downloadPct: 100,
        downloadDetail: formatMb(totalBytes),
        indexPct: 100,
        indexDetail: `${entryCount.toLocaleString()} entries indexed`,
        entryCount,
        byteSize: totalBytes,
        installedAt: Date.now(),
        errorMessage: undefined,
      });
    } catch (err) {
      const cancelled = controller.signal.aborted;
      if (cancelled) {
        await this.deletePack(packId);
      } else {
        await this.upsertCatalogPackMeta(packId, {
          status: 'error',
          errorMessage: err instanceof Error ? err.message : String(err),
        });
      }
      throw err;
    } finally {
      this.activeDownloads.delete(packId);
    }
  }

  private async markDownloadComplete(
    packId: OfflinePackId,
    totalBytes: number,
    parseLabel: string,
  ): Promise<void> {
    const spec = getOfflinePackSpec(packId);
    const downloadDetail = spec?.uncompressedSizeLabel
      ? `${formatMb(totalBytes)} uncompressed · ${spec.approxSizeLabel} transfer`
      : formatMb(totalBytes);
    await this.upsertCatalogPackMeta(packId, {
      status: 'parsing',
      downloadPct: 100,
      downloadDetail,
      indexPct: 0,
      indexDetail: parseLabel,
    });
  }

  private async downloadChunksWithStatus(
    packId: OfflinePackId,
    url: string,
    signal: AbortSignal,
    approxUncompressedBytes?: number,
    startPct = 0,
    endPct = 100,
    label?: string,
  ): Promise<{ chunks: Uint8Array[]; byteLength: number }> {
    const spec = getOfflinePackSpec(packId);
    return fetchBytesWithProgress(url, signal, approxUncompressedBytes, (loaded, total, estimated) => {
      const rawRatio = total && total > 0 ? Math.min(estimated ? 0.99 : 1, loaded / total) : 0;
      const pct = Math.round(startPct + rawRatio * (endPct - startPct));
      const sizeStr = total
        ? `${formatMb(loaded)} / ${estimated ? '~' : ''}${formatMb(total)}`
        : formatMb(loaded);
      const suffix = spec?.uncompressedSizeLabel ? ` uncompressed (${spec.approxSizeLabel} transfer)` : '';
      const detail = label ? `${label} · ${sizeStr}${suffix}` : `${sizeStr}${suffix}`;
      void this.upsertCatalogPackMeta(packId, {
        status: 'downloading',
        downloadPct: pct,
        downloadDetail: detail,
        indexPct: 0,
        indexDetail: 'Waiting for download…',
      });
    });
  }

  private async bulkAddChunked<T>(
    packId: OfflinePackId,
    items: T[],
    writer: (batch: T[]) => Promise<unknown>,
  ): Promise<number> {
    const total = items.length;
    if (total === 0) return 0;

    await this.upsertCatalogPackMeta(packId, {
      status: 'indexing',
      downloadPct: 100,
      indexPct: 0,
      indexDetail: `0 / ${total.toLocaleString()} entries`,
      entryCount: 0,
    });

    for (let i = 0; i < total; i += CHUNK_SIZE) {
      if (this.activeDownloads.get(packId)?.signal.aborted) {
        throw new Error('Cancelled by user');
      }
      const slice = items.slice(i, i + CHUNK_SIZE);
      await writer(slice);
      const indexed = Math.min(total, i + slice.length);
      const pct = Math.min(100, Math.round((indexed / total) * 100));
      await this.upsertCatalogPackMeta(packId, {
        status: 'indexing',
        downloadPct: 100,
        indexPct: pct,
        indexDetail: `${indexed.toLocaleString()} / ${total.toLocaleString()} entries`,
        entryCount: indexed,
      });
    }
    return total;
  }

  /**
   * Streams already-downloaded ECDICT CSV chunks line-by-line into `dict_en`
   * reporting true 0–100% indexing progress while keeping peak JS object memory low.
   */
  private async indexEcdictChunks(
    packId: OfflinePackId,
    chunks: Uint8Array[],
    totalBytes: number,
    signal: AbortSignal,
  ): Promise<number> {
    const db = this.dbProvider();
    await db.dict_en.where('packId').equals(packId).delete();

    const decoder = new TextDecoder('utf-8');
    let leftover = '';
    let batch: EnDictRecord[] = [];
    let entryCount = 0;
    let processedBytes = 0;
    let lastProgressAt = 0;

    for (const chunk of chunks) {
      if (signal.aborted) throw new Error('Cancelled by user');
      processedBytes += chunk.byteLength;
      const chunkText = leftover + decoder.decode(chunk, { stream: true });
      const lines = chunkText.split(/\r?\n/);
      leftover = lines.pop() ?? '';

      for (const line of lines) {
        const rec = parseEcdictCsvRow(line, packId);
        if (rec) batch.push(rec);
        if (batch.length >= CHUNK_SIZE) {
          await db.dict_en.bulkAdd(batch);
          entryCount += batch.length;
          batch = [];
        }
      }

      const now = Date.now();
      if (now - lastProgressAt >= 180) {
        lastProgressAt = now;
        const pct = Math.min(99, Math.round((processedBytes / Math.max(1, totalBytes)) * 100));
        await this.upsertCatalogPackMeta(packId, {
          status: 'indexing',
          downloadPct: 100,
          indexPct: pct,
          indexDetail: `${entryCount.toLocaleString()} entries indexed`,
          entryCount,
        });
      }
    }

    leftover += decoder.decode();
    if (leftover.trim()) {
      const rec = parseEcdictCsvRow(leftover, packId);
      if (rec) batch.push(rec);
    }
    if (batch.length > 0) {
      await db.dict_en.bulkAdd(batch);
      entryCount += batch.length;
    }

    return entryCount;
  }

  /**
   * Imports a user-supplied Yomitan / Yomichan `.zip` dictionary or enrichment archive,
   * normalizing it once at import time directly into Glossa's provider-agnostic IndexedDB tables.
   */
  async importCustomArchive(zipBytes: Uint8Array, fallbackName = 'Imported Pack'): Promise<PackRecord> {
    const db = this.dbProvider();
    const slug = fallbackName
      .replace(/\.zip$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'custom';
    const packId = `imported:${slug}:${Date.now().toString(36)}`;

    const normalized = parseYomitanArchiveToStandardized(zipBytes, packId, fallbackName);

    const writeChunks = async <T>(items: T[], writer: (slice: T[]) => Promise<unknown>) => {
      for (let i = 0; i < items.length; i += CHUNK_SIZE) {
        await writer(items.slice(i, i + CHUNK_SIZE));
      }
    };

    await writeChunks(normalized.enRecords, (s) => db.dict_en.bulkAdd(s));
    await writeChunks(normalized.zhRecords, (s) => db.dict_zh.bulkAdd(s));
    await writeChunks(normalized.jaRecords, (s) => db.dict_ja.bulkAdd(s));
    await writeChunks(normalized.enPhonetics, (s) => db.en_phonetics.bulkAdd(s));
    await writeChunks(normalized.jaPitches, (s) => db.ja_pitch_accents.bulkAdd(s));
    await writeChunks(normalized.jaKanjis, (s) => db.ja_kanji.bulkAdd(s));
    await writeChunks(normalized.frequencies, (s) => db.word_frequencies.bulkAdd(s));

    const entryCount =
      normalized.enRecords.length +
      normalized.zhRecords.length +
      normalized.jaRecords.length +
      normalized.enPhonetics.length +
      normalized.jaPitches.length +
      normalized.jaKanjis.length +
      normalized.frequencies.length;

    const existingImported = await db.dictionary_packs
      .where('origin')
      .equals('imported')
      .count();

    const packRecord: PackRecord = {
      packId,
      title: normalized.title,
      origin: 'imported',
      category: normalized.category,
      sourceLang: normalized.sourceLang,
      targetLang: normalized.targetLang,
      version: normalized.version,
      tier: 'full',
      enabled: true,
      // Imported packs sort ahead of catalog packs (priority 0..99) so user overrides take effect first
      priority: existingImported,
      status: 'ready',
      downloadPct: 100,
      indexPct: 100,
      entryCount,
      byteSize: zipBytes.byteLength,
      attribution: `${normalized.title} (${normalized.version})`,
      installedAt: Date.now(),
    };
    await db.dictionary_packs.put(packRecord);
    return packRecord;
  }

  listCatalog() {
    return OFFLINE_PACK_CATALOG;
  }
}
