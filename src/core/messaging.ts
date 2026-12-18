import type {
  ConcreteLang,
  LookupRequest,
  LookupResponse,
  VocabularyItem,
} from './models';
import type {
  BuiltInBridgeRequest,
  BuiltInBridgeResponse,
  ConfigFieldSchema,
  ProviderHealth,
} from './provider-types';
import type { RoutingPairDTO } from './registry';
import type { UserSettings } from './settings';
import type { OfflinePackId, PackRecord } from '../storage/db';

export type { RoutingPairDTO };

export const LOOKUP_PORT_NAME = 'glossa-lookup';
export const PENDING_POPUP_LOOKUP_KEY = 'glossa_pending_popup_lookup_v1';

export type PortClientMessage =
  | { type: 'LOOKUP_START'; requestId: string; payload: LookupRequest }
  | { type: 'LOOKUP_CANCEL'; requestId: string };

export type PortServerMessage =
  | { type: 'LOOKUP_PARTIAL'; requestId: string; response: Partial<LookupResponse> }
  | { type: 'LOOKUP_COMPLETE'; requestId: string; response: LookupResponse }
  | { type: 'LOOKUP_ERROR'; requestId: string; code: string; message: string };

export interface ProviderMetaDTO {
  id: string;
  name: string;
  description: string;
  kind: 'translation' | 'dictionary';
  locality: 'offline' | 'on-device-ai' | 'cloud';
  requiresApiKey: boolean;
  supportedPairs: string[];
  configSchema: ConfigFieldSchema[];
  enabled: boolean;
  configuredSecrets: string[];
}

export interface SyncStatusDTO {
  providerId: string;
  lastSyncedAt: number | null;
  lastError: string | null;
  syncing: boolean;
  needsReconnect?: boolean;
  settingsSync: {
    enabled: boolean;
    available: boolean;
    usedBytes: number;
    maxBytes: number;
  };
  onedrive: {
    connected: boolean;
    accountName?: string;
    accountEmail?: string;
    redirectUri: string;
    hasBuiltInClientId: boolean;
  };
}

export type RpcRequest =
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; patch: Partial<UserSettings> }
  | { type: 'SET_SETTINGS_ACCOUNT_SYNC'; enabled: boolean }
  | { type: 'SET_PROVIDER_SECRETS'; providerId: string; secrets: Record<string, string> }
  | { type: 'LIST_PROVIDERS' }
  | { type: 'LIST_ROUTING_PAIRS' }
  | { type: 'CHECK_PROVIDER_HEALTH'; providerId: string }
  | { type: 'VOCAB_LIST'; filter?: { query?: string; lang?: ConcreteLang } }
  | { type: 'VOCAB_UPSERT'; item: { term: string; sourceLang: ConcreteLang; createdAt?: number } }
  | { type: 'VOCAB_DELETE'; sourceLang: ConcreteLang; term: string }
  | { type: 'VOCAB_EXPORT'; format: 'json' | 'csv' | 'anki'; targetLang?: ConcreteLang }
  | { type: 'VOCAB_IMPORT_JSON'; content: string }
  | { type: 'SPEAK_TTS'; text: string; lang: ConcreteLang; rate: number }
  | { type: 'PLAY_AUDIO_URL'; url: string }
  | { type: 'PACKS_STATUS' }
  | { type: 'PACKS_HYDRATE_CORE' }
  | { type: 'PACKS_DOWNLOAD'; packId: OfflinePackId }
  | { type: 'PACKS_CANCEL_DOWNLOAD'; packId: string }
  | { type: 'PACKS_DELETE'; packId: string }
  | { type: 'PACKS_TOGGLE'; packId: string; enabled: boolean }
  | { type: 'PACKS_IMPORT_ARCHIVE'; filename: string; bytesBase64: string }
  | { type: 'CACHE_CLEAR' }
  | { type: 'SYNC_STATUS' }
  | { type: 'SYNC_NOW' }
  | { type: 'SYNC_IF_STALE'; maxAgeMs?: number }
  | { type: 'SYNC_TEST'; providerId: string }
  | { type: 'ONEDRIVE_SIGN_IN'; clientId?: string }
  | { type: 'ONEDRIVE_SIGN_OUT' }
  | { type: 'OPEN_VOCABULARY' }
  | { type: 'OPEN_SETTINGS'; tab?: string }
  | { type: 'OFFSCREEN_BUILTIN_AI'; payload: BuiltInBridgeRequest }
  | { type: 'OFFSCREEN_PLAY_AUDIO'; url: string }
  | { type: 'CONTENT_TRIGGER_LOOKUP'; selectionText?: string }
  | { type: 'CONTENT_BUILTIN_AI'; payload: BuiltInBridgeRequest };

