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
import { stripHtmlToPlainText, validateHttpsUrl } from '../sanitize';

interface DictApiDevEntry {
  word?: string;
  phonetic?: string;
  phonetics?: Array<{ text?: string; audio?: string }>;
  meanings?: Array<{
    partOfSpeech?: string;
    definitions?: Array<{
      definition?: string;
      example?: string;
      synonyms?: string[];
      antonyms?: string[];
    }>;
    synonyms?: string[];
    antonyms?: string[];
  }>;
}

function inferRegionFromAudio(url?: string): 'us' | 'uk' | undefined {
  if (!url) return undefined;
  const lower = url.toLowerCase();
  if (lower.includes('-us.') || lower.includes('_us')) return 'us';
  if (lower.includes('-uk.') || lower.includes('_uk') || lower.includes('-gb.')) return 'uk';
  return undefined;
}

export class DictionaryApiDevProvider implements DictionaryProvider {
  readonly id = 'dictionaryapi-dev';
  readonly name = 'DictionaryAPI';
  readonly description =
    'Monolingual English definitions, IPA phonetics, US/UK pronunciation audio, and example sentences.';
  readonly kind = 'dictionary' as const;
  readonly locality = 'cloud' as const;
  readonly requiresApiKey = false;
  readonly supportedPairs = ['EN → EN', 'EN Audio'];
  readonly configSchema = [];

  supportsPair(sourceLang: ConcreteLang, targetLang: ConcreteLang): boolean {
    return toBaseLang(sourceLang) === 'en' && toBaseLang(targetLang) === 'en';
  }

  async healthCheck(ctx: ProviderContext): Promise<ProviderHealth> {
    const start = Date.now();
    try {
      const entries = await this.lookup(
        { word: 'hello', sourceLang: 'en', targetLang: 'en', mode: 'monolingual' },
        ctx,
      );
      return { ok: entries.length > 0, status: 'ready', latencyMs: Date.now() - start };
    } catch (err) {
      return { ok: false, status: 'degraded', message: err instanceof Error ? err.message : String(err) };
    }
  }

  async lookup(req: DictionaryRequest, ctx: ProviderContext): Promise<DictionaryEntry[]> {
    const queries: Array<{ term: string; inflection?: InflectionInfo }> = [
      { term: req.word.trim().toLowerCase() },
      ...(req.candidates ?? []).map((c) => ({ term: c.lemma.toLowerCase(), inflection: c })),
    ];

    for (const q of queries) {
      if (!q.term) continue;
      const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(q.term)}`;
      const res = await fetch(url, { signal: ctx.signal });
      if (res.status === 404) continue;
      if (res.status === 429) {
        throw new ProviderError(this.id, 'RATE_LIMITED', 'dictionaryapi.dev rate limited', true);
      }
      if (!res.ok) {
        throw new ProviderError(this.id, 'NETWORK_ERROR', `HTTP ${res.status}`, res.status >= 500);
      }

      const raw = (await res.json()) as DictApiDevEntry[];
      if (!Array.isArray(raw) || raw.length === 0) continue;

      return raw.slice(0, 2).map((item, entryIdx) => {
        const phonetics: Phonetic[] = [];
        const seenAudio = new Set<string>();
        for (const p of item.phonetics ?? []) {
          const text = stripHtmlToPlainText(p.text ?? '');
          const audioUrl = validateHttpsUrl(p.audio);
          if (!text && !audioUrl) continue;
          if (audioUrl && seenAudio.has(audioUrl)) continue;
          if (audioUrl) seenAudio.add(audioUrl);
          phonetics.push({
            system: 'ipa',
            text: text || stripHtmlToPlainText(item.phonetic ?? ''),
            region: inferRegionFromAudio(audioUrl),
            audioUrl,
          });
        }
        if (phonetics.length === 0 && item.phonetic) {
          phonetics.push({ system: 'ipa', text: stripHtmlToPlainText(item.phonetic) });
        }

        const senses: Sense[] = [];
        let sIdx = 0;
        for (const m of item.meanings ?? []) {
          const pos = stripHtmlToPlainText(m.partOfSpeech ?? 'entry');
          const defs = m.definitions ?? [];
          if (defs.length === 0) continue;
          const glosses: string[] = [];
          const examples: Array<{ source: string }> = [];
          const synonyms = new Set<string>(
            (m.synonyms ?? []).map((s) => stripHtmlToPlainText(s)).filter(Boolean),
          );
          const antonyms = new Set<string>(
            (m.antonyms ?? []).map((s) => stripHtmlToPlainText(s)).filter(Boolean),
          );

          for (const d of defs.slice(0, 6)) {
            const cleanDef = stripHtmlToPlainText(d.definition ?? '');
            if (cleanDef) glosses.push(cleanDef);
            const cleanEx = stripHtmlToPlainText(d.example ?? '');
            if (cleanEx && examples.length < 3) examples.push({ source: cleanEx });
            for (const s of d.synonyms ?? []) synonyms.add(stripHtmlToPlainText(s));
            for (const a of d.antonyms ?? []) antonyms.add(stripHtmlToPlainText(a));
          }

          if (glosses.length > 0) {
            senses.push({
              id: `dictapidev-${entryIdx}-${sIdx++}`,
              partOfSpeech: pos,
              glosses,
              examples: examples.length > 0 ? examples : undefined,
              synonyms: synonyms.size > 0 ? Array.from(synonyms).slice(0, 6) : undefined,
              antonyms: antonyms.size > 0 ? Array.from(antonyms).slice(0, 6) : undefined,
            });
          }
        }

        return {
          headword: stripHtmlToPlainText(item.word ?? q.term),
          sourceLang: 'en',
          targetLang: 'en',
          mode: 'monolingual',
          phonetics,
          inflection: q.inflection,
          badges: [],
          senses,
          providerId: this.id,
          providerLabel: this.name,
          sourceLocality: 'cloud',
          attribution: 'dictionaryapi.dev (Wiktionary)',
          fetchedAt: Date.now(),
        };
      });
    }

    return [];
  }
}
