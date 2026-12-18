import type { ConcreteLang, VocabularyItem } from '../core/models';
import { getOrCreateDeviceId } from '../core/settings';
import { getDb, type GlossaDB } from './db';

export interface VocabFilter {
  query?: string;
  lang?: ConcreteLang;
  includeDeleted?: boolean;
}

export function normalizeVocabTerm(term: string, lang: ConcreteLang): string {
  const trimmed = term.trim();
  if (lang === 'en') return trimmed.toLowerCase();
  return trimmed;
}

export function makeVocabId(normalizedTerm: string, lang: ConcreteLang): string {
  return `${lang}:${normalizedTerm}`;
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

  async findByTermOrCandidates(
    term: string,
    candidates: string[],
    sourceLang: ConcreteLang,
  ): Promise<VocabularyItem | undefined> {
    const db = this.dbProvider();
    const keys = Array.from(
      new Set([term, ...candidates].map((t) => normalizeVocabTerm(t, sourceLang)).filter(Boolean)),
    );

    for (const key of keys) {
      const byId = await db.vocabulary.get(makeVocabId(key, sourceLang));
      if (byId && byId.deletedAt === null) return byId;

      const byIndex = await db.vocabulary
        .where('[normalizedTerm+sourceLang]')
        .equals([key, sourceLang])
        .filter((item) => item.deletedAt === null)
        .first();
      if (byIndex) return byIndex;
    }

    return undefined;
  }

  async list(filter: VocabFilter = {}): Promise<VocabularyItem[]> {
    const db = this.dbProvider();
    let items = await db.vocabulary.toArray();

    if (!filter.includeDeleted) {
      items = items.filter((i) => i.deletedAt === null);
    }
    if (filter.lang) {
      items = items.filter((i) => i.sourceLang === filter.lang);
    }
    if (filter.query) {
      const q = filter.query.trim().toLowerCase();
      items = items.filter(
        (i) =>
          i.term.toLowerCase().includes(q) ||
          i.normalizedTerm.toLowerCase().includes(q),
      );
    }

    items.sort((a, b) => b.updatedAt - a.updatedAt);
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
    const deviceId = await getOrCreateDeviceId();
    const now = Date.now();
    const normalizedTerm = normalizeVocabTerm(cleanTerm, input.sourceLang);
    const id = makeVocabId(normalizedTerm, input.sourceLang);

    const existing =
      (await db.vocabulary.get(id)) ??
      (await db.vocabulary
        .where('[normalizedTerm+sourceLang]')
        .equals([normalizedTerm, input.sourceLang])
        .first());

    const record: VocabularyItem = {
      id,
      term: cleanTerm,
      normalizedTerm,
      sourceLang: input.sourceLang,
      createdAt: existing?.createdAt ?? input.createdAt ?? now,
      updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
      deletedAt: null,
      deviceId,
    };

    if (existing && existing.id !== id) {
      await db.vocabulary.delete(existing.id);
    }

    await db.vocabulary.put(record);
    this.notifyMutation();
    return record;
  }

  /** Soft delete using UTC tombstone (`deletedAt`) for deterministic cross-device sync */
  async softDelete(id: string): Promise<void> {
    const db = this.dbProvider();
    const existing = await db.vocabulary.get(id);
    if (!existing) return;
    const deviceId = await getOrCreateDeviceId();
    const now = Math.max(Date.now(), existing.updatedAt + 1);
    await db.vocabulary.put({
      ...existing,
      deletedAt: now,
      updatedAt: now,
      deviceId,
    });
    this.notifyMutation();
  }

  async bulkPutSynced(items: VocabularyItem[]): Promise<void> {
    const db = this.dbProvider();
    await db.vocabulary.bulkPut(items);
  }

  async getAllIncludingTombstones(): Promise<VocabularyItem[]> {
    return this.dbProvider().vocabulary.toArray();
  }
}
