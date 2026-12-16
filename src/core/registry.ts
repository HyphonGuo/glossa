import { isSameBaseLang, toBaseLang, type ConcreteLang } from './models';
import type {
  BaseProvider,
  DictionaryProvider,
  TranslationProvider,
} from './provider-types';
import type { UserSettings } from './settings';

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
    if (src === 'en') return ['dictionaryapi-dev', 'ecdict-offline', 'freedictionaryapi', 'wiktionary'];
    if (src === 'zh') return ['moedict', 'wiktionary', 'cedict-offline'];
    if (src === 'ja') return ['yomitan-offline', 'wiktionary', 'jotoba'];
  }

  if (src === 'en' && tgt === 'zh') {
    return ['ecdict-offline', 'yomitan-offline', 'freedictionaryapi'];
  }
  if (src === 'zh' && tgt === 'en') {
    return ['cedict-offline', 'yomitan-offline', 'freedictionaryapi', 'wiktionary'];
  }
  if (src === 'ja' && tgt === 'en') {
    return ['yomitan-offline', 'jotoba', 'jisho', 'wiktionary'];
  }
  if (src === 'ja' && tgt === 'zh') {
    return ['yomitan-offline', 'jotoba', 'wiktionary', 'jisho'];
  }
  if (src === 'en' && tgt === 'ja') {
    return ['yomitan-offline', 'jotoba', 'wiktionary'];
  }
  if (src === 'zh' && tgt === 'ja') {
    return ['yomitan-offline', 'jotoba', 'wiktionary'];
  }

  return ['yomitan-offline', 'freedictionaryapi', 'wiktionary'];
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
}

function hasAnySecret(secrets?: Record<string, string>): boolean {
  if (!secrets) return false;
  return Object.values(secrets).some((v) => v.trim().length > 0);
}
