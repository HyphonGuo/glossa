import type { BaseLang } from '../core/models';
import type { OfflinePackId } from './db';

export type PackFormat =
  | 'ecdict-csv'
  | 'oewn-json-zip'
  | 'ejdict-plus-kty-en-ja'
  | 'cedict-gz'
  | 'moedict-revised-json'
  | 'yomitan-zh'
  | 'yomitan-ja'
  | 'yomitan-ja-with-readings'
  | 'kanjium-pitch-zip'
  | 'kanjidic-zip'
  | 'kty-en-ipa-zip';

export interface OfflinePackSpec {
  packId: OfflinePackId;
  category: 'dictionary' | 'enrichment';
  sourceBase: BaseLang;
  targetBase?: BaseLang;
  pairLabel: string;
  title: string;
  sourceName: string;
  sourceUrl: string;
  description: string;
  license: string;
  licenseUrl: string;
  approxSizeLabel: string;
  /** Uncompressed payload size shown alongside wire transfer size for HTTP-gzipped text sources */
  uncompressedSizeLabel?: string;
  approxEntriesLabel: string;
  fields: string[];
  features: string[];
  format: PackFormat;
  downloadUrls: string[];
  /** Approximate uncompressed byte size when upstream serves text with Content-Encoding: gzip */
  approxUncompressedBytes?: number;
  /** Optional origins requested via chrome.permissions.request before downloading */
  permissionOrigins: string[];
}

const R2_KTY_BASE = 'https://pub-c3d38cca4dc2403b88934c56748f5144.r2.dev/releases/latest';

