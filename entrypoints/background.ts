import { defineBackground } from 'wxt/utils/define-background';
import { CircuitBreakerManager } from '../src/core/circuit-breaker';
import {
  LOOKUP_PORT_NAME,
  PENDING_POPUP_LOOKUP_KEY,
  type PortClientMessage,
  type PortServerMessage,
  type ProviderMetaDTO,
  type RpcRequest,
} from '../src/core/messaging';
import {
  isSameBaseLang,
  toBaseLang,
  vocabKey,
  type ConcreteLang,
  type DictionaryEntry,
} from '../src/core/models';
import { deinflectEn } from '../src/linguistics/deinflect-en';
import { deinflectJa } from '../src/linguistics/deinflect-ja';
import { LookupOrchestrator } from '../src/core/orchestrator';
import type { BuiltInBridgeRequest, BuiltInBridgeResponse } from '../src/core/provider-types';
import { ProviderRegistry } from '../src/core/registry';
import {
  getConfiguredSecretKeys,
  getProviderSecrets,
  getUserSettings,
  saveUserSettings,
  setProviderSecrets,
  setSettingsAccountSyncEnabled,
} from '../src/core/settings';
import { DictionaryApiDevProvider } from '../src/providers/dictionary/dictionaryapi-dev';
import { FreeDictionaryApiProvider } from '../src/providers/dictionary/freedictionaryapi';
import { JishoProvider } from '../src/providers/dictionary/jisho';
import { JotobaProvider } from '../src/providers/dictionary/jotoba';
import { MoedictProvider } from '../src/providers/dictionary/moedict';
import { StandardizedOfflineDictionaryProvider } from '../src/providers/dictionary/offline-unified';
import { WiktionaryProvider } from '../src/providers/dictionary/wiktionary';
import { validateHttpsUrl } from '../src/providers/sanitize';
import { BuiltInAiTranslationProvider } from '../src/providers/translation/builtin-ai';
import { MyMemoryTranslationProvider } from '../src/providers/translation/mymemory';
import { LookupCacheRepo } from '../src/storage/cache-repo';
import {
  exportVocabularyAnkiTsv,
  exportVocabularyCsv,
  exportVocabularyJson,
  formatEntryForExport,
  parseVocabularyImportJson,
  type ResolvedExportEntry,
} from '../src/storage/export-import';
import { DictionaryPackManager } from '../src/storage/pack-manager';
import { VocabularyRepo } from '../src/storage/vocabulary-repo';
import { SyncManager } from '../src/sync/sync-manager';

const ALARM_PERIODIC_SYNC = 'glossa-periodic-sync';
const ALARM_CACHE_PRUNE = 'glossa-cache-prune';
const CONTEXT_MENU_ID = 'glossa-lookup-selection';
const TAB_HINT_SESSION_KEY = 'glossa_tab_lang_hints_v1';

function createRegistry(): ProviderRegistry {
  const registry = new ProviderRegistry();
  // Translation providers
  registry.register(new BuiltInAiTranslationProvider());
  registry.register(new MyMemoryTranslationProvider());
  // Dictionary providers
  registry.register(new StandardizedOfflineDictionaryProvider());
  registry.register(new DictionaryApiDevProvider());
  registry.register(new FreeDictionaryApiProvider());
  registry.register(new MoedictProvider());
  registry.register(new JotobaProvider());
  registry.register(new JishoProvider());
  registry.register(new WiktionaryProvider());
  return registry;
}

let offscreenCreating: Promise<void> | null = null;

