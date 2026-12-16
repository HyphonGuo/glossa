import {
  toBaseLang,
  type ConcreteLang,
  type DictionaryEntry,
  type InflectionInfo,
  type Phonetic,
  type PitchAccent,
  type PitchAccentPart,
  type ProficiencyBadge,
} from '../../core/models';
import type {
  DictionaryProvider,
  DictionaryRequest,
  ProviderContext,
  ProviderHealth,
} from '../../core/provider-types';
import { katakanaToHiragana } from '../../linguistics/deinflect-ja';
import { getDb, type GlossaDB, type YomitanMetaRecord } from '../../storage/db';

/**
 * Splits a Japanese reading into morae (small ゃゅょぁぃぅぇぉ attach to preceding kana).
 */
export function splitIntoMorae(reading: string): string[] {
  const morae: string[] = [];
  const smallKana = new Set(['ゃ', 'ゅ', 'ょ', 'ぁ', 'ぃ', 'ぅ', 'ぇ', 'ぉ', 'ャ', 'ュ', 'ョ', 'ァ', 'ィ', 'ゥ', 'ェ', 'ォ']);
  for (const ch of reading) {
    if (smallKana.has(ch) && morae.length > 0) {
      morae[morae.length - 1] += ch;
    } else {
      morae.push(ch);
    }
  }
  return morae;
}

/**
 * Converts a Yomitan downstep position (`0` = Heiban, `1` = Atamadaka, `n` = Nakadaka/Odaka)
 * into structured `PitchAccentPart[]` for SVG rendering.
 */
export function buildPitchAccentFromPosition(reading: string, position: number): PitchAccent {
  const morae = splitIntoMorae(reading);
  const parts: PitchAccentPart[] = morae.map((mora, i) => {
    const idx1 = i + 1;
    let high: boolean;
    if (position === 0) {
      high = idx1 > 1;
    } else if (position === 1) {
      high = idx1 === 1;
    } else {
      high = idx1 >= 2 && idx1 <= position;
    }
    return {
      mora,
      high,
      dropAfter: position > 0 && idx1 === position,
    };
  });
  return { pattern: position, parts };
}

function extractPitchAccents(reading: string, metas: YomitanMetaRecord[]): PitchAccent[] {
  const accents: PitchAccent[] = [];
  for (const m of metas) {
    if (m.mode !== 'pitch' || !m.data || typeof m.data !== 'object') continue;
    const obj = m.data as { reading?: string; pitches?: Array<{ position?: number }> };
    if (obj.reading && obj.reading !== reading) continue;
    for (const p of obj.pitches ?? []) {
      if (typeof p.position === 'number') {
        accents.push(buildPitchAccentFromPosition(reading, p.position));
      }
    }
  }
  return accents;
}

function extractFreqBadges(metas: YomitanMetaRecord[]): ProficiencyBadge[] {
  const badges: ProficiencyBadge[] = [];
  for (const m of metas) {
    if (m.mode !== 'freq') continue;
    let label = '';
    let rank: number | undefined;
    if (typeof m.data === 'number') {
      rank = m.data;
      label = `Freq #${m.data}`;
    } else if (typeof m.data === 'string') {
      label = `Freq ${m.data}`;
    } else if (m.data && typeof m.data === 'object') {
      const obj = m.data as { displayValue?: string; value?: number; frequency?: { displayValue?: string; value?: number } | number };
      const inner = obj.frequency;
      if (typeof inner === 'number') {
        rank = inner;
        label = `Freq #${inner}`;
      } else if (inner && typeof inner === 'object') {
        rank = inner.value;
        label = `Freq ${inner.displayValue ?? inner.value ?? ''}`.trim();
      } else if (obj.displayValue || obj.value !== undefined) {
        rank = obj.value;
        label = `Freq ${obj.displayValue ?? obj.value}`;
      }
    }
    if (label) badges.push({ scale: 'freq', label, rank });
  }
  return badges;
}

