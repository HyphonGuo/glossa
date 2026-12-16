import { mapToBuiltInLangCode, type ConcreteLang, type TranslationResult } from '../../core/models';
import {
  ProviderError,
  type BuiltInBridgeRequest,
  type BuiltInBridgeResponse,
  type ProviderContext,
  type ProviderHealth,
  type TranslationProvider,
  type TranslationRequest,
} from '../../core/provider-types';

/**
 * Ambient types for Chrome 138+ / Edge 148+ Built-in AI Translator & LanguageDetector APIs.
 */
interface BuiltInTranslatorInstance {
  inputQuota?: number;
  measureInputUsage?(text: string): Promise<number>;
  translate(text: string, opts?: { signal?: AbortSignal }): Promise<string>;
  translateStreaming?(text: string, opts?: { signal?: AbortSignal }): AsyncIterable<string>;
  destroy?(): void;
}

interface BuiltInTranslatorStatic {
  availability(opts: { sourceLanguage: string; targetLanguage: string }): Promise<
    'available' | 'downloadable' | 'downloading' | 'unavailable'
  >;
  create(opts: {
    sourceLanguage: string;
    targetLanguage: string;
    signal?: AbortSignal;
    monitor?: (monitor: EventTarget) => void;
  }): Promise<BuiltInTranslatorInstance>;
}

interface BuiltInDetectorInstance {
  detect(text: string, opts?: { signal?: AbortSignal }): Promise<
    Array<{ detectedLanguage: string; confidence: number }>
  >;
}

interface BuiltInDetectorStatic {
  availability(opts?: { expectedInputLanguages?: string[] }): Promise<
    'available' | 'downloadable' | 'downloading' | 'unavailable'
  >;
  create(opts?: {
    expectedInputLanguages?: string[];
    signal?: AbortSignal;
    monitor?: (monitor: EventTarget) => void;
  }): Promise<BuiltInDetectorInstance>;
}

type GlobalWithBuiltInAI = typeof globalThis & {
  Translator?: BuiltInTranslatorStatic;
  LanguageDetector?: BuiltInDetectorStatic;
};

const translatorSessionCache = new Map<string, BuiltInTranslatorInstance>();
let detectorSessionCache: BuiltInDetectorInstance | null = null;

export function hasWindowBuiltInTranslator(): boolean {
  const g = globalThis as GlobalWithBuiltInAI;
  return typeof g.Translator !== 'undefined' && typeof g.Translator.availability === 'function';
}

export function hasWindowBuiltInDetector(): boolean {
  const g = globalThis as GlobalWithBuiltInAI;
  return (
    typeof g.LanguageDetector !== 'undefined' &&
    typeof g.LanguageDetector.availability === 'function'
  );
}

/**
 * Executes Built-in AI operations inside a Window context (Content Script, Popup, Dashboard, or Offscreen Document).
 * Never calls `create()` silently if a model is 'downloadable' without user activation.
 */
