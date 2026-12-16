import { gunzipSync, strFromU8, unzipSync } from 'fflate';
import {
  getDb,
  type CedictRecord,
  type EcdictRecord,
  type GlossaDB,
  type PackRecord,
  type YomitanMetaRecord,
  type YomitanPackRecord,
  type YomitanTermRecord,
} from './db';

const CHUNK_SIZE = 2500;

export const CORE_PACKS = [
  {
    packId: 'ecdict-core',
    version: '1.0.0',
    assetPath: 'packs/ecdict-core.jsonl.gz',
    table: 'ecdict' as const,
  },
  {
    packId: 'cedict-full',
    version: '1.0.0',
    assetPath: 'packs/cedict-full.jsonl.gz',
    table: 'cedict' as const,
  },
];

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Safely extracts strictly plain text from a Yomitan glossary item
 * (supports string, text node, structured-content JSON tree, or legacy array).
 * Never preserves raw HTML, scripts, event attributes, or CSS URLs.
 */
export function extractYomitanGlossText(node: unknown, depth = 0): string {
  if (depth > 16 || node == null) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);

  if (Array.isArray(node)) {
    return node
      .map((child) => extractYomitanGlossText(child, depth + 1))
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (obj.type === 'text' && typeof obj.text === 'string') {
      return obj.text;
    }
    if (obj.type === 'structured-content') {
      return extractYomitanGlossText(obj.content, depth + 1);
    }
    // Skip untrusted tags like img/style/script/link
    const tag = typeof obj.tag === 'string' ? obj.tag.toLowerCase() : '';
    if (tag === 'script' || tag === 'style' || tag === 'img' || tag === 'iframe') {
      return '';
    }
    // Skip furigana <rt> when flattening plain gloss text to avoid duplicated readings
    if (tag === 'rt' || tag === 'rp') {
      return '';
    }
    if ('content' in obj) {
      return extractYomitanGlossText(obj.content, depth + 1);
    }
    if (typeof obj.text === 'string') {
      return obj.text;
    }
  }

  return '';
}

function normalizeYomitanLang(code?: string): 'ja' | 'zh-Hans' | 'zh-Hant' | 'en' {
  const lower = (code ?? '').toLowerCase();
  if (lower.startsWith('zh')) {
    return lower.includes('hant') || lower.includes('tw') ? 'zh-Hant' : 'zh-Hans';
  }
  if (lower.startsWith('en')) return 'en';
  return 'ja';
}

export class DictionaryPackManager {
  private hydrating = false;

  constructor(private readonly dbProvider: () => GlossaDB = getDb) {}

  async getStatus(): Promise<{ packs: PackRecord[]; yomitanPacks: YomitanPackRecord[] }> {
    const db = this.dbProvider();
    const [packs, yomitanPacks] = await Promise.all([
      db.dictionary_packs.toArray(),
      db.yomitan_packs.orderBy('priority').toArray(),
    ]);
    return { packs, yomitanPacks };
  }

