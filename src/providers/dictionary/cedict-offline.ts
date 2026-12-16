import {
  toBaseLang,
  type ConcreteLang,
  type DictionaryEntry,
  type Phonetic,
} from '../../core/models';
import type {
  DictionaryProvider,
  DictionaryRequest,
  ProviderContext,
  ProviderHealth,
} from '../../core/provider-types';
import {
  formatToneMarkedPinyin,
  parsePinyin,
  toSimplifiedChinese,
  toTraditionalChinese,
} from '../../linguistics/zh-normalizer';
import { getDb, type CedictRecord, type GlossaDB } from '../../storage/db';

export class CedictOfflineProvider implements DictionaryProvider {
  readonly id = 'cedict-offline';
  readonly name = 'CC-CEDICT';
  readonly description =
    'Offline Chinese-English dictionary with Simplified/Traditional headwords and tone-colored Pinyin.';
  readonly kind = 'dictionary' as const;
  readonly locality = 'offline' as const;
  readonly requiresApiKey = false;
  readonly supportedPairs = ['ZH → EN'];
  readonly configSchema = [];

  constructor(private readonly dbProvider: () => GlossaDB = getDb) {}

  supportsPair(sourceLang: ConcreteLang, targetLang: ConcreteLang): boolean {
    return toBaseLang(sourceLang) === 'zh' && (toBaseLang(targetLang) === 'en' || toBaseLang(targetLang) === 'zh');
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      const count = await this.dbProvider().cedict.count();
      if (count > 0) {
        return { ok: true, status: 'ready', message: `${count.toLocaleString()} entries indexed` };
      }
      return { ok: false, status: 'unavailable', message: 'Offline CC-CEDICT not yet hydrated' };
    } catch (err) {
      return { ok: false, status: 'unavailable', message: String(err) };
    }
  }

  async lookup(req: DictionaryRequest, _ctx: ProviderContext): Promise<DictionaryEntry[]> {
    const db = this.dbProvider();
    const query = req.word.trim();
    if (!query) return [];

    let matches: CedictRecord[] = await db.cedict.where('simplified').equals(query).toArray();
    if (matches.length === 0) {
      matches = await db.cedict.where('traditional').equals(query).toArray();
    }
    if (matches.length === 0) {
      const simp = toSimplifiedChinese(query);
      if (simp !== query) {
        matches = await db.cedict.where('simplified').equals(simp).toArray();
      }
    }
    if (matches.length === 0) {
      const trad = toTraditionalChinese(query);
      if (trad !== query) {
        matches = await db.cedict.where('traditional').equals(trad).toArray();
      }
    }

    if (matches.length === 0) return [];

    return matches.slice(0, 6).map((rec, idx) => {
      const syllables = parsePinyin(rec.pinyin);
      const marked = formatToneMarkedPinyin(syllables);
      const phonetics: Phonetic[] = [
        {
          system: 'pinyin',
          text: marked,
          region: 'cn',
          pinyinSyllables: syllables,
        },
      ];

      const headword = req.sourceLang === 'zh-Hant' ? rec.traditional : rec.simplified;
      const counterpart = headword === rec.simplified ? rec.traditional : rec.simplified;
      const variants = counterpart && counterpart !== headword ? [counterpart] : undefined;

      return {
        headword,
        reading: marked,
        variants,
        sourceLang: req.sourceLang,
        targetLang: 'en',
        mode: 'bilingual',
        phonetics,
        badges: [],
        senses: [
          {
            id: `cedict-${idx}`,
            partOfSpeech: 'entry',
            glosses: rec.glosses,
          },
        ],
        providerId: this.id,
        providerLabel: this.name,
        sourceLocality: 'offline',
        attribution: 'CC-CEDICT (MDBG, CC BY-SA 4.0)',
        fetchedAt: Date.now(),
      };
    });
  }
}
