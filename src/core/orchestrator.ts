import {
  isSameBaseLang,
  mapToBuiltInLangCode,
  toBaseLang,
  type ConcreteLang,
  type DictionaryEntry,
  type InflectionInfo,
  type LookupMode,
  type LookupRequest,
  type LookupResponse,
  type TranslationResult,
} from './models';
import {
  ProviderError,
  type BuiltInBridgeRequest,
  type BuiltInBridgeResponse,
  type DictionaryProvider,
  type ProviderContext,
  type TranslationProvider,
} from './provider-types';
import type { CircuitBreakerManager } from './circuit-breaker';
import type { ProviderRegistry } from './registry';
import {
  getAllSecrets,
  getUserSettings,
  type ProviderSecretsMap,
  type UserSettings,
} from './settings';
import {
  DICT_CACHE_TTL_MS,
  LookupCacheRepo,
  TRANSLATION_CACHE_TTL_MS,
} from '../storage/cache-repo';
import type { VocabularyRepo } from '../storage/vocabulary-repo';
import { classifySelection } from '../linguistics/classifier';
import { detectLanguage } from '../linguistics/lang-detect';
import { deinflectEn } from '../linguistics/deinflect-en';
import { deinflectJa } from '../linguistics/deinflect-ja';

export interface OrchestratorCallbacks {
  onPartial?: (partial: Partial<LookupResponse>) => void;
  invokeWindowBuiltIn?: (req: BuiltInBridgeRequest) => Promise<BuiltInBridgeResponse>;
}

export interface OrchestratorDeps {
  registry: ProviderRegistry;
  circuitBreaker: CircuitBreakerManager;
  cache: LookupCacheRepo;
  vocabulary: VocabularyRepo;
  getSettings?: () => Promise<UserSettings>;
  getSecrets?: () => Promise<ProviderSecretsMap>;
}

function timeoutMsForProvider(provider: { locality: string; id: string }): number {
  if (provider.locality === 'offline') return 1500;
  if (provider.locality === 'on-device-ai') return 15_000;
  return 6_000;
}

function createLinkedAbortController(parent: AbortSignal, timeoutMs: number): {
  controller: AbortController;
  cleanup: () => void;
  didTimeout: () => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort(parent.reason);
  if (parent.aborted) {
    controller.abort(parent.reason);
  } else {
    parent.addEventListener('abort', onParentAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('Provider timeout'));
  }, timeoutMs);

  return {
    controller,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      parent.removeEventListener('abort', onParentAbort);
    },
  };
}

export class LookupOrchestrator {
  private readonly getSettingsFn: () => Promise<UserSettings>;
  private readonly getSecretsFn: () => Promise<ProviderSecretsMap>;

  constructor(private readonly deps: OrchestratorDeps) {
    this.getSettingsFn = deps.getSettings ?? getUserSettings;
    this.getSecretsFn = deps.getSecrets ?? getAllSecrets;
  }