async function ensureOffscreenDocument(): Promise<void> {
  if (!chrome.offscreen) return;
  const offscreenUrl = chrome.runtime.getURL('offscreen.html');

  // Check if already open
  if (typeof chrome.runtime.getContexts === 'function') {
    const existing = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
      documentUrls: [offscreenUrl],
    });
    if (existing.length > 0) return;
  }

  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }

  offscreenCreating = chrome.offscreen
    .createDocument({
      url: 'offscreen.html',
      reasons: [chrome.offscreen.Reason.DOM_SCRAPING, chrome.offscreen.Reason.AUDIO_PLAYBACK],
      justification:
        'Host browser Built-in Translator/LanguageDetector Window APIs on HTTP/restricted pages and proxy pronunciation audio when host CSP blocks media.',
    })
    .finally(() => {
      offscreenCreating = null;
    });

  await offscreenCreating;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function focusOrOpenTab(url: string): Promise<void> {
  const baseUrl = url.split('#')[0]!;
  const existing = await chrome.tabs.query({ url: `${baseUrl}*` });
  if (existing[0]?.id) {
    await chrome.tabs.update(existing[0].id, { active: true, url });
    if (existing[0].windowId) {
      await chrome.windows?.update(existing[0].windowId, { focused: true });
    }
    return;
  }
  await chrome.tabs.create({ url });
}

function mapLangToTtsLocale(lang: ConcreteLang): string {
  if (lang === 'en') return 'en-US';
  if (lang === 'ja') return 'ja-JP';
  return 'zh-CN';
}

function isValidTabId(tabId: unknown): tabId is number {
  return typeof tabId === 'number' && Number.isInteger(tabId) && tabId >= 0;
}

function isLikelyNonInjectableUrl(rawUrl?: string): boolean {
  if (!rawUrl) return true;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
    if (/\.pdf$/i.test(u.pathname)) return true;
  } catch {
    return true;
  }
  return false;
}

async function getTabLangHint(tabId?: number): Promise<ConcreteLang | undefined> {
  if (!isValidTabId(tabId) || !chrome.storage?.session) return undefined;
  const res = await chrome.storage.session.get(TAB_HINT_SESSION_KEY);
  const map = (res[TAB_HINT_SESSION_KEY] ?? {}) as Record<string, ConcreteLang>;
  return map[String(tabId)];
}

