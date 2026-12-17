import {
  toBaseLang,
  type BaseLang,
  type ConcreteLang,
  type DictionaryEntry,
  type FuriganaSegment,
  type InflectionInfo,
  type KanjiSummary,
  type Phonetic,
  type PitchAccent,
  type ProficiencyBadge,
  type Sense,
} from '../../core/models';
import type {
  DictionaryProvider,
  DictionaryRequest,
  ProviderContext,
  ProviderHealth,
} from '../../core/provider-types';
import { katakanaToHiragana } from '../../linguistics/deinflect-ja';
import { buildPitchAccentFromPosition } from '../../linguistics/pitch-accent';
import {
  formatToneMarkedPinyin,
  parsePinyin,
  toSimplifiedChinese,
  toTraditionalChinese,
} from '../../linguistics/zh-normalizer';
import {
  getDb,
  type EnDictRecord,
  type GlossaDB,
  type JaDictRecord,
  type PackRecord,
  type StandardizedSense,
  type ZhDictRecord,
} from '../../storage/db';

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;

function toModelSenses(
  prefix: string,
  senses: StandardizedSense[],
  transformText?: (text: string) => string,
): Sense[] {
  return senses.map((s, idx) => ({
    id: `${prefix}-${idx}`,
    partOfSpeech: s.pos || 'entry',
    glosses: transformText ? s.glosses.map(transformText) : s.glosses,
    examples: s.examples?.map((ex) => ({
      source: transformText ? transformText(ex.source) : ex.source,
      translation: ex.translation
        ? transformText
          ? transformText(ex.translation)
          : ex.translation
        : undefined,
    })),
    synonyms: s.synonyms,
    antonyms: s.antonyms,
    tags: s.tags,
  }));
}

function buildSimpleFurigana(expression: string, reading: string): FuriganaSegment[] | undefined {
  if (!reading || expression === reading || !CJK_CHAR_RE.test(expression)) return undefined;
  return [{ base: expression, ruby: reading }];
}

function extractUniqueKanji(text: string, limit = 6): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const ch of text) {
    if (CJK_CHAR_RE.test(ch) && !seen.has(ch)) {
      seen.add(ch);
      out.push(ch);
      if (out.length >= limit) break;
    }
  }
  return out;
}

function mergeBadges(...lists: Array<ProficiencyBadge[] | undefined>): ProficiencyBadge[] {
  const map = new Map<string, ProficiencyBadge>();
  for (const list of lists) {
    for (const b of list ?? []) {
      map.set(`${b.scale}:${b.label}`, b);
    }
  }
  return Array.from(map.values());
}

/**
 * Provider-agnostic offline dictionary provider querying Glossa's canonical per-language tables
 * (`dict_en`, `dict_zh`, `dict_ja`) and pack-scoped enrichment tables (`en_phonetics`,
 * `ja_pitch_accents`, `ja_kanji`, `word_frequencies`).
 * Works identically for catalog downloads and user-imported archives with zero provider-specific logic.
 */
export class StandardizedOfflineDictionaryProvider implements DictionaryProvider {
  readonly id = 'offline-dict';
  readonly name = 'Offline Dictionaries';
  readonly description =
    'Provider-agnostic local IndexedDB dictionaries covering all 9 EN / ZH / JA language pairs plus imported archives and shared enrichments.';
  readonly kind = 'dictionary' as const;
  readonly locality = 'offline' as const;
  readonly requiresApiKey = false;
  readonly supportedPairs = [
    'EN → ZH',
    'EN → EN',
    'EN → JA',
    'ZH → EN',
    'ZH → ZH',
    'ZH → JA',
    'JA → EN',
    'JA → ZH',
    'JA → JA',
  ];
  readonly configSchema = [];

  constructor(private readonly dbProvider: () => GlossaDB = getDb) {}

