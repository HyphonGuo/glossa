import Dexie, { type EntityTable, type Table } from 'dexie';
import type { VocabularyItem } from '../core/models';

export interface EcdictRecord {
  wordLower: string;
  headword: string;
  phonetic?: string;
  definition?: string;   // EN definition lines
  translation?: string;  // ZH translation lines
  pos?: string;
  collins?: number;
  oxford?: number;
  tag?: string;          // e.g., "zk gk cet4 cet6 ielts toefl gre"
  bnc?: number;
  frq?: number;
  exchange?: string;     // e.g., "p:ran/d:run/i:running/3:runs"
  lemma?: string;        // resolved base lemma when wordLower is inflected
}

export interface CedictRecord {
  id?: number;
  simplified: string;
  traditional: string;
  pinyin: string;        // numbered pinyin e.g., "zhong1 guo2"
  glosses: string[];
}

export interface YomitanPackRecord {
  packId: string;
  title: string;
  revision: string;
  sourceLang: 'ja' | 'zh-Hans' | 'zh-Hant' | 'en';
  targetLang: 'en' | 'zh-Hans' | 'zh-Hant' | 'ja';
  priority: number;
  enabled: boolean;
  entryCount: number;
  installedAt: number;
}

export interface YomitanTermRecord {
  id?: number;
  packId: string;
  expression: string;
  reading: string;
  definitionTags: string;
  rules: string;
  score: number;
  glosses: string[];
}

export interface YomitanMetaRecord {
  id?: number;
  packId: string;
  expression: string;
  reading?: string;
  mode: 'pitch' | 'freq' | 'ipa';
  data: unknown;
}

export interface LookupCacheRecord {
  cacheKey: string;
  providerId: string;
  payload: unknown;
  createdAt: number;
  expiresAt: number;
}

export interface PackRecord {
  packId: string;
  version: string;
  status: 'pending' | 'hydrating' | 'ready' | 'error';
  entryCount: number;
  sha256?: string;
  installedAt: number;
  errorMessage?: string;
}

export interface SyncMetaRecord {
  key: string;
  value: unknown;
}

export class GlossaDB extends Dexie {
  vocabulary!: EntityTable<VocabularyItem, 'id'>;
  ecdict!: EntityTable<EcdictRecord, 'wordLower'>;
  cedict!: Table<CedictRecord, number>;
  yomitan_packs!: EntityTable<YomitanPackRecord, 'packId'>;
  yomitan_terms!: Table<YomitanTermRecord, number>;
  yomitan_meta!: Table<YomitanMetaRecord, number>;
  lookup_cache!: EntityTable<LookupCacheRecord, 'cacheKey'>;
  dictionary_packs!: EntityTable<PackRecord, 'packId'>;
  sync_meta!: EntityTable<SyncMetaRecord, 'key'>;

  constructor(name = 'GlossaDB') {
    super(name);
    this.version(1).stores({
      vocabulary:
        'id, [normalizedTerm+sourceLang], sourceLang, updatedAt, deletedAt, *tags',
      ecdict: 'wordLower, lemma',
      cedict: '++id, simplified, traditional',
      yomitan_packs: 'packId, enabled, priority',
      yomitan_terms: '++id, [packId+expression], [packId+reading], expression, reading',
      yomitan_meta: '++id, [packId+expression+mode], expression',
      lookup_cache: 'cacheKey, expiresAt, providerId',
      dictionary_packs: 'packId, status',
      sync_meta: 'key',
    });
  }
}

let dbInstance: GlossaDB | null = null;

export function getDb(): GlossaDB {
  if (!dbInstance) {
    dbInstance = new GlossaDB();
  }
  return dbInstance;
}

export function resetDbInstance(customDb?: GlossaDB | null): void {
  dbInstance = customDb ?? null;
}
