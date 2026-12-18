import {
  normalizeVocabTerm,
  vocabKey,
  type ConcreteLang,
  type VocabularyItem,
  type VocabularyWireItem,
} from '../core/models';
import { getDb, type GlossaDB } from './db';

export { normalizeVocabTerm, vocabKey };

export interface VocabFilter {
  query?: string;
  lang?: ConcreteLang;
}

export interface PendingVocabOps {
  adds: Record<string, VocabularyWireItem>;
  deletes: string[];
}

const PENDING_OPS_META_KEY = 'vocab_pending_ops';

function emptyPendingOps(): PendingVocabOps {
  return { adds: {}, deletes: [] };
}

export class VocabularyRepo {
  private onMutationListeners: Array<() => void> = [];

  constructor(private readonly dbProvider: () => GlossaDB = getDb) {}

  onMutation(cb: () => void): () => void {
    this.onMutationListeners.push(cb);
    return () => {
      this.onMutationListeners = this.onMutationListeners.filter((x) => x !== cb);
    };
  }

  private notifyMutation(): void {
    for (const cb of this.onMutationListeners) {
      try {
        cb();
      } catch {
        // Isolate listener failures
      }
    }
  }

  async getPendingOps(): Promise<PendingVocabOps> {
    const rec = await this.dbProvider().sync_meta.get(PENDING_OPS_META_KEY);
    const val = rec?.value as PendingVocabOps | undefined;
    if (!val || typeof val !== 'object') return emptyPendingOps();
    return {
      adds: val.adds && typeof val.adds === 'object' ? { ...val.adds } : {},
      deletes: Array.isArray(val.deletes) ? [...val.deletes] : [],
    };
  }

  private async savePendingOps(ops: PendingVocabOps): Promise<void> {
    await this.dbProvider().sync_meta.put({ key: PENDING_OPS_META_KEY, value: ops });
  }

  async clearPendingOps(): Promise<void> {
    await this.savePendingOps(emptyPendingOps());
  }

  /**
   * Seeds existing local words into `pendingAdds` once before first OneDrive sync
   * so local words merge cleanly into the remote file instead of being overwritten.
   */
  async seedPendingAddsFromLocal(): Promise<void> {
    const [items, ops] = await Promise.all([this.list(), this.getPendingOps()]);
    const deleteSet = new Set(ops.deletes);
    for (const item of items) {
      const key = vocabKey(item);
      if (!deleteSet.has(key) && !ops.adds[key]) {
        ops.adds[key] = {
          term: item.term,
          sourceLang: item.sourceLang,
          createdAt: item.createdAt,
        };
      }
    }
    await this.savePendingOps(ops);
  }

  async findByTermOrCandidates(
    term: string,
    candidates: string[],
    sourceLang: ConcreteLang,
  ): Promise<VocabularyItem | undefined> {
    const db = this.dbProvider();
    const keys = Array.from(
      new Set([term, ...candidates].map((t) => normalizeVocabTerm(t, sourceLang)).filter(Boolean)),
    );

    for (const normalized of keys) {
      const match = await db.vocabulary.get([sourceLang, normalized]);
      if (match) return match;
    }

    return undefined;
  }

  async list(filter: VocabFilter = {}): Promise<VocabularyItem[]> {
    const db = this.dbProvider();
    let items = filter.lang
      ? await db.vocabulary.where('sourceLang').equals(filter.lang).toArray()
      : await db.vocabulary.toArray();

    if (filter.query) {
      const q = filter.query.trim().toLowerCase();
      items = items.filter(
        (i) =>
          i.term.toLowerCase().includes(q) ||
          i.normalizedTerm.toLowerCase().includes(q),
      );
    }

    items.sort((a, b) => b.createdAt - a.createdAt);
    return items;
  }

  async upsert(input: {
    term: string;
    sourceLang: ConcreteLang;
    createdAt?: number;
  }): Promise<VocabularyItem> {
    const cleanTerm = input.term.trim();
    if (!cleanTerm) {
      throw new Error('Vocabulary term cannot be empty.');
    }

    const db = this.dbProvider();
    const normalizedTerm = normalizeVocabTerm(cleanTerm, input.sourceLang);
    const existing = await db.vocabulary.get([input.sourceLang, normalizedTerm]);

    const record: VocabularyItem = {
      term: cleanTerm,
      normalizedTerm,
      sourceLang: input.sourceLang,
      createdAt: existing?.createdAt ?? input.createdAt ?? Date.now(),
    };

    await db.vocabulary.put(record);

    const key = vocabKey(record);
    const ops = await this.getPendingOps();
    ops.adds[key] = {
      term: record.term,
      sourceLang: record.sourceLang,
      createdAt: record.createdAt,
    };
    ops.deletes = ops.deletes.filter((k) => k !== key);
    await this.savePendingOps(ops);

    this.notifyMutation();
    return record;
  }

  /** Hard delete from local IndexedDB and queue key in local `pendingDeletes` for next sync. */
  async delete(sourceLang: ConcreteLang, term: string): Promise<void> {
    const normalizedTerm = normalizeVocabTerm(term, sourceLang);
    if (!normalizedTerm) return;

    const db = this.dbProvider();
    await db.vocabulary.delete([sourceLang, normalizedTerm]);

    const key = `${sourceLang}:${normalizedTerm}`;
    const ops = await this.getPendingOps();
    delete ops.adds[key];
    if (!ops.deletes.includes(key)) {
      ops.deletes.push(key);
    }
    await this.savePendingOps(ops);

    this.notifyMutation();
  }

  async replaceAllFromSync(items: VocabularyWireItem[]): Promise<void> {
    const db = this.dbProvider();
    const records: VocabularyItem[] = items.map((w) => ({
      term: w.term.trim(),
      normalizedTerm: normalizeVocabTerm(w.term, w.sourceLang),
      sourceLang: w.sourceLang,
      createdAt: w.createdAt,
    }));

    await db.transaction('rw', [db.vocabulary, db.sync_meta], async () => {
      await db.vocabulary.clear();
      if (records.length > 0) {
        await db.vocabulary.bulkPut(records);
      }
      await db.sync_meta.put({ key: PENDING_OPS_META_KEY, value: emptyPendingOps() });
    });
  }
}
