import {
  BookOpen,
  Cpu,
  Download,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Search,
  Settings,
  Star,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/ui/styles/extension-pages.css';
import {
  LOOKUP_PORT_NAME,
  sendRpc,
  type PortServerMessage,
  type SyncStatusDTO,
} from '../../src/core/messaging';
import {
  isSameBaseLang,
  mapToBuiltInLangCode,
  type ConcreteLang,
  type LookupMode,
  type LookupResponse,
} from '../../src/core/models';
import { DEFAULT_USER_SETTINGS, type UserSettings } from '../../src/core/settings';
import {
  downloadBuiltInTranslatorWithGesture,
  hasWindowBuiltInTranslator,
  runBuiltInAiInWindow,
} from '../../src/providers/translation/builtin-ai';
import { EntryView } from '../../src/ui/components/EntryView';
import { TranslationView } from '../../src/ui/components/TranslationView';
import { useResolvedDarkMode } from '../../src/ui/lib/theme';
import { Button } from '../../src/ui/primitives/Button';
import { Input } from '../../src/ui/primitives/Input';
import { GlSelect, type SelectOption } from '../../src/ui/primitives/Select';

const TARGET_OPTIONS: Array<SelectOption<ConcreteLang>> = [
  { value: 'zh-Hans', label: '→ 简体中文' },
  { value: 'zh-Hant', label: '→ 繁體中文' },
  { value: 'en', label: '→ English' },
  { value: 'ja', label: '→ 日本語' },
];

function PopupApp() {
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<LookupResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeDomain, setActiveDomain] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatusDTO | null>(null);
  const [aiStatus, setAiStatus] = useState<'available' | 'downloadable' | 'downloading' | 'unavailable'>('unavailable');
  const [aiProgress, setAiProgress] = useState<number | null>(null);
  const [savedToast, setSavedToast] = useState(false);

  const portRef = useRef<chrome.runtime.Port | null>(null);
  const reqIdRef = useRef('');
  useResolvedDarkMode(settings.theme, true);

  useEffect(() => {
    void sendRpc({ type: 'GET_SETTINGS' }).then(setSettings).catch(() => {});
    void sendRpc({ type: 'SYNC_STATUS' }).then(setSyncStatus).catch(() => {});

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

    const port = chrome.runtime.connect({ name: LOOKUP_PORT_NAME });
    port.onMessage.addListener((rawMsg: unknown) => {
      const msg = rawMsg as PortServerMessage;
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
    });
    portRef.current = port;
    return () => port.disconnect();
  }, []);

  useEffect(() => {
    if (!hasWindowBuiltInTranslator()) {
      setAiStatus('unavailable');
      return;
    }
    const targetCode = mapToBuiltInLangCode(settings.targetLang);
    const srcCode = targetCode === 'en' ? 'zh' : 'en';
    void runBuiltInAiInWindow({
      action: 'availability',
      sourceLanguage: srcCode,
      targetLanguage: targetCode,
    }).then((res) => {
      setAiStatus(res.availability ?? 'unavailable');
    });
  }, [settings.targetLang]);

  const runLookup = (textOverride?: string, modeOverride?: LookupMode) => {
    const text = (textOverride ?? query).trim();
    if (!text || !portRef.current) return;
    const reqId = `popup-${Date.now()}`;
    reqIdRef.current = reqId;
    setLoading(true);
    setError(null);
    portRef.current.postMessage({
      type: 'LOOKUP_START',
      requestId: reqId,
      payload: {
        requestId: reqId,
        text,
        modeOverride,
        windowCapabilities: {
          hasBuiltInTranslator: hasWindowBuiltInTranslator(),
          hasBuiltInDetector: true,
        },
      },
    });
  };

  const handleTargetLangChange = async (lang: ConcreteLang) => {
    const updated = await sendRpc({ type: 'SAVE_SETTINGS', patch: { targetLang: lang } });
    setSettings(updated);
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

  const handleDownloadBuiltInModel = async () => {
    const targetCode = mapToBuiltInLangCode(settings.targetLang);
    const srcCode = targetCode === 'en' ? 'zh' : 'en';
    setAiProgress(0);
    const res = await downloadBuiltInTranslatorWithGesture(srcCode, targetCode, (pct) => {
      setAiProgress(pct);
    });
    if (res.ok) {
      setAiStatus('available');
      setAiProgress(null);
    } else {
      setAiProgress(null);
      setError(res.error ?? 'Model download failed');
    }
  };

  const handlePlayAudio = async (audioUrl?: string, slow = false) => {
    const text = response?.dictionaryEntries[0]?.headword || query.trim();
    const lang: ConcreteLang = response?.sourceLang ?? 'en';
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
      lang,
      rate: slow ? settings.speechRateSlow : 1.0,
    });
  };

  const canSave = Boolean(
    response && response.mode === 'dictionary' && response.dictionaryEntries.length > 0,
  );
  const isSaved = Boolean(canSave && response?.savedItem);
  const isSameLang = response ? isSameBaseLang(response.sourceLang, response.targetLang) : false;

  const handleToggleSave = async () => {
    if (!canSave || !response) return;
    if (response.savedItem) {
      await sendRpc({ type: 'VOCAB_DELETE', id: response.savedItem.id });
      setResponse({ ...response, savedItem: undefined });
      return;
    }
    const entry = response.dictionaryEntries[0]!;
    const saved = await sendRpc({
      type: 'VOCAB_UPSERT',
      item: {
        term: entry.headword,
        reading: entry.reading || entry.phonetics[0]?.text,
        sourceLang: entry.sourceLang,
        targetLang: entry.targetLang,
        savedSenses: entry.senses,
      },
    });
    setResponse({ ...response, savedItem: saved });
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1200);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    runLookup();
  };

  return (
    <div
      className="flex min-h-[380px] flex-col bg-[var(--gl-surface)] text-[var(--gl-fg)]"
      data-tone-palette={settings.tonePalette}
    >
      {/* Top Bar */}
      <header
        style={{ backgroundImage: 'var(--gl-grad-header)' }}
        className="flex items-center justify-between gap-2 px-3.5 py-3"
      >
        <div className="flex items-center gap-2">
          <span
            style={{ backgroundImage: 'var(--gl-grad-primary)' }}
            className="flex h-6 w-6 items-center justify-center rounded-lg text-xs font-bold text-white shadow-[var(--gl-shadow-primary)]"
          >
            G
          </span>
          <span className="text-sm font-bold tracking-tight">Glossa</span>
        </div>

        <div className="flex items-center gap-1.5">
          <GlSelect
            value={settings.targetLang}
            onValueChange={(val) => void handleTargetLangChange(val)}
            options={TARGET_OPTIONS}
            size="sm"
            ariaLabel="Default target language"
            className="h-7 w-[116px] bg-[var(--gl-surface)]/85 shadow-2xs"
          />
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => void sendRpc({ type: 'OPEN_VOCABULARY' })}
            title="Open Vocabulary"
            aria-label="Open Vocabulary"
          >
            <BookOpen className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => void sendRpc({ type: 'OPEN_SETTINGS' })}
            title="Open Settings"
            aria-label="Open Settings"
          >
            <Settings className="h-4 w-4" />
          </Button>
        </div>
      </header>

      {/* Instant Lookup Search */}
      <form onSubmit={handleSubmit} className="px-3.5 pb-3">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--gl-fg-muted)]" />
            <Input
              type="text"
              value={query}
              autoFocus
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Look up a word or translate text…"
              className="h-9 pl-9"
            />
          </div>
          <Button type="submit" variant="primary" size="md" disabled={loading || !query.trim()}>
            {loading ? '…' : 'Look up'}
          </Button>
        </div>
      </form>

      {/* Results Area */}
      <main className="glossa-scroll max-h-[360px] flex-1 overflow-y-auto px-3.5 pb-3.5">
        {error && (
          <div className="rounded-xl bg-[var(--gl-danger-soft)] p-3 text-xs font-medium text-[var(--gl-danger)]">
            {error}
          </div>
        )}

        {!response && !loading && !error && (
          <div className="space-y-3 py-1 text-xs text-[var(--gl-fg-secondary)]">
            <p className="m-0 leading-relaxed">
              Select text on any webpage or search above. Single words open{' '}
              <strong className="text-[var(--gl-fg)]">Dictionary</strong> mode; phrases and sentences
              open <strong className="text-[var(--gl-fg)]">Translation</strong> mode.
            </p>

            {/* Built-in AI On-Device Model Status */}
            <div className="flex items-center justify-between gap-3 rounded-xl bg-[var(--gl-surface-subtle)] p-3">
              <div className="flex items-start gap-2.5">
                <div className="mt-0.5 rounded-lg bg-[var(--gl-primary-soft)] p-1.5 text-[var(--gl-primary)]">
                  <Cpu className="h-4 w-4" />
                </div>
                <div>
                  <div className="font-semibold text-[var(--gl-fg)]">Browser Translator</div>
                  <div className="text-[11px] text-[var(--gl-fg-muted)]">
                    {aiStatus === 'available'
                      ? 'On-device model ready'
                      : aiStatus === 'downloadable' || aiStatus === 'downloading'
                        ? aiProgress !== null
                          ? `Downloading model… ${aiProgress}%`
                          : 'Free on-device model available'
                        : 'Unavailable (using MyMemory fallback)'}
                  </div>
                </div>
              </div>
              {(aiStatus === 'downloadable' || aiStatus === 'downloading') && aiProgress === null && (
                <Button variant="primary" size="xs" onClick={() => void handleDownloadBuiltInModel()}>
                  <Download className="h-3 w-3" />
                  Download
                </Button>
              )}
            </div>
          </div>
        )}

        {response && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="inline-flex h-7 items-center rounded-lg bg-[var(--gl-surface-subtle)] p-0.5 text-[11px] font-semibold">
                {isSameLang ? (
                  <span
                    style={{ backgroundImage: 'var(--gl-grad-primary)' }}
                    className="inline-flex h-6 items-center justify-center rounded-md px-2.5 leading-none text-white shadow-2xs"
                  >
                    Dict
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => runLookup(undefined, 'dictionary')}
                      style={
                        response.mode === 'dictionary'
                          ? { backgroundImage: 'var(--gl-grad-primary)' }
                          : undefined
                      }
                      className={`inline-flex h-6 cursor-pointer items-center justify-center rounded-md px-2.5 leading-none transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] ${
                        response.mode === 'dictionary'
                          ? 'text-white shadow-2xs'
                          : 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)]'
                      }`}
                    >
                      Dict
                    </button>
                    <button
                      type="button"
                      onClick={() => runLookup(undefined, 'translation')}
                      style={
                        response.mode === 'translation'
                          ? { backgroundImage: 'var(--gl-grad-primary)' }
                          : undefined
                      }
                      className={`inline-flex h-6 cursor-pointer items-center justify-center rounded-md px-2.5 leading-none transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] ${
                        response.mode === 'translation'
                          ? 'text-white shadow-2xs'
                          : 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)]'
                      }`}
                    >
                      Trans
                    </button>
                  </>
                )}
              </div>

              {canSave && (
                <Button
                  variant={isSaved ? 'soft' : 'outline'}
                  size="xs"
                  onClick={() => void handleToggleSave()}
                >
                  <Star
                    className={`h-3.5 w-3.5 ${isSaved ? 'text-[var(--gl-warning)]' : ''}`}
                    fill={isSaved ? 'currentColor' : 'none'}
                  />
                  <span>{savedToast ? 'Saved' : isSaved ? 'Saved' : 'Save'}</span>
                </Button>
              )}
            </div>

            {response.mode === 'dictionary' && response.dictionaryEntries.length > 0 ? (
              response.dictionaryEntries.map((entry, idx) => (
                <EntryView key={idx} entry={entry} onPlayAudio={handlePlayAudio} />
              ))
            ) : response.translation ? (
              <TranslationView
                result={response.translation}
                fallbackFromDictionary={response.fallbackFrom === 'dictionary'}
                onPlayAudio={(slow) => void handlePlayAudio(undefined, slow)}
                onModelDownloaded={() => runLookup(undefined, 'translation')}
              />
            ) : (
              <div className="text-xs text-[var(--gl-fg-muted)]">
                {response.error?.message ?? 'No results.'}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Footer Site Toggle & Sync Pill */}
      <footer className="flex items-center justify-between border-t border-[var(--gl-border)] bg-[var(--gl-surface-subtle)] px-3.5 py-2 text-[11px] text-[var(--gl-fg-muted)]">
        {activeDomain ? (
          <button
            type="button"
            onClick={() => void toggleSitePause()}
            className="inline-flex max-w-[230px] cursor-pointer items-center gap-1.5 truncate text-left font-medium text-[var(--gl-fg-secondary)] hover:text-[var(--gl-primary)]"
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
        ) : (
          <span>Glossa Dictionary & Translator</span>
        )}
        <button
          type="button"
          onClick={() => void sendRpc({ type: 'SYNC_NOW' }).then(setSyncStatus)}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-semibold text-[var(--gl-primary)] hover:underline"
        >
          <RefreshCw className={`h-3 w-3 ${syncStatus?.syncing ? 'animate-spin' : ''}`} />
          <span>
            {syncStatus?.syncing
              ? 'Syncing…'
              : syncStatus?.lastError
                ? 'Sync error'
                : 'Sync'}
          </span>
        </button>
      </footer>
    </div>
  );
}

createRoot(document.getElementById('app')!).render(<PopupApp />);
