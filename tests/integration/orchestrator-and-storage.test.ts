import { strToU8, zipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import { CircuitBreakerManager } from '../../src/core/circuit-breaker';
import type { ConcreteLang, DictionaryEntry, TranslationResult } from '../../src/core/models';
import { LookupOrchestrator } from '../../src/core/orchestrator';
import {
  ProviderError,
  type DictionaryProvider,
  type ProviderContext,
  type TranslationProvider,
} from '../../src/core/provider-types';
import { ProviderRegistry } from '../../src/core/registry';
import { DEFAULT_USER_SETTINGS } from '../../src/core/settings';
import { CedictOfflineProvider } from '../../src/providers/dictionary/cedict-offline';
import { EcdictOfflineProvider } from '../../src/providers/dictionary/ecdict-offline';
import { YomitanOfflineProvider } from '../../src/providers/dictionary/yomitan-offline';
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

    await db.ecdict.bulkPut([
      {
        wordLower: 'run',
        headword: 'run',
        phonetic: 'rʌn',
        definition: 'v. move at a speed faster than a walk',
        translation: 'v. 跑, 运行\nn. 奔跑',
        collins: 5,
        oxford: 1,
        tag: 'cet4 ielts',
        bnc: 295,
      },
      {
        wordLower: 'ran',
        headword: 'ran',
        phonetic: 'ræn',
        translation: 'v. 跑(run的过去式)',
        exchange: '0:run/1:p',
        lemma: 'run',
      },
    ]);

    await db.cedict.bulkAdd([
      {
        simplified: '电脑',
        traditional: '電腦',
        pinyin: 'dian4 nao3',
        glosses: ['computer'],
      },
    ]);
  });

  it('resolves ECDICT offline entries including lemma follow and badges', async () => {
    const provider = new EcdictOfflineProvider(() => db);
    const entries = await provider.lookup(
      { word: 'ran', sourceLang: 'en', targetLang: 'zh-Hans', mode: 'bilingual' },
      { config: {}, secrets: {}, signal: new AbortController().signal },
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]!.headword).toBe('run');
    expect(entries[0]!.inflection).toMatchObject({ surface: 'ran', lemma: 'run' });
    expect(entries[0]!.badges.some((b) => b.scale === 'oxford')).toBe(true);
    expect(entries[0]!.badges.some((b) => b.scale === 'ielts')).toBe(true);
  });

  it('resolves CC-CEDICT via S/T headwords with tone-indexed Pinyin', async () => {
    const provider = new CedictOfflineProvider(() => db);
    const entries = await provider.lookup(
      { word: '電腦', sourceLang: 'zh-Hant', targetLang: 'en', mode: 'bilingual' },
      { config: {}, secrets: {}, signal: new AbortController().signal },
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]!.headword).toBe('電腦');
    expect(entries[0]!.phonetics[0]?.pinyinSyllables?.map((s) => s.tone)).toEqual([4, 3]);
    expect(entries[0]!.senses[0]?.glosses).toContain('computer');
  });

  it('imports a Yomitan .zip pack with pitch accent & frequency meta and queries it cleanly', async () => {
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

    const pack = await packManager.importYomitanZip(zipBytes, 'test.zip');
    expect(pack.entryCount).toBe(3);

    const provider = new YomitanOfflineProvider(() => db);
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
    expect(entries[0]!.senses[0]?.glosses).toContain('吃，进食');
    expect(entries[0]!.phonetics[0]?.pitchAccents?.[0]?.pattern).toBe(2);
    expect(entries[0]!.badges.some((b) => b.label.includes('412'))).toBe(true);
  });

  it('enforces dictionary-only vocabulary saves without context sentences/URLs and supports JSON/CSV/Anki export', async () => {
    // Translated/empty-definition entries must be rejected
    await expect(
      vocabRepo.upsert({
        term: 'hello world',
        sourceLang: 'en',
        targetLang: 'zh-Hans',
        savedSenses: [],
      }),
    ).rejects.toThrow(/dictionary entries/i);

    const saved = await vocabRepo.upsert({
      term: 'ephemeral',
      reading: '/ɪˈfemərəl/',
      sourceLang: 'en',
      targetLang: 'zh-Hans',
      savedSenses: [{ id: 's1', partOfSpeech: 'a.', glosses: ['短暂的'] }],
      tags: ['gre'],
    });
    expect('contextSentence' in saved).toBe(false);
    expect('sourceUrl' in saved).toBe(false);

    const all = await vocabRepo.list();
    const jsonExp = exportVocabularyJson(all);
    const csvExp = exportVocabularyCsv(all);
    const ankiExp = exportVocabularyAnkiTsv(all);

    expect(csvExp.content.startsWith('\uFEFF')).toBe(true);
    expect(csvExp.content).not.toContain('context_sentence');
    expect(csvExp.content).not.toContain('source_url');
    expect(csvExp.content).toContain('ephemeral');
    expect(ankiExp.content).toContain('#separator:tab');
    expect(ankiExp.content).toContain('ephemeral\t/ɪˈfemərəl/\t[a.] 短暂的\ten\tglossa en gre');

    const reparsed = parseVocabularyImportJson(jsonExp.content);
    expect(reparsed.validItems).toHaveLength(1);
    expect(reparsed.validItems[0]?.term).toBe('ephemeral');
  });
});

