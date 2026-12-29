import type { ConcreteLang, DefaultLookupMode } from './models';

export type TriggerMode = 'icon' | 'instant' | 'manual';
export type ThemeMode = 'system' | 'light' | 'dark';
export type TonePalette = 'classic' | 'colorblind' | 'subtle';
export type SyncProviderId = 'onedrive' | 'disabled';

export interface UserSettings {
  targetLang: ConcreteLang;
  defaultMode: DefaultLookupMode;
  triggerMode: TriggerMode;
  theme: ThemeMode;
  tonePalette: TonePalette;
  disabledDomains: string[];
  speechRateSlow: number;
  /** Per-provider non-secret configuration keyed by providerId */
  providerConfigs: Record<string, Record<string, unknown>>;
  /** Disabled provider IDs */
  disabledProviders: string[];
  /** Optional custom provider routing order keyed by e.g. "dictionary:bilingual:en->zh" */
  routingOverrides: Record<string, string[]>;
  sync: {
    providerId: SyncProviderId;
    autoSync: boolean;
    intervalMinutes: number;
    /** Optional public Microsoft Entra SPA Client ID (non-secret; synced across devices) */
    onedriveClientId?: string;
  };
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  targetLang: 'zh-Hans',
  defaultMode: 'auto',
  triggerMode: 'icon',
  theme: 'system',
  tonePalette: 'classic',
  disabledDomains: [],
  speechRateSlow: 0.7,
  providerConfigs: {},
  disabledProviders: [],
  routingOverrides: {},
  sync: {
    providerId: 'disabled',
    autoSync: true,
    intervalMinutes: 15,
    onedriveClientId: '',
  },
};

export const SETTINGS_STORAGE_KEY = 'glossa_settings_v1';
const SETTINGS_SYNC_FLAG_KEY = 'glossa_settings_sync_enabled_v1';
const SECRETS_KEY = 'glossa_secrets';

/** Local-only secrets structure — NEVER included in SyncPayload, chrome.storage.sync, or exports */
export type ProviderSecretsMap = Record<string, Record<string, string>>;

function getLocalStorage(): chrome.storage.LocalStorageArea | null {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return chrome.storage.local;
  }
  return null;
}

function getSyncStorage(): chrome.storage.SyncStorageArea | null {
  if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
    return chrome.storage.sync;
  }
  return null;
}

const memoryLocalFallback = new Map<string, unknown>();
const memorySyncFallback = new Map<string, unknown>();

async function localGet<T>(key: string): Promise<T | undefined> {
  const area = getLocalStorage();
  if (area) {
    const res = await area.get(key);
    return res[key] as T | undefined;
  }
  return memoryLocalFallback.get(key) as T | undefined;
}

async function localSet(key: string, value: unknown): Promise<void> {
  const area = getLocalStorage();
  if (area) {
    await area.set({ [key]: value });
  } else {
    memoryLocalFallback.set(key, value);
  }
}

async function syncGet<T>(key: string): Promise<T | undefined> {
  const area = getSyncStorage();
  if (area) {
    try {
      const res = await area.get(key);
      return res[key] as T | undefined;
    } catch {
      return undefined;
    }
  }
  return memorySyncFallback.get(key) as T | undefined;
}

async function syncSet(key: string, value: unknown): Promise<void> {
  const area = getSyncStorage();
  if (area) {
    await area.set({ [key]: value });
  } else {
    memorySyncFallback.set(key, value);
  }
}

export async function isSettingsAccountSyncEnabled(): Promise<boolean> {
  const saved = await localGet<boolean>(SETTINGS_SYNC_FLAG_KEY);
  return saved !== false; // Enabled by default
}

export async function setSettingsAccountSyncEnabled(enabled: boolean): Promise<boolean> {
  await localSet(SETTINGS_SYNC_FLAG_KEY, enabled);
  if (enabled) {
    // Push current settings into browser sync so it stays up to date immediately
    const current = await getUserSettings();
    try {
      await syncSet(SETTINGS_STORAGE_KEY, current);
    } catch {
      // Browser sync may be unavailable in restricted/incognito profiles
    }
  }
  return enabled;
}

