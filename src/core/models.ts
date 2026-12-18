export type LangCode = 'en' | 'zh-Hans' | 'ja' | 'auto';
export type ConcreteLang = Exclude<LangCode, 'auto'>;
export type BaseLang = 'en' | 'zh' | 'ja';
export type LookupMode = 'dictionary' | 'translation';
export type SourceLocality = 'offline' | 'on-device-ai' | 'cloud';

export function toBaseLang(lang: ConcreteLang): BaseLang {
  if (lang === 'zh-Hans') return 'zh';
  return lang;
}

export function isSameBaseLang(a: ConcreteLang, b: ConcreteLang): boolean {
  return toBaseLang(a) === toBaseLang(b);
}

export function mapToBuiltInLangCode(lang: ConcreteLang): string {
  if (lang === 'zh-Hans') return 'zh';
  return lang;
}

export interface PinyinSyllable {
  text: string;
  tone: 1 | 2 | 3 | 4 | 5;
}

export interface PitchAccentPart {
  mora: string;
  high: boolean;
  dropAfter?: boolean;
}

export interface PitchAccent {
  pattern?: number;
  parts: PitchAccentPart[];
}

export interface FuriganaSegment {
  base: string;
  ruby?: string;
}

export interface Phonetic {
  system: 'ipa' | 'pinyin' | 'kana' | 'romaji';
  text: string;
  region?: 'us' | 'uk' | 'cn' | 'jp';
  audioUrl?: string;
  pinyinSyllables?: PinyinSyllable[];
  pitchAccents?: PitchAccent[];
}

export interface InflectionInfo {
  surface: string;
  lemma: string;
  tags: string[];
  rulesMask?: number;
}

export interface ProficiencyBadge {
  scale:
    | 'oxford'
    | 'collins'
    | 'cet4'
    | 'cet6'
    | 'ielts'
    | 'toefl'
    | 'gre'
    | 'gaokao'
    | 'zhongkao'
    | 'jlpt'
    | 'hsk'
    | 'common'
    | 'freq';
  label: string;
  rank?: number;
}

export interface ExampleSentence {
  source: string;
  translation?: string;
  furigana?: FuriganaSegment[];
}

export interface Sense {
  id: string;
  partOfSpeech: string;
  glosses: string[];
  examples?: ExampleSentence[];
  synonyms?: string[];
  antonyms?: string[];
  tags?: string[];
}

export interface KanjiSummary {
  literal: string;
  meanings: string[];
  jlpt?: number;
  grade?: number;
  strokeCount?: number;
  onyomi: string[];
  kunyomi: string[];
}

export interface DictionaryEntry {
  headword: string;
  reading?: string;
  furigana?: FuriganaSegment[];
  variants?: string[];
  sourceLang: ConcreteLang;
  targetLang: ConcreteLang;
  mode: 'bilingual' | 'monolingual';
  phonetics: Phonetic[];
  inflection?: InflectionInfo;
  inflectionForms?: Array<{ label: string; form: string }>;
  badges: ProficiencyBadge[];
  senses: Sense[];
  kanji?: KanjiSummary[];
  providerId: string;
  providerLabel: string;
  sourceLocality: SourceLocality;
  attribution?: string;
  fetchedAt: number;
}

export interface TranslationResult {
  sourceText: string;
  translatedText: string;
  detectedSourceLang: ConcreteLang;
  targetLang: ConcreteLang;
  providerId: string;
  providerLabel: string;
  sourceLocality: Exclude<SourceLocality, 'offline'>;
  alternatives?: string[];
  isPartial?: boolean;
  builtInAiOfferDownload?: {
    sourceLanguage: string;
    targetLanguage: string;
  };
  fetchedAt: number;
}

export interface VocabularyWireItem {
  term: string;
  sourceLang: ConcreteLang;
  createdAt: number;
}

export interface VocabularyItem extends VocabularyWireItem {
  /** Case-insensitive lookup key (`term.toLowerCase()` for EN, `term` for ZH/JA); stored in IndexedDB PK only */
  normalizedTerm: string;
}

export function normalizeVocabTerm(term: string, lang: ConcreteLang): string {
  const trimmed = term.trim();
  return lang === 'en' ? trimmed.toLowerCase() : trimmed;
}

/** Calculated natural key (`${sourceLang}:${normalizedTerm}`) used strictly in memory. */
export function vocabKey(item: Pick<VocabularyWireItem, 'sourceLang' | 'term'>): string {
  return `${item.sourceLang}:${normalizeVocabTerm(item.term, item.sourceLang)}`;
}

export interface LookupRequest {
  requestId: string;
  text: string;
  /** Ephemeral surrounding sentence used strictly in-memory for Kanji ZH/JA disambiguation; never persisted */
  contextSentence?: string;
  pageLang?: string;
  sourceLangOverride?: ConcreteLang;
  targetLangOverride?: ConcreteLang;
  modeOverride?: LookupMode;
  /** When the invoking Window already executed Built-in AI translation/detection locally */
  windowCapabilities?: {
    hasBuiltInTranslator: boolean;
    hasBuiltInDetector: boolean;
    builtInDetectedLang?: ConcreteLang;
    builtInDetectedConfidence?: number;
  };
}

export interface LookupResponse {
  requestId: string;
  query: string;
  mode: LookupMode;
  sourceLang: ConcreteLang;
  targetLang: ConcreteLang;
  dictionaryEntries: DictionaryEntry[];
  translation?: TranslationResult;
  savedItem?: VocabularyItem;
  error?: {
    code: string;
    message: string;
  };
  timingMs: number;
}
