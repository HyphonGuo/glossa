import type { ConcreteLang, TranslationResult } from '../../core/models';
import {
  ProviderError,
  type ConfigFieldSchema,
  type ProviderContext,
  type ProviderHealth,
  type TranslationProvider,
  type TranslationRequest,
} from '../../core/provider-types';

function toMyMemoryCode(lang: ConcreteLang): string {
  if (lang === 'zh-Hans') return 'zh-CN';
  if (lang === 'zh-Hant') return 'zh-TW';
  return lang;
}

export class MyMemoryTranslationProvider implements TranslationProvider {
  readonly id = 'mymemory';
  readonly name = 'MyMemory';
  readonly description =
    'Zero-config free translation fallback (5,000 chars/day anonymous, or 50,000 chars/day with an email address).';
  readonly kind = 'translation' as const;
  readonly locality = 'cloud' as const;
  readonly requiresApiKey = false;
  readonly supportsStreaming = false;
  readonly supportedPairs = ['EN ↔ ZH', 'EN ↔ JA', 'ZH ↔ JA'];
  readonly configSchema: ConfigFieldSchema[] = [
    {
      key: 'email',
      label: 'Contact Email (Optional)',
      type: 'string',
      placeholder: 'you@example.com',
      helpText: 'Optional email passed to MyMemory `de` parameter to raise free daily quota to 50,000 chars.',
    },
  ];

  supportsPair(sourceLang: ConcreteLang, targetLang: ConcreteLang): boolean {
    return sourceLang !== targetLang;
  }

  async healthCheck(ctx: ProviderContext): Promise<ProviderHealth> {
    const start = Date.now();
    try {
      const res = await this.translate(
        { text: 'hello', sourceLang: 'en', targetLang: 'zh-Hans' },
        ctx,
      );
      return {
        ok: Boolean(res.translatedText),
        status: 'ready',
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'degraded',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async translate(req: TranslationRequest, ctx: ProviderContext): Promise<TranslationResult> {
    const srcConcrete: ConcreteLang = req.sourceLang === 'auto' ? 'en' : req.sourceLang;
    const params = new URLSearchParams({
      q: req.text,
      langpair: `${toMyMemoryCode(srcConcrete)}|${toMyMemoryCode(req.targetLang)}`,
    });
    const email = typeof ctx.config.email === 'string' ? ctx.config.email.trim() : '';
    if (email) params.set('de', email);

    const url = `https://api.mymemory.translated.net/get?${params.toString()}`;
    const res = await fetch(url, { signal: ctx.signal });
    if (res.status === 429) {
      throw new ProviderError(this.id, 'RATE_LIMITED', 'MyMemory quota exceeded', true);
    }
    if (!res.ok) {
      throw new ProviderError(this.id, 'NETWORK_ERROR', `MyMemory HTTP ${res.status}`, res.status >= 500);
    }

    const data = (await res.json()) as {
      responseStatus?: number;
      responseData?: { translatedText?: string };
      matches?: Array<{ translation?: string; quality?: number }>;
    };

    const translated = (data.responseData?.translatedText ?? '').trim();
    if (!translated || translated.toUpperCase().includes('MYMEMORY WARNING')) {
      throw new ProviderError(this.id, 'RATE_LIMITED', translated || 'Empty MyMemory translation', true);
    }

    const alternatives = (data.matches ?? [])
      .map((m) => (m.translation ?? '').trim())
      .filter((t) => t && t !== translated)
      .slice(0, 2);

    return {
      sourceText: req.text,
      translatedText: translated,
      detectedSourceLang: srcConcrete,
      targetLang: req.targetLang,
      providerId: this.id,
      providerLabel: this.name,
      sourceLocality: 'cloud',
      alternatives: alternatives.length > 0 ? alternatives : undefined,
      fetchedAt: Date.now(),
    };
  }
}
