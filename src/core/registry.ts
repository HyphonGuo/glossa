import { isSameBaseLang, toBaseLang, type BaseLang, type ConcreteLang } from './models';
import type {
  BaseProvider,
  DictionaryProvider,
  TranslationProvider,
} from './provider-types';
import type { UserSettings } from './settings';

export interface RoutingPairDTO {
  key: string;
  kind: 'dictionary' | 'translation';
  sourceBase: BaseLang;
  targetBase: BaseLang;
  pairLabel: string;
  providerIds: string[];
  defaultProviderIds: string[];
  isCustomized: boolean;
}

const BASE_TO_CONCRETE: Record<BaseLang, ConcreteLang> = {
  en: 'en',
  zh: 'zh-Hans',
  ja: 'ja',
};

const BASE_LANG_NAMES: Record<BaseLang, string> = {
  en: 'English',
  zh: 'Chinese',
  ja: 'Japanese',
};

const ALL_BASE_LANGS: BaseLang[] = ['en', 'zh', 'ja'];

/**
 * Default ordered routing chains per language pair, matching docs/DESIGN.md Section 7.
 */
export const DEFAULT_TRANSLATION_CHAIN = [
  'builtin-ai',
  'mymemory',
];

export function getDefaultDictionaryChain(
  sourceLang: ConcreteLang,
  targetLang: ConcreteLang,
  mode: 'bilingual' | 'monolingual',
): string[] {
  const src = toBaseLang(sourceLang);
  const tgt = toBaseLang(targetLang);

  if (mode === 'monolingual' || isSameBaseLang(sourceLang, targetLang)) {
    if (src === 'en') return ['offline-dict', 'dictionaryapi-dev', 'freedictionaryapi', 'wiktionary'];
    if (src === 'zh') return ['offline-dict', 'moedict', 'wiktionary'];
    if (src === 'ja') return ['offline-dict', 'wiktionary'];
  }

  if (src === 'en' && tgt === 'zh') {
    return ['offline-dict', 'wiktionary'];
  }
  if (src === 'zh' && tgt === 'en') {
    return ['offline-dict', 'freedictionaryapi', 'wiktionary'];
  }
  if (src === 'ja' && tgt === 'en') {
    return ['offline-dict', 'jotoba', 'jisho', 'wiktionary'];
  }
  if (src === 'ja' && tgt === 'zh') {
    return ['offline-dict', 'wiktionary'];
  }
  if (src === 'en' && tgt === 'ja') {
    return ['offline-dict', 'jotoba', 'wiktionary'];
  }
  if (src === 'zh' && tgt === 'ja') {
    return ['offline-dict', 'wiktionary'];
  }

  return ['offline-dict', 'freedictionaryapi', 'wiktionary'];
}

export class ProviderRegistry {
  private translationProviders = new Map<string, TranslationProvider>();
  private dictionaryProviders = new Map<string, DictionaryProvider>();

  register(provider: TranslationProvider | DictionaryProvider): void {
    if (provider.kind === 'translation') {
      this.translationProviders.set(provider.id, provider);
    } else {
      this.dictionaryProviders.set(provider.id, provider);
    }
  }

  get(id: string): BaseProvider | undefined {
    return this.translationProviders.get(id) ?? this.dictionaryProviders.get(id);
  }

  getTranslation(id: string): TranslationProvider | undefined {
    return this.translationProviders.get(id);
  }

  getDictionary(id: string): DictionaryProvider | undefined {
    return this.dictionaryProviders.get(id);
  }

  listAll(): BaseProvider[] {
    return [...this.dictionaryProviders.values(), ...this.translationProviders.values()];
  }

  resolveTranslationChain(
    sourceLang: ConcreteLang,
    targetLang: ConcreteLang,
    settings: UserSettings,
    secretsMap: Record<string, Record<string, string>>,
  ): TranslationProvider[] {
    const disabled = new Set(settings.disabledProviders);
    const pairKey = `translation:${toBaseLang(sourceLang)}->${toBaseLang(targetLang)}`;
    const defaultOrder = settings.routingOverrides[pairKey] ?? DEFAULT_TRANSLATION_CHAIN;

    const orderedIds = Array.from(
      new Set([...defaultOrder, ...this.translationProviders.keys()]),
    );

    const out: TranslationProvider[] = [];
    for (const id of orderedIds) {
      if (disabled.has(id)) continue;
      const p = this.translationProviders.get(id);
      if (!p) continue;
      if (!p.supportsPair(sourceLang, targetLang)) continue;
      if (p.requiresApiKey && !hasAnySecret(secretsMap[id])) continue;
      out.push(p);
    }
    return out;
  }

