import type { ConcreteLang, Sense, VocabularyItem } from '../core/models';
import { getOrCreateDeviceId } from '../core/settings';
import { getDb, type GlossaDB } from './db';

export interface VocabFilter {
  query?: string;
  lang?: ConcreteLang;
  tag?: string;
  includeDeleted?: boolean;
}

export function normalizeVocabTerm(term: string, lang: ConcreteLang): string {
  const trimmed = term.trim();
  if (lang === 'en') return trimmed.toLowerCase();
  return trimmed;
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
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
      const match = await db.vocabulary
        .where('[normalizedTerm+sourceLang]')
        .equals([key, sourceLang])
        .filter((item) => item.deletedAt === null)
        .first();
      if (match) return match;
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
    if (filter.tag) {
      const t = filter.tag.toLowerCase();
      items = items.filter((i) => i.tags.includes(t));
    }
    if (filter.query) {
      const q = filter.query.trim().toLowerCase();
      items = items.filter(
        (i) =>
          i.term.toLowerCase().includes(q) ||
          (i.reading?.toLowerCase().includes(q) ?? false) ||
          i.tags.some((t) => t.includes(q)) ||
          i.savedSenses.some((s) => s.glosses.some((g) => g.toLowerCase().includes(q))),
      );
    }

    items.sort((a, b) => b.updatedAt - a.updatedAt);
    return items;
  }

  async upsert(
    input: Partial<VocabularyItem> & {
      term: string;
      sourceLang: ConcreteLang;
      targetLang: ConcreteLang;
      savedSenses: Sense[];
    },
  ): Promise<VocabularyItem> {
    const validSenses = (input.savedSenses ?? []).filter(
      (s) => Array.isArray(s.glosses) && s.glosses.some((g) => g.trim().length > 0),
    );
    if (validSenses.length === 0) {
      throw new Error('Only dictionary entries with definitions can be saved to vocabulary.');
    }

    const db = this.dbProvider();
    const deviceId = await getOrCreateDeviceId();
    const now = Date.now();
    const normalizedTerm = normalizeVocabTerm(input.term, input.sourceLang);

    let existing: VocabularyItem | undefined;
    if (input.id) {
      existing = await db.vocabulary.get(input.id);
    }
    if (!existing) {
      existing = await db.vocabulary
        .where('[normalizedTerm+sourceLang]')
        .equals([normalizedTerm, input.sourceLang])
        .first();
    }

    const cleanTags = Array.from(
      new Set(
        (input.tags ?? existing?.tags ?? [])
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean),
      ),
    ).sort();

    const record: VocabularyItem = {
      id: existing?.id ?? input.id ?? generateId(),
      term: input.term.trim(),
      normalizedTerm,
      reading: input.reading ?? existing?.reading,
      sourceLang: input.sourceLang,
      targetLang: input.targetLang,
      savedSenses: validSenses,
      tags: cleanTags,
      createdAt: existing?.createdAt ?? input.createdAt ?? now,
      updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
      deletedAt: null,
      deviceId,
    };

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
