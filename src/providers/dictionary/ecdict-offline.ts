import {
  toBaseLang,
  type ConcreteLang,
  type DictionaryEntry,
  type InflectionInfo,
  type Phonetic,
  type ProficiencyBadge,
  type Sense,
} from '../../core/models';
import type {
  DictionaryProvider,
  DictionaryRequest,
  ProviderContext,
  ProviderHealth,
} from '../../core/provider-types';
import { parseEcdictExchange } from '../../linguistics/deinflect-en';
import { toTraditionalChinese } from '../../linguistics/zh-normalizer';
import { getDb, type EcdictRecord, type GlossaDB } from '../../storage/db';

const TAG_BADGE_MAP: Record<string, { scale: ProficiencyBadge['scale']; label: string }> = {
  zk: { scale: 'zhongkao', label: '中考' },
  gk: { scale: 'gaokao', label: '高考' },
  cet4: { scale: 'cet4', label: 'CET-4' },
  cet6: { scale: 'cet6', label: 'CET-6' },
  ielts: { scale: 'ielts', label: 'IELTS' },
  toefl: { scale: 'toefl', label: 'TOEFL' },
  gre: { scale: 'gre', label: 'GRE' },
};

function parseEcdictSenses(rawText: string | undefined, targetLang: ConcreteLang): Sense[] {
  if (!rawText) return [];
  const lines = rawText
    .replace(/\\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const grouped = new Map<string, string[]>();
  for (const line of lines) {
    const posMatch = line.match(/^([a-zA-Z]{1,6}\.)\s*(.+)$/);
    const pos = posMatch ? posMatch[1]! : 'def.';
    let gloss = posMatch ? posMatch[2]!.trim() : line;
    if (targetLang === 'zh-Hant') {
      gloss = toTraditionalChinese(gloss);
    }
    const list = grouped.get(pos) ?? [];
    list.push(gloss);
    grouped.set(pos, list);
  }

  let idx = 0;
  return Array.from(grouped.entries()).map(([partOfSpeech, glosses]) => ({
    id: `ecdict-${idx++}`,
    partOfSpeech,
    glosses,
  }));
}

function buildEcdictBadges(rec: EcdictRecord): ProficiencyBadge[] {
  const badges: ProficiencyBadge[] = [];
  if (rec.oxford === 1) {
    badges.push({ scale: 'oxford', label: 'Oxford 3000' });
  }
  if (rec.collins && rec.collins > 0) {
    const stars = '★'.repeat(Math.min(5, rec.collins));
    badges.push({ scale: 'collins', label: `Collins ${stars}`, rank: rec.collins });
  }
  if (rec.tag) {
    for (const token of rec.tag.toLowerCase().split(/\s+/)) {
      const mapped = TAG_BADGE_MAP[token];
      if (mapped) badges.push({ scale: mapped.scale, label: mapped.label });
    }
  }
  if (rec.bnc && rec.bnc > 0 && rec.bnc <= 10000) {
    badges.push({ scale: 'freq', label: `BNC #${rec.bnc}`, rank: rec.bnc });
  }
  return badges;
}

export class EcdictOfflineProvider implements DictionaryProvider {
  readonly id = 'ecdict-offline';
  readonly name = 'ECDICT';
  readonly description =
    'Offline English-Chinese & English-English dictionary with IPA, Collins/Oxford/CET/IELTS/TOEFL/GRE tags, and lemmas.';
  readonly kind = 'dictionary' as const;
  readonly locality = 'offline' as const;
  readonly requiresApiKey = false;
  readonly supportedPairs = ['EN → ZH', 'EN → EN'];
  readonly configSchema = [];

  constructor(private readonly dbProvider: () => GlossaDB = getDb) {}

  supportsPair(sourceLang: ConcreteLang, targetLang: ConcreteLang): boolean {
    return toBaseLang(sourceLang) === 'en' && (toBaseLang(targetLang) === 'zh' || toBaseLang(targetLang) === 'en');
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      const db = this.dbProvider();
      const count = await db.ecdict.count();
      if (count > 0) {
        return { ok: true, status: 'ready', message: `${count.toLocaleString()} entries indexed` };
      }
      return { ok: false, status: 'unavailable', message: 'Offline ECDICT not yet hydrated' };
    } catch (err) {
      return { ok: false, status: 'unavailable', message: String(err) };
    }
  }

  async lookup(req: DictionaryRequest, _ctx: ProviderContext): Promise<DictionaryEntry[]> {
    const db = this.dbProvider();
    const lower = req.word.trim().toLowerCase();
    if (!lower) return [];

    let record = await db.ecdict.get(lower);
    let inflection: InflectionInfo | undefined;

    // Follow ECDICT's own lemma pointer (e.g., "ran" -> "0:run/1:p")
    if (record) {
      const exch = parseEcdictExchange(record.exchange);
      const lemmaKey = (record.lemma || exch.lemma)?.toLowerCase();
      if (lemmaKey && lemmaKey !== lower) {
        const baseRec = await db.ecdict.get(lemmaKey);
        if (baseRec) {
          inflection = {
            surface: req.word,
            lemma: baseRec.headword,
            tags: exch.tags.length > 0 ? exch.tags : ['inflected'],
          };
          record = baseRec;
        }
      }
    }

    // Fallback to morphological deinflector candidates
    if (!record && req.candidates) {
      for (const cand of req.candidates) {
        const found = await db.ecdict.get(cand.lemma.toLowerCase());
        if (found) {
          record = found;
          inflection = cand;
          break;
        }
      }
    }

    if (!record) return [];

    const isMonolingual = req.mode === 'monolingual' || toBaseLang(req.targetLang) === 'en';
    const rawSensesText = isMonolingual ? record.definition : record.translation || record.definition;
    const senses = parseEcdictSenses(rawSensesText, req.targetLang);
    if (senses.length === 0) return [];

    const phonetics: Phonetic[] = record.phonetic
      ? [{ system: 'ipa', text: `/${record.phonetic.replace(/^\/|\/$/g, '')}/` }]
      : [];

    return [
      {
        headword: record.headword,
        sourceLang: 'en',
        targetLang: isMonolingual ? 'en' : req.targetLang,
        mode: isMonolingual ? 'monolingual' : 'bilingual',
        phonetics,
        inflection,
        badges: buildEcdictBadges(record),
        senses,
        providerId: this.id,
        providerLabel: this.name,
        sourceLocality: 'offline',
        attribution: 'ECDICT (skywind3000/ECDICT, MIT)',
        fetchedAt: Date.now(),
      },
    ];
  }
}