export default defineBackground(() => {
  const registry = createRegistry();
  const circuitBreaker = new CircuitBreakerManager();
  const cache = new LookupCacheRepo();
  const vocabRepo = new VocabularyRepo();
  const packManager = new DictionaryPackManager();
  const syncManager = new SyncManager(vocabRepo);

  const orchestrator = new LookupOrchestrator({
    registry,
    circuitBreaker,
    cache,
    vocabulary: vocabRepo,
  });

  async function invokeBuiltInBridge(
    req: BuiltInBridgeRequest,
    preferredTabId?: number,
    tabHasBuiltIn?: boolean,
  ): Promise<BuiltInBridgeResponse> {
    // Path A: Try invoking directly in the content-script Window context if capable (HTTPS page)
    if (isValidTabId(preferredTabId) && tabHasBuiltIn) {
      try {
        const res = (await chrome.tabs.sendMessage(preferredTabId, {
          type: 'CONTENT_BUILTIN_AI',
          payload: req,
        })) as BuiltInBridgeResponse | undefined;
        if (res && (res.ok || res.errorCode === 'DOWNLOAD_REQUIRED')) {
          return res;
        }
      } catch {
        // Fall through to Offscreen Document
      }
    }

    // Path B: Fallback to ephemeral Offscreen Document (chrome-extension:// secure context)
    try {
      await ensureOffscreenDocument();
      const res = (await chrome.runtime.sendMessage({
        type: 'OFFSCREEN_BUILTIN_AI',
        payload: req,
      })) as BuiltInBridgeResponse | undefined;
      if (res) return res;
    } catch {
      // Unavailable
    }

    return { ok: false, availability: 'unavailable', errorCode: 'UNAVAILABLE' };
  }

  // Lifecycle: install / startup
  chrome.runtime.onInstalled.addListener(() => {
    void packManager.hydrateBundledCorePacks();

    chrome.contextMenus?.removeAll(() => {
      chrome.contextMenus?.create({
        id: CONTEXT_MENU_ID,
        title: 'Look up "%s" in Glossa',
        contexts: ['selection'],
      });
    });

    void getUserSettings().then((settings) => {
      chrome.alarms?.create(ALARM_PERIODIC_SYNC, {
        periodInMinutes: Math.max(5, settings.sync.intervalMinutes || 15),
      });
      chrome.alarms?.create(ALARM_CACHE_PRUNE, { periodInMinutes: 60 * 6 });
    });
  });

  chrome.runtime.onStartup?.addListener(() => {
    void packManager.hydrateBundledCorePacks();
  });

  chrome.alarms?.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM_PERIODIC_SYNC) {
      void getUserSettings().then((s) => {
        if (s.sync.autoSync && s.sync.providerId !== 'disabled') {
          void syncManager.syncNow();
        }
      });
    } else if (alarm.name === ALARM_CACHE_PRUNE) {
      void cache.pruneExpired();
    }
  });

  let standalonePopupWindowId: number | null = null;

  async function openPopupLookupFallback(selectionText: string, windowId?: number): Promise<void> {
    const clean = selectionText.trim();
    if (!clean) return;

    // Persist pending query so toolbar popup picks it up immediately if openPopup succeeds
    try {
      await chrome.storage?.session?.set({
        [PENDING_POPUP_LOOKUP_KEY]: { text: clean, timestamp: Date.now() },
      });
    } catch {
      // Continue to URL query fallback
    }

    // 1. Prefer native toolbar popup (auto-dismisses cleanly on blur)
    if (typeof chrome.action?.openPopup === 'function') {
      try {
        const opts =
          typeof windowId === 'number' && windowId >= 0 ? { windowId } : undefined;
        await chrome.action.openPopup(opts);
        return;
      } catch {
        // Fall through to floating popup window (e.g. if user gesture expired or window disallows openPopup)
      }
    }

    // 2. Fallback: compact reusable floating popup window (works reliably on Edge/Chrome PDF viewers & file:// tabs)
    const popupUrl = chrome.runtime.getURL(
      `popup.html?q=${encodeURIComponent(clean)}&standalone=1`,
    );
    if (standalonePopupWindowId !== null && chrome.windows?.get) {
      try {
        const existingWin = await chrome.windows.get(standalonePopupWindowId, { populate: true });
        const targetTabId = existingWin.tabs?.[0]?.id;
        if (isValidTabId(targetTabId)) {
          await chrome.tabs.update(targetTabId, { url: popupUrl });
          await chrome.windows.update(standalonePopupWindowId, { focused: true });
          return;
        }
      } catch {
        standalonePopupWindowId = null;
      }
    }

    if (chrome.windows?.create) {
      const created = await chrome.windows.create({
        url: popupUrl,
        type: 'popup',
        width: 536,
        height: 480,
        focused: true,
      });
      standalonePopupWindowId = created?.id ?? null;
    }
  }

  chrome.contextMenus?.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== CONTEXT_MENU_ID) return;
    const selectionText = (info.selectionText ?? '').trim();
    if (!selectionText) return;

    const tabId = tab?.id;
    const targetUrl = info.pageUrl || tab?.url;

    // Edge/Chrome PDF viewers pass tab.id === -1 (TAB_ID_NONE) or non-injectable PDF/file URLs:
    // invoke popup fallback immediately while user gesture is still active.
    if (!isValidTabId(tabId) || isLikelyNonInjectableUrl(targetUrl)) {
      void openPopupLookupFallback(selectionText, tab?.windowId);
      return;
    }

    void (async () => {
      try {
        const frameOpts =
          typeof info.frameId === 'number' && info.frameId >= 0
            ? { frameId: info.frameId }
            : undefined;
        const res = (await chrome.tabs.sendMessage(
          tabId,
          { type: 'CONTENT_TRIGGER_LOOKUP', selectionText },
          frameOpts,
        )) as { ok?: boolean } | undefined;
        if (!res?.ok) {
          await openPopupLookupFallback(selectionText, tab?.windowId);
        }
      } catch {
        // Content script absent (e.g. HTTP PDF without .pdf suffix like arxiv.org/pdf/..., or pre-install tab)
        await openPopupLookupFallback(selectionText, tab?.windowId);
      }
    })();
  });

  // Streaming Port for lookups with AbortController cancellation
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== LOOKUP_PORT_NAME) return;
    const activeControllers = new Map<string, AbortController>();
    const tabId = port.sender?.tab?.id;

    const safePost = (msg: PortServerMessage) => {
      try {
        port.postMessage(msg);
      } catch {
        // Port already disconnected
      }
    };

    port.onDisconnect.addListener(() => {
      for (const ctrl of activeControllers.values()) {
        ctrl.abort(new Error('Port disconnected'));
      }
      activeControllers.clear();
    });

    port.onMessage.addListener((rawMsg: unknown) => {
      const msg = rawMsg as PortClientMessage;
      if (msg.type === 'LOOKUP_CANCEL') {
        const ctrl = activeControllers.get(msg.requestId);
        if (ctrl) {
          ctrl.abort(new Error('Cancelled by client'));
          activeControllers.delete(msg.requestId);
        }
        return;
      }

      if (msg.type === 'LOOKUP_START') {
        // Cancel any superseded in-flight request on this port
        for (const [oldId, oldCtrl] of activeControllers.entries()) {
          oldCtrl.abort(new Error('Superseded by newer lookup'));
          activeControllers.delete(oldId);
        }

        const controller = new AbortController();
        activeControllers.set(msg.requestId, controller);

        void (async () => {
          try {
            const tabHint = await getTabLangHint(tabId);

            const response = await orchestrator.execute(
              msg.payload,
              controller.signal,
              {
                onPartial: (partial) => {
                  safePost({ type: 'LOOKUP_PARTIAL', requestId: msg.requestId, response: partial });
                },
                invokeWindowBuiltIn: (bridgeReq) =>
                  invokeBuiltInBridge(
                    bridgeReq,
                    tabId,
                    msg.payload.windowCapabilities?.hasBuiltInTranslator,
                  ),
              },
              tabHint,
            );

            if (!controller.signal.aborted) {
              safePost({ type: 'LOOKUP_COMPLETE', requestId: msg.requestId, response });
            }
          } catch (err) {
            if (!controller.signal.aborted) {
              safePost({
                type: 'LOOKUP_ERROR',
                requestId: msg.requestId,
                code: 'LOOKUP_FAILED',
                message: err instanceof Error ? err.message : String(err),
              });
            }
          } finally {
            activeControllers.delete(msg.requestId);
          }
        })();
      }
    });
  });

  // Unary RPC handler
  chrome.runtime.onMessage.addListener((rawMsg: unknown, _sender, sendResponse) => {
    const msg = rawMsg as RpcRequest;
    if (!msg || typeof msg !== 'object' || !('type' in msg)) return false;
    // Let offscreen/content messages pass through to their own listeners
    if (
      msg.type === 'OFFSCREEN_BUILTIN_AI' ||
      msg.type === 'OFFSCREEN_PLAY_AUDIO' ||
      msg.type === 'CONTENT_TRIGGER_LOOKUP' ||
      msg.type === 'CONTENT_BUILTIN_AI'
    ) {
      return false;
    }

    void handleRpc(msg)
      .then((result) => sendResponse(result))
      .catch((err) =>
        sendResponse({ __glossaError: err instanceof Error ? err.message : String(err) }),
      );
    return true;
  });

  async function handleRpc(msg: RpcRequest): Promise<unknown> {
    switch (msg.type) {
      case 'GET_SETTINGS':
        return getUserSettings();

      case 'SAVE_SETTINGS': {
        const updated = await saveUserSettings(msg.patch);
        if (msg.patch.providerConfigs || msg.patch.disabledProviders || msg.patch.routingOverrides) {
          await cache.clearProvider();
          circuitBreaker.reset();
        }
        return updated;
      }

      case 'SET_SETTINGS_ACCOUNT_SYNC':
        await setSettingsAccountSyncEnabled(msg.enabled);
        return syncManager.getStatus();

      case 'SET_PROVIDER_SECRETS':
        await setProviderSecrets(msg.providerId, msg.secrets);
        await cache.clearProvider(msg.providerId);
        circuitBreaker.reset(msg.providerId);
        return { ok: true };

      case 'LIST_PROVIDERS': {
        const [settings, secretSummary] = await Promise.all([
          getUserSettings(),
          getConfiguredSecretKeys(),
        ]);
        const disabled = new Set(settings.disabledProviders);
        return registry.listAll().map(
          (p): ProviderMetaDTO => ({
            id: p.id,
            name: p.name,
            description: p.description,
            kind: p.kind,
            locality: p.locality,
            requiresApiKey: p.requiresApiKey,
            supportedPairs: p.supportedPairs,
            configSchema: p.configSchema,
            enabled: !disabled.has(p.id),
            configuredSecrets: secretSummary[p.id] ?? [],
          }),
        );
      }

      case 'LIST_ROUTING_PAIRS': {
        const settings = await getUserSettings();
        return registry.listRoutingPairs(settings);
      }

      case 'CHECK_PROVIDER_HEALTH': {
        const provider = registry.get(msg.providerId);
        if (!provider) return { ok: false, status: 'unavailable', message: 'Unknown provider' };
        const [settings, secrets] = await Promise.all([
          getUserSettings(),
          getProviderSecrets(msg.providerId),
        ]);
        const controller = new AbortController();
        return provider.healthCheck({
          config: settings.providerConfigs[msg.providerId] ?? {},
          secrets,
          signal: controller.signal,
          invokeWindowBuiltIn: (bReq) => invokeBuiltInBridge(bReq),
        });
      }

      case 'VOCAB_LIST':
        return vocabRepo.list(msg.filter);

      case 'VOCAB_UPSERT':
        return vocabRepo.upsert(msg.item);

      case 'VOCAB_DELETE':
        await vocabRepo.delete(msg.sourceLang, msg.term);
        return { ok: true };

      case 'VOCAB_EXPORT': {
        const items = await vocabRepo.list();
        if (msg.format === 'json') return exportVocabularyJson(items);

        const settings = await getUserSettings();
        const targetLang = msg.targetLang ?? settings.targetLang;
        const offlineProvider = registry.getDictionary('offline-dict');
        const resolved: Record<string, ResolvedExportEntry> = {};
        const ctrl = new AbortController();
        const ctx = { config: {}, secrets: {}, signal: ctrl.signal };

        for (const item of items) {
          const sameBase = isSameBaseLang(item.sourceLang, targetLang);
          const mode: 'bilingual' | 'monolingual' = sameBase ? 'monolingual' : 'bilingual';
          const effectiveTarget = sameBase ? item.sourceLang : targetLang;
          let entry: DictionaryEntry | undefined;

          if (offlineProvider) {
            const candidates =
              toBaseLang(item.sourceLang) === 'en'
                ? deinflectEn(item.term)
                : toBaseLang(item.sourceLang) === 'ja'
                  ? deinflectJa(item.term)
                  : [];
            const entries = await offlineProvider
              .lookup(
                {
                  word: item.term,
                  candidates,
                  sourceLang: item.sourceLang,
                  targetLang: effectiveTarget,
                  mode,
                },
                ctx,
              )
              .catch(() => []);
            entry = entries[0];
          }

          if (!entry) {
            const chain = registry.resolveDictionaryChain(
              item.sourceLang,
              effectiveTarget,
              mode,
              settings,
              {},
            );
            const cacheKey = cache.buildKey({
              kind: 'dict',
              mode,
              src: item.sourceLang,
              tgt: effectiveTarget,
              q: item.sourceLang === 'en' ? item.term.toLowerCase() : item.term,
              chain: chain.map((p) => p.id).join(','),
            });
            const cached = await cache.get<DictionaryEntry[]>(cacheKey);
            entry = cached?.[0];
          }

          resolved[vocabKey(item)] = formatEntryForExport(entry);
        }

        if (msg.format === 'csv') return exportVocabularyCsv(items, targetLang, resolved);
        return exportVocabularyAnkiTsv(items, resolved);
      }

      case 'VOCAB_IMPORT_JSON': {
        const { validItems, skipped } = parseVocabularyImportJson(msg.content);
        let imported = 0;
        for (const item of validItems) {
          await vocabRepo.upsert(item);
          imported++;
        }
        return { imported, skipped };
      }

      case 'SPEAK_TTS': {
        if (!chrome.tts?.speak) return { ok: false };
        chrome.tts.stop();
        chrome.tts.speak(msg.text, {
          lang: mapLangToTtsLocale(msg.lang),
          rate: Math.max(0.4, Math.min(2.0, msg.rate || 1.0)),
        });
        return { ok: true };
      }

      case 'PLAY_AUDIO_URL': {
        const safeUrl = validateHttpsUrl(msg.url);
        if (!safeUrl) return { ok: false };
        try {
          await ensureOffscreenDocument();
          return await chrome.runtime.sendMessage({
            type: 'OFFSCREEN_PLAY_AUDIO',
            url: safeUrl,
          });
        } catch {
          return { ok: false };
        }
      }

      case 'PACKS_STATUS':
        return packManager.getStatus();

      case 'PACKS_HYDRATE_CORE':
        await packManager.hydrateBundledCorePacks();
        return { ok: true };

      case 'PACKS_DOWNLOAD':
        void packManager
          .downloadPack(msg.packId)
          .then(() => cache.clearProvider())
          .catch(() => {});
        return { started: true };

      case 'PACKS_CANCEL_DOWNLOAD':
        packManager.cancelDownload(msg.packId);
        return { ok: true };

      case 'PACKS_DELETE':
        await packManager.deletePack(msg.packId);
        await cache.clearProvider();
        return { ok: true };

      case 'PACKS_TOGGLE':
        await packManager.setPackEnabled(msg.packId, msg.enabled);
        await cache.clearProvider();
        return { ok: true };

      case 'PACKS_IMPORT_ARCHIVE': {
        const bytes = base64ToUint8Array(msg.bytesBase64);
        const imported = await packManager.importCustomArchive(bytes, msg.filename);
        await cache.clearProvider();
        return imported;
      }

      case 'CACHE_CLEAR':
        await cache.clearProvider();
        return { ok: true };

      case 'SYNC_STATUS':
        return syncManager.getStatus();

      case 'SYNC_NOW':
        return syncManager.syncNow();

      case 'SYNC_IF_STALE':
        return syncManager.syncIfStale(msg.maxAgeMs);

      case 'SYNC_TEST':
        return syncManager.testConnection(msg.providerId);

      case 'ONEDRIVE_SIGN_IN':
        return syncManager.signInOneDrive(msg.clientId);

      case 'ONEDRIVE_SIGN_OUT':
        return syncManager.signOutOneDrive();

      case 'OPEN_VOCABULARY': {
        const url = chrome.runtime.getURL('vocabulary.html');
        await focusOrOpenTab(url);
        return { ok: true };
      }

      case 'OPEN_SETTINGS': {
        const hash = msg.tab ? `#${msg.tab}` : '';
        const url = chrome.runtime.getURL(`settings.html${hash}`);
        await focusOrOpenTab(url);
        return { ok: true };
      }

      default:
        throw new Error(`Unhandled RPC message type`);
    }
  }
});