  async execute(
    req: LookupRequest,
    signal: AbortSignal,
    callbacks: OrchestratorCallbacks = {},
    tabLangHint?: ConcreteLang,
  ): Promise<LookupResponse> {
    const startTime = Date.now();
    await this.deps.circuitBreaker.hydrate();

    const [settings, secretsMap] = await Promise.all([
      this.getSettingsFn(),
      this.getSecretsFn(),
    ]);

    const targetLang = req.targetLangOverride ?? settings.targetLang;

    // 1. Language detection (honoring explicit user override first)
    let sourceLang: ConcreteLang;
    let isAmbiguousKanji = false;

    if (req.sourceLangOverride) {
      sourceLang = req.sourceLangOverride;
      const detected = detectLanguage({
        text: req.text,
        contextSentence: req.contextSentence,
        pageLang: req.pageLang,
        tabLangHint,
        targetLang,
      });
      isAmbiguousKanji = detected.isAmbiguousKanji;
    } else {
      let builtInLang = req.windowCapabilities?.builtInDetectedLang;
      let builtInConf = req.windowCapabilities?.builtInDetectedConfidence;

      // If selection is Kanji-only and we have contextSentence + built-in bridge, query LanguageDetector
      const prelim = detectLanguage({
        text: req.text,
        contextSentence: req.contextSentence,
        pageLang: req.pageLang,
        tabLangHint,
        targetLang,
      });
      if (
        prelim.isAmbiguousKanji &&
        !builtInLang &&
        req.contextSentence &&
        callbacks.invokeWindowBuiltIn
      ) {
        try {
          const detRes = await callbacks.invokeWindowBuiltIn({
            action: 'detect',
            text: req.contextSentence,
            expectedInputLanguages: ['ja', 'zh', 'en'],
          });
          if (detRes.ok && detRes.detections && detRes.detections[0]) {
            builtInLang = detRes.detections[0].detectedLanguage as ConcreteLang;
            builtInConf = detRes.detections[0].confidence;
          }
        } catch {
          // Graceful fallback to deterministic heuristics
        }
      }

      const detected = detectLanguage({
        text: req.text,
        contextSentence: req.contextSentence,
        pageLang: req.pageLang,
        tabLangHint,
        targetLang,
        builtInDetectedLang: builtInLang,
        builtInDetectedConfidence: builtInConf,
      });
      sourceLang = detected.lang;
      isAmbiguousKanji = detected.isAmbiguousKanji;
    }

    // 2. Single-word vs multi-word classification
    // When source and target share the same base language, ONLY dictionary mode is available.
    const classification = classifySelection(req.text, toBaseLang(sourceLang));
    const query = classification.normalizedText || req.text.trim();
    const sameBaseLang = isSameBaseLang(sourceLang, targetLang);
    const desiredMode: LookupMode = sameBaseLang
      ? 'dictionary'
      : req.modeOverride ?? classification.initialMode;

    // 3. Pre-compute morphological candidates for EN / JA
    const candidates: InflectionInfo[] =
      toBaseLang(sourceLang) === 'en'
        ? deinflectEn(query)
        : toBaseLang(sourceLang) === 'ja'
          ? deinflectJa(query)
          : [];

    // 4. Saved Wordbook lookup (<5ms)
    const savedItem = await this.deps.vocabulary.findByTermOrCandidates(
      query,
      candidates.map((c) => c.lemma),
      sourceLang,
    );

    if (signal.aborted) {
      throw new ProviderError('orchestrator', 'ABORTED', 'Lookup aborted');
    }

    // 5. Execute requested mode
    if (desiredMode === 'dictionary') {
      const dictMode: 'bilingual' | 'monolingual' =
        req.monolingualTab || isSameBaseLang(sourceLang, targetLang)
          ? 'monolingual'
          : 'bilingual';

      const effectiveTarget: ConcreteLang =
        dictMode === 'monolingual' ? sourceLang : targetLang;

      const entries = await this.lookupDictionary({
        word: query,
        candidates,
        sourceLang,
        targetLang: effectiveTarget,
        mode: dictMode,
        settings,
        secretsMap,
        signal,
        onEnrichment: (enriched) => {
          callbacks.onPartial?.({ dictionaryEntries: enriched });
        },
      });

      if (entries.length > 0) {
        let monolingualEntries: DictionaryEntry[] | undefined;
        if (dictMode === 'bilingual' && settings.eagerMonolingualTab && !signal.aborted) {
          monolingualEntries = await this.lookupDictionary({
            word: query,
            candidates,
            sourceLang,
            targetLang: sourceLang,
            mode: 'monolingual',
            settings,
            secretsMap,
            signal,
          }).catch(() => []);
        }

        return {
          requestId: req.requestId,
          query,
          mode: 'dictionary',
          sourceLang,
          targetLang,
          isAmbiguousKanji,
          dictionaryEntries: entries,
          monolingualEntries,
          savedItem,
          timingMs: Date.now() - startTime,
        };
      }

      // Auto-fallback to Translation mode if no dictionary entry exists (unless explicit monolingual tab)
      if (!req.monolingualTab && !isSameBaseLang(sourceLang, targetLang)) {
        const translation = await this.executeTranslation({
          text: query,
          sourceLang,
          targetLang,
          contextSentence: req.contextSentence,
          settings,
          secretsMap,
          signal,
          callbacks,
        });

        return {
          requestId: req.requestId,
          query,
          mode: 'translation',
          fallbackFrom: 'dictionary',
          sourceLang,
          targetLang,
          isAmbiguousKanji,
          dictionaryEntries: [],
          translation: translation ?? undefined,
          savedItem,
          error: translation
            ? undefined
            : {
                code: 'NOT_FOUND',
                message: 'No dictionary entry found and translation providers unavailable.',
              },
          timingMs: Date.now() - startTime,
        };
      }

      return {
        requestId: req.requestId,
        query,
        mode: 'dictionary',
        sourceLang,
        targetLang,
        isAmbiguousKanji,
        dictionaryEntries: [],
        savedItem,
        error: { code: 'NOT_FOUND', message: `No dictionary entry found for "${query}".` },
        timingMs: Date.now() - startTime,
      };
    }

    // Translation mode
    const translation = await this.executeTranslation({
      text: req.text.trim(),
      sourceLang,
      targetLang,
      contextSentence: req.contextSentence,
      settings,
      secretsMap,
      signal,
      callbacks,
    });

    return {
      requestId: req.requestId,
      query: req.text.trim(),
      mode: 'translation',
      sourceLang,
      targetLang,
      isAmbiguousKanji,
      dictionaryEntries: [],
      translation: translation ?? undefined,
      savedItem,
      error: translation
        ? undefined
        : { code: 'UNAVAILABLE', message: 'All configured translation providers failed.' },
      timingMs: Date.now() - startTime,
    };
  }

