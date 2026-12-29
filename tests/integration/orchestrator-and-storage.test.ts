import { strToU8, zipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import { CircuitBreakerManager } from '../../src/core/circuit-breaker';
import { vocabKey, type ConcreteLang, type DictionaryEntry, type TranslationResult } from '../../src/core/models';
import { LookupOrchestrator } from '../../src/core/orchestrator';
import {
  ProviderError,
  type DictionaryProvider,
  type ProviderContext,
  type TranslationProvider,
} from '../../src/core/provider-types';
import { ProviderRegistry } from '../../src/core/registry';
import { DEFAULT_USER_SETTINGS } from '../../src/core/settings';
import { JishoProvider } from '../../src/providers/dictionary/jisho';
import { JotobaProvider } from '../../src/providers/dictionary/jotoba';
import { StandardizedOfflineDictionaryProvider } from '../../src/providers/dictionary/offline-unified';
import { LookupCacheRepo } from '../../src/storage/cache-repo';
import { GlossaDB } from '../../src/storage/db';
import {
  exportVocabularyAnkiTsv,
  exportVocabularyCsv,
  exportVocabularyJson,
  parseVocabularyImportJson,
} from '../../src/storage/export-import';
import { DictionaryPackManager } from '../../src/storage/pack-manager';
import { VocabularyRepo } from '../../src/storage/vocabulary-repo';

let testDbCounter = 0;

function createFreshDb(): GlossaDB {
  return new GlossaDB(`GlossaTestDB_${Date.now()}_${++testDbCounter}`);
}

describe('Offline Dictionaries, Yomitan Import, Vocabulary & Export', () => {
  let db: GlossaDB;
  let vocabRepo: VocabularyRepo;
  let packManager: DictionaryPackManager;

  beforeEach(async () => {
    db = createFreshDb();
    vocabRepo = new VocabularyRepo(() => db);
    packManager = new DictionaryPackManager(() => db);

    await db.dictionary_packs.bulkPut([
      {
        packId: 'en-zh',
        title: 'ECDICT Full',
        origin: 'catalog',
        category: 'dictionary',
        sourceLang: 'en',
        targetLang: 'zh',
        version: '2026-01-01',
        enabled: true,
        priority: 100,
        status: 'ready',
        entryCount: 2,
        installedAt: Date.now(),
      },
      {
        packId: 'en-en',
        title: 'Open English WordNet 2026',
        origin: 'catalog',
        category: 'dictionary',
        sourceLang: 'en',
        targetLang: 'en',
        version: '2026-01-01',
        enabled: true,
        priority: 101,
        status: 'ready',
        entryCount: 1,
        installedAt: Date.now(),
      },
      {
        packId: 'zh-en',
        title: 'CC-CEDICT',
        origin: 'catalog',
        category: 'dictionary',
        sourceLang: 'zh',
        targetLang: 'en',
        version: '2026-01-01',
        enabled: true,
        priority: 103,
        status: 'ready',
        entryCount: 1,
        installedAt: Date.now(),
      },
      {
        packId: 'zh-ja',
        title: 'Kaikki Wiktionary (ZH→JA)',
        origin: 'catalog',
        category: 'dictionary',
        sourceLang: 'zh',
        targetLang: 'ja',
        version: '2026-01-01',
        enabled: true,
        priority: 105,
        status: 'ready',
        entryCount: 1,
        installedAt: Date.now(),
      },
      {
        packId: 'ja-en',
        title: 'JMdict Compact',
        origin: 'catalog',
        category: 'dictionary',
        sourceLang: 'ja',
        targetLang: 'en',
        version: '2026-01-01',
        enabled: true,
        priority: 106,
        status: 'ready',
        entryCount: 1,
        installedAt: Date.now(),
      },
    ]);

    await db.dict_en.bulkAdd([
      {
        packId: 'en-zh',
        targetLang: 'zh',
        wordLower: 'run',
        headword: 'run',
        ipa: [{ text: '/rʌn/' }],
        inflectionForms: [
          { label: 'past', form: 'ran' },
          { label: 'ing', form: 'running' },
        ],
        senses: [
          { pos: 'verb', glosses: ['跑, 运行'] },
          { pos: 'noun', glosses: ['奔跑'] },
        ],
      },
      {
        packId: 'en-zh',
        targetLang: 'zh',
        wordLower: 'ran',
        headword: 'ran',
        ipa: [{ text: '/ræn/' }],
        lemma: 'run',
        inflectionTags: ['past'],
        senses: [{ pos: 'verb', glosses: ['跑(run的过去式)'] }],
      },
      {
        packId: 'en-en',
        targetLang: 'en',
        wordLower: 'run',
        headword: 'run',
        senses: [{ pos: 'verb', glosses: ['move at a speed faster than a walk'] }],
      },
    ]);

    await db.en_phonetics.add({
      packId: 'meta-en-ipa',
      wordLower: 'run',
      ipas: [
        { text: '/ɹʌn/', region: 'us' },
        { text: '/rʌn/', region: 'uk' },
      ],
    });

    await db.dict_zh.bulkAdd([
      {
        packId: 'zh-en',
        targetLang: 'en',
        headword: '电脑',
        pinyin: 'dian4 nao3',
        senses: [{ pos: 'entry', glosses: ['computer'] }],
      },
      {
        packId: 'zh-ja',
        targetLang: 'ja',
        headword: '电脑',
        senses: [{ pos: 'noun', glosses: ['コンピュータ'] }],
      },
    ]);

    await db.dict_ja.bulkAdd([
      {
        packId: 'ja-en',
        targetLang: 'en',
        expression: '食べる',
        reading: 'たべる',
        grammarTags: ['v1'],
        rank: 100,
        senses: [{ pos: 'verb', glosses: ['to eat'] }],
      },
    ]);

    await db.ja_pitch_accents.add({
      packId: 'meta-ja-pitch',
      expression: '食べる',
      reading: 'たべる',
      positions: [2],
    });

    await db.ja_kanji.add({
      packId: 'meta-ja-kanji',
      literal: '食',
      meanings: ['eat', 'food'],
      onyomi: ['ショク'],
      kunyomi: ['た.べる'],
      grade: 2,
      strokeCount: 9,
    });
  });

  it('resolves standardized EN->ZH & EN->EN offline entries with lemma follow, IPA enrichment & inflection forms', async () => {
    const provider = new StandardizedOfflineDictionaryProvider(() => db);
    const entries = await provider.lookup(
      { word: 'ran', sourceLang: 'en', targetLang: 'zh-Hans', mode: 'bilingual' },
      { config: {}, secrets: {}, signal: new AbortController().signal },
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]!.headword).toBe('run');
    expect(entries[0]!.inflection).toMatchObject({ surface: 'ran', lemma: 'run', tags: ['past'] });
    expect(entries[0]!.inflectionForms).toEqual([
      { label: 'past', form: 'ran' },
      { label: 'ing', form: 'running' },
    ]);
    expect(entries[0]!.phonetics.some((p) => p.region === 'us')).toBe(true);
    expect(entries[0]!.phonetics.some((p) => p.region === 'uk')).toBe(true);

    // EN->EN automatically inherits inflection forms & EN IPA bank
    const enMono = await provider.lookup(
      { word: 'run', sourceLang: 'en', targetLang: 'en', mode: 'monolingual' },
      { config: {}, secrets: {}, signal: new AbortController().signal },
    );
    expect(enMono).toHaveLength(1);
    expect(enMono[0]!.inflectionForms).toEqual([
      { label: 'past', form: 'ran' },
      { label: 'ing', form: 'running' },
    ]);
    expect(enMono[0]!.phonetics.some((p) => p.region === 'us')).toBe(true);
  });

  it('resolves standardized ZH->EN & ZH->JA with Simplified headwords and cross-enriched tone Pinyin', async () => {
    const provider = new StandardizedOfflineDictionaryProvider(() => db);
    const entries = await provider.lookup(
      { word: '电脑', sourceLang: 'zh-Hans', targetLang: 'en', mode: 'bilingual' },
      { config: {}, secrets: {}, signal: new AbortController().signal },
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]!.headword).toBe('电脑');
    expect(entries[0]!.phonetics[0]?.pinyinSyllables?.map((s) => s.tone)).toEqual([4, 3]);
    expect(entries[0]!.senses[0]?.glosses).toContain('computer');

    // ZH->JA lacks native pinyin but inherits tone-colored pinyin from ZH->EN automatically
    const zhJa = await provider.lookup(
      { word: '电脑', sourceLang: 'zh-Hans', targetLang: 'ja', mode: 'bilingual' },
      { config: {}, secrets: {}, signal: new AbortController().signal },
    );
    expect(zhJa).toHaveLength(1);
    expect(zhJa[0]!.phonetics[0]?.pinyinSyllables?.map((s) => s.tone)).toEqual([4, 3]);
    expect(zhJa[0]!.senses[0]?.glosses).toContain('コンピュータ');
  });

  it('resolves standardized JA->EN with recursive deinflection, Kanjium pitch SVG & KANJIDIC2 breakdown', async () => {
    const provider = new StandardizedOfflineDictionaryProvider(() => db);
    const entries = await provider.lookup(
      {
        word: '食べました',
        candidates: [{ surface: '食べました', lemma: '食べる', tags: ['polite', 'past'] }],
        sourceLang: 'ja',
        targetLang: 'en',
        mode: 'bilingual',
      },
      { config: {}, secrets: {}, signal: new AbortController().signal },
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]!.headword).toBe('食べる');
    expect(entries[0]!.inflection?.lemma).toBe('食べる');
    expect(entries[0]!.phonetics[0]?.pitchAccents?.[0]?.pattern).toBe(2);
    expect(entries[0]!.kanji?.[0]).toMatchObject({ literal: '食', grade: 2, strokeCount: 9 });

    // Standalone single-Kanji lookup served directly by KANJIDIC2 when no lexical entry matches
    const singleKanji = await provider.lookup(
      { word: '食', sourceLang: 'ja', targetLang: 'en', mode: 'bilingual' },
      { config: {}, secrets: {}, signal: new AbortController().signal },
    );
    expect(singleKanji).toHaveLength(1);
    expect(singleKanji[0]!.headword).toBe('食');
    expect(singleKanji[0]!.senses[0]?.glosses).toContain('eat');

    // Cross-table Kana -> Kanji bridge: kana query "にほんご" resolves "日本語" in a JA->ZH pack
    // even when that JA->ZH pack stored an empty reading, via ja_pitch_accents reading index.
    await db.dictionary_packs.put({
      packId: 'ja-zh',
      title: 'Kaikki Wiktionary (JA→ZH)',
      origin: 'catalog',
      category: 'dictionary',
      sourceLang: 'ja',
      targetLang: 'zh',
      version: '2026-01-01',
      enabled: true,
      priority: 107,
      status: 'ready',
      entryCount: 1,
      installedAt: Date.now(),
    });
    await db.dict_ja.add({
      packId: 'ja-zh',
      targetLang: 'zh',
      expression: '日本語',
      reading: '',
      senses: [{ pos: 'noun', glosses: ['日语'] }],
    });
    await db.ja_pitch_accents.add({
      packId: 'meta-ja-pitch',
      expression: '日本語',
      reading: 'にほんご',
      positions: [0],
    });

    const jaZhByKana = await provider.lookup(
      { word: 'にほんご', sourceLang: 'ja', targetLang: 'zh-Hans', mode: 'bilingual' },
      { config: {}, secrets: {}, signal: new AbortController().signal },
    );
    expect(jaZhByKana).toHaveLength(1);
    expect(jaZhByKana[0]!.headword).toBe('日本語');
    expect(jaZhByKana[0]!.reading).toBe('にほんご');
    expect(jaZhByKana[0]!.senses[0]?.glosses).toEqual(['日语']);

    // English-only JA providers (Jotoba & Jisho) must NOT claim JA->ZH support
    expect(new JotobaProvider().supportsPair('ja', 'zh-Hans')).toBe(false);
    expect(new JishoProvider().supportsPair('ja', 'zh-Hans')).toBe(false);
    expect(new JotobaProvider().supportsPair('ja', 'en')).toBe(true);
    expect(new JishoProvider().supportsPair('ja', 'en')).toBe(true);
  });

  it('normalizes an imported Yomitan .zip archive directly into provider-agnostic tables and queries/deletes cleanly', async () => {
    const zipBytes = zipSync({
      'index.json': strToU8(
        JSON.stringify({
          title: 'Test JMdict-ZH',
          revision: '2026.1',
          format: 3,
          sourceLanguage: 'ja',
          targetLanguage: 'zh-Hans',
        }),
      ),
      'term_bank_1.json': strToU8(
        JSON.stringify([
          ['食べる', 'たべる', 'v1', 'v1', 100, ['吃，进食', '维持生计']],
        ]),
      ),
      'term_meta_bank_1.json': strToU8(
        JSON.stringify([
          ['食べる', 'pitch', { reading: 'たべる', pitches: [{ position: 2 }] }],
          ['食べる', 'freq', { reading: 'たべる', frequency: 412 }],
        ]),
      ),
    });

    const pack = await packManager.importCustomArchive(zipBytes, 'test.zip');
    expect(pack.origin).toBe('imported');
    expect(pack.entryCount).toBe(2);

    const provider = new StandardizedOfflineDictionaryProvider(() => db);
    const entries = await provider.lookup(
      {
        word: '食べさせられた',
        candidates: [{ surface: '食べさせられた', lemma: '食べる', tags: ['causative', 'passive', 'past'] }],
        sourceLang: 'ja',
        targetLang: 'zh-Hans',
        mode: 'bilingual',
      },
      { config: {}, secrets: {}, signal: new AbortController().signal },
    );

    expect(entries).toHaveLength(1);
    expect(entries[0]!.headword).toBe('食べる');
    expect(entries[0]!.providerLabel).toBe('Test JMdict-ZH');
    expect(entries[0]!.senses[0]?.glosses).toContain('吃，进食');
    expect(entries[0]!.phonetics[0]?.pitchAccents?.[0]?.pattern).toBe(2);

    // Deleting the imported pack emits live 'deleting' progress and clears only its own records
    const deleteEvents: Array<{ status: string; deletePct?: number }> = [];
    const trackedPackManager = new DictionaryPackManager(
      () => db,
      (rec) => deleteEvents.push({ status: rec.status, deletePct: rec.deletePct }),
    );
    await trackedPackManager.deletePack(pack.packId);
    expect(deleteEvents.some((e) => e.status === 'deleting')).toBe(true);
    expect(deleteEvents.some((e) => (e.deletePct ?? 0) > 0)).toBe(true);
    const remainingPitch = await db.ja_pitch_accents.where('packId').equals('meta-ja-pitch').count();
    expect(remainingPitch).toBe(1);
    const deletedJa = await db.dict_ja.where('packId').equals(pack.packId).count();
    expect(deletedJa).toBe(0);
  });

  it('stores Option B minimal vocabulary records with compound PK, hard deletes, pending ops, and schemaVersion 1 export', async () => {
    await expect(
      vocabRepo.upsert({
        term: '   ',
        sourceLang: 'en',
      }),
    ).rejects.toThrow(/empty/i);

    const saved = await vocabRepo.upsert({
      term: '  NASA  ',
      sourceLang: 'en',
    });
    expect(saved.term).toBe('NASA');
    expect(saved.normalizedTerm).toBe('nasa');
    expect(vocabKey(saved)).toBe('en:nasa');
    expect('id' in saved).toBe(false);
    expect('deletedAt' in saved).toBe(false);
    expect('updatedAt' in saved).toBe(false);
    expect('deviceId' in saved).toBe(false);

    // Case-insensitive dedupe: "nasa" updates same PK instead of creating a duplicate
    await vocabRepo.upsert({ term: 'nasa', sourceLang: 'en' });
    expect(await vocabRepo.list()).toHaveLength(1);
    await vocabRepo.upsert({ term: 'NASA', sourceLang: 'en' });

    const all = await vocabRepo.list();
    const resolved = {
      [vocabKey(saved)]: { reading: '/ˈnæsə/', definition: '[noun] 美国国家航空航天局' },
    };
    const jsonExp = exportVocabularyJson(all);
    const parsedEnv = JSON.parse(jsonExp.content);
    expect(parsedEnv.schemaVersion).toBe(1);
    expect(parsedEnv.items).toEqual([
      { term: 'NASA', sourceLang: 'en', createdAt: saved.createdAt },
    ]);

    const csvExp = exportVocabularyCsv(all, 'zh-Hans', resolved);
    const ankiExp = exportVocabularyAnkiTsv(all, resolved);

    expect(csvExp.content.startsWith('\uFEFF')).toBe(true);
    expect(csvExp.content).toContain('NASA');
    expect(csvExp.content).toContain('[noun] 美国国家航空航天局');
    expect(ankiExp.content).toContain('#separator:tab');
    expect(ankiExp.content).toContain('NASA\t/ˈnæsə/\t[noun] 美国国家航空航天局\ten\tglossa en');

    const reparsed = parseVocabularyImportJson(jsonExp.content);
    expect(reparsed.validItems).toHaveLength(1);
    expect(reparsed.validItems[0]?.term).toBe('NASA');
    expect(reparsed.validItems[0]?.sourceLang).toBe('en');

    // Hard delete removes row completely and records key in pendingDeletes
    await vocabRepo.delete('en', 'NASA');
    expect(await vocabRepo.list()).toHaveLength(0);
    expect(await db.vocabulary.count()).toBe(0);
    const ops = await vocabRepo.getPendingOps();
    expect(ops.deletes).toContain('en:nasa');
    expect(ops.adds['en:nasa']).toBeUndefined();
  });
});

