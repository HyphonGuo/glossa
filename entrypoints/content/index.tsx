import { createRoot, type Root } from 'react-dom/client';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import '../../src/ui/styles/shadow-popover.css';
import {
  LOOKUP_PORT_NAME,
  sendRpc,
  type PortServerMessage,
  type RpcRequest,
} from '../../src/core/messaging';
import type { ConcreteLang, LookupMode, LookupResponse, VocabularyItem } from '../../src/core/models';
import { DEFAULT_USER_SETTINGS, type UserSettings } from '../../src/core/settings';
import { extractContextSentence } from '../../src/linguistics/classifier';
import {
  hasWindowBuiltInDetector,
  hasWindowBuiltInTranslator,
  runBuiltInAiInWindow,
} from '../../src/providers/translation/builtin-ai';
import { PopoverApp, type PopoverTriggerState } from './popover/PopoverApp';

function getPageLang(anchorNode: Node | null): string {
  let el: HTMLElement | null =
    anchorNode instanceof HTMLElement ? anchorNode : anchorNode?.parentElement ?? null;
  while (el) {
    if (el.lang) return el.lang;
    el = el.parentElement;
  }
  const meta = document.querySelector<HTMLMetaElement>('meta[http-equiv="content-language" i]');
  return document.documentElement.lang || meta?.content || '';
}

function getBlockContext(anchorNode: Node | null, selectedText: string, pageLang: string): string {
  let el: HTMLElement | null =
    anchorNode instanceof HTMLElement ? anchorNode : anchorNode?.parentElement ?? null;
  const blockTags = new Set(['P', 'LI', 'DIV', 'TD', 'TH', 'BLOCKQUOTE', 'ARTICLE', 'SECTION', 'H1', 'H2', 'H3', 'H4']);
  while (el && !blockTags.has(el.tagName) && el.parentElement) {
    el = el.parentElement;
  }
  const rawBlock = el?.innerText ?? selectedText;
  return extractContextSentence(rawBlock, selectedText, pageLang || 'en');
}