export async function runBuiltInAiInWindow(
  req: BuiltInBridgeRequest,
): Promise<BuiltInBridgeResponse> {
  const g = globalThis as GlobalWithBuiltInAI;

  if (req.action === 'detect') {
    if (!hasWindowBuiltInDetector()) {
      return { ok: false, availability: 'unavailable', errorCode: 'UNAVAILABLE' };
    }
    try {
      const opts = { expectedInputLanguages: req.expectedInputLanguages ?? ['en', 'zh', 'ja'] };
      const avail = await g.LanguageDetector!.availability(opts);
      if (avail !== 'available') {
        return { ok: false, availability: avail, errorCode: avail === 'unavailable' ? 'UNAVAILABLE' : 'DOWNLOAD_REQUIRED' };
      }
      if (!detectorSessionCache) {
        detectorSessionCache = await g.LanguageDetector!.create(opts);
      }
      const detections = await detectorSessionCache.detect(req.text ?? '');
      return { ok: true, availability: 'available', detections };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'UNAVAILABLE',
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (!hasWindowBuiltInTranslator()) {
    return { ok: false, availability: 'unavailable', errorCode: 'UNAVAILABLE' };
  }

  const sourceLanguage = req.sourceLanguage ?? 'en';
  const targetLanguage = req.targetLanguage ?? 'zh';

  try {
    const avail = await g.Translator!.availability({ sourceLanguage, targetLanguage });
    if (req.action === 'availability') {
      return { ok: avail === 'available', availability: avail };
    }

    if (avail === 'unavailable') {
      return { ok: false, availability: 'unavailable', errorCode: 'UNAVAILABLE' };
    }
    if (avail === 'downloadable' || avail === 'downloading') {
      return { ok: false, availability: avail, errorCode: 'DOWNLOAD_REQUIRED' };
    }

    const cacheKey = `${sourceLanguage}->${targetLanguage}`;
    let translator = translatorSessionCache.get(cacheKey);
    if (!translator) {
      translator = await g.Translator!.create({ sourceLanguage, targetLanguage });
      translatorSessionCache.set(cacheKey, translator);
    }

    const text = req.text ?? '';
    const translatedText = await translateWithQuotaGuard(translator, text);
    return { ok: true, availability: 'available', translatedText };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'UNAVAILABLE',
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  }
}

async function translateWithQuotaGuard(
  translator: BuiltInTranslatorInstance,
  text: string,
): Promise<string> {
  if (
    typeof translator.measureInputUsage === 'function' &&
    typeof translator.inputQuota === 'number' &&
    translator.inputQuota > 0
  ) {
    const usage = await translator.measureInputUsage(text);
    if (usage > translator.inputQuota) {
      // Split by sentences/paragraphs and translate sequentially
      const chunks = text.split(/(?<=[.!?。！？\n])\s*/).filter(Boolean);
      const out: string[] = [];
      for (const chunk of chunks) {
        out.push(await translator.translate(chunk));
      }
      return out.join(' ');
    }
  }
  return translator.translate(text);
}

/**
 * MUST be invoked directly inside a user-gesture event handler (click/keydown) in a Window context
 * (Popup, Dashboard, or HTTPS Content Script) to download the on-device translation model pack.
 */
export async function downloadBuiltInTranslatorWithGesture(
  sourceLanguage: string,
  targetLanguage: string,
  onProgress?: (percent: number) => void,
): Promise<{ ok: boolean; error?: string }> {
  const g = globalThis as GlobalWithBuiltInAI;
  if (!hasWindowBuiltInTranslator()) {
    return { ok: false, error: 'Built-in Translator API is not supported in this browser.' };
  }
  try {
    const translator = await g.Translator!.create({
      sourceLanguage,
      targetLanguage,
      monitor(m) {
        m.addEventListener('downloadprogress', (evt) => {
          const loaded = (evt as Event & { loaded?: number }).loaded ?? 0;
          onProgress?.(Math.round(loaded * 100));
        });
      },
    });
    translatorSessionCache.set(`${sourceLanguage}->${targetLanguage}`, translator);
    onProgress?.(100);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export class BuiltInAiTranslationProvider implements TranslationProvider {
  readonly id = 'builtin-ai';
  readonly name = 'Browser Translator';
  readonly description =
    'Free on-device translation powered by Chrome (138+) / Edge (148+) Built-in Translator API. Keeps text strictly private on your machine.';
  readonly kind = 'translation' as const;
  readonly locality = 'on-device-ai' as const;
  readonly requiresApiKey = false;
  readonly supportsStreaming = false;
  readonly supportedPairs = ['EN ↔ ZH', 'EN ↔ JA', 'ZH ↔ JA'];
  readonly configSchema = [];

  supportsPair(sourceLang: ConcreteLang, targetLang: ConcreteLang): boolean {
    return sourceLang !== targetLang;
  }

  async healthCheck(ctx: ProviderContext): Promise<ProviderHealth> {
    if (!ctx.invokeWindowBuiltIn) {
      return {
        ok: false,
        status: 'unavailable',
        message: 'Requires browser window context (Chrome 138+ / Edge 148+)',
      };
    }
    const res = await ctx.invokeWindowBuiltIn({
      action: 'availability',
      sourceLanguage: 'en',
      targetLanguage: 'zh',
    });
    if (res.availability === 'available') {
      return { ok: true, status: 'ready', message: 'On-device model ready' };
    }
    if (res.availability === 'downloadable' || res.availability === 'downloading') {
      return {
        ok: false,
        status: res.availability,
        message: 'On-device model available — click Download in Popup or Settings',
      };
    }
    return { ok: false, status: 'unavailable', message: 'Built-in Translator unavailable on this device' };
  }

  async translate(req: TranslationRequest, ctx: ProviderContext): Promise<TranslationResult> {
    if (!ctx.invokeWindowBuiltIn) {
      throw new ProviderError(this.id, 'UNAVAILABLE', 'Window Built-in AI bridge unavailable', false);
    }

    const srcConcrete: ConcreteLang = req.sourceLang === 'auto' ? 'en' : req.sourceLang;
    const sourceLanguage = mapToBuiltInLangCode(srcConcrete);
    const targetLanguage = mapToBuiltInLangCode(req.targetLang);

    const res = await ctx.invokeWindowBuiltIn({
      action: 'translate',
      sourceLanguage,
      targetLanguage,
      text: req.text,
    });

    if (!res.ok || !res.translatedText) {
      if (res.errorCode === 'DOWNLOAD_REQUIRED') {
        throw new ProviderError(
          this.id,
          'DOWNLOAD_REQUIRED',
          'Built-in translation model needs user-gesture download',
          false,
        );
      }
      throw new ProviderError(
        this.id,
        'UNAVAILABLE',
        res.errorMessage ?? 'Built-in Translator unavailable',
        false,
      );
    }

    return {
      sourceText: req.text,
      translatedText: res.translatedText,
      detectedSourceLang: srcConcrete,
      targetLang: req.targetLang,
      providerId: this.id,
      providerLabel: this.name,
      sourceLocality: 'on-device-ai',
      fetchedAt: Date.now(),
    };
  }
}
