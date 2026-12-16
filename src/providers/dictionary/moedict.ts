import {
  toBaseLang,
  type ConcreteLang,
  type DictionaryEntry,
  type Phonetic,
  type Sense,
} from '../../core/models';
import {
  ProviderError,
  type DictionaryProvider,
  type DictionaryRequest,
  type ProviderContext,
  type ProviderHealth,
} from '../../core/provider-types';
import {
  formatToneMarkedPinyin,
  parsePinyin,
  toSimplifiedChinese,
  toTraditionalChinese,
} from '../../linguistics/zh-normalizer';
import { stripHtmlToPlainText } from '../sanitize';

interface MoedictDefinition {
  def?: string;
  type?: string;
  example?: string[];
  quote?: string[];
  synonyms?: string;
  antonyms?: string;
}

interface MoedictHeteronym {
  bopomofo?: string;
  pinyin?: string;
  definitions?: MoedictDefinition[];
}

interface MoedictResponse {
  title?: string;
  t?: string;
  heteronyms?: MoedictHeteronym[];
  h?: Array<{
    b?: string;
    p?: string;
    d?: Array<{
      f?: string;
      type?: string;
      e?: string[];
      q?: string[];
      s?: string;
      a?: string;
    }>;
  }>;
}

/**
 * Strips Moedict cross-reference markers (`~`, backticks) and any HTML safely into plain text.
 */