function serializeRect(rect: DOMRect) {
  return {
    top: rect.top,
    left: rect.left,
    bottom: rect.bottom,
    right: rect.right,
    width: rect.width,
    height: rect.height,
  };
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  cssInjectionMode: 'ui',

  async main(ctx) {
    let settings: UserSettings = structuredClone(DEFAULT_USER_SETTINGS);
    try {
      settings = await sendRpc({ type: 'GET_SETTINGS' });
    } catch {
      // Extension context may be initializing
    }

    const hostname = window.location.hostname.toLowerCase();
    const isSiteDisabled = () =>
      settings.disabledDomains.some(
        (d) => hostname === d.toLowerCase() || hostname.endsWith(`.${d.toLowerCase()}`),
      );

    let state: PopoverTriggerState = {
      phase: 'hidden',
      anchorRect: null,
      text: '',
      contextSentence: '',
      pageLang: '',
      tempSourceLang: undefined,
      tempTargetLang: undefined,
      tempMode: undefined,
      loading: false,
      response: null,
      errorMessage: null,
    };

    let reactRoot: Root | null = null;
    let lookupPort: chrome.runtime.Port | null = null;
    let activeRequestId = '';
    let reqCounter = 0;

    function ensurePort(): chrome.runtime.Port {
      if (lookupPort) return lookupPort;
      const port = chrome.runtime.connect({ name: LOOKUP_PORT_NAME });
      port.onDisconnect.addListener(() => {
        lookupPort = null;
      });
      port.onMessage.addListener((rawMsg: unknown) => {
        const msg = rawMsg as PortServerMessage;
        if (msg.requestId !== activeRequestId) return;

        if (msg.type === 'LOOKUP_PARTIAL') {
          const prev = state.response;
          state = {
            ...state,
            response: {
              requestId: msg.requestId,
              query: state.text,
              mode:
                prev?.mode ??
                state.tempMode ??
                (msg.response.dictionaryEntries?.length ? 'dictionary' : 'translation'),
              sourceLang: prev?.sourceLang ?? state.tempSourceLang ?? 'en',
              targetLang: prev?.targetLang ?? state.tempTargetLang ?? settings.targetLang,
              dictionaryEntries: msg.response.dictionaryEntries ?? prev?.dictionaryEntries ?? [],
              translation: msg.response.translation ?? prev?.translation,
              savedItem: prev?.savedItem,
              timingMs: prev?.timingMs ?? 0,
            } as LookupResponse,
          };
          rerender();
        } else if (msg.type === 'LOOKUP_COMPLETE') {
          state = {
            ...state,
            loading: false,
            response: msg.response,
            errorMessage: null,
          };
          rerender();
        } else if (msg.type === 'LOOKUP_ERROR') {
          state = {
            ...state,
            loading: false,
            errorMessage: msg.message,
          };
          rerender();
        }
      });
      lookupPort = port;
      return port;
    }

    function postToPort(message: unknown): void {
      try {
        ensurePort().postMessage(message);
      } catch {
        // Recover seamlessly if the previous port disconnected across a Service Worker restart
        lookupPort = null;
        try {
          ensurePort().postMessage(message);
        } catch {
          state = {
            ...state,
            loading: false,
            errorMessage: 'Extension reconnecting — please try again.',
          };
          rerender();
        }
      }
    }

    function dispatchLookup(opts: {
      text?: string;
      contextSentence?: string;
      pageLang?: string;
      anchorRect?: PopoverTriggerState['anchorRect'];
      modeOverride?: LookupMode;
      sourceLangOverride?: ConcreteLang | null;
      targetLangOverride?: ConcreteLang | null;
      isFreshSelection?: boolean;
    }) {
      const text = (opts.text ?? state.text).trim();
      if (!text) return;

      const reqId = `req-${Date.now()}-${++reqCounter}`;

      // Fresh selections always reset temporary hover language overrides back to auto + saved default
      const nextTempSource = opts.isFreshSelection
        ? undefined
        : opts.sourceLangOverride === null
          ? undefined
          : opts.sourceLangOverride ?? state.tempSourceLang;

      const nextTempTarget = opts.isFreshSelection
        ? undefined
        : opts.targetLangOverride === null
          ? undefined
          : opts.targetLangOverride ?? state.tempTargetLang;

      const nextTempMode = opts.isFreshSelection
        ? undefined
        : opts.modeOverride ?? state.tempMode;

      if (activeRequestId) {
        postToPort({ type: 'LOOKUP_CANCEL', requestId: activeRequestId });
      }
      activeRequestId = reqId;
      const keepPrev =
        !opts.isFreshSelection &&
        (Boolean(opts.modeOverride) ||
          opts.sourceLangOverride !== undefined ||
          opts.targetLangOverride !== undefined);
      state = {
        ...state,
        phase: 'open',
        text,
        contextSentence: opts.contextSentence ?? state.contextSentence,
        pageLang: opts.pageLang ?? state.pageLang,
        anchorRect: opts.anchorRect ?? state.anchorRect,
        tempSourceLang: nextTempSource,
        tempTargetLang: nextTempTarget,
        tempMode: nextTempMode,
        loading: true,
        response: keepPrev ? state.response : null,
        errorMessage: null,
      };
      rerender();

      postToPort({
        type: 'LOOKUP_START',
        requestId: reqId,
        payload: {
          requestId: reqId,
          text,
          contextSentence: state.contextSentence,
          pageLang: state.pageLang,
          modeOverride: nextTempMode,
          sourceLangOverride: nextTempSource,
          targetLangOverride: nextTempTarget,
          windowCapabilities: {
            hasBuiltInTranslator: hasWindowBuiltInTranslator(),
            hasBuiltInDetector: hasWindowBuiltInDetector(),
          },
        },
      });
    }

    function closePopover() {
      if (activeRequestId && lookupPort) {
        try {
          lookupPort.postMessage({ type: 'LOOKUP_CANCEL', requestId: activeRequestId });
        } catch {
          lookupPort = null;
        }
        activeRequestId = '';
      }
      state = {
        ...state,
        phase: 'hidden',
        loading: false,
        tempSourceLang: undefined,
        tempTargetLang: undefined,
        tempMode: undefined,
      };
      rerender();
    }

    function handleSavedStateChange(item: VocabularyItem | undefined) {
      if (state.response) {
        state = {
          ...state,
          response: {
            ...state.response,
            savedItem: item,
          },
        };
        rerender();
      }
    }

    function rerender() {
      if (!reactRoot) return;
      reactRoot.render(
        <PopoverApp
          state={state}
          defaultTargetLang={settings.targetLang}
          defaultMode={settings.defaultMode}
          theme={settings.theme}
          tonePalette={settings.tonePalette}
          slowSpeechRate={settings.speechRateSlow}
          onExpandFromIcon={() => dispatchLookup({ isFreshSelection: true })}
          onClose={closePopover}
          onRequestLookup={(opts) => dispatchLookup(opts)}
          onSavedStateChange={handleSavedStateChange}
        />,
      );
    }

    const ui = await createShadowRootUi(ctx, {
      name: 'glossa-popover',
      anchor: () => document.documentElement,
      position: 'overlay',
      zIndex: 2147483647,
      isolateEvents: ['keydown', 'keyup', 'keypress', 'mousedown', 'click'],
      onMount(container) {
        const wrapper = document.createElement('div');
        container.append(wrapper);
        reactRoot = createRoot(wrapper);
        rerender();
        return reactRoot;
      },
      onRemove(root) {
        root?.unmount();
        reactRoot = null;
      },
    });
    ui.mount();

    let lastContextPoint = { x: Math.round(window.innerWidth / 2), y: 120 };

    function triggerFromCurrentSelection(forceOpen = false, fallbackText?: string): boolean {
      if (isSiteDisabled() && !forceOpen) return false;
      const sel = window.getSelection();
      const hasRange = Boolean(sel && !sel.isCollapsed && sel.rangeCount > 0);
      const selText = hasRange ? sel!.toString().trim() : '';
      const text = selText || (forceOpen ? (fallbackText ?? '').trim() : '');
      if (!text || text.length > 2000) return false;

      // Skip password inputs
      const activeEl = document.activeElement as HTMLInputElement | null;
      if (activeEl?.tagName === 'INPUT' && activeEl.type === 'password') return false;

      let serializedRect: NonNullable<PopoverTriggerState['anchorRect']>;
      if (hasRange) {
        const rect = sel!.getRangeAt(0).getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
          if (!forceOpen) return false;
          serializedRect = {
            top: lastContextPoint.y,
            left: lastContextPoint.x,
            bottom: lastContextPoint.y,
            right: lastContextPoint.x,
            width: 0,
            height: 0,
          };
        } else {
          serializedRect = serializeRect(rect);
        }
      } else {
        if (!forceOpen) return false;
        serializedRect = {
          top: lastContextPoint.y,
          left: lastContextPoint.x,
          bottom: lastContextPoint.y,
          right: lastContextPoint.x,
          width: 0,
          height: 0,
        };
      }

      const anchorNode = hasRange ? sel!.anchorNode : null;
      const pageLang = getPageLang(anchorNode);
      const contextSentence = anchorNode ? getBlockContext(anchorNode, text, pageLang) : text;

      if (forceOpen || settings.triggerMode === 'instant') {
        dispatchLookup({
          text,
          contextSentence,
          pageLang,
          anchorRect: serializedRect,
          isFreshSelection: true,
        });
      } else if (settings.triggerMode === 'icon') {
        state = {
          ...state,
          phase: 'icon',
          text,
          contextSentence,
          pageLang,
          anchorRect: serializedRect,
          tempSourceLang: undefined,
          tempTargetLang: undefined,
        };
        rerender();
      }
      return true;
    }

    const onContextMenu = (evt: MouseEvent) => {
      lastContextPoint = { x: evt.clientX, y: evt.clientY };
    };

    const onMouseUp = (evt: MouseEvent) => {
      if (evt.button !== 0) return;
      const composed = evt.composedPath();
      if (composed.some((n) => n instanceof Element && n.tagName.toLowerCase() === 'glossa-popover')) {
        return;
      }

      if (settings.triggerMode === 'manual') return;

      setTimeout(() => {
        triggerFromCurrentSelection(false);
      }, 10);
    };

    const onMouseDown = (evt: MouseEvent) => {
      const composed = evt.composedPath();
      if (composed.some((n) => n instanceof Element && n.tagName.toLowerCase() === 'glossa-popover')) {
        return;
      }
      if (state.phase === 'icon') {
        state = { ...state, phase: 'hidden' };
        rerender();
      } else if (state.phase === 'open') {
        closePopover();
      }
    };

    document.addEventListener('contextmenu', onContextMenu, true);
    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('mousedown', onMouseDown);

    // Handle context menu triggers and Built-in AI Window bridge requests
    const onMessage = (
      msg: RpcRequest,
      _sender: chrome.runtime.MessageSender,
      sendResponse: (res: unknown) => void,
    ) => {
      if (msg.type === 'CONTENT_TRIGGER_LOOKUP') {
        const ok = triggerFromCurrentSelection(true, msg.selectionText);
        sendResponse({ ok });
        return false;
      }
      if (msg.type === 'CONTENT_BUILTIN_AI') {
        void runBuiltInAiInWindow(msg.payload)
          .then((res) => sendResponse(res))
          .catch((err) =>
            sendResponse({
              ok: false,
              errorCode: 'UNAVAILABLE',
              errorMessage: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;
      }
      return false;
    };
    chrome.runtime.onMessage.addListener(onMessage);

    // Live-react to settings changes (both browser-synced across devices & local fallback)
    const onStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if ((areaName === 'sync' || areaName === 'local') && changes.glossa_settings_v1?.newValue) {
        settings = {
          ...DEFAULT_USER_SETTINGS,
          ...(changes.glossa_settings_v1.newValue as UserSettings),
        };
        rerender();
      }
    };
    chrome.storage.onChanged.addListener(onStorageChange);

    ctx.onInvalidated(() => {
      document.removeEventListener('contextmenu', onContextMenu, true);
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('mousedown', onMouseDown);
      chrome.runtime.onMessage.removeListener(onMessage);
      chrome.storage.onChanged.removeListener(onStorageChange);
      lookupPort?.disconnect();
    });
  },
});