export type RpcResponseMap = {
  GET_SETTINGS: UserSettings;
  SAVE_SETTINGS: UserSettings;
  SET_SETTINGS_ACCOUNT_SYNC: SyncStatusDTO;
  SET_PROVIDER_SECRETS: { ok: true };
  LIST_PROVIDERS: ProviderMetaDTO[];
  LIST_ROUTING_PAIRS: RoutingPairDTO[];
  CHECK_PROVIDER_HEALTH: ProviderHealth;
  VOCAB_LIST: VocabularyItem[];
  VOCAB_UPSERT: VocabularyItem;
  VOCAB_DELETE: { ok: true };
  VOCAB_EXPORT: { filename: string; mimeType: string; content: string };
  VOCAB_IMPORT_JSON: { imported: number; skipped: number };
  SPEAK_TTS: { ok: boolean };
  PLAY_AUDIO_URL: { ok: boolean };
  PACKS_STATUS: { packs: PackRecord[] };
  PACKS_HYDRATE_CORE: { ok: true };
  PACKS_DOWNLOAD: { started: true };
  PACKS_CANCEL_DOWNLOAD: { ok: true };
  PACKS_DELETE: { ok: true };
  PACKS_TOGGLE: { ok: true };
  PACKS_IMPORT_ARCHIVE: PackRecord;
  CACHE_CLEAR: { ok: true };
  SYNC_STATUS: SyncStatusDTO;
  SYNC_NOW: SyncStatusDTO;
  SYNC_IF_STALE: { changed: boolean; status: SyncStatusDTO };
  SYNC_TEST: ProviderHealth;
  ONEDRIVE_SIGN_IN: SyncStatusDTO;
  ONEDRIVE_SIGN_OUT: SyncStatusDTO;
  OPEN_VOCABULARY: { ok: true };
  OPEN_SETTINGS: { ok: true };
  OFFSCREEN_BUILTIN_AI: BuiltInBridgeResponse;
  OFFSCREEN_PLAY_AUDIO: { ok: boolean };
  CONTENT_TRIGGER_LOOKUP: { ok: true };
  CONTENT_BUILTIN_AI: BuiltInBridgeResponse;
};

export async function sendRpc<T extends RpcRequest['type']>(
  message: Extract<RpcRequest, { type: T }>,
): Promise<RpcResponseMap[T]> {
  const response = await chrome.runtime.sendMessage(message);
  if (response && typeof response === 'object' && '__glossaError' in response) {
    throw new Error(String((response as { __glossaError: string }).__glossaError));
  }
  return response as RpcResponseMap[T];
}

export interface ResilientLookupPort {
  postMessage(msg: PortClientMessage): void;
  disconnect(): void;
}

/**
 * MV3-safe lookup port client that transparently reconnects if the Background Service Worker
 * goes idle (30s) or reloads, preventing "Attempting to use a disconnected port object" errors.
 */
export function createResilientLookupPort(
  onMessage: (msg: PortServerMessage) => void,
  onError?: (message: string) => void,
): ResilientLookupPort {
  let port: chrome.runtime.Port | null = null;
  let closed = false;

  const ensureConnected = (): chrome.runtime.Port | null => {
    if (closed || typeof chrome === 'undefined' || !chrome.runtime?.connect) return null;
    if (port) return port;
    const next = chrome.runtime.connect({ name: LOOKUP_PORT_NAME });
    next.onDisconnect.addListener(() => {
      if (port === next) port = null;
    });
    next.onMessage.addListener((raw: unknown) => {
      onMessage(raw as PortServerMessage);
    });
    port = next;
    return next;
  };

  return {
    postMessage(msg: PortClientMessage) {
      if (closed) return;
      const active = ensureConnected();
      if (!active) return;
      try {
        active.postMessage(msg);
      } catch {
        // Port disconnected right before send — reconnect once cleanly
        port = null;
        const retried = ensureConnected();
        if (!retried) return;
        try {
          retried.postMessage(msg);
        } catch (err) {
          port = null;
          onError?.(err instanceof Error ? err.message : 'Extension reconnecting — try again.');
        }
      }
    },
    disconnect() {
      closed = true;
      if (port) {
        try {
          port.disconnect();
        } catch {
          // Already disconnected
        }
        port = null;
      }
    },
  };
}