  resolveDictionaryChain(
    sourceLang: ConcreteLang,
    targetLang: ConcreteLang,
    mode: 'bilingual' | 'monolingual',
    settings: UserSettings,
    secretsMap: Record<string, Record<string, string>>,
  ): DictionaryProvider[] {
    const disabled = new Set(settings.disabledProviders);
    const pairKey = `dictionary:${mode}:${toBaseLang(sourceLang)}->${toBaseLang(targetLang)}`;
    const defaultOrder =
      settings.routingOverrides[pairKey] ??
      getDefaultDictionaryChain(sourceLang, targetLang, mode);

    const orderedIds = Array.from(
      new Set([...defaultOrder, ...this.dictionaryProviders.keys()]),
    );

    const out: DictionaryProvider[] = [];
    for (const id of orderedIds) {
      if (disabled.has(id)) continue;
      const p = this.dictionaryProviders.get(id);
      if (!p || p.enrichmentOnly) continue;
      if (!p.supportsPair(sourceLang, targetLang)) continue;
      if (p.requiresApiKey && !hasAnySecret(secretsMap[id])) continue;
      out.push(p);
    }
    return out;
  }

  /**
   * Lists every supported dictionary (9 pairs) and translation (6 pairs) routing chain
   * with its default order, active customized order, and eligible providers.
   */
  listRoutingPairs(settings: UserSettings): RoutingPairDTO[] {
    const pairs: RoutingPairDTO[] = [];

    const orderEligible = (preferred: string[], eligibleSet: Set<string>): string[] => {
      const result: string[] = [];
      for (const id of preferred) {
        if (eligibleSet.has(id) && !result.includes(id)) result.push(id);
      }
      for (const id of eligibleSet) {
        if (!result.includes(id)) result.push(id);
      }
      return result;
    };

    // 9 Dictionary pairs (bilingual + monolingual)
    for (const src of ALL_BASE_LANGS) {
      for (const tgt of ALL_BASE_LANGS) {
        const srcConcrete = BASE_TO_CONCRETE[src];
        const tgtConcrete = BASE_TO_CONCRETE[tgt];
        const mode: 'bilingual' | 'monolingual' = src === tgt ? 'monolingual' : 'bilingual';
        const key = `dictionary:${mode}:${src}->${tgt}`;

        const eligible = new Set<string>();
        for (const [id, p] of this.dictionaryProviders.entries()) {
          if (!p.enrichmentOnly && p.supportsPair(srcConcrete, tgtConcrete)) {
            eligible.add(id);
          }
        }

        const defaultIds = orderEligible(
          getDefaultDictionaryChain(srcConcrete, tgtConcrete, mode),
          eligible,
        );
        const override = settings.routingOverrides[key];
        const activeIds = override ? orderEligible(override, eligible) : defaultIds;

        pairs.push({
          key,
          kind: 'dictionary',
          sourceBase: src,
          targetBase: tgt,
          pairLabel: `${BASE_LANG_NAMES[src]} → ${BASE_LANG_NAMES[tgt]}`,
          providerIds: activeIds,
          defaultProviderIds: defaultIds,
          isCustomized: Boolean(override && override.join(',') !== defaultIds.join(',')),
        });
      }
    }

    // 6 Translation pairs (cross-language)
    for (const src of ALL_BASE_LANGS) {
      for (const tgt of ALL_BASE_LANGS) {
        if (src === tgt) continue;
        const srcConcrete = BASE_TO_CONCRETE[src];
        const tgtConcrete = BASE_TO_CONCRETE[tgt];
        const key = `translation:${src}->${tgt}`;

        const eligible = new Set<string>();
        for (const [id, p] of this.translationProviders.entries()) {
          if (p.supportsPair(srcConcrete, tgtConcrete)) {
            eligible.add(id);
          }
        }

        const defaultIds = orderEligible(DEFAULT_TRANSLATION_CHAIN, eligible);
        const override = settings.routingOverrides[key];
        const activeIds = override ? orderEligible(override, eligible) : defaultIds;

        pairs.push({
          key,
          kind: 'translation',
          sourceBase: src,
          targetBase: tgt,
          pairLabel: `${BASE_LANG_NAMES[src]} → ${BASE_LANG_NAMES[tgt]}`,
          providerIds: activeIds,
          defaultProviderIds: defaultIds,
          isCustomized: Boolean(override && override.join(',') !== defaultIds.join(',')),
        });
      }
    }

    return pairs;
  }
}

function hasAnySecret(secrets?: Record<string, string>): boolean {
  if (!secrets) return false;
  return Object.values(secrets).some((v) => v.trim().length > 0);
}