export async function getSettingsSyncStatus(): Promise<{
  enabled: boolean;
  available: boolean;
  usedBytes: number;
  maxBytes: number;
}> {
  const enabled = await isSettingsAccountSyncEnabled();
  const syncArea = getSyncStorage();
  if (!syncArea) {
    return { enabled, available: false, usedBytes: 0, maxBytes: 102_400 };
  }
  let usedBytes = 0;
  try {
    if (typeof syncArea.getBytesInUse === 'function') {
      usedBytes = await syncArea.getBytesInUse(SETTINGS_STORAGE_KEY);
    } else {
      const val = await syncGet<unknown>(SETTINGS_STORAGE_KEY);
      if (val !== undefined) {
        usedBytes = new TextEncoder().encode(SETTINGS_STORAGE_KEY + JSON.stringify(val)).byteLength;
      }
    }
  } catch {
    // Ignore quota probe errors
  }
  return { enabled, available: true, usedBytes, maxBytes: 102_400 };
}

function normalizeUserSettings(saved?: Partial<UserSettings>): UserSettings {
  if (!saved) return structuredClone(DEFAULT_USER_SETTINGS);
  const rawTarget = saved.targetLang as string | undefined;
  const targetLang: ConcreteLang =
    rawTarget === 'en' || rawTarget === 'ja' || rawTarget === 'zh-Hans'
      ? rawTarget
      : DEFAULT_USER_SETTINGS.targetLang;
  const defaultMode: DefaultLookupMode =
    saved.defaultMode === 'auto' ||
    saved.defaultMode === 'dictionary' ||
    saved.defaultMode === 'translation'
      ? saved.defaultMode
      : DEFAULT_USER_SETTINGS.defaultMode;
  const rawSyncProvider = saved.sync?.providerId as string | undefined;
  const syncProviderId: SyncProviderId =
    rawSyncProvider === 'onedrive' ? 'onedrive' : 'disabled';

  return {
    ...DEFAULT_USER_SETTINGS,
    ...saved,
    targetLang,
    defaultMode,
    sync: {
      ...DEFAULT_USER_SETTINGS.sync,
      ...(saved.sync ?? {}),
      providerId: syncProviderId,
      onedriveClientId:
        typeof saved.sync?.onedriveClientId === 'string'
          ? saved.sync.onedriveClientId.trim()
          : '',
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

export async function getUserSettings(): Promise<UserSettings> {
  const syncEnabled = await isSettingsAccountSyncEnabled();
  if (syncEnabled) {
    const synced = await syncGet<Partial<UserSettings>>(SETTINGS_STORAGE_KEY);
    return normalizeUserSettings(synced);
  }

  const localSaved = await localGet<Partial<UserSettings>>(SETTINGS_STORAGE_KEY);
  return normalizeUserSettings(localSaved);
}

export async function saveUserSettings(patch: Partial<UserSettings>): Promise<UserSettings> {
  const current = await getUserSettings();
  const next = normalizeUserSettings({
    ...current,
    ...patch,
    sync: patch.sync
      ? {
          ...current.sync,
          ...patch.sync,
        }
      : current.sync,
    providerConfigs: patch.providerConfigs
      ? { ...current.providerConfigs, ...patch.providerConfigs }
      : current.providerConfigs,
    routingOverrides: patch.routingOverrides
      ? { ...patch.routingOverrides }
      : current.routingOverrides,
  });

  // Always mirror locally for instant offline access
  await localSet(SETTINGS_STORAGE_KEY, next);
  if (await isSettingsAccountSyncEnabled()) {
    try {
      await syncSet(SETTINGS_STORAGE_KEY, next);
    } catch {
      // Graceful fallback to local copy if browser sync temporarily unavailable
    }
  }
  return next;
}

/**
 * Secrets (including OneDrive OAuth tokens) are stored exclusively in chrome.storage.local under `glossa_secrets`.
 */
export async function getAllSecrets(): Promise<ProviderSecretsMap> {
  return (await localGet<ProviderSecretsMap>(SECRETS_KEY)) ?? {};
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
  if (Object.keys(cleaned).length === 0) {
    delete all[providerId];
  } else {
    all[providerId] = cleaned;
  }
  await localSet(SECRETS_KEY, all);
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
