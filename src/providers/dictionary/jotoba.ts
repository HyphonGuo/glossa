import {
  toBaseLang,
  type ConcreteLang,
  type DictionaryEntry,
  type InflectionInfo,
  type KanjiSummary,
  type Phonetic,
  type PitchAccent,
  type PitchAccentPart,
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
import { parseJotobaFurigana } from '../../linguistics/deinflect-ja';
import { stripHtmlToPlainText, validateHttpsUrl } from '../sanitize';

interface JotobaPitchPart {
  part: string;
  high: boolean;
}

interface JotobaWord {
  reading?: {
    kana?: string;
    kanji?: string;
    furigana?: string;
  };
  common?: boolean;
  senses?: Array<{
    glosses?: string[];
    pos?: unknown[];
    language?: string;
    information?: string;
  }>;
  audio?: string;
  pitch?: JotobaPitchPart[];
}

interface JotobaKanji {
  literal?: string;
  meanings?: string[];
  grade?: number;
  stroke_count?: number;
  jlpt?: number;
  onyomi?: string[];
  kunyomi?: string[];
}

interface JotobaResponse {
  words?: JotobaWord[];
  kanji?: JotobaKanji[];
}

function formatJotobaPos(posList?: unknown[]): string {
  if (!Array.isArray(posList) || posList.length === 0) return 'entry';
  const labels: string[] = [];
  for (const item of posList.slice(0, 2)) {
    if (typeof item === 'string') {
      labels.push(stripHtmlToPlainText(item));
    } else if (item && typeof item === 'object') {
      const keys = Object.keys(item as Record<string, unknown>);
      if (keys[0]) labels.push(stripHtmlToPlainText(keys[0]));
    }
  }
  return labels.join(' · ') || 'entry';
}

function convertJotobaPitch(rawPitch?: JotobaPitchPart[]): PitchAccent[] | undefined {
  if (!Array.isArray(rawPitch) || rawPitch.length === 0) return undefined;
  const parts: PitchAccentPart[] = [];
  for (let i = 0; i < rawPitch.length; i++) {
    const seg = rawPitch[i]!;
    const chars = Array.from(stripHtmlToPlainText(seg.part));
    const nextSeg = rawPitch[i + 1];
    for (let j = 0; j < chars.length; j++) {
      const isLastOfSeg = j === chars.length - 1;
      const dropAfter = Boolean(isLastOfSeg && seg.high && nextSeg && !nextSeg.high);
      parts.push({ mora: chars[j]!, high: Boolean(seg.high), dropAfter });
    }
  }
  if (parts.length === 0) return undefined;
  const dropIdx = parts.findIndex((p) => p.dropAfter);
  const pattern = dropIdx >= 0 ? dropIdx + 1 : parts[0]?.high ? 1 : 0;
  return [{ pattern, parts }];
}

export class JotobaProvider implements DictionaryProvider {
  readonly id = 'jotoba';
  readonly name = 'Jotoba';
  readonly description =
    'Rich Japanese dictionary with Furigana, inline pitch accent graphs, audio pronunciation, JLPT tags, and kanji breakdown.';
  readonly kind = 'dictionary' as const;
  readonly locality = 'cloud' as const;
  readonly requiresApiKey = false;
  readonly supportedPairs = ['JA → EN', 'EN → JA'];
  readonly configSchema = [];

  supportsPair(sourceLang: ConcreteLang, targetLang: ConcreteLang): boolean {
    const src = toBaseLang(sourceLang);
    const tgt = toBaseLang(targetLang);
    return (src === 'ja' && tgt === 'en') || (src === 'en' && tgt === 'ja');
  }

  async healthCheck(ctx: ProviderContext): Promise<ProviderHealth> {
    const start = Date.now();
    try {
      const entries = await this.lookup(
        { word: '食べる', sourceLang: 'ja', targetLang: 'en', mode: 'bilingual' },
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
      ...(req.candidates ?? []).slice(0, 4).map((c) => ({ term: c.lemma, inflection: c })),
    ];

    for (const q of queries) {
      if (!q.term) continue;
      const res = await fetch('https://jotoba.de/api/search/words', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q.term,
          language: 'English',
          no_english: false,
        }),
        signal: ctx.signal,
      });

      if (res.status === 429) {
        throw new ProviderError(this.id, 'RATE_LIMITED', 'Jotoba rate limited', true);
      }
      if (!res.ok) {
        throw new ProviderError(this.id, 'NETWORK_ERROR', `Jotoba HTTP ${res.status}`, res.status >= 500);
      }

      const data = (await res.json()) as JotobaResponse;
      const words = data.words ?? [];
      if (words.length === 0) continue;

      const kanjiList: KanjiSummary[] = (data.kanji ?? []).slice(0, 4).map((k) => ({
        literal: stripHtmlToPlainText(k.literal ?? ''),
        meanings: (k.meanings ?? []).map((m) => stripHtmlToPlainText(m)).filter(Boolean),
        jlpt: k.jlpt,
        grade: k.grade,
        strokeCount: k.stroke_count,
        onyomi: (k.onyomi ?? []).map((o) => stripHtmlToPlainText(o)).filter(Boolean),
        kunyomi: (k.kunyomi ?? []).map((u) => stripHtmlToPlainText(u)).filter(Boolean),
      }));

      return words.slice(0, 4).map((w, wIdx) => {
        const kana = stripHtmlToPlainText(w.reading?.kana ?? '');
        const kanji = stripHtmlToPlainText(w.reading?.kanji ?? '');
        const headword = kanji || kana || q.term;
        const furigana = w.reading?.furigana
          ? parseJotobaFurigana(stripHtmlToPlainText(w.reading.furigana))
          : undefined;
        const audioUrl = validateHttpsUrl(w.audio, 'https://jotoba.de', ['jotoba.de']);
        const pitchAccents = convertJotobaPitch(w.pitch);

        const phonetics: Phonetic[] = [];
        if (kana || audioUrl || pitchAccents) {
          phonetics.push({
            system: 'kana',
            text: kana || headword,
            region: 'jp',
            audioUrl,
            pitchAccents,
          });
        }

        const badges: ProficiencyBadge[] = [];
        if (w.common) badges.push({ scale: 'common', label: 'Common' });
        const jlptLevels = kanjiList
          .map((k) => k.jlpt)
          .filter((n): n is number => typeof n === 'number' && n >= 1 && n <= 5);
        if (wIdx === 0 && jlptLevels.length > 0) {
          const hardest = Math.min(...jlptLevels);
          badges.push({ scale: 'jlpt', label: `JLPT N${hardest}`, rank: hardest });
        }

        const senses: Sense[] = (w.senses ?? [])
          .slice(0, 8)
          .map((s, sIdx) => ({
            id: `jotoba-${wIdx}-${sIdx}`,
            partOfSpeech: formatJotobaPos(s.pos),
            glosses: (s.glosses ?? []).map((g) => stripHtmlToPlainText(g)).filter(Boolean),
            tags: s.information ? [stripHtmlToPlainText(s.information)] : undefined,
          }))
          .filter((s) => s.glosses.length > 0);

        return {
          headword,
          reading: kana || undefined,
          furigana,
          sourceLang: 'ja',
          targetLang: req.targetLang === 'ja' ? 'ja' : 'en',
          mode: req.mode,
          phonetics,
          inflection: q.inflection,
          badges,
          senses,
          kanji: wIdx === 0 && kanjiList.length > 0 ? kanjiList : undefined,
          providerId: this.id,
          providerLabel: this.name,
          sourceLocality: 'cloud',
          attribution: 'Jotoba (JMdict / KANJIDIC2)',
          fetchedAt: Date.now(),
        };
      });
    }

    return [];
  }
}