export function cleanMoedictText(raw: string | undefined, targetLang: ConcreteLang): string {
  if (!raw) return '';
  const stripped = stripHtmlToPlainText(raw)
    .replace(/[`~]/g, '')
    .replace(/陸⃝/g, '[陆] ')
    .replace(/臺⃝/g, '[台] ')
    .replace(/\s+/g, ' ')
    .trim();
  return targetLang === 'zh-Hans' ? toSimplifiedChinese(stripped) : stripped;
}

export class MoedictProvider implements DictionaryProvider {
  readonly id = 'moedict';
  readonly name = 'Moedict (萌典)';
  readonly description =
    'Monolingual Chinese explanations powered by Cross-Strait Dictionary (兩岸詞典) & Revised Mandarin Dictionary with automatic S↔T normalization.';
  readonly kind = 'dictionary' as const;
  readonly locality = 'cloud' as const;
  readonly requiresApiKey = false;
  readonly supportedPairs = ['ZH → ZH'];
  readonly configSchema = [];

  supportsPair(sourceLang: ConcreteLang, targetLang: ConcreteLang): boolean {
    return toBaseLang(sourceLang) === 'zh' && toBaseLang(targetLang) === 'zh';
  }

  async healthCheck(ctx: ProviderContext): Promise<ProviderHealth> {
    const start = Date.now();
    try {
      const entries = await this.lookup(
        { word: '学习', sourceLang: 'zh-Hans', targetLang: 'zh-Hans', mode: 'monolingual' },
        ctx,
      );
      return { ok: entries.length > 0, status: 'ready', latencyMs: Date.now() - start };
    } catch (err) {
      return { ok: false, status: 'degraded', message: err instanceof Error ? err.message : String(err) };
    }
  }

  async lookup(req: DictionaryRequest, ctx: ProviderContext): Promise<DictionaryEntry[]> {
    const query = req.word.trim();
    if (!query) return [];
    const tradQuery = toTraditionalChinese(query);

    // 1. Prefer Cross-Strait Dictionary (兩岸詞典) — includes Mainland + Taiwan usage
    // 2. Fallback to Revised Mandarin Dictionary (/uni/)
    const endpoints: Array<{ url: string; label: string }> = [
      {
        url: `https://www.moedict.tw/c/${encodeURIComponent(tradQuery)}.json`,
        label: '萌典 · 兩岸詞典',
      },
      {
        url: `https://www.moedict.tw/uni/${encodeURIComponent(tradQuery)}`,
        label: '萌典 · 重編國語辭典',
      },
    ];

    for (const ep of endpoints) {
      const res = await fetch(ep.url, { signal: ctx.signal });
      if (res.status === 404) continue;
      if (res.status === 429) {
        throw new ProviderError(this.id, 'RATE_LIMITED', 'Moedict rate limited', true);
      }
      if (!res.ok) {
        if (res.status >= 500) {
          throw new ProviderError(this.id, 'NETWORK_ERROR', `Moedict HTTP ${res.status}`, true);
        }
        continue;
      }

      const data = (await res.json()) as MoedictResponse;
      const entry = this.normalizeResponse(data, req.sourceLang, req.targetLang, ep.label);
      if (entry && entry.senses.length > 0) {
        return [entry];
      }
    }

    return [];
  }

  private normalizeResponse(
    data: MoedictResponse,
    sourceLang: ConcreteLang,
    targetLang: ConcreteLang,
    label: string,
  ): DictionaryEntry | null {
    const rawTitle = cleanMoedictText(data.title ?? data.t, 'zh-Hant');
    if (!rawTitle) return null;

    const headword = targetLang === 'zh-Hans' ? toSimplifiedChinese(rawTitle) : rawTitle;
    const variants = rawTitle !== headword ? [rawTitle] : undefined;

    // Normalize both /uni/ (`heteronyms`) and /c/ (`h`) shapes
    const heteronyms: MoedictHeteronym[] =
      data.heteronyms ??
      (data.h ?? []).map((h) => ({
        bopomofo: h.b,
        pinyin: h.p,
        definitions: (h.d ?? []).map((d) => ({
          def: d.f,
          type: d.type,
          example: d.e,
          quote: d.q,
          synonyms: d.s,
          antonyms: d.a,
        })),
      }));

    const phonetics: Phonetic[] = [];
    const senses: Sense[] = [];
    let sIdx = 0;

    for (const h of heteronyms) {
      if (h.pinyin) {
        const cleanPinyin = stripHtmlToPlainText(h.pinyin).replace(/[`~]/g, '').trim();
        // Extract first reading if Cross-Strait lists multiple separated by spaces/parens
        const primaryPinyin = cleanPinyin.split(/\s*\(/)[0]?.trim() || cleanPinyin;
        const syllables = parsePinyin(primaryPinyin);
        phonetics.push({
          system: 'pinyin',
          text: formatToneMarkedPinyin(syllables) || primaryPinyin,
          region: 'cn',
          pinyinSyllables: syllables,
        });
      }
      if (h.bopomofo) {
        const cleanZhuyin = stripHtmlToPlainText(h.bopomofo).replace(/[`~]/g, '').trim();
        if (cleanZhuyin) {
          phonetics.push({
            system: 'zhuyin',
            text: cleanZhuyin,
            region: 'tw',
          });
        }
      }

      for (const d of (h.definitions ?? []).slice(0, 10)) {
        const def = cleanMoedictText(d.def, targetLang);
        if (!def) continue;
        const pos = cleanMoedictText(d.type, targetLang) || '释义';
        const examples = [...(d.example ?? []), ...(d.quote ?? [])]
          .slice(0, 2)
          .map((ex) => ({ source: cleanMoedictText(ex, targetLang) }))
          .filter((e) => e.source.length > 0);
        const synonyms = d.synonyms
          ? cleanMoedictText(d.synonyms, targetLang)
              .split(/[、,，\s]+/)
              .filter(Boolean)
          : undefined;
        const antonyms = d.antonyms
          ? cleanMoedictText(d.antonyms, targetLang)
              .split(/[、,，\s]+/)
              .filter(Boolean)
          : undefined;

        senses.push({
          id: `moedict-${sIdx++}`,
          partOfSpeech: pos,
          glosses: [def],
          examples: examples.length > 0 ? examples : undefined,
          synonyms: synonyms && synonyms.length > 0 ? synonyms : undefined,
          antonyms: antonyms && antonyms.length > 0 ? antonyms : undefined,
        });
      }
    }

    if (senses.length === 0) return null;

    return {
      headword,
      reading: phonetics.find((p) => p.system === 'pinyin')?.text,
      variants,
      sourceLang,
      targetLang,
      mode: 'monolingual',
      phonetics,
      badges: [],
      senses,
      providerId: this.id,
      providerLabel: label,
      sourceLocality: 'cloud',
      attribution: '萌典 (g0v Moedict / MOE Taiwan)',
      fetchedAt: Date.now(),
    };
  }
}