describe('LookupOrchestrator Routing, Monolingual Mode, Temporary Language Switching & Failover', () => {
  it('defaults target language to zh-Hans, supports temporary source/target switching & swapping, monolingual mode, and failover', async () => {
    const db = createFreshDb();
    const vocabRepo = new VocabularyRepo(() => db);
    const cache = new LookupCacheRepo(() => db);
    const circuitBreaker = new CircuitBreakerManager();
    const registry = new ProviderRegistry();

    await db.dict_en.bulkAdd([
      {
        packId: 'en-zh',
        targetLang: 'zh',
        wordLower: 'pragmatic',
        headword: 'pragmatic',
        ipa: [{ text: '/præɡˈmætɪk/' }],
        senses: [{ pos: 'adj', glosses: ['务实的'] }],
      },
      {
        packId: 'en-en',
        targetLang: 'en',
        wordLower: 'pragmatic',
        headword: 'pragmatic',
        ipa: [{ text: '/præɡˈmætɪk/' }],
        senses: [{ pos: 'adj', glosses: ['dealing with things sensibly'] }],
      },
    ]);

    await vocabRepo.upsert({
      term: 'pragmatic',
      sourceLang: 'en',
    });

    registry.register(new StandardizedOfflineDictionaryProvider(() => db));

    // Mock Moedict for ZH -> ZH monolingual mode
    const mockMoedict: DictionaryProvider = {
      id: 'moedict',
      name: 'Mock Moedict',
      description: '',
      kind: 'dictionary',
      locality: 'cloud',
      requiresApiKey: false,
      supportedPairs: ['ZH → ZH'],
      configSchema: [],
      supportsPair: (s, t) => s.startsWith('zh') && t.startsWith('zh'),
      healthCheck: async () => ({ ok: true, status: 'ready' }),
      lookup: async (req): Promise<DictionaryEntry[]> => [
        {
          headword: req.word,
          sourceLang: req.sourceLang,
          targetLang: req.targetLang,
          mode: 'monolingual',
          phonetics: [],
          senses: [{ id: 'm1', partOfSpeech: '动词', glosses: ['通过阅读和实践获取知识'] }],
          providerId: 'moedict',
          providerLabel: 'Mock Moedict',
          sourceLocality: 'cloud',
          fetchedAt: Date.now(),
        },
      ],
    };
    registry.register(mockMoedict);

    // Mock Built-in AI requiring user-gesture download + MyMemory fallback
    const mockBuiltIn: TranslationProvider = {
      id: 'builtin-ai',
      name: 'Browser Translator',
      description: '',
      kind: 'translation',
      locality: 'on-device-ai',
      requiresApiKey: false,
      supportsStreaming: false,
      supportedPairs: ['EN ↔ ZH', 'EN ↔ JA', 'ZH ↔ JA'],
      configSchema: [],
      supportsPair: (s, t) => s !== t,
      healthCheck: async () => ({ ok: false, status: 'downloadable' }),
      translate: async () => {
        throw new ProviderError('builtin-ai', 'DOWNLOAD_REQUIRED', 'needs gesture', false);
      },
    };
    const mockMyMemory: TranslationProvider = {
      id: 'mymemory',
      name: 'MyMemory',
      description: '',
      kind: 'translation',
      locality: 'cloud',
      requiresApiKey: false,
      supportsStreaming: false,
      supportedPairs: ['EN ↔ ZH', 'EN ↔ JA', 'ZH ↔ JA'],
      configSchema: [],
      supportsPair: (s: ConcreteLang, t: ConcreteLang) => s !== t,
      healthCheck: async () => ({ ok: true, status: 'ready' }),
      translate: async (req, _ctx: ProviderContext): Promise<TranslationResult> => ({
        sourceText: req.text,
        translatedText: `[${req.sourceLang}->${req.targetLang}] ${req.text}`,
        detectedSourceLang: req.sourceLang === 'auto' ? 'en' : req.sourceLang,
        targetLang: req.targetLang,
        providerId: 'mymemory',
        providerLabel: 'MyMemory',
        sourceLocality: 'cloud',
        fetchedAt: Date.now(),
      }),
    };
    registry.register(mockBuiltIn);
    registry.register(mockMyMemory);

    const orchestrator = new LookupOrchestrator({
      registry,
      circuitBreaker,
      cache,
      vocabulary: vocabRepo,
      getSettings: async () => DEFAULT_USER_SETTINGS,
      getSecrets: async () => ({}),
    });

    // 1. Single English word defaults targetLang to Simplified Chinese ('zh-Hans') & finds savedItem
    const dictRes = await orchestrator.execute(
      { requestId: 'r1', text: 'pragmatic' },
      new AbortController().signal,
    );
    expect(dictRes.mode).toBe('dictionary');
    expect(dictRes.targetLang).toBe('zh-Hans');
    expect(dictRes.dictionaryEntries[0]?.providerId).toBe('offline-dict');
    expect(dictRes.savedItem?.term).toBe('pragmatic');

    // 2. Temporary hover target override (EN -> EN monolingual) does NOT alter default targetLang for next lookup
    const tempOverrideRes = await orchestrator.execute(
      { requestId: 'r1b', text: 'pragmatic', targetLangOverride: 'en' },
      new AbortController().signal,
    );
    expect(tempOverrideRes.targetLang).toBe('en');
    expect(tempOverrideRes.dictionaryEntries[0]?.mode).toBe('monolingual');
    expect(tempOverrideRes.dictionaryEntries[0]?.senses[0]?.glosses[0]).toContain('sensibly');

    // 3. Temporary source/target swap with explicit translation mode works cleanly without affecting default
    const tempSwapRes = await orchestrator.execute(
      {
        requestId: 'r1c',
        text: 'We need a pragmatic solution.',
        sourceLangOverride: 'en',
        targetLangOverride: 'ja',
        modeOverride: 'translation',
      },
      new AbortController().signal,
    );
    expect(tempSwapRes.sourceLang).toBe('en');
    expect(tempSwapRes.targetLang).toBe('ja');
    expect(tempSwapRes.translation?.translatedText).toContain('[en->ja]');

    // 3b. Auto defaultMode classifies words -> dictionary (stripping stray edge punctuation) and sentences -> translation automatically
    const autoSentenceRes = await orchestrator.execute(
      { requestId: 'r1c-auto', text: 'We need a pragmatic solution.' },
      new AbortController().signal,
    );
    expect(autoSentenceRes.mode).toBe('translation');
    expect(autoSentenceRes.translation?.translatedText).toBe('[en->zh-Hans] We need a pragmatic solution.');

    const autoQuotedWordRes = await orchestrator.execute(
      { requestId: 'r1c-quoted', text: '"pragmatic."' },
      new AbortController().signal,
    );
    expect(autoQuotedWordRes.mode).toBe('dictionary');
    expect(autoQuotedWordRes.query).toBe('pragmatic');
    expect(autoQuotedWordRes.dictionaryEntries[0]?.headword).toBe('pragmatic');

    // 3c. Explicit fixed defaultModes ('dictionary' / 'translation') bypass auto classification
    const dictDefaultOrch = new LookupOrchestrator({
      registry,
      circuitBreaker,
      cache,
      vocabulary: vocabRepo,
      getSettings: async () => ({ ...DEFAULT_USER_SETTINGS, defaultMode: 'dictionary' }),
      getSecrets: async () => ({}),
    });
    const sentenceDictDefault = await dictDefaultOrch.execute(
      { requestId: 'r1d-dict', text: 'We need a pragmatic solution.' },
      new AbortController().signal,
    );
    expect(sentenceDictDefault.mode).toBe('dictionary');
    expect(sentenceDictDefault.error?.code).toBe('NOT_FOUND');

    const transDefaultOrch = new LookupOrchestrator({
      registry,
      circuitBreaker,
      cache,
      vocabulary: vocabRepo,
      getSettings: async () => ({ ...DEFAULT_USER_SETTINGS, defaultMode: 'translation' }),
      getSecrets: async () => ({}),
    });
    const singleWordTransDefault = await transDefaultOrch.execute(
      { requestId: 'r1d', text: 'pragmatic' },
      new AbortController().signal,
    );
    expect(singleWordTransDefault.mode).toBe('translation');
    expect(singleWordTransDefault.translation?.translatedText).toContain('[en->zh-Hans]');

    // 4. Same-language Chinese defaults heuristically to monolingual dictionary mode; explicit switch to translation is honored cleanly
    const monoRes = await orchestrator.execute(
      {
        requestId: 'r2',
        text: '学习',
        contextSentence: '我在学习中文。',
      },
      new AbortController().signal,
    );
    expect(monoRes.mode).toBe('dictionary');
    expect(monoRes.targetLang).toBe('zh-Hans');
    expect(monoRes.dictionaryEntries[0]?.mode).toBe('monolingual');
    expect(monoRes.dictionaryEntries[0]?.providerId).toBe('moedict');

    const sameLangTrans = await orchestrator.execute(
      {
        requestId: 'r2b',
        text: '学习',
        sourceLangOverride: 'zh-Hans',
        targetLangOverride: 'zh-Hans',
        modeOverride: 'translation',
      },
      new AbortController().signal,
    );
    expect(sameLangTrans.mode).toBe('translation');
    expect(sameLangTrans.error?.code).toBe('SAME_LANGUAGE');

    // 5. Unknown single word stays in dictionary mode (NO auto-fallback to translation)
    const notFoundRes = await orchestrator.execute(
      { requestId: 'r3', text: 'unlistedwordxyz' },
      new AbortController().signal,
    );
    expect(notFoundRes.mode).toBe('dictionary');
    expect(notFoundRes.dictionaryEntries).toHaveLength(0);
    expect(notFoundRes.translation).toBeUndefined();
    expect(notFoundRes.error?.code).toBe('NOT_FOUND');

    // 6. Manual switch to translation mode executes translation; Built-in AI DOWNLOAD_REQUIRED fails over to MyMemory & surfaces offer
    const manualTransRes = await orchestrator.execute(
      { requestId: 'r4', text: 'unlistedwordxyz', modeOverride: 'translation' },
      new AbortController().signal,
    );
    expect(manualTransRes.mode).toBe('translation');
    expect(manualTransRes.translation?.providerId).toBe('mymemory');
    expect(manualTransRes.translation?.builtInAiOfferDownload).toEqual({
      sourceLanguage: 'en',
      targetLanguage: 'zh',
    });

    // 7. Per-pair Lookup Order (routingOverrides) lists eligible pairs with full language names and honors custom priority order
    const defaultPairs = registry.listRoutingPairs(DEFAULT_USER_SETTINGS);
    const zhMonoPair = defaultPairs.find((p) => p.key === 'dictionary:monolingual:zh->zh');
    expect(zhMonoPair?.pairLabel).toBe('Chinese → Chinese');
    expect(zhMonoPair?.providerIds).toEqual(['offline-dict', 'moedict']);
    expect(zhMonoPair?.isCustomized).toBe(false);

    const customSettings = {
      ...DEFAULT_USER_SETTINGS,
      routingOverrides: {
        'dictionary:monolingual:zh->zh': ['moedict', 'offline-dict'],
      },
    };
    const customPairs = registry.listRoutingPairs(customSettings);
    const customZhMono = customPairs.find((p) => p.key === 'dictionary:monolingual:zh->zh');
    expect(customZhMono?.providerIds).toEqual(['moedict', 'offline-dict']);
    expect(customZhMono?.isCustomized).toBe(true);
    expect(
      registry.resolveDictionaryChain('zh-Hans', 'zh-Hans', 'monolingual', customSettings, {}).map((p) => p.id),
    ).toEqual(['moedict', 'offline-dict']);
  });
});