describe('LookupOrchestrator Routing, Monolingual Mode, Temporary Language Switching & Failover', () => {
  it('defaults target language to zh-Hans, supports temporary source/target switching & swapping, monolingual mode, and failover', async () => {
    const db = createFreshDb();
    const vocabRepo = new VocabularyRepo(() => db);
    const cache = new LookupCacheRepo(() => db);
    const circuitBreaker = new CircuitBreakerManager();
    const registry = new ProviderRegistry();

    await db.ecdict.put({
      wordLower: 'pragmatic',
      headword: 'pragmatic',
      phonetic: 'præɡˈmætɪk',
      translation: 'a. 务实的',
      definition: 'a. dealing with things sensibly',
      oxford: 1,
    });

    await vocabRepo.upsert({
      term: 'pragmatic',
      sourceLang: 'en',
      targetLang: 'zh-Hans',
      savedSenses: [{ id: 's1', partOfSpeech: 'a.', glosses: ['务实的'] }],
    });

    registry.register(new EcdictOfflineProvider(() => db));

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
          badges: [],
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
    expect(dictRes.dictionaryEntries[0]?.providerId).toBe('ecdict-offline');
    expect(dictRes.savedItem?.term).toBe('pragmatic');

    // 2. Temporary hover target override (EN -> EN monolingual) does NOT alter default targetLang for next lookup
    const tempOverrideRes = await orchestrator.execute(
      { requestId: 'r1b', text: 'pragmatic', targetLangOverride: 'en' },
      new AbortController().signal,
    );
    expect(tempOverrideRes.targetLang).toBe('en');
    expect(tempOverrideRes.dictionaryEntries[0]?.mode).toBe('monolingual');
    expect(tempOverrideRes.dictionaryEntries[0]?.senses[0]?.glosses[0]).toContain('sensibly');

    // 3. Temporary source/target swap (zh-Hans -> ja) works cleanly without affecting default
    const tempSwapRes = await orchestrator.execute(
      {
        requestId: 'r1c',
        text: 'We need a pragmatic solution.',
        sourceLangOverride: 'en',
        targetLangOverride: 'ja',
      },
      new AbortController().signal,
    );
    expect(tempSwapRes.sourceLang).toBe('en');
    expect(tempSwapRes.targetLang).toBe('ja');
    expect(tempSwapRes.translation?.translatedText).toContain('[en->ja]');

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

    const stConvert = await orchestrator.execute(
      {
        requestId: 'r2c',
        text: '电脑翻译',
        sourceLangOverride: 'zh-Hans',
        targetLangOverride: 'zh-Hant',
        modeOverride: 'translation',
      },
      new AbortController().signal,
    );
    expect(stConvert.mode).toBe('translation');
    expect(stConvert.translation?.translatedText).toBe('電腦翻譯');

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
  });
});