export class YomitanOfflineProvider implements DictionaryProvider {
  readonly id = 'yomitan-offline';
  readonly name = 'Yomitan Dictionary Packs';
  readonly description =
    'Queries user-imported Yomitan/Yomichan .zip dictionaries, pitch accent banks, and frequency packs stored locally in IndexedDB.';
  readonly kind = 'dictionary' as const;
  readonly locality = 'offline' as const;
  readonly requiresApiKey = false;
  readonly supportedPairs = ['Imported .zip packs (JA / ZH / EN)'];
  readonly configSchema = [];

  constructor(private readonly dbProvider: () => GlossaDB = getDb) {}

  supportsPair(_sourceLang: ConcreteLang, _targetLang: ConcreteLang): boolean {
    return true;
  }

  async healthCheck(): Promise<ProviderHealth> {
    const packs = await this.dbProvider().yomitan_packs.filter((p) => p.enabled).toArray();
    if (packs.length === 0) {
      return { ok: true, status: 'unconfigured', message: 'No Yomitan packs imported' };
    }
    return { ok: true, status: 'ready', message: `${packs.length} active pack(s)` };
  }

  async lookup(req: DictionaryRequest, _ctx: ProviderContext): Promise<DictionaryEntry[]> {
    const db = this.dbProvider();
    const activePacks = (await db.yomitan_packs.orderBy('priority').toArray()).filter(
      (p) =>
        p.enabled &&
        toBaseLang(p.sourceLang) === toBaseLang(req.sourceLang) &&
        (req.mode === 'monolingual'
          ? toBaseLang(p.targetLang) === toBaseLang(req.sourceLang)
          : toBaseLang(p.targetLang) === toBaseLang(req.targetLang)),
    );

    if (activePacks.length === 0) return [];

    const searchTerms: Array<{ term: string; inflection?: InflectionInfo }> = [
      { term: req.word.trim() },
    ];
    if (toBaseLang(req.sourceLang) === 'ja') {
      const hira = katakanaToHiragana(req.word.trim());
      if (hira !== req.word.trim()) {
        searchTerms.push({ term: hira });
      }
    }
    for (const cand of req.candidates ?? []) {
      searchTerms.push({ term: cand.lemma, inflection: cand });
    }

    const entries: DictionaryEntry[] = [];

    for (const pack of activePacks) {
      for (const candidate of searchTerms) {
        let rows = await db.yomitan_terms
          .where('[packId+expression]')
          .equals([pack.packId, candidate.term])
          .toArray();
        if (rows.length === 0) {
          rows = await db.yomitan_terms
            .where('[packId+reading]')
            .equals([pack.packId, candidate.term])
            .toArray();
        }
        if (rows.length === 0) continue;

        rows.sort((a, b) => b.score - a.score);

        // Fetch pitch & freq metadata across ALL enabled meta packs
        const metas = await db.yomitan_meta
          .where('expression')
          .equals(rows[0]!.expression)
          .toArray();

        const reading = rows[0]!.reading || rows[0]!.expression;
        const pitchAccents = extractPitchAccents(reading, metas);
        const badges = extractFreqBadges(metas);

        const phonetics: Phonetic[] =
          toBaseLang(req.sourceLang) === 'ja'
            ? [
                {
                  system: 'kana',
                  text: reading,
                  region: 'jp',
                  pitchAccents: pitchAccents.length > 0 ? pitchAccents : undefined,
                },
              ]
            : [];

        entries.push({
          headword: rows[0]!.expression,
          reading,
          sourceLang: req.sourceLang,
          targetLang: req.targetLang,
          mode: req.mode,
          phonetics,
          inflection: candidate.inflection,
          badges,
          senses: rows.slice(0, 8).map((r, i) => ({
            id: `${pack.packId}-${i}`,
            partOfSpeech: r.definitionTags || r.rules || 'entry',
            glosses: r.glosses,
          })),
          providerId: this.id,
          providerLabel: pack.title,
          sourceLocality: 'offline',
          attribution: `${pack.title} (${pack.revision})`,
          fetchedAt: Date.now(),
        });
        break;
      }
    }

    return entries;
  }
}
