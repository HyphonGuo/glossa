import {
  toBaseLang,
  type BaseLang,
  type ConcreteLang,
  type DictionaryEntry,
  type InflectionInfo,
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

interface WiktionaryDefinitionItem {
  definition?: string;
  examples?: string[];
  parsedExamples?: Array<{ example?: string; translation?: string }>;
}

interface WiktionaryLanguageSection {
  partOfSpeech?: string;
  language?: string;
  definitions?: WiktionaryDefinitionItem[];
}

type WiktionaryRestResponse = Record<string, WiktionaryLanguageSection[]>;

function pickWiktionaryHost(sourceLang: BaseLang, targetLang: BaseLang, mode: 'bilingual' | 'monolingual'): BaseLang {
  if (mode === 'monolingual') return sourceLang;
  return targetLang;
}

/**
 * Pure parser exposed for security unit tests verifying zero raw HTML survives Wiktionary REST payloads.
 */
export function parseWiktionaryRestPayload(
  data: WiktionaryRestResponse,
  headword: string,
  sourceLang: ConcreteLang,
  targetLang: ConcreteLang,
  mode: 'bilingual' | 'monolingual',
  hostLang: BaseLang,
  inflection?: InflectionInfo,
): DictionaryEntry[] {
  const targetSectionKey = toBaseLang(sourceLang);
  const sections = data[targetSectionKey] ?? data.other ?? Object.values(data)[0] ?? [];
  if (!Array.isArray(sections) || sections.length === 0) return [];

  const senses: Sense[] = [];
  let sIdx = 0;

  for (const sec of sections) {
    const pos = stripHtmlToPlainText(sec.partOfSpeech ?? 'entry');
    const glosses: string[] = [];
    const examples: Array<{ source: string; translation?: string }> = [];

    for (const def of (sec.definitions ?? []).slice(0, 6)) {
      const cleanDef = stripHtmlToPlainText(def.definition ?? '');
      if (cleanDef) glosses.push(cleanDef);

      for (const pe of (def.parsedExamples ?? []).slice(0, 2)) {
        const src = stripHtmlToPlainText(pe.example ?? '');
        const tr = stripHtmlToPlainText(pe.translation ?? '');
        if (src && examples.length < 3) {
          examples.push({ source: src, translation: tr || undefined });
        }
      }
      for (const ex of (def.examples ?? []).slice(0, 2)) {
        const src = stripHtmlToPlainText(ex);
        if (src && examples.length < 3) examples.push({ source: src });
      }
    }

    if (glosses.length > 0) {
      senses.push({
        id: `wiktionary-${sIdx++}`,
        partOfSpeech: pos,
        glosses,
        examples: examples.length > 0 ? examples : undefined,
      });
    }
  }

  if (senses.length === 0) return [];

  return [
    {
      headword: stripHtmlToPlainText(headword),
      sourceLang,
      targetLang: mode === 'monolingual' ? sourceLang : targetLang,
      mode,
      phonetics: [],
      inflection,
      badges: [],
      senses,
      providerId: 'wiktionary',
      providerLabel: `${hostLang}.wiktionary.org`,
      sourceLocality: 'cloud',
      attribution: `Wiktionary (${hostLang}.wiktionary.org, CC BY-SA 4.0)`,
      fetchedAt: Date.now(),
    },
  ];
}

export class WiktionaryProvider implements DictionaryProvider {
  readonly id = 'wiktionary';
  readonly name = 'Wiktionary (EN / ZH / JA)';
  readonly description =
    'Multilingual & monolingual Wiktionary REST API fallback with strict plain-text sanitization (zero raw HTML).';
  readonly kind = 'dictionary' as const;
  readonly locality = 'cloud' as const;
  readonly requiresApiKey = false;
  readonly supportedPairs = ['EN → EN', 'ZH → ZH', 'JA → JA', 'Multilingual'];
  readonly configSchema = [];

  supportsPair(_sourceLang: ConcreteLang, _targetLang: ConcreteLang): boolean {
    return true;
  }

  async healthCheck(ctx: ProviderContext): Promise<ProviderHealth> {
    const start = Date.now();
    try {
      const entries = await this.lookup(
        { word: 'language', sourceLang: 'en', targetLang: 'en', mode: 'monolingual' },
        ctx,
      );
      return { ok: entries.length > 0, status: 'ready', latencyMs: Date.now() - start };
    } catch (err) {
      return { ok: false, status: 'degraded', message: err instanceof Error ? err.message : String(err) };
    }
  }

  async lookup(req: DictionaryRequest, ctx: ProviderContext): Promise<DictionaryEntry[]> {
    const srcBase = toBaseLang(req.sourceLang);
    const tgtBase = toBaseLang(req.targetLang);
    const hostLang = pickWiktionaryHost(srcBase, tgtBase, req.mode);

    const queries: Array<{ term: string; inflection?: InflectionInfo }> = [
      { term: req.word.trim() },
      ...(req.candidates ?? []).slice(0, 3).map((c) => ({ term: c.lemma, inflection: c })),
    ];

    for (const q of queries) {
      if (!q.term) continue;
      const url = `https://${hostLang}.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(q.term)}`;
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'Api-User-Agent': 'GlossaBrowserExtension/0.1 (dictionary-extension)',
        },
        signal: ctx.signal,
      });

      if (res.status === 404) continue;
      if (res.status === 429) {
        throw new ProviderError(this.id, 'RATE_LIMITED', 'Wiktionary rate limited', true);
      }
      if (!res.ok) {
        throw new ProviderError(this.id, 'NETWORK_ERROR', `Wiktionary HTTP ${res.status}`, res.status >= 500);
      }

      const data = (await res.json()) as WiktionaryRestResponse;
      const entries = parseWiktionaryRestPayload(
        data,
        q.term,
        req.sourceLang,
        req.targetLang,
        req.mode,
        hostLang,
        q.inflection,
      );
      if (entries.length > 0) return entries;
    }

    return [];
  }
}