export const OFFLINE_PACK_CATALOG: OfflinePackSpec[] = [
  // =========================================================================
  // English Source Dictionaries (dict_en)
  // =========================================================================
  {
    packId: 'en-zh',
    category: 'dictionary',
    sourceBase: 'en',
    targetBase: 'zh',
    pairLabel: 'EN → ZH',
    title: 'ECDICT Full',
    sourceName: 'skywind3000/ECDICT',
    sourceUrl: 'https://github.com/skywind3000/ECDICT',
    description: 'Comprehensive English–Chinese dictionary with IPA, Chinese glosses, and inflection exchange tables.',
    license: 'MIT',
    licenseUrl: 'https://github.com/skywind3000/ECDICT/blob/master/LICENSE',
    approxSizeLabel: '~19 MB',
    uncompressedSizeLabel: '63 MB',
    approxEntriesLabel: '~770k entries',
    fields: ['IPA', 'POS', 'Chinese glosses', 'Inflections'],
    features: ['Irregular & regular lemmatization'],
    format: 'ecdict-csv',
    downloadUrls: ['https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv'],
    approxUncompressedBytes: 65_955_430,
    permissionOrigins: ['https://raw.githubusercontent.com/*'],
  },
  {
    packId: 'en-en',
    category: 'dictionary',
    sourceBase: 'en',
    targetBase: 'en',
    pairLabel: 'EN → EN',
    title: 'Open English WordNet 2026',
    sourceName: 'Open English WordNet',
    sourceUrl: 'https://en-word.net/',
    description: 'Clean monolingual English lexical database with definitions, usage examples, synonyms, antonyms, and IPA.',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    approxSizeLabel: '9.4 MB',
    approxEntriesLabel: '~162k words',
    fields: ['IPA', 'POS', 'English definitions', 'Examples', 'Synonyms', 'Antonyms'],
    features: ['English lemmatization', 'Synset synonyms & antonyms', 'Auto-enriched with EN IPA Bank'],
    format: 'oewn-json-zip',
    downloadUrls: ['https://en-word.net/static/english-wordnet-2026-json.zip'],
    permissionOrigins: ['https://en-word.net/*'],
  },
  {
    packId: 'en-ja',
    category: 'dictionary',
    sourceBase: 'en',
    targetBase: 'ja',
    pairLabel: 'EN → JA',
    title: 'EJDict + Kaikki Wiktionary',
    sourceName: 'kujirahand/EJDict + Wiktionary / Kaikki',
    sourceUrl: 'https://github.com/kujirahand/EJDict',
    description: 'Merged English–Japanese dictionary pairing EJDict core translations with Wiktionary modern terms & POS.',
    license: 'CC0 1.0 + CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    approxSizeLabel: '5.5 MB',
    approxEntriesLabel: '~70k entries',
    fields: ['IPA', 'POS', 'Japanese glosses', 'Examples'],
    features: ['English lemmatization', 'Merged EJDict + Wiktionary coverage', 'Auto-enriched with EN IPA Bank'],
    format: 'ejdict-plus-kty-en-ja',
    downloadUrls: [
      'https://github.com/kujirahand/EJDict/releases/latest/download/ejdic-hand-txt.zip',
      `${R2_KTY_BASE}/kty-en-ja.zip`,
    ],
    permissionOrigins: [
      'https://github.com/*',
      'https://objects.githubusercontent.com/*',
      'https://release-assets.githubusercontent.com/*',
      'https://pub-c3d38cca4dc2403b88934c56748f5144.r2.dev/*',
    ],
  },

  // =========================================================================
  // Chinese Source Dictionaries (dict_zh)
  // =========================================================================
  {
    packId: 'zh-en',
    category: 'dictionary',
    sourceBase: 'zh',
    targetBase: 'en',
    pairLabel: 'ZH → EN',
    title: 'CC-CEDICT',
    sourceName: 'MDBG CC-CEDICT',
    sourceUrl: 'https://www.mdbg.net/chinese/dictionary?page=cc-cedict',
    description: 'Standard Chinese–English dictionary with Simplified Chinese headwords and numbered tone Pinyin.',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    approxSizeLabel: '4.0 MB',
    approxEntriesLabel: '~124k entries',
    fields: ['Headword', 'Tone Pinyin', 'English glosses'],
    features: ['5-tone colored Pinyin'],
    format: 'cedict-gz',
    downloadUrls: ['https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz'],
    permissionOrigins: ['https://www.mdbg.net/*'],
  },
  {
    packId: 'zh-zh',
    category: 'dictionary',
    sourceBase: 'zh',
    targetBase: 'zh',
    pairLabel: 'ZH → ZH',
    title: 'Moedict 汉语辞典',
    sourceName: 'MOE / g0v moedict-data',
    sourceUrl: 'https://github.com/g0v/moedict-data',
    description: 'Full Mandarin Chinese monolingual dictionary normalized to Simplified Chinese with Pinyin, definitions, examples, quotes, and synonyms.',
    license: 'CC BY-ND 3.0 TW / CC0',
    licenseUrl: 'https://creativecommons.org/licenses/by-nd/3.0/tw/',
    approxSizeLabel: '~16 MB',
    uncompressedSizeLabel: '60 MB',
    approxEntriesLabel: '~161k entries',
    fields: ['Headword', 'Tone Pinyin', 'POS', 'Definitions', 'Examples', 'Synonyms / Antonyms'],
    features: ['Multi-tone colored Pinyin', 'Classical quotes & idioms'],
    format: 'moedict-revised-json',
    downloadUrls: ['https://raw.githubusercontent.com/leonsilicon/moedict-data/main/dict-revised.json'],
    approxUncompressedBytes: 63_000_000,
    permissionOrigins: ['https://raw.githubusercontent.com/*'],
  },
  {
    packId: 'zh-ja',
    category: 'dictionary',
    sourceBase: 'zh',
    targetBase: 'ja',
    pairLabel: 'ZH → JA',
    title: 'Kaikki Wiktionary',
    sourceName: 'Wiktionary / Kaikki',
    sourceUrl: 'https://kaikki.org/',
    description: 'Chinese–Japanese dictionary normalized to Simplified Chinese with cross-enriched Pinyin.',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    approxSizeLabel: '1.8 MB',
    approxEntriesLabel: '~50k entries',
    fields: ['Headword', 'Tone Pinyin (enriched)', 'POS', 'Japanese glosses'],
    features: ['Cross-enriched Pinyin from installed Chinese dictionaries'],
    format: 'yomitan-zh',
    downloadUrls: [`${R2_KTY_BASE}/kty-zh-ja.zip`],
    permissionOrigins: ['https://pub-c3d38cca4dc2403b88934c56748f5144.r2.dev/*'],
  },

  // =========================================================================
  // Japanese Source Dictionaries (dict_ja)
  // =========================================================================
  {
    packId: 'ja-en',
    category: 'dictionary',
    sourceBase: 'ja',
    targetBase: 'en',
    pairLabel: 'JA → EN',
    title: 'JMdict Compact',
    sourceName: 'EDRDG / yomidevs',
    sourceUrl: 'https://github.com/yomidevs/jmdict-yomitan',
    description: 'Compact JMdict English dictionary (excluding proper-name bloat) with full verb/adjective POS rules for deinflection.',
    license: 'CC BY-SA 4.0 (EDRDG)',
    licenseUrl: 'https://www.edrdg.org/edrdg/licence.html',
    approxSizeLabel: '15.4 MB',
    approxEntriesLabel: '~210k entries',
    fields: ['Kanji headword', 'Kana reading', 'Grammar rules', 'POS', 'English glosses'],
    features: ['Recursive JA deinflection', 'Auto-enriched with Pitch Accent SVG & KANJIDIC2'],
    format: 'yomitan-ja',
    downloadUrls: [
      'https://github.com/yomidevs/jmdict-yomitan/releases/latest/download/JMdict_english_without_proper_names.zip',
    ],
    permissionOrigins: [
      'https://github.com/*',
      'https://objects.githubusercontent.com/*',
      'https://release-assets.githubusercontent.com/*',
    ],
  },
  {
    packId: 'ja-zh',
    category: 'dictionary',
    sourceBase: 'ja',
    targetBase: 'zh',
    pairLabel: 'JA → ZH',
    title: 'Kaikki Wiktionary',
    sourceName: 'Wiktionary / Kaikki',
    sourceUrl: 'https://kaikki.org/',
    description: 'Japanese–Chinese dictionary with Kana readings, Chinese definitions, and bilingual usage examples.',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    approxSizeLabel: '8.3 MB',
    approxEntriesLabel: '~120k entries',
    fields: ['Kanji headword', 'Kana reading', 'POS', 'Chinese glosses', 'Examples'],
    features: ['Recursive JA deinflection', 'Auto-enriched with Pitch Accent & KANJIDIC2'],
    format: 'yomitan-ja-with-readings',
    downloadUrls: [
      `${R2_KTY_BASE}/kty-ja-zh.zip`,
      'https://raw.githubusercontent.com/MarshNg/yomilens-dictionaries/main/kanjium_pitch_accents.zip',
    ],
    permissionOrigins: [
      'https://pub-c3d38cca4dc2403b88934c56748f5144.r2.dev/*',
      'https://raw.githubusercontent.com/*',
    ],
  },
  {
    packId: 'ja-ja',
    category: 'dictionary',
    sourceBase: 'ja',
    targetBase: 'ja',
    pairLabel: 'JA → JA',
    title: 'Kaikki Wiktionary',
    sourceName: 'Wiktionary / Kaikki',
    sourceUrl: 'https://kaikki.org/',
    description: 'Monolingual Japanese dictionary with Kana readings, definitions, and examples.',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    approxSizeLabel: '13.1 MB',
    approxEntriesLabel: '~100k entries',
    fields: ['Kanji headword', 'Kana reading', 'POS', 'Japanese definitions', 'Examples'],
    features: ['Recursive JA deinflection', 'Auto-enriched with Pitch Accent SVG & KANJIDIC2'],
    format: 'yomitan-ja',
    downloadUrls: [`${R2_KTY_BASE}/kty-ja-ja.zip`],
    permissionOrigins: ['https://pub-c3d38cca4dc2403b88934c56748f5144.r2.dev/*'],
  },

  // =========================================================================
  // Shared Lexical Enrichment Packs
  // =========================================================================
  {
    packId: 'meta-ja-pitch',
    category: 'enrichment',
    sourceBase: 'ja',
    pairLabel: 'JA Pitch',
    title: 'Kanjium Pitch Accents',
    sourceName: 'Kanjium (Uros O.)',
    sourceUrl: 'https://github.com/mifunetoshiro/kanjium',
    description: 'Adds inline SVG Japanese pitch accent graphs to all JA → EN / ZH / JA dictionary entries.',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    approxSizeLabel: '1.1 MB',
    approxEntriesLabel: '~120k readings',
    fields: ['Pitch downstep positions → SVG pitch accent graph'],
    features: ['Enriches all 3 Japanese dictionaries automatically'],
    format: 'kanjium-pitch-zip',
    downloadUrls: [
      'https://raw.githubusercontent.com/MarshNg/yomilens-dictionaries/main/kanjium_pitch_accents.zip',
    ],
    permissionOrigins: ['https://raw.githubusercontent.com/*'],
  },
  {
    packId: 'meta-ja-kanji',
    category: 'enrichment',
    sourceBase: 'ja',
    pairLabel: 'JA Kanji',
    title: 'KANJIDIC2 Breakdown',
    sourceName: 'EDRDG / yomidevs',
    sourceUrl: 'https://github.com/yomidevs/jmdict-yomitan',
    description: 'Adds Kanji Breakdown cards (on’yomi, kun’yomi, strokes, grade, meanings) to all Japanese lookups.',
    license: 'CC BY-SA 4.0 (EDRDG)',
    licenseUrl: 'https://www.edrdg.org/edrdg/licence.html',
    approxSizeLabel: '0.7 MB',
    approxEntriesLabel: '~13k kanji',
    fields: ['On’yomi', 'Kun’yomi', 'Meanings', 'Grade', 'Stroke count'],
    features: ['Enriches all 3 Japanese dictionaries automatically'],
    format: 'kanjidic-zip',
    downloadUrls: [
      'https://github.com/yomidevs/jmdict-yomitan/releases/latest/download/KANJIDIC_english.zip',
    ],
    permissionOrigins: [
      'https://github.com/*',
      'https://objects.githubusercontent.com/*',
      'https://release-assets.githubusercontent.com/*',
    ],
  },
  {
    packId: 'meta-en-ipa',
    category: 'enrichment',
    sourceBase: 'en',
    pairLabel: 'EN IPA',
    title: 'English IPA Phonetics',
    sourceName: 'Wiktionary / Kaikki',
    sourceUrl: 'https://kaikki.org/',
    description: 'Adds US & UK IPA transcriptions to EN → EN and EN → JA dictionary entries.',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    approxSizeLabel: '2.7 MB',
    approxEntriesLabel: '~90k pronunciations',
    fields: ['US IPA', 'UK IPA'],
    features: ['Enriches all English dictionaries automatically'],
    format: 'kty-en-ipa-zip',
    downloadUrls: [`${R2_KTY_BASE}/kty-en-en-ipa.zip`],
    permissionOrigins: ['https://pub-c3d38cca4dc2403b88934c56748f5144.r2.dev/*'],
  },
];

export function getOfflinePackSpec(packId: OfflinePackId): OfflinePackSpec | undefined {
  return OFFLINE_PACK_CATALOG.find((p) => p.packId === packId);
}