  private async lookupDictionary(params: {
    word: string;
    candidates: InflectionInfo[];
    sourceLang: ConcreteLang;
    targetLang: ConcreteLang;
    mode: 'bilingual' | 'monolingual';
    settings: UserSettings;
    secretsMap: ProviderSecretsMap;
    signal: AbortSignal;
    onEnrichment?: (entries: DictionaryEntry[]) => void;
  }): Promise<DictionaryEntry[]> {
    const chain = this.deps.registry.resolveDictionaryChain(
      params.sourceLang,
      params.targetLang,
      params.mode,
      params.settings,
      params.secretsMap,
    );

    const cacheKey = this.deps.cache.buildKey({
      kind: 'dict',
      mode: params.mode,
      src: params.sourceLang,
      tgt: params.targetLang,
      q: params.sourceLang === 'en' ? params.word.toLowerCase() : params.word,
      chain: chain.map((p) => p.id).join(','),
    });

    // Check cache for non-offline-only hits
    const cached = await this.deps.cache.get<DictionaryEntry[]>(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    for (const provider of chain) {
      if (params.signal.aborted) {
        throw new ProviderError(provider.id, 'ABORTED', 'Lookup aborted');
      }
      if (provider.locality !== 'offline' && !this.deps.circuitBreaker.canExecute(provider.id)) {
        continue;
      }

      const linked = createLinkedAbortController(params.signal, timeoutMsForProvider(provider));
      try {
        const ctx: ProviderContext = {
          config: params.settings.providerConfigs[provider.id] ?? {},
          secrets: params.secretsMap[provider.id] ?? {},
          signal: linked.controller.signal,
        };
        const entries = await provider.lookup(
          {
            word: params.word,
            candidates: params.candidates,
            sourceLang: params.sourceLang,
            targetLang: params.targetLang,
            mode: params.mode,
          },
          ctx,
        );

        if (provider.locality !== 'offline') {
          this.deps.circuitBreaker.recordSuccess(provider.id);
        }

        if (entries.length > 0) {
          // Cache online results; skip caching pure offline hits unless enriched
          if (provider.locality !== 'offline') {
            void this.deps.cache.set(cacheKey, provider.id, entries, DICT_CACHE_TTL_MS);
          }

          // Async non-blocking audio enrichment: EN->ZH served by offline ECDICT gets audio from dictionaryapi.dev
          if (
            provider.id === 'ecdict-offline' &&
            params.onEnrichment &&
            entries[0] &&
            !entries[0].phonetics.some((p) => Boolean(p.audioUrl))
          ) {
            void this.enrichEnglishAudio(entries, params.settings, params.secretsMap, params.signal)
              .then((enriched) => {
                if (enriched && !params.signal.aborted) {
                  params.onEnrichment?.(enriched);
                }
              })
              .catch(() => {});
          }

          return entries;
        }
      } catch (err) {
        if (params.signal.aborted) {
          throw new ProviderError(provider.id, 'ABORTED', 'Lookup aborted');
        }
        const isTransient =
          linked.didTimeout() ||
          (err instanceof ProviderError ? err.transient : true);
        if (provider.locality !== 'offline' && isTransient) {
          this.deps.circuitBreaker.recordTransientFailure(provider.id);
        }
      } finally {
        linked.cleanup();
      }
    }

    return [];
  }

  private async enrichEnglishAudio(
    entries: DictionaryEntry[],
    settings: UserSettings,
    secretsMap: ProviderSecretsMap,
    parentSignal: AbortSignal,
  ): Promise<DictionaryEntry[] | null> {
    const audioProvider = this.deps.registry.getDictionary('dictionaryapi-dev');
    if (!audioProvider || !this.deps.circuitBreaker.canExecute(audioProvider.id)) return null;
    if (settings.disabledProviders.includes(audioProvider.id)) return null;

    const headword = entries[0]?.headword;
    if (!headword) return null;

    const linked = createLinkedAbortController(parentSignal, 4000);
    try {
      const audioEntries = await audioProvider.lookup(
        {
          word: headword,
          sourceLang: 'en',
          targetLang: 'en',
          mode: 'monolingual',
        },
        {
          config: settings.providerConfigs[audioProvider.id] ?? {},
          secrets: secretsMap[audioProvider.id] ?? {},
          signal: linked.controller.signal,
        },
      );
      const audioPhonetics = audioEntries
        .flatMap((e) => e.phonetics)
        .filter((p) => Boolean(p.audioUrl));
      if (audioPhonetics.length === 0) return null;

      const updated = entries.map((entry, idx) => {
        if (idx !== 0) return entry;
        const mergedPhonetics = [...entry.phonetics];
        for (const ap of audioPhonetics) {
          const existing = mergedPhonetics.find(
            (p) => p.system === 'ipa' && (!ap.region || !p.region || p.region === ap.region),
          );
          if (existing && !existing.audioUrl) {
            existing.audioUrl = ap.audioUrl;
            if (!existing.region && ap.region) existing.region = ap.region;
          } else if (!mergedPhonetics.some((p) => p.audioUrl === ap.audioUrl)) {
            mergedPhonetics.push(ap);
          }
        }
        return { ...entry, phonetics: mergedPhonetics };
      });
      return updated;
    } catch {
      return null;
    } finally {
      linked.cleanup();
    }
  }

  private async executeTranslation(params: {
    text: string;
    sourceLang: ConcreteLang;
    targetLang: ConcreteLang;
    contextSentence?: string;
    settings: UserSettings;
    secretsMap: ProviderSecretsMap;
    signal: AbortSignal;
    callbacks: OrchestratorCallbacks;
  }): Promise<TranslationResult | null> {
    const chain: TranslationProvider[] = this.deps.registry.resolveTranslationChain(
      params.sourceLang,
      params.targetLang,
      params.settings,
      params.secretsMap,
    );

    const cacheKey = this.deps.cache.buildKey({
      kind: 'trans',
      src: params.sourceLang,
      tgt: params.targetLang,
      q: params.text,
      chain: chain.map((p) => p.id).join(','),
    });

    const cached = await this.deps.cache.get<TranslationResult>(cacheKey);
    if (cached) {
      return cached;
    }

    let offerDownload: { sourceLanguage: string; targetLanguage: string } | undefined;

    for (const provider of chain) {
      if (params.signal.aborted) {
        throw new ProviderError(provider.id, 'ABORTED', 'Lookup aborted');
      }
      if (!this.deps.circuitBreaker.canExecute(provider.id)) continue;

      const linked = createLinkedAbortController(params.signal, timeoutMsForProvider(provider));
      try {
        const ctx: ProviderContext = {
          config: params.settings.providerConfigs[provider.id] ?? {},
          secrets: params.secretsMap[provider.id] ?? {},
          signal: linked.controller.signal,
          invokeWindowBuiltIn: params.callbacks.invokeWindowBuiltIn,
          onChunk: (partialText) => {
            params.callbacks.onPartial?.({
              translation: {
                sourceText: params.text,
                translatedText: partialText,
                detectedSourceLang: params.sourceLang,
                targetLang: params.targetLang,
                providerId: provider.id,
                providerLabel: provider.name,
                sourceLocality: provider.locality,
                isPartial: true,
                fetchedAt: Date.now(),
              },
            });
          },
        };

        const result = await provider.translate(
          {
            text: params.text,
            sourceLang: params.sourceLang,
            targetLang: params.targetLang,
            contextSentence: params.contextSentence,
          },
          ctx,
        );

        this.deps.circuitBreaker.recordSuccess(provider.id);
        const finalResult: TranslationResult = {
          ...result,
          builtInAiOfferDownload: result.builtInAiOfferDownload ?? offerDownload,
        };
        void this.deps.cache.set(cacheKey, provider.id, finalResult, TRANSLATION_CACHE_TTL_MS);
        return finalResult;
      } catch (err) {
        if (params.signal.aborted) {
          throw new ProviderError(provider.id, 'ABORTED', 'Lookup aborted');
        }
        if (err instanceof ProviderError && err.code === 'DOWNLOAD_REQUIRED') {
          offerDownload = {
            sourceLanguage: mapToBuiltInLangCode(params.sourceLang),
            targetLanguage: mapToBuiltInLangCode(params.targetLang),
          };
          continue;
        }
        const isTransient =
          linked.didTimeout() || (err instanceof ProviderError ? err.transient : true);
        if (isTransient) {
          this.deps.circuitBreaker.recordTransientFailure(provider.id);
        }
      } finally {
        linked.cleanup();
      }
    }

    return null;
  }
}