  supportsPair(_sourceLang: ConcreteLang, _targetLang: ConcreteLang): boolean {
    return true;
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      const db = this.dbProvider();
      const ready = await db.dictionary_packs
        .where('status')
        .equals('ready')
        .filter((p) => p.enabled)
        .toArray();
      if (ready.length > 0) {
        const total = ready.reduce((sum, p) => sum + (p.entryCount || 0), 0);
        return {
          ok: true,
          status: 'ready',
          message: `${ready.length} pack(s) active (${total.toLocaleString()} entries)`,
        };
      }
      return { ok: false, status: 'unavailable', message: 'No offline dictionary packs installed' };
    } catch (err) {
      return { ok: false, status: 'unavailable', message: String(err) };
    }
  }

  private async getActivePacks(
    sourceLang: BaseLang,
    targetLang: BaseLang,
  ): Promise<{ dictPacks: PackRecord[]; disabledPackIds: Set<string>; packById: Map<string, PackRecord> }> {
    const allPacks = await this.dbProvider().dictionary_packs.orderBy('priority').toArray();
    const disabledPackIds = new Set<string>();
    const packById = new Map<string, PackRecord>();
    const dictPacks: PackRecord[] = [];

    for (const p of allPacks) {
      packById.set(p.packId, p);
      if (!p.enabled) {
        disabledPackIds.add(p.packId);
        continue;
      }
      if (
        p.status === 'ready' &&
        p.category === 'dictionary' &&
        p.sourceLang === sourceLang &&
        p.targetLang === targetLang
      ) {
        dictPacks.push(p);
      }
    }

    return { dictPacks, disabledPackIds, packById };
  }

  async lookup(req: DictionaryRequest, _ctx: ProviderContext): Promise<DictionaryEntry[]> {
    const src = toBaseLang(req.sourceLang);
    const tgt = req.mode === 'monolingual' ? src : toBaseLang(req.targetLang);

    if (src === 'en') {
      return this.lookupEnglish(req, tgt);
    }
    if (src === 'zh') {
      return this.lookupChinese(req, tgt);
    }
    return this.lookupJapanese(req, tgt);
  }

  // ---------------------------------------------------------------------------
  // 1. ENGLISH (`dict_en` + `en_phonetics` + `word_frequencies`)
  // ---------------------------------------------------------------------------
  private async lookupEnglish(
    req: DictionaryRequest,
    targetBase: BaseLang,
  ): Promise<DictionaryEntry[]> {
    const db = this.dbProvider();
    const lower = req.word.trim().toLowerCase();
    if (!lower) return [];

    const { dictPacks, disabledPackIds } = await this.getActivePacks('en', targetBase);

    // Resolve matching pack IDs: registered ready packs in priority order, or any matching targetLang rows
    const candidatePackIds: Array<{ packId: string; pack?: PackRecord }> =
      dictPacks.length > 0
        ? dictPacks.map((p) => ({ packId: p.packId, pack: p }))
        : [];

    let record: EnDictRecord | undefined;
    let matchedPack: PackRecord | undefined;
    let inflection: InflectionInfo | undefined;

    const findInPack = async (packId: string | null, wordLower: string): Promise<EnDictRecord | undefined> => {
      if (packId) {
        return db.dict_en.where('[packId+wordLower]').equals([packId, wordLower]).first();
      }
      const rows = await db.dict_en.where('wordLower').equals(wordLower).toArray();
      return rows.find((r) => r.targetLang === targetBase && !disabledPackIds.has(r.packId));
    };

    const searchPacks: Array<{ packId: string | null; pack?: PackRecord }> =
      candidatePackIds.length > 0 ? candidatePackIds : [{ packId: null }];

    for (const slot of searchPacks) {
      let rec = await findInPack(slot.packId, lower);
      let infl: InflectionInfo | undefined;

      // Follow stored lemma pointer within the same pack
      if (rec?.lemma && rec.lemma.toLowerCase() !== lower) {
        const baseRec = await findInPack(rec.packId, rec.lemma.toLowerCase());
        if (baseRec) {
          infl = {
            surface: req.word,
            lemma: baseRec.headword,
            tags: rec.inflectionTags?.length ? rec.inflectionTags : ['inflected'],
          };
          rec = baseRec;
        }
      }

      // Fallback to morphological deinflector candidates
      if (!rec && req.candidates) {
        for (const cand of req.candidates) {
          const found = await findInPack(slot.packId, cand.lemma.toLowerCase());
          if (found) {
            rec = found;
            infl = cand;
            break;
          }
        }
      }

      if (rec) {
        record = rec;
        matchedPack = slot.pack;
        inflection = infl;
        break;
      }
    }

    if (!record) return [];

    const baseLower = record.wordLower;

    // Provider-agnostic cross-table enrichment across enabled packs
    const [phoneticRows, siblingRows, freqRows] = await Promise.all([
      db.en_phonetics.where('wordLower').equals(baseLower).toArray(),
      db.dict_en.where('wordLower').equals(baseLower).toArray(),
      db.word_frequencies.where('[lang+term]').equals(['en', baseLower]).toArray(),
    ]);

    const activePhonetics = phoneticRows.filter((r) => !disabledPackIds.has(r.packId));
    const activeSiblings = siblingRows.filter(
      (r) => r.packId !== record!.packId && !disabledPackIds.has(r.packId),
    );
    const activeFreqBadges = freqRows
      .filter((r) => !disabledPackIds.has(r.packId))
      .map((r) => r.badge);

    const phonetics: Phonetic[] = [];
    const seenIpa = new Set<string>();
    const addIpa = (text?: string, region?: 'us' | 'uk') => {
      if (!text) return;
      const clean = `/${text.replace(/^\/+|\/+$/g, '')}/`;
      const key = `${region ?? ''}:${clean}`;
      if (seenIpa.has(key)) return;
      seenIpa.add(key);
      phonetics.push({ system: 'ipa', text: clean, region });
    };

    for (const row of activePhonetics) {
      for (const item of row.ipas) addIpa(item.text, item.region);
    }
    if (record.ipa) {
      for (const item of record.ipa) {
        if (phonetics.length === 0 || (item.region && !phonetics.some((p) => p.region === item.region))) {
          addIpa(item.text, item.region);
        }
      }
    }
    if (phonetics.length === 0) {
      for (const sib of activeSiblings) {
        for (const item of sib.ipa ?? []) addIpa(item.text, item.region);
      }
    }

    const badges = mergeBadges(
      record.badges,
      ...activeSiblings.map((s) => s.badges),
      activeFreqBadges,
    );

    const inflectionForms =
      record.inflectionForms && record.inflectionForms.length > 0
        ? record.inflectionForms
        : activeSiblings.find((s) => s.inflectionForms?.length)?.inflectionForms;

    const transform =
      targetBase === 'zh' && req.targetLang === 'zh-Hant' ? toTraditionalChinese : undefined;
    const senses = toModelSenses(`offline-${record.packId}`, record.senses, transform);
    if (senses.length === 0) return [];

    const isMonolingual = targetBase === 'en';

    return [
      {
        headword: record.headword,
        sourceLang: 'en',
        targetLang: isMonolingual ? 'en' : req.targetLang,
        mode: isMonolingual ? 'monolingual' : 'bilingual',
        phonetics,
        inflection,
        inflectionForms,
        badges,
        senses,
        providerId: this.id,
        providerLabel: matchedPack?.title ?? 'Offline English Dictionary',
        sourceLocality: 'offline',
        attribution: matchedPack?.attribution,
        fetchedAt: Date.now(),
      },
    ];
  }

  // ---------------------------------------------------------------------------
  // 2. CHINESE (`dict_zh` + `word_frequencies` + cross-pack Pinyin/Zhuyin)
  // ---------------------------------------------------------------------------
  private async lookupChinese(
    req: DictionaryRequest,
    targetBase: BaseLang,
  ): Promise<DictionaryEntry[]> {
    const db = this.dbProvider();
    const query = req.word.trim();
    if (!query) return [];

    const { dictPacks, disabledPackIds } = await this.getActivePacks('zh', targetBase);
    const searchPacks: Array<{ packId: string | null; pack?: PackRecord }> =
      dictPacks.length > 0
        ? dictPacks.map((p) => ({ packId: p.packId, pack: p }))
        : [{ packId: null }];

    const queryInSlot = async (packId: string | null): Promise<ZhDictRecord[]> => {
      const fetchBy = async (index: 'simplified' | 'traditional', val: string) => {
        if (packId) {
          return db.dict_zh.where(`[packId+${index}]`).equals([packId, val]).toArray();
        }
        const rows = await db.dict_zh.where(index).equals(val).toArray();
        return rows.filter((r) => r.targetLang === targetBase && !disabledPackIds.has(r.packId));
      };

      let rows = await fetchBy('simplified', query);
      if (rows.length === 0) rows = await fetchBy('traditional', query);
      if (rows.length === 0) {
        const simp = toSimplifiedChinese(query);
        if (simp !== query) rows = await fetchBy('simplified', simp);
      }
      if (rows.length === 0) {
        const trad = toTraditionalChinese(query);
        if (trad !== query) rows = await fetchBy('traditional', trad);
      }
      return rows;
    };

    let matches: ZhDictRecord[] = [];
    let matchedPack: PackRecord | undefined;

    for (const slot of searchPacks) {
      const found = await queryInSlot(slot.packId);
      if (found.length > 0) {
        matches = found;
        matchedPack = slot.pack;
        break;
      }
    }

    if (matches.length === 0) return [];

    // Provider-agnostic cross-pack Pinyin/Zhuyin + frequency enrichment
    const primarySimp = matches[0]!.simplified;
    const [siblingRows, freqRows] = await Promise.all([
      !matches[0]!.pinyin || !matches[0]!.zhuyin
        ? db.dict_zh.where('simplified').equals(primarySimp).toArray()
        : Promise.resolve([]),
      db.word_frequencies.where('[lang+term]').equals(['zh', primarySimp]).toArray(),
    ]);

    const activeSiblings = siblingRows.filter(
      (r) => r.packId !== matches[0]!.packId && !disabledPackIds.has(r.packId),
    );
    const fallbackPinyin = activeSiblings.find((s) => Boolean(s.pinyin))?.pinyin;
    const fallbackZhuyin = activeSiblings.find((s) => Boolean(s.zhuyin))?.zhuyin;
    const activeFreqBadges = freqRows
      .filter((r) => !disabledPackIds.has(r.packId))
      .map((r) => r.badge);

    const isMonolingual = targetBase === 'zh';
    const zhTransform =
      targetBase === 'zh'
        ? req.targetLang === 'zh-Hans'
          ? toSimplifiedChinese
          : toTraditionalChinese
        : undefined;

    return matches.slice(0, 6).map((rec, idx) => {
      const pinyinRaw = rec.pinyin || fallbackPinyin;
      const zhuyinRaw = rec.zhuyin || fallbackZhuyin;
      const phonetics: Phonetic[] = [];
      let reading: string | undefined;

      if (pinyinRaw) {
        const syllables = parsePinyin(pinyinRaw);
        const marked = formatToneMarkedPinyin(syllables);
        reading = marked;
        phonetics.push({
          system: 'pinyin',
          text: marked,
          region: 'cn',
          pinyinSyllables: syllables,
        });
      }
      if (zhuyinRaw) {
        phonetics.push({
          system: 'zhuyin',
          text: zhuyinRaw,
          region: 'tw',
        });
      }

      const headword = req.sourceLang === 'zh-Hant' ? rec.traditional : rec.simplified;
      const counterpart = headword === rec.simplified ? rec.traditional : rec.simplified;
      const variants = counterpart && counterpart !== headword ? [counterpart] : undefined;

      return {
        headword,
        reading,
        variants,
        sourceLang: req.sourceLang,
        targetLang: req.targetLang,
        mode: isMonolingual ? 'monolingual' : 'bilingual',
        phonetics,
        badges: mergeBadges(rec.badges, activeFreqBadges),
        senses: toModelSenses(`offline-${rec.packId}-${idx}`, rec.senses, zhTransform),
        providerId: this.id,
        providerLabel: matchedPack?.title ?? 'Offline Chinese Dictionary',
        sourceLocality: 'offline',
        attribution: matchedPack?.attribution,
        fetchedAt: Date.now(),
      };
    });
  }

  // ---------------------------------------------------------------------------
  // 3. JAPANESE (`dict_ja` + `ja_pitch_accents` + `ja_kanji` + `word_frequencies`)
  // ---------------------------------------------------------------------------
  private async lookupJapanese(
    req: DictionaryRequest,
    targetBase: BaseLang,
  ): Promise<DictionaryEntry[]> {
    const db = this.dbProvider();
    const query = req.word.trim();
    if (!query) return [];

    const { dictPacks, disabledPackIds, packById } = await this.getActivePacks('ja', targetBase);
    const searchPacks: Array<{ packId: string | null; pack?: PackRecord }> =
      dictPacks.length > 0
        ? dictPacks.map((p) => ({ packId: p.packId, pack: p }))
        : [{ packId: null }];

    const searchTerms: Array<{ term: string; inflection?: InflectionInfo }> = [{ term: query }];
    const hira = katakanaToHiragana(query);
    if (hira !== query) searchTerms.push({ term: hira });
    for (const cand of req.candidates ?? []) {
      searchTerms.push({ term: cand.lemma, inflection: cand });
    }

    const findRowsInSlot = async (
      packId: string | null,
      term: string,
    ): Promise<JaDictRecord[]> => {
      if (packId) {
        let rows = await db.dict_ja.where('[packId+expression]').equals([packId, term]).toArray();
        if (rows.length === 0) {
          rows = await db.dict_ja.where('[packId+reading]').equals([packId, term]).toArray();
        }
        return rows;
      }
      let rows = (await db.dict_ja.where('expression').equals(term).toArray()).filter(
        (r) => r.targetLang === targetBase && !disabledPackIds.has(r.packId),
      );
      if (rows.length === 0) {
        rows = (await db.dict_ja.where('reading').equals(term).toArray()).filter(
          (r) => r.targetLang === targetBase && !disabledPackIds.has(r.packId),
        );
      }
      return rows;
    };

    let matchedRows: JaDictRecord[] = [];
    let matchedPack: PackRecord | undefined;
    let matchedInflection: InflectionInfo | undefined;

    outer: for (const slot of searchPacks) {
      for (const candidate of searchTerms) {
        const rows = await findRowsInSlot(slot.packId, candidate.term);
        if (rows.length > 0) {
          matchedRows = rows;
          matchedPack = slot.pack ?? packById.get(rows[0]!.packId);
          matchedInflection = candidate.inflection;
          break outer;
        }
      }
    }

    // Standalone single-Kanji fallback from `ja_kanji` when no lexical entry matches
    if (matchedRows.length === 0 && query.length === 1 && CJK_CHAR_RE.test(query)) {
      const kanjiRows = (await db.ja_kanji.where('literal').equals(query).toArray()).filter(
        (k) => !disabledPackIds.has(k.packId),
      );
      const kanjiMeta = kanjiRows[0];
      if (kanjiMeta) {
        const kPack = packById.get(kanjiMeta.packId);
        const badges: ProficiencyBadge[] = [];
        if (kanjiMeta.jlpt) badges.push({ scale: 'jlpt', label: `JLPT N${kanjiMeta.jlpt}`, rank: kanjiMeta.jlpt });
        if (kanjiMeta.grade) badges.push({ scale: 'common', label: `Grade ${kanjiMeta.grade}`, rank: kanjiMeta.grade });
        if (kanjiMeta.frequencyRank) {
          badges.push({ scale: 'freq', label: `Freq #${kanjiMeta.frequencyRank}`, rank: kanjiMeta.frequencyRank });
        }

        const readingStr = [...kanjiMeta.onyomi, ...kanjiMeta.kunyomi].slice(0, 6).join('・');
        return [
          {
            headword: kanjiMeta.literal,
            reading: readingStr || undefined,
            sourceLang: 'ja',
            targetLang: req.targetLang,
            mode: targetBase === 'ja' ? 'monolingual' : 'bilingual',
            phonetics: readingStr ? [{ system: 'kana', text: readingStr, region: 'jp' }] : [],
            badges,
            senses: [
              {
                id: 'kanji-0',
                partOfSpeech: 'kanji',
                glosses: kanjiMeta.meanings,
                tags: kanjiMeta.strokeCount ? [`${kanjiMeta.strokeCount} strokes`] : undefined,
              },
            ],
            kanji: [
              {
                literal: kanjiMeta.literal,
                meanings: kanjiMeta.meanings,
                jlpt: kanjiMeta.jlpt,
                grade: kanjiMeta.grade,
                strokeCount: kanjiMeta.strokeCount,
                onyomi: kanjiMeta.onyomi,
                kunyomi: kanjiMeta.kunyomi,
              },
            ],
            providerId: this.id,
            providerLabel: kPack?.title ?? 'Offline Kanji Dictionary',
            sourceLocality: 'offline',
            attribution: kPack?.attribution,
            fetchedAt: Date.now(),
          },
        ];
      }
      return [];
    }

    if (matchedRows.length === 0) return [];

    matchedRows.sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));

    const grouped = new Map<string, JaDictRecord[]>();
    for (const row of matchedRows) {
      const key = `${row.expression}\u0000${row.reading}`;
      const list = grouped.get(key) ?? [];
      list.push(row);
      grouped.set(key, list);
    }

    const isMonolingual = targetBase === 'ja';
    const zhTransform =
      targetBase === 'zh'
        ? req.targetLang === 'zh-Hant'
          ? toTraditionalChinese
          : toSimplifiedChinese
        : undefined;

    const entries: DictionaryEntry[] = [];

    for (const groupRows of Array.from(grouped.values()).slice(0, 4)) {
      const first = groupRows[0]!;
      const reading = first.reading || first.expression;

      const kanjiChars = extractUniqueKanji(first.expression);
      const [pitchRowsPrimary, kanjiRowsRaw, freqRowsRaw] = await Promise.all([
        db.ja_pitch_accents.where('expression').equals(first.expression).toArray(),
        kanjiChars.length > 0
          ? db.ja_kanji.where('literal').anyOf(kanjiChars).toArray()
          : Promise.resolve([]),
        db.word_frequencies.where('[lang+term]').equals(['ja', first.expression]).toArray(),
      ]);

      const pitchRowsRaw =
        pitchRowsPrimary.length > 0 || reading === first.expression
          ? pitchRowsPrimary
          : await db.ja_pitch_accents.where('expression').equals(reading).toArray();

      const pitchAccents: PitchAccent[] = [];
      const seenDownstep = new Set<number>();
      for (const pr of pitchRowsRaw) {
        if (disabledPackIds.has(pr.packId)) continue;
        if (pr.reading && reading && pr.reading !== reading) continue;
        for (const pos of pr.positions) {
          if (!seenDownstep.has(pos)) {
            seenDownstep.add(pos);
            pitchAccents.push(buildPitchAccentFromPosition(reading, pos));
          }
        }
      }

      // Deduplicate kanji breakdown preserving headword character order
      const kanjiByChar = new Map<string, KanjiSummary>();
      for (const k of kanjiRowsRaw) {
        if (disabledPackIds.has(k.packId) || kanjiByChar.has(k.literal)) continue;
        kanjiByChar.set(k.literal, {
          literal: k.literal,
          meanings: k.meanings,
          jlpt: k.jlpt,
          grade: k.grade,
          strokeCount: k.strokeCount,
          onyomi: k.onyomi,
          kunyomi: k.kunyomi,
        });
      }
      const kanjiSummaries = kanjiChars
        .map((ch) => kanjiByChar.get(ch))
        .filter((k): k is KanjiSummary => Boolean(k));

      const freqBadges = freqRowsRaw
        .filter((f) => !disabledPackIds.has(f.packId) && (!f.reading || f.reading === reading))
        .map((f) => f.badge);

      const allSenses: StandardizedSense[] = [];
      for (const row of groupRows) allSenses.push(...row.senses);

      const badges = mergeBadges(...groupRows.map((r) => r.badges), freqBadges);

      const phonetics: Phonetic[] = [
        {
          system: 'kana',
          text: reading,
          region: 'jp',
          pitchAccents: pitchAccents.length > 0 ? pitchAccents : undefined,
        },
      ];

      entries.push({
        headword: first.expression,
        reading,
        furigana: buildSimpleFurigana(first.expression, reading),
        sourceLang: 'ja',
        targetLang: isMonolingual ? 'ja' : req.targetLang,
        mode: isMonolingual ? 'monolingual' : 'bilingual',
        phonetics,
        inflection: matchedInflection,
        badges,
        senses: toModelSenses(`offline-${first.packId}`, allSenses.slice(0, 10), zhTransform),
        kanji: kanjiSummaries.length > 0 ? kanjiSummaries : undefined,
        providerId: this.id,
        providerLabel: matchedPack?.title ?? 'Offline Japanese Dictionary',
        sourceLocality: 'offline',
        attribution: matchedPack?.attribution,
        fetchedAt: Date.now(),
      });
    }

    return entries;
  }
}
