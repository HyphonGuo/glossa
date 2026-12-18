import Dexie, { type EntityTable, type Table } from 'dexie';
import type { BaseLang, ProficiencyBadge, VocabularyItem } from '../core/models';

export type OfflineDictPackId =
  | 'en-zh'
  | 'en-en'
  | 'en-ja'
  | 'zh-en'
  | 'zh-zh'
  | 'zh-ja'
  | 'ja-en'
  | 'ja-zh'
  | 'ja-ja';

export type OfflineMetaPackId = 'meta-en-ipa' | 'meta-ja-pitch' | 'meta-ja-kanji';

export type OfflinePackId = OfflineDictPackId | OfflineMetaPackId;

/**
 * Provider-agnostic sense representation stored across all per-language dictionary tables.
 */
export interface StandardizedSense {
  pos: string;
  glosses: string[];
  examples?: Array<{ source: string; translation?: string }>;
  synonyms?: string[];
  antonyms?: string[];
  tags?: string[];
}

/**
 * Provider-agnostic English dictionary entry (normalized at download/import time).
 */
export interface EnDictRecord {
  id?: number;
  packId: string;
  targetLang: BaseLang;
  wordLower: string;
  headword: string;
  ipa?: Array<{ text: string; region?: 'us' | 'uk' }>;
  lemma?: string;
  inflectionTags?: string[];
  inflectionForms?: Array<{ label: string; form: string }>;
  badges?: ProficiencyBadge[];
  rank?: number;
  senses: StandardizedSense[];
}

/**
 * Provider-agnostic Chinese dictionary entry (normalized at download/import time).
 */
export interface ZhDictRecord {
  id?: number;
  packId: string;
  targetLang: BaseLang;
  headword: string;
  pinyin?: string;
  badges?: ProficiencyBadge[];
  rank?: number;
  senses: StandardizedSense[];
}

/**
 * Provider-agnostic Japanese dictionary entry (normalized at download/import time).
 */
export interface JaDictRecord {
  id?: number;
  packId: string;
  targetLang: BaseLang;
  expression: string;
  reading: string;
  grammarTags?: string[];
  badges?: ProficiencyBadge[];
  rank?: number;
  senses: StandardizedSense[];
}

/** Provider-agnostic English phonetic enrichment (packId-scoped). */
export interface EnPhoneticRecord {
  id?: number;
  packId: string;
  wordLower: string;
  ipas: Array<{ text: string; region?: 'us' | 'uk' }>;
}

/** Provider-agnostic Japanese pitch accent enrichment (packId-scoped). */
export interface JaPitchAccentRecord {
  id?: number;
  packId: string;
  expression: string;
  reading: string;
  positions: number[];
}

/** Provider-agnostic Kanji character breakdown enrichment (packId-scoped). */
export interface JaKanjiRecord {
  id?: number;
  packId: string;
  literal: string;
  meanings: string[];
  onyomi: string[];
  kunyomi: string[];
  jlpt?: number;
  grade?: number;
  strokeCount?: number;
  frequencyRank?: number;
}

/** Provider-agnostic word frequency / proficiency enrichment across any language (packId-scoped). */
export interface WordFrequencyRecord {
  id?: number;
  packId: string;
  lang: BaseLang;
  term: string;
  reading?: string;
  badge: ProficiencyBadge;
}

export interface LookupCacheRecord {
  cacheKey: string;
  providerId: string;
  payload: unknown;
  createdAt: number;
  expiresAt: number;
}

/**
 * Unified offline pack metadata record covering catalog dictionaries, catalog enrichments,
 * and user-imported dictionary/enrichment archives.
 */
export interface PackRecord {
  packId: string;
  title: string;
  origin: 'catalog' | 'imported';
  category: 'dictionary' | 'enrichment';
  sourceLang: BaseLang;
  targetLang?: BaseLang;
  version: string;
  tier?: 'starter' | 'full';
  enabled: boolean;
  priority: number;
  status: 'pending' | 'downloading' | 'parsing' | 'indexing' | 'deleting' | 'ready' | 'error';
  /** Step 1: Download progress (0–100) */
  downloadPct?: number;
  downloadDetail?: string;
  /** Step 2: Parse & Index progress (0–100) */
  indexPct?: number;
  indexDetail?: string;
  /** Deletion progress (0–100) */
  deletePct?: number;
  deleteDetail?: string;
  entryCount: number;
  byteSize?: number;
  attribution?: string;
  installedAt: number;
  errorMessage?: string;
}

export interface SyncMetaRecord {
  key: string;
  value: unknown;
}

export class GlossaDB extends Dexie {
  vocabulary!: EntityTable<VocabularyItem, 'id'>;
  dict_en!: Table<EnDictRecord, number>;
  dict_zh!: Table<ZhDictRecord, number>;
  dict_ja!: Table<JaDictRecord, number>;
  en_phonetics!: Table<EnPhoneticRecord, number>;
  ja_pitch_accents!: Table<JaPitchAccentRecord, number>;
  ja_kanji!: Table<JaKanjiRecord, number>;
  word_frequencies!: Table<WordFrequencyRecord, number>;
  lookup_cache!: EntityTable<LookupCacheRecord, 'cacheKey'>;
  dictionary_packs!: EntityTable<PackRecord, 'packId'>;
  sync_meta!: EntityTable<SyncMetaRecord, 'key'>;

  constructor(name = 'GlossaDB') {
    super(name);
    this.version(1).stores({
      vocabulary:
        'id, [normalizedTerm+sourceLang], sourceLang, updatedAt, deletedAt, *tags',
      dictionary_packs: 'packId, status, origin, category, [sourceLang+targetLang], priority',
      dict_en: '++id, [packId+wordLower], packId, wordLower, lemma',
      dict_zh: '++id, [packId+headword], packId, headword',
      dict_ja: '++id, [packId+expression], [packId+reading], packId, expression, reading',
      en_phonetics: '++id, [packId+wordLower], packId, wordLower',
      ja_pitch_accents: '++id, [packId+expression], packId, expression, reading',
      ja_kanji: '++id, [packId+literal], packId, literal',
      word_frequencies: '++id, [packId+lang+term], [lang+term], packId',
      lookup_cache: 'cacheKey, expiresAt, providerId',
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
