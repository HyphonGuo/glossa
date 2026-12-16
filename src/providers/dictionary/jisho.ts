import {
  toBaseLang,
  type ConcreteLang,
  type DictionaryEntry,
  type InflectionInfo,
  type Phonetic,
  type ProficiencyBadge,
  type Sense,
} from '../../core/models';
import {
  ProviderError,
  type DictionaryProvider,
  type DictionaryRequest,
  type ProviderContext,
  type ProviderHealth,
} from '../../core/provider-types';
import { stripHtmlToPlainText } from '../sanitize';

interface JishoResponse {
  data?: Array<{
    slug?: string;
    is_common?: boolean;
    jlpt?: string[];
    japanese?: Array<{ word?: string; reading?: string }>;
    senses?: Array<{
      english_definitions?: string[];
      parts_of_speech?: string[];
      tags?: string[];
      info?: string[];
    }>;
  }>;
}

export class JishoProvider implements DictionaryProvider {
  readonly id = 'jisho';
  readonly name = 'Jisho';
  readonly description = 'Fallback Japanese-English dictionary powered by JMdict via Jisho API.';
  readonly kind = 'dictionary' as const;
  readonly locality = 'cloud' as const;
  readonly requiresApiKey = false;
  readonly supportedPairs = ['JA → EN'];
  readonly configSchema = [];

  supportsPair(sourceLang: ConcreteLang, targetLang: ConcreteLang): boolean {
    return toBaseLang(sourceLang) === 'ja' && (toBaseLang(targetLang) === 'en' || toBaseLang(targetLang) === 'zh');
  }

  async healthCheck(ctx: ProviderContext): Promise<ProviderHealth> {
    const start = Date.now();
    try {
      const entries = await this.lookup(
        { word: '日本語', sourceLang: 'ja', targetLang: 'en', mode: 'bilingual' },
        ctx,
      );
      return { ok: entries.length > 0, status: 'ready', latencyMs: Date.now() - start };
    } catch (err) {
      return { ok: false, status: 'degraded', message: err instanceof Error ? err.message : String(err) };
    }
  }

  async lookup(req: DictionaryRequest, ctx: ProviderContext): Promise<DictionaryEntry[]> {
    const queries: Array<{ term: string; inflection?: InflectionInfo }> = [
      { term: req.word.trim() },
      ...(req.candidates ?? []).slice(0, 3).map((c) => ({ term: c.lemma, inflection: c })),
    ];

    for (const q of queries) {
      if (!q.term) continue;
      const url = `https://jisho.org/api/v1/search/words?keyword=${encodeURIComponent(q.term)}`;
      const res = await fetch(url, { signal: ctx.signal });
      if (res.status === 429) {
        throw new ProviderError(this.id, 'RATE_LIMITED', 'Jisho rate limited', true);
      }
      if (!res.ok) {
        throw new ProviderError(this.id, 'NETWORK_ERROR', `Jisho HTTP ${res.status}`, res.status >= 500);
      }

      const json = (await res.json()) as JishoResponse;
      const list = json.data ?? [];
      if (list.length === 0) continue;

      return list.slice(0, 4).map((item, idx) => {
        const primary = item.japanese?.[0];
        const headword = stripHtmlToPlainText(primary?.word || primary?.reading || item.slug || q.term);
        const reading = stripHtmlToPlainText(primary?.reading || '');

        const phonetics: Phonetic[] = reading
          ? [{ system: 'kana', text: reading, region: 'jp' }]
          : [];

        const badges: ProficiencyBadge[] = [];
        if (item.is_common) badges.push({ scale: 'common', label: 'Common' });
        for (const tag of item.jlpt ?? []) {
          const m = tag.match(/n([1-5])/i);
          if (m) {
            const level = Number(m[1]!);
            badges.push({ scale: 'jlpt', label: `JLPT N${level}`, rank: level });
          }
        }

        const senses: Sense[] = (item.senses ?? [])
          .slice(0, 8)
          .map((s, sIdx) => ({
            id: `jisho-${idx}-${sIdx}`,
            partOfSpeech:
              (s.parts_of_speech ?? [])
                .slice(0, 2)
                .map((p) => stripHtmlToPlainText(p))
                .join(' · ') || 'entry',
            glosses: (s.english_definitions ?? [])
              .map((g) => stripHtmlToPlainText(g))
              .filter(Boolean),
            tags: [...(s.tags ?? []), ...(s.info ?? [])]
              .map((t) => stripHtmlToPlainText(t))
              .filter(Boolean),
          }))
          .filter((s) => s.glosses.length > 0);

        return {
          headword,
          reading: reading || undefined,
          sourceLang: 'ja',
          targetLang: 'en',
          mode: 'bilingual',
          phonetics,
          inflection: q.inflection,
          badges,
          senses,
          providerId: this.id,
          providerLabel: this.name,
          sourceLocality: 'cloud',
          attribution: 'Jisho.org (JMdict)',
          fetchedAt: Date.now(),
        };
      });
    }

    return [];
  }
}
