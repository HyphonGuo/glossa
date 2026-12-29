import {
  PauseCircle,
  PlayCircle,
  Search,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/ui/styles/extension-pages.css';
import {
  createResilientLookupPort,
  PENDING_POPUP_LOOKUP_KEY,
  sendRpc,
  type ResilientLookupPort,
} from '../../src/core/messaging';
import {
  type ConcreteLang,
  type LookupMode,
  type LookupResponse,
} from '../../src/core/models';
import { DEFAULT_USER_SETTINGS, type UserSettings } from '../../src/core/settings';
import { classifySelection } from '../../src/linguistics/classifier';
import { hasWindowBuiltInTranslator } from '../../src/providers/translation/builtin-ai';
import { LookupCard } from '../../src/ui/components/LookupCard';
import { useResolvedDarkMode } from '../../src/ui/lib/theme';
import { Button } from '../../src/ui/primitives/Button';
import { Input } from '../../src/ui/primitives/Input';

function PopupApp() {
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [query, setQuery] = useState('');
  const [manualMode, setManualMode] = useState<LookupMode | null>(null);
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<LookupResponse | null>(null);
  const [tempSourceLang, setTempSourceLang] = useState<ConcreteLang | undefined>(undefined);
  const [tempTargetLang, setTempTargetLang] = useState<ConcreteLang | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [activeDomain, setActiveDomain] = useState<string | null>(null);

  const portRef = useRef<ResilientLookupPort | null>(null);
  const reqIdRef = useRef('');
  useResolvedDarkMode(settings.theme, true);

  useEffect(() => {
    const client = createResilientLookupPort(
      (msg) => {
        if (msg.requestId !== reqIdRef.current) return;
        if (msg.type === 'LOOKUP_PARTIAL') {
          setResponse((prev) =>
            prev
              ? {
                  ...prev,
                  dictionaryEntries: msg.response.dictionaryEntries ?? prev.dictionaryEntries,
                  translation: msg.response.translation ?? prev.translation,
                }
              : null,
          );
        } else if (msg.type === 'LOOKUP_COMPLETE') {
          setLoading(false);
          setResponse(msg.response);
          setError(null);
        } else if (msg.type === 'LOOKUP_ERROR') {
          setLoading(false);
          setError(msg.message);
        }
      },
      (errMessage) => {
        setLoading(false);
        setError(errMessage);
      },
    );
    portRef.current = client;

    const params = new URLSearchParams(window.location.search);
    const urlQuery = (params.get('q') ?? '').trim();
    const isStandalone = params.get('standalone') === '1';

    void (async () => {
      let loadedSettings = DEFAULT_USER_SETTINGS;
      try {
        loadedSettings = await sendRpc({ type: 'GET_SETTINGS' });
        setSettings(loadedSettings);
      } catch {
        // Fallback to defaults
      }

      let initialText = urlQuery;
      if (!initialText && chrome.storage?.session) {
        try {
          const res = await chrome.storage.session.get(PENDING_POPUP_LOOKUP_KEY);
          const pending = res[PENDING_POPUP_LOOKUP_KEY] as
            | { text?: string; timestamp?: number }
            | undefined;
          await chrome.storage.session.remove(PENDING_POPUP_LOOKUP_KEY);
          if (
            pending?.text &&
            typeof pending.timestamp === 'number' &&
            Date.now() - pending.timestamp < 15_000
          ) {
            initialText = pending.text.trim();
          }
        } catch {
          // Ignore session storage unavailability
        }
      }

      if (initialText) {
        setQuery(initialText);
        const reqId = `popup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        reqIdRef.current = reqId;
        setLoading(true);
        setError(null);
        client.postMessage({
          type: 'LOOKUP_START',
          requestId: reqId,
          payload: {
            requestId: reqId,
            text: initialText,
            windowCapabilities: {
              hasBuiltInTranslator: hasWindowBuiltInTranslator(),
              hasBuiltInDetector: true,
            },
          },
        });
      }
    })();

    if (!isStandalone) {
      chrome.tabs?.query({ active: true, currentWindow: true }, (tabs) => {
        const rawUrl = tabs[0]?.url;
        if (!rawUrl) return;
        try {
          const u = new URL(rawUrl);
          if (u.protocol === 'http:' || u.protocol === 'https:') {
            setActiveDomain(u.hostname.toLowerCase());
          }
        } catch {
          // Ignore chrome:// URLs
        }
      });
    }

    return () => {
      client.disconnect();
      portRef.current = null;
    };
  }, []);

  const activeSourceLang: ConcreteLang | null = tempSourceLang ?? response?.sourceLang ?? null;
  const activeTargetLang: ConcreteLang = tempTargetLang ?? response?.targetLang ?? settings.targetLang;
  const detectingSourceLang = loading && !tempSourceLang && !response;
  const hasTempLangOverride = Boolean(tempSourceLang || tempTargetLang);
  const isAutoMode = settings.defaultMode === 'auto' && manualMode === null;
  const inferredMode: LookupMode =
    settings.defaultMode === 'auto'
      ? query.trim()
        ? classifySelection(query).initialMode
        : 'dictionary'
      : settings.defaultMode;
  const activeMode: LookupMode =
    manualMode ??
    (loading || (settings.defaultMode === 'auto' && query.trim() !== (response?.query ?? ''))
      ? inferredMode
      : (response?.mode ?? inferredMode));

  const runLookup = (opts?: {
    textOverride?: string;
    modeOverride?: LookupMode;
    sourceLangOverride?: ConcreteLang | null;
    targetLangOverride?: ConcreteLang | null;
    isFreshSubmit?: boolean;
  }) => {
    const text = (opts?.textOverride ?? query).trim();
    const nextSrc =
      opts?.sourceLangOverride === null
        ? undefined
        : opts?.sourceLangOverride !== undefined
          ? opts.sourceLangOverride
          : tempSourceLang;
    const nextTgt =
      opts?.targetLangOverride === null
        ? undefined
        : opts?.targetLangOverride !== undefined
          ? opts.targetLangOverride
          : tempTargetLang;
    const nextManualMode: LookupMode | null =
      opts?.modeOverride !== undefined
        ? opts.modeOverride
        : opts?.isFreshSubmit &&
            settings.defaultMode === 'auto' &&
            response &&
            text !== response.query
          ? null
          : manualMode;

    setManualMode(nextManualMode);
    setTempSourceLang(nextSrc);
    setTempTargetLang(nextTgt);

    if (!text || !portRef.current) return;

    const reqId = `popup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    reqIdRef.current = reqId;
    if (opts?.isFreshSubmit && (!nextSrc || text !== response?.query)) {
      setResponse(null);
    }
    setLoading(true);
    setError(null);

    portRef.current.postMessage({
      type: 'LOOKUP_START',
      requestId: reqId,
      payload: {
        requestId: reqId,
        text,
        modeOverride: nextManualMode ?? undefined,
        sourceLangOverride: nextSrc,
        targetLangOverride: nextTgt,
        windowCapabilities: {
          hasBuiltInTranslator: hasWindowBuiltInTranslator(),
          hasBuiltInDetector: true,
        },
      },
    });
  };

  const isSitePaused = activeDomain ? settings.disabledDomains.includes(activeDomain) : false;

  const toggleSitePause = async () => {
    if (!activeDomain) return;
    const nextDomains = isSitePaused
      ? settings.disabledDomains.filter((d) => d !== activeDomain)
      : [...settings.disabledDomains, activeDomain];
    const updated = await sendRpc({
      type: 'SAVE_SETTINGS',
      patch: { disabledDomains: nextDomains },
    });
    setSettings(updated);
  };

  const handlePlayAudio = async (audioUrl?: string, slow = false) => {
    const text = response?.dictionaryEntries[0]?.headword || query.trim();
    if (!text) return;
    if (audioUrl && !slow) {
      try {
        await new Audio(audioUrl).play();
        return;
      } catch {
        // Fallback to TTS
      }
    }
    await sendRpc({
      type: 'SPEAK_TTS',
      text,
      lang: activeSourceLang ?? 'en',
      rate: slow ? settings.speechRateSlow : 1.0,
    });
  };

  const handleToggleSave = async () => {
    if (!response || response.mode !== 'dictionary' || response.dictionaryEntries.length === 0) return;
    if (response.savedItem) {
      await sendRpc({
        type: 'VOCAB_DELETE',
        sourceLang: response.savedItem.sourceLang,
        term: response.savedItem.term,
      });
      setResponse({ ...response, savedItem: undefined });
      return;
    }
    const entry = response.dictionaryEntries[0]!;
    const saved = await sendRpc({
      type: 'VOCAB_UPSERT',
      item: {
        term: entry.headword,
        sourceLang: entry.sourceLang,
      },
    });
    setResponse({ ...response, savedItem: saved });
  };

  const handleCopyPrimary = async () => {
    const textToCopy =
      response?.translation?.translatedText ??
      response?.dictionaryEntries[0]?.senses[0]?.glosses.join('; ') ??
      '';
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 1200);
    } catch {
      // Ignore
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    runLookup({ isFreshSubmit: true });
  };

  const handleSourceChange = (nextSource: ConcreteLang) => {
    runLookup({
      sourceLangOverride: nextSource,
      targetLangOverride: tempTargetLang,
      modeOverride: manualMode ?? undefined,
    });
  };

  const handleTargetChange = (nextTarget: ConcreteLang) => {
    runLookup({
      sourceLangOverride: tempSourceLang,
      targetLangOverride: nextTarget,
      modeOverride: manualMode ?? undefined,
    });
  };

  const handleSwapLanguages = () => {
    if (!activeSourceLang) return;
    runLookup({
      sourceLangOverride: activeTargetLang,
      targetLangOverride: activeSourceLang,
      modeOverride: manualMode ?? undefined,
    });
  };

  return (
    <div data-tone-palette={settings.tonePalette}>
      <LookupCard
        surface="popup"
        activeSourceLang={activeSourceLang}
        activeTargetLang={activeTargetLang}
        detectingSourceLang={detectingSourceLang}
        activeMode={activeMode}
        hasTempLangOverride={hasTempLangOverride}
        loading={loading}
        response={response}
        errorMessage={error}
        copiedNotice={copiedNotice}
        onSourceChange={handleSourceChange}
        onTargetChange={handleTargetChange}
        onSwapLanguages={handleSwapLanguages}
        onResetLanguages={() => runLookup({ sourceLangOverride: null, targetLangOverride: null })}
        onModeChange={(mode) => runLookup({ modeOverride: mode })}
        onToggleSave={() => void handleToggleSave()}
        onPlayAudio={(url, slow) => void handlePlayAudio(url, slow)}
        onCopyPrimary={() => void handleCopyPrimary()}
        onModelDownloaded={() => runLookup({ modeOverride: 'translation' })}
        searchSlot={
          <form
            onSubmit={handleSubmit}
            className="shrink-0 border-b border-[var(--gl-border)] bg-[var(--gl-surface)] px-3.5 py-2.5"
          >
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--gl-fg-muted)]" />
                <Input
                  type="text"
                  value={query}
                  autoFocus
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    isAutoMode
                      ? 'Enter a word or sentence…'
                      : activeMode === 'dictionary'
                        ? 'Enter a word to look up…'
                        : 'Enter text to translate…'
                  }
                  className="h-9 pl-9"
                />
              </div>
              <Button type="submit" variant="primary" size="md" disabled={loading || !query.trim()}>
                {loading ? '…' : activeMode === 'dictionary' ? 'Look up' : 'Translate'}
              </Button>
            </div>
          </form>
        }
        emptyStateSlot={
          <div className="py-6 text-center text-xs text-[var(--gl-fg-muted)]">
            {isAutoMode
              ? 'Enter a word for dictionary definitions or a sentence to translate.'
              : activeMode === 'dictionary'
                ? 'Enter a word above for dictionary definitions, or switch to Trans to translate.'
                : 'Enter text above to translate, or switch to Dict for dictionary definitions.'}
          </div>
        }
        footerLeftSlot={
          activeDomain ? (
            <button
              type="button"
              onClick={() => void toggleSitePause()}
              className="inline-flex max-w-full cursor-pointer items-center gap-1.5 truncate text-left font-medium text-[var(--gl-fg-secondary)] hover:text-[var(--gl-primary)] focus:outline-none focus-visible:text-[var(--gl-primary)]"
            >
              {isSitePaused ? (
                <PlayCircle className="h-3.5 w-3.5 shrink-0 text-[var(--gl-warning)]" />
              ) : (
                <PauseCircle className="h-3.5 w-3.5 shrink-0 text-[var(--gl-success)]" />
              )}
              <span className="truncate">
                {isSitePaused ? `Paused on ${activeDomain}` : `Active on ${activeDomain}`}
              </span>
            </button>
          ) : undefined
        }
      />
    </div>
  );
}

createRoot(document.getElementById('app')!).render(<PopupApp />);
