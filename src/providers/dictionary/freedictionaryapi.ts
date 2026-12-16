import {
  toBaseLang,
  type ConcreteLang,
  type DictionaryEntry,
  type InflectionInfo,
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
import { stripHtmlToPlainText } from '../sanitize';

interface FreeDictV1Response {
  word?: string;
  entries?: Array<{
    language?: { code?: string; name?: string };
    partOfSpeech?: string;
    pronunciations?: Array<{ type?: string; text?: string; tags?: string[] }>;
    senses?: Array<{
      definition?: string;
      examples?: string[];
      synonyms?: string[];
      antonyms?: string[];
      tags?: string[];
    }>;
  }>;
}

export class FreeDictionaryApiProvider implements DictionaryProvider {
  readonly id = 'freedictionaryapi';
  readonly name = 'FreeDictionaryAPI.com';
  readonly description =
    'Multilingual Wiktionary-backed JSON dictionary fallback supporting English and Chinese headwords.';
  readonly kind = 'dictionary' as const;
  readonly locality = 'cloud' as const;
  readonly requiresApiKey = false;
  readonly supportedPairs = ['EN → EN', 'ZH → EN'];
  readonly configSchema = [];

  supportsPair(sourceLang: ConcreteLang, targetLang: ConcreteLang): boolean {
    const src = toBaseLang(sourceLang);
    const tgt = toBaseLang(targetLang);
    return (src === 'en' && tgt === 'en') || (src === 'zh' && tgt === 'en');
  }

  async healthCheck(ctx: ProviderContext): Promise<ProviderHealth> {
    const start = Date.now();
    try {
      const entries = await this.lookup(
        { word: 'world', sourceLang: 'en', targetLang: 'en', mode: 'monolingual' },
        ctx,
      );
      return { ok: entries.length > 0, status: 'ready', latencyMs: Date.now() - start };
    } catch (err) {
      return { ok: false, status: 'degraded', message: err instanceof Error ? err.message : String(err) };
    }
  }

  async lookup(req: DictionaryRequest, ctx: ProviderContext): Promise<DictionaryEntry[]> {
    const langCode = toBaseLang(req.sourceLang);
    const queries: Array<{ term: string; inflection?: InflectionInfo }> = [
      { term: req.word.trim() },
      ...(req.candidates ?? []).map((c) => ({ term: c.lemma, inflection: c })),
    ];

    for (const q of queries) {
      if (!q.term) continue;
      const url = `https://freedictionaryapi.com/api/v1/entries/${encodeURIComponent(langCode)}/${encodeURIComponent(q.term)}`;
      const res = await fetch(url, { signal: ctx.signal });
      if (res.status === 404) continue;
      if (res.status === 429) {
        throw new ProviderError(this.id, 'RATE_LIMITED', 'freedictionaryapi rate limited', true);
      }
      if (!res.ok) {
        throw new ProviderError(this.id, 'NETWORK_ERROR', `HTTP ${res.status}`, res.status >= 500);
      }

      const data = (await res.json()) as FreeDictV1Response;
      if (!data.entries || data.entries.length === 0) continue;

      const phonetics: Phonetic[] = [];
      const seenPhon = new Set<string>();
      const senses: Sense[] = [];
      let sIdx = 0;

      for (const entry of data.entries) {
        for (const p of entry.pronunciations ?? []) {
          const text = stripHtmlToPlainText(p.text ?? '');
          if (!text || seenPhon.has(text)) continue;
          seenPhon.add(text);
          const tags = (p.tags ?? []).map((t) => t.toLowerCase());
          phonetics.push({
            system: p.type === 'ipa' ? 'ipa' : langCode === 'zh' ? 'pinyin' : 'ipa',
            text,
            region: tags.includes('us') ? 'us' : tags.includes('uk') ? 'uk' : undefined,
          });
        }

        const glosses: string[] = [];
        const examples: Array<{ source: string }> = [];
        const synonyms: string[] = [];

        for (const s of (entry.senses ?? []).slice(0, 6)) {
          const def = stripHtmlToPlainText(s.definition ?? '');
          if (def) glosses.push(def);
          for (const ex of (s.examples ?? []).slice(0, 2)) {
            const clean = stripHtmlToPlainText(ex);
            if (clean && examples.length < 3) examples.push({ source: clean });
          }
          for (const syn of (s.synonyms ?? []).slice(0, 4)) {
            const clean = stripHtmlToPlainText(syn);
            if (clean) synonyms.push(clean);
          }
        }

        if (glosses.length > 0) {
          senses.push({
            id: `freedict-${sIdx++}`,
            partOfSpeech: stripHtmlToPlainText(entry.partOfSpeech ?? 'entry'),
            glosses,
            examples: examples.length > 0 ? examples : undefined,
            synonyms: synonyms.length > 0 ? Array.from(new Set(synonyms)).slice(0, 6) : undefined,
          });
        }
      }

      if (senses.length === 0) continue;

      return [
        {
          headword: stripHtmlToPlainText(data.word ?? q.term),
          sourceLang: req.sourceLang,
          targetLang: 'en',
          mode: req.sourceLang === 'en' ? 'monolingual' : 'bilingual',
          phonetics,
          inflection: q.inflection,
          badges: [],
          senses,
          providerId: this.id,
          providerLabel: this.name,
          sourceLocality: 'cloud',
          attribution: 'FreeDictionaryAPI.com (Wiktionary, CC BY-SA)',
          fetchedAt: Date.now(),
        },
      ];
    }

    return [];
  }
}