  async hydrateBundledCorePacks(): Promise<void> {
    if (this.hydrating) return;
    this.hydrating = true;
    try {
      const db = this.dbProvider();
      for (const spec of CORE_PACKS) {
        const existing = await db.dictionary_packs.get(spec.packId);
        if (existing && existing.status === 'ready' && existing.version === spec.version) {
          continue;
        }
        // If ecdict-full is already installed and ready, do not overwrite it with ecdict-core
        if (spec.packId === 'ecdict-core') {
          const full = await db.dictionary_packs.get('ecdict-full');
          if (full && full.status === 'ready') continue;
        }

        await db.dictionary_packs.put({
          packId: spec.packId,
          version: spec.version,
          status: 'hydrating',
          entryCount: 0,
          installedAt: Date.now(),
        });

        try {
          const url = chrome.runtime.getURL(spec.assetPath);
          const res = await fetch(url);
          if (!res.ok) {
            throw new Error(`Asset fetch failed (${res.status}) for ${spec.assetPath}`);
          }
          const gzBytes = new Uint8Array(await res.arrayBuffer());
          const sha256 = await sha256Hex(gzBytes);
          const count = await this.importGzippedJsonl(spec.table, gzBytes);

          await db.dictionary_packs.put({
            packId: spec.packId,
            version: spec.version,
            status: 'ready',
            entryCount: count,
            sha256,
            installedAt: Date.now(),
          });
        } catch (err) {
          await db.dictionary_packs.put({
            packId: spec.packId,
            version: spec.version,
            status: 'error',
            entryCount: 0,
            installedAt: Date.now(),
            errorMessage: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } finally {
      this.hydrating = false;
    }
  }

  /**
   * Downloads and installs an on-demand remote full pack (e.g., ecdict-full) with mandatory SHA-256 verification.
   */
  async installRemotePack(params: {
    packId: string;
    version: string;
    url: string;
    expectedSha256: string;
    table: 'ecdict' | 'cedict';
  }): Promise<PackRecord> {
    const db = this.dbProvider();
    await db.dictionary_packs.put({
      packId: params.packId,
      version: params.version,
      status: 'hydrating',
      entryCount: 0,
      installedAt: Date.now(),
    });

    try {
      const res = await fetch(params.url);
      if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${params.packId}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const actualHash = await sha256Hex(bytes);
      if (actualHash.toLowerCase() !== params.expectedSha256.toLowerCase()) {
        throw new Error(`SHA-256 mismatch for ${params.packId}`);
      }
      const count = await this.importGzippedJsonl(params.table, bytes);
      const record: PackRecord = {
        packId: params.packId,
        version: params.version,
        status: 'ready',
        entryCount: count,
        sha256: actualHash,
        installedAt: Date.now(),
      };
      await db.dictionary_packs.put(record);
      return record;
    } catch (err) {
      const record: PackRecord = {
        packId: params.packId,
        version: params.version,
        status: 'error',
        entryCount: 0,
        installedAt: Date.now(),
        errorMessage: err instanceof Error ? err.message : String(err),
      };
      await db.dictionary_packs.put(record);
      throw err;
    }
  }

  async importGzippedJsonl(table: 'ecdict' | 'cedict', gzBytes: Uint8Array): Promise<number> {
    const db = this.dbProvider();
    const rawText = strFromU8(gunzipSync(gzBytes));
    const lines = rawText.split('\n');

    if (table === 'cedict') {
      await db.cedict.clear();
    }

    let total = 0;
    let ecdictBatch: EcdictRecord[] = [];
    let cedictBatch: CedictRecord[] = [];

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        continue;
      }

      if (table === 'ecdict') {
        const rec = parsed as EcdictRecord;
        if (rec.wordLower && rec.headword) {
          ecdictBatch.push(rec);
          if (ecdictBatch.length >= CHUNK_SIZE) {
            await db.ecdict.bulkPut(ecdictBatch);
            total += ecdictBatch.length;
            ecdictBatch = [];
          }
        }
      } else {
        const rec = parsed as CedictRecord;
        if (rec.simplified && rec.glosses?.length) {
          cedictBatch.push(rec);
          if (cedictBatch.length >= CHUNK_SIZE) {
            await db.cedict.bulkAdd(cedictBatch);
            total += cedictBatch.length;
            cedictBatch = [];
          }
        }
      }
    }

    if (ecdictBatch.length > 0) {
      await db.ecdict.bulkPut(ecdictBatch);
      total += ecdictBatch.length;
    }
    if (cedictBatch.length > 0) {
      await db.cedict.bulkAdd(cedictBatch);
      total += cedictBatch.length;
    }

    return total;
  }

  /**
   * Imports a standard Yomitan / Yomichan `.zip` dictionary archive into IndexedDB safely.
   */
  async importYomitanZip(zipBytes: Uint8Array, fallbackName = 'Yomitan Pack'): Promise<YomitanPackRecord> {
    const db = this.dbProvider();
    const files = unzipSync(zipBytes);
    const indexBytes = files['index.json'];
    if (!indexBytes) {
      throw new Error('Invalid Yomitan archive: missing index.json');
    }

    const indexJson = JSON.parse(strFromU8(indexBytes)) as {
      title?: string;
      revision?: string;
      format?: number;
      sourceLanguage?: string;
      targetLanguage?: string;
    };

    const title = (indexJson.title || fallbackName).trim();
    const revision = String(indexJson.revision || '1');
    const packId = `yomitan:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}:${Date.now().toString(36)}`;

    const existingPacks = await db.yomitan_packs.toArray();
    const nextPriority = existingPacks.length;

    let entryCount = 0;

    // Import term_bank_*.json
    const termFiles = Object.keys(files)
      .filter((name) => /^term_bank_\d+\.json$/i.test(name))
      .sort();

    let termBatch: YomitanTermRecord[] = [];
    for (const fname of termFiles) {
      const bank = JSON.parse(strFromU8(files[fname]!)) as unknown[];
      if (!Array.isArray(bank)) continue;
      for (const row of bank) {
        if (!Array.isArray(row) || row.length < 6) continue;
        const expression = String(row[0] ?? '').trim();
        const reading = String(row[1] ?? '').trim();
        const definitionTags = String(row[2] ?? '').trim();
        const rules = String(row[3] ?? '').trim();
        const score = Number(row[4] ?? 0);
        const rawGlosses = Array.isArray(row[5]) ? row[5] : [row[5]];
        const glosses = rawGlosses
          .map((g) => extractYomitanGlossText(g))
          .filter((g) => g.length > 0);

        if (!expression || glosses.length === 0) continue;
        termBatch.push({
          packId,
          expression,
          reading: reading || expression,
          definitionTags,
          rules,
          score,
          glosses,
        });

        if (termBatch.length >= CHUNK_SIZE) {
          await db.yomitan_terms.bulkAdd(termBatch);
          entryCount += termBatch.length;
          termBatch = [];
        }
      }
    }
    if (termBatch.length > 0) {
      await db.yomitan_terms.bulkAdd(termBatch);
      entryCount += termBatch.length;
    }

    // Import term_meta_bank_*.json (pitch accents & frequency metadata)
    const metaFiles = Object.keys(files)
      .filter((name) => /^term_meta_bank_\d+\.json$/i.test(name))
      .sort();

    let metaBatch: YomitanMetaRecord[] = [];
    for (const fname of metaFiles) {
      const bank = JSON.parse(strFromU8(files[fname]!)) as unknown[];
      if (!Array.isArray(bank)) continue;
      for (const row of bank) {
        if (!Array.isArray(row) || row.length < 3) continue;
        const expression = String(row[0] ?? '').trim();
        const mode = String(row[1] ?? '').trim();
        if (!expression || (mode !== 'pitch' && mode !== 'freq' && mode !== 'ipa')) continue;
        const data = row[2];
        const reading =
          data && typeof data === 'object' && 'reading' in (data as Record<string, unknown>)
            ? String((data as Record<string, unknown>).reading ?? '')
            : undefined;

        metaBatch.push({
          packId,
          expression,
          reading,
          mode,
          data,
        });
        if (metaBatch.length >= CHUNK_SIZE) {
          await db.yomitan_meta.bulkAdd(metaBatch);
          entryCount += metaBatch.length;
          metaBatch = [];
        }
      }
    }
    if (metaBatch.length > 0) {
      await db.yomitan_meta.bulkAdd(metaBatch);
      entryCount += metaBatch.length;
    }

    const packRecord: YomitanPackRecord = {
      packId,
      title,
      revision,
      sourceLang: normalizeYomitanLang(indexJson.sourceLanguage),
      targetLang: normalizeYomitanLang(indexJson.targetLanguage ?? 'en'),
      priority: nextPriority,
      enabled: true,
      entryCount,
      installedAt: Date.now(),
    };
    await db.yomitan_packs.put(packRecord);
    return packRecord;
  }

  async deleteYomitanPack(packId: string): Promise<void> {
    const db = this.dbProvider();
    await db.transaction('rw', [db.yomitan_packs, db.yomitan_terms, db.yomitan_meta], async () => {
      await db.yomitan_packs.delete(packId);
      await db.yomitan_terms.where('packId').equals(packId).delete();
      await db.yomitan_meta.where('packId').equals(packId).delete();
    });
  }

  async setYomitanPackEnabled(packId: string, enabled: boolean): Promise<void> {
    const db = this.dbProvider();
    await db.yomitan_packs.update(packId, { enabled });
  }
}
