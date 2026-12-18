import type { ConcreteLang, LookupMode } from './models';

export type TriggerMode = 'icon' | 'instant' | 'manual';
export type ThemeMode = 'system' | 'light' | 'dark';
export type TonePalette = 'classic' | 'colorblind' | 'subtle';
export type SyncProviderId = 'chrome-sync' | 'github-gist' | 'webdav' | 'disabled';

export interface UserSettings {
  targetLang: ConcreteLang;
  defaultMode: LookupMode;
  triggerMode: TriggerMode;
  theme: ThemeMode;
  tonePalette: TonePalette;
  disabledDomains: string[];
  speechRateSlow: number;
  /** Per-provider non-secret configuration keyed by providerId */
  providerConfigs: Record<string, Record<string, unknown>>;
  /** Disabled provider IDs */
  disabledProviders: string[];
  /** Optional custom provider routing order keyed by e.g. "translation:en->zh-Hans" or "dictionary:en->zh-Hans" */
  routingOverrides: Record<string, string[]>;
  sync: {
    providerId: SyncProviderId;
    autoSync: boolean;
    intervalMinutes: number;
    configs: Record<string, Record<string, unknown>>;
  };
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  targetLang: 'zh-Hans',
  defaultMode: 'dictionary',
  triggerMode: 'icon',
  theme: 'system',
  tonePalette: 'classic',
  disabledDomains: [],
  speechRateSlow: 0.7,
  providerConfigs: {},
  disabledProviders: [],
  routingOverrides: {},
  sync: {
    providerId: 'chrome-sync',
    autoSync: true,
    intervalMinutes: 15,
    configs: {},
  },
};

const SETTINGS_KEY = 'glossa_settings_v1';
const SECRETS_KEY = 'glossa_secrets';
const DEVICE_ID_KEY = 'glossa_device_id';

/** Local-only secrets structure — NEVER included in SyncPayload or exports */
export type ProviderSecretsMap = Record<string, Record<string, string>>;

function getLocalStorage(): chrome.storage.LocalStorageArea | null {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return chrome.storage.local;
  }
  return null;
}

const memoryFallback = new Map<string, unknown>();

async function storageGet<T>(key: string): Promise<T | undefined> {
  const area = getLocalStorage();
  if (area) {
    const res = await area.get(key);
    return res[key] as T | undefined;
  }
  return memoryFallback.get(key) as T | undefined;
}

async function storageSet(key: string, value: unknown): Promise<void> {
  const area = getLocalStorage();
  if (area) {
    await area.set({ [key]: value });
  } else {
    memoryFallback.set(key, value);
  }
}

export async function getUserSettings(): Promise<UserSettings> {
  const saved = await storageGet<Partial<UserSettings>>(SETTINGS_KEY);
  if (!saved) return structuredClone(DEFAULT_USER_SETTINGS);
  const rawTarget = saved.targetLang as string | undefined;
  const targetLang: ConcreteLang =
    rawTarget === 'en' || rawTarget === 'ja' || rawTarget === 'zh-Hans'
      ? rawTarget
      : DEFAULT_USER_SETTINGS.targetLang;
  const defaultMode: LookupMode =
    saved.defaultMode === 'translation' ? 'translation' : 'dictionary';
  return {
    ...DEFAULT_USER_SETTINGS,
    ...saved,
    targetLang,
    defaultMode,
    sync: {
      ...DEFAULT_USER_SETTINGS.sync,
      ...(saved.sync ?? {}),
      configs: {
        ...(saved.sync?.configs ?? {}),
      },
    },
    providerConfigs: {
      ...(saved.providerConfigs ?? {}),
    },
    routingOverrides: {
      ...(saved.routingOverrides ?? {}),
    },
    disabledDomains: Array.isArray(saved.disabledDomains) ? saved.disabledDomains : [],
    disabledProviders: Array.isArray(saved.disabledProviders) ? saved.disabledProviders : [],
  };
}

export async function saveUserSettings(patch: Partial<UserSettings>): Promise<UserSettings> {
  const current = await getUserSettings();
  const next: UserSettings = {
    ...current,
    ...patch,
    sync: patch.sync
      ? {
          ...current.sync,
          ...patch.sync,
          configs: {
            ...current.sync.configs,
            ...(patch.sync.configs ?? {}),
          },
        }
      : current.sync,
    providerConfigs: patch.providerConfigs
      ? { ...current.providerConfigs, ...patch.providerConfigs }
      : current.providerConfigs,
    routingOverrides: patch.routingOverrides
      ? { ...patch.routingOverrides }
      : current.routingOverrides,
  };
  await storageSet(SETTINGS_KEY, next);
  return next;
}

/**
 * Secrets are stored exclusively in chrome.storage.local under `glossa_secrets`.
 */
export async function getAllSecrets(): Promise<ProviderSecretsMap> {
  return (await storageGet<ProviderSecretsMap>(SECRETS_KEY)) ?? {};
}

export async function getProviderSecrets(providerId: string): Promise<Record<string, string>> {
  const all = await getAllSecrets();
  return { ...(all[providerId] ?? {}) };
}

export async function setProviderSecrets(
  providerId: string,
  secrets: Record<string, string>,
): Promise<void> {
  const all = await getAllSecrets();
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(secrets)) {
    if (typeof v === 'string' && v.trim().length > 0) {
      cleaned[k] = v.trim();
    }
  }
  all[providerId] = cleaned;
  await storageSet(SECRETS_KEY, all);
}

/** Returns redacted boolean map indicating which secret keys are configured (safe for UI status display) */
export async function getConfiguredSecretKeys(): Promise<Record<string, string[]>> {
  const all = await getAllSecrets();
  const summary: Record<string, string[]> = {};
  for (const [providerId, map] of Object.entries(all)) {
    summary[providerId] = Object.keys(map).filter((k) => Boolean(map[k]));
  }
  return summary;
}

export async function getOrCreateDeviceId(): Promise<string> {
  const existing = await storageGet<string>(DEVICE_ID_KEY);
  if (existing) return existing;
  const generated =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  await storageSet(DEVICE_ID_KEY, generated);
  return generated;
}
