import { Menu as BaseMenu } from '@base-ui/react/menu';
import {
  BookOpen,
  Check,
  ChevronDown,
  Cloud,
  Copy,
  Database,
  Download,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/ui/styles/extension-pages.css';
import {
  createResilientLookupPort,
  sendRpc,
  type ResilientLookupPort,
  type SyncStatusDTO,
} from '../../src/core/messaging';
import {
  vocabKey,
  type ConcreteLang,
  type DictionaryEntry,
  type LookupResponse,
  type VocabularyItem,
} from '../../src/core/models';
import { DEFAULT_USER_SETTINGS, type UserSettings } from '../../src/core/settings';
import { EntryView } from '../../src/ui/components/EntryView';
import { useResolvedDarkMode } from '../../src/ui/lib/theme';
import { Badge } from '../../src/ui/primitives/Badge';
import { Button } from '../../src/ui/primitives/Button';
import { Card } from '../../src/ui/primitives/Card';
import { Input } from '../../src/ui/primitives/Input';
import { GlSelect, type SelectOption } from '../../src/ui/primitives/Select';

const LANG_DISPLAY_NAMES: Record<ConcreteLang, string> = {
  en: 'English',
  'zh-Hans': '简体中文',
  ja: '日本語',
};

const SOURCE_FILTER_OPTIONS: Array<SelectOption<'all' | ConcreteLang>> = [
  { value: 'all', label: 'All Languages' },
  { value: 'en', label: 'English' },
  { value: 'zh-Hans', label: '简体中文' },
  { value: 'ja', label: '日本語' },
];

const TARGET_LANG_OPTIONS: Array<SelectOption<ConcreteLang>> = [
  { value: 'zh-Hans', label: '简体中文' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' },
];

function triggerDownload(filename: string, mimeType: string, content: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function formatSavedDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

function formatSyncTooltip(status: SyncStatusDTO | null): string {
  if (!status || status.providerId !== 'onedrive' || !status.onedrive.connected) {
    return 'Configure OneDrive vocabulary sync in Settings';
  }
  if (status.syncing) return 'Syncing with OneDrive…';
  if (status.needsReconnect) return 'OneDrive session expired — click to reconnect in Settings';
  if (status.lastError) return `Sync error: ${status.lastError}`;
  if (status.lastSyncedAt) {
    const formatted = new Date(status.lastSyncedAt).toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
    return `Sync now (last synced ${formatted})`;
  }
  return 'Sync with OneDrive now';
}

function VocabularyPage() {
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [syncStatus, setSyncStatus] = useState<SyncStatusDTO | null>(null);
  const [items, setItems] = useState<VocabularyItem[]>([]);
  const [search, setSearch] = useState('');
  const [langFilter, setLangFilter] = useState<'all' | ConcreteLang>('all');
  const [displayTargetLang, setDisplayTargetLang] = useState<ConcreteLang>(
    DEFAULT_USER_SETTINGS.targetLang,
  );
  const userPickedTargetRef = useRef(false);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailResponse, setDetailResponse] = useState<LookupResponse | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] = useState<'json' | 'csv' | 'anki' | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const portRef = useRef<ResilientLookupPort | null>(null);
  const activeReqIdRef = useRef('');
  const activeCacheKeyRef = useRef('');
  const sessionCacheRef = useRef(new Map<string, LookupResponse>());

  useResolvedDarkMode(settings.theme, true);

  const refresh = async () => {
    const [s, v, st] = await Promise.all([
      sendRpc({ type: 'GET_SETTINGS' }),
      sendRpc({ type: 'VOCAB_LIST' }),
      sendRpc({ type: 'SYNC_STATUS' }).catch(() => null),
    ]);
    setSettings(s);
    setItems(v);
    if (st) setSyncStatus(st);
    if (!userPickedTargetRef.current) {
      setDisplayTargetLang(s.targetLang);
    }
  };

  useEffect(() => {
    void refresh().then(() => {
      // Stale-while-revalidate background OneDrive pull on page open
      void sendRpc({ type: 'SYNC_IF_STALE', maxAgeMs: 60_000 })
        .then((res) => {
          setSyncStatus(res.status);
          if (res.changed) void refresh();
        })
        .catch(() => {});
    });
  }, []);

  const handleManualSync = async () => {
    if (!syncStatus || syncStatus.providerId !== 'onedrive' || !syncStatus.onedrive.connected || syncStatus.needsReconnect) {
      void sendRpc({ type: 'OPEN_SETTINGS', tab: 'sync' });
      return;
    }
    setSyncStatus((prev) => (prev ? { ...prev, syncing: true } : prev));
    try {
      const nextStatus = await sendRpc({ type: 'SYNC_NOW' });
      setSyncStatus(nextStatus);
      await refresh();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Vocabulary sync failed');
      const latest = await sendRpc({ type: 'SYNC_STATUS' }).catch(() => null);
      if (latest) setSyncStatus(latest);
    }
  };

  // Auto-reconnecting lookup port so MV3 Service Worker sleep never throws disconnected-port errors
  useEffect(() => {
    const client = createResilientLookupPort(
      (msg) => {
        if (msg.requestId !== activeReqIdRef.current) return;
        if (msg.type === 'LOOKUP_PARTIAL') {
          setDetailResponse((prev) => {
            if (!prev) return null;
            const merged: LookupResponse = {
              ...prev,
              dictionaryEntries: msg.response.dictionaryEntries ?? prev.dictionaryEntries,
            };
            if (activeCacheKeyRef.current) {
              sessionCacheRef.current.set(activeCacheKeyRef.current, merged);
            }
            return merged;
          });
        } else if (msg.type === 'LOOKUP_COMPLETE') {
          setDetailLoading(false);
          setDetailResponse(msg.response);
          setDetailError(null);
          if (activeCacheKeyRef.current) {
            sessionCacheRef.current.set(activeCacheKeyRef.current, msg.response);
          }
        } else if (msg.type === 'LOOKUP_ERROR') {
          setDetailLoading(false);
          setDetailError(msg.message);
        }
      },
      (errMessage) => {
        setDetailLoading(false);
        setDetailError(errMessage);
      },
    );
    portRef.current = client;
    return () => {
      client.disconnect();
      portRef.current = null;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (langFilter !== 'all' && item.sourceLang !== langFilter) return false;
      if (q) {
        return (
          item.term.toLowerCase().includes(q) ||
          item.normalizedTerm.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, langFilter, search]);

  // Keep a valid selection whenever the filtered list changes
  useEffect(() => {
    if (filtered.length === 0) {
      setSelectedKey(null);
      return;
    }
    if (!selectedKey || !filtered.some((i) => vocabKey(i) === selectedKey)) {
      setSelectedKey(vocabKey(filtered[0]!));
    }
  }, [filtered, selectedKey]);

  const selectedItem = useMemo(
    () => filtered.find((i) => vocabKey(i) === selectedKey) ?? null,
    [filtered, selectedKey],
  );
  const selectedItemKey = selectedItem ? vocabKey(selectedItem) : null;

  // Lazy full dictionary lookup for the selected word in the chosen Target Language
  useEffect(() => {
    if (!selectedItem || !selectedItemKey) {
      activeReqIdRef.current = '';
      activeCacheKeyRef.current = '';
      setDetailLoading(false);
      setDetailResponse(null);
      setDetailError(null);
      return;
    }

    const cacheKey = `${selectedItemKey}::${displayTargetLang}`;
    activeCacheKeyRef.current = cacheKey;

    const cached = sessionCacheRef.current.get(cacheKey);
    if (cached) {
      activeReqIdRef.current = '';
      setDetailLoading(false);
      setDetailResponse(cached);
      setDetailError(null);
      return;
    }

    if (!portRef.current) return;
    const reqId = `vocab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    activeReqIdRef.current = reqId;
    setDetailLoading(true);
    setDetailError(null);

    portRef.current.postMessage({
      type: 'LOOKUP_START',
      requestId: reqId,
      payload: {
        requestId: reqId,
        text: selectedItem.term,
        sourceLangOverride: selectedItem.sourceLang,
        targetLangOverride: displayTargetLang,
        modeOverride: 'dictionary',
      },
    });
  }, [selectedItemKey, selectedItem?.term, selectedItem?.sourceLang, displayTargetLang]);

  const handleDeleteWord = async (item: VocabularyItem) => {
    const key = vocabKey(item);
    const idx = filtered.findIndex((i) => vocabKey(i) === key);
    await sendRpc({ type: 'VOCAB_DELETE', sourceLang: item.sourceLang, term: item.term });
    if (selectedKey === key) {
      const nextFallback = filtered[idx + 1] ?? filtered[idx - 1];
      setSelectedKey(nextFallback ? vocabKey(nextFallback) : null);
    }
    await refresh();
  };

  const handleExport = async (format: 'json' | 'csv' | 'anki') => {
    setExportingFormat(format);
    setStatusMsg(null);
    try {
      const res = await sendRpc({
        type: 'VOCAB_EXPORT',
        format,
        targetLang: displayTargetLang,
      });
      triggerDownload(res.filename, res.mimeType, res.content);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExportingFormat(null);
    }
  };

  const handleImportJson = async (evt: ChangeEvent<HTMLInputElement>) => {
    const file = evt.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await sendRpc({ type: 'VOCAB_IMPORT_JSON', content: text });
      setStatusMsg(`Imported ${res.imported} word(s) (${res.skipped} skipped).`);
      await refresh();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Invalid JSON file');
    } finally {
      evt.target.value = '';
    }
  };

  const handlePlayAudio = async (audioUrl?: string, slow = false) => {
    const text = detailResponse?.dictionaryEntries[0]?.headword || selectedItem?.term || '';
    const lang: ConcreteLang = selectedItem?.sourceLang ?? 'en';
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
      lang,
      rate: slow ? settings.speechRateSlow : 1.0,
    }).catch(() => {});
  };

  const handleCopyPrimary = async () => {
    const textToCopy =
      detailResponse?.dictionaryEntries[0]?.senses[0]?.glosses.join('; ') ?? '';
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 1200);
    } catch {
      // Clipboard unavailable
    }
  };

  const entries: DictionaryEntry[] = detailResponse?.dictionaryEntries ?? [];

  return (
    <div
      className="mx-auto flex min-h-screen max-w-6xl flex-col gap-5 px-6 py-7"
      data-tone-palette={settings.tonePalette}
    >
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <span
            style={{ backgroundImage: 'var(--gl-grad-primary)' }}
            className="flex h-11 w-11 items-center justify-center rounded-2xl text-white shadow-[var(--gl-shadow-primary)]"
          >
            <BookOpen className="h-5 w-5" />
          </span>
          <h1 className="m-0 text-xl font-bold tracking-tight text-[var(--gl-fg)]">
            Vocabulary
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Dynamic Target Language selector */}
          <div className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--gl-surface)] pl-2.5 pr-1 shadow-2xs ring-1 ring-[var(--gl-border)]">
            <span className="text-[11px] font-semibold text-[var(--gl-fg-muted)]">
              Target
            </span>
            <GlSelect
              value={displayTargetLang}
              onValueChange={(val) => {
                userPickedTargetRef.current = true;
                setDisplayTargetLang(val);
              }}
              options={TARGET_LANG_OPTIONS}
              size="sm"
              ariaLabel="Target language for dictionary meanings"
              className="h-6 w-[98px] bg-transparent shadow-none ring-0"
            />
          </div>

          {/* Grouped Import / Export controls */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            onChange={handleImportJson}
            className="hidden"
          />
          <div className="inline-flex h-8 items-center rounded-lg bg-[var(--gl-surface)] p-0.5 shadow-2xs ring-1 ring-[var(--gl-border)]">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-[var(--gl-fg)] transition-colors hover:bg-[var(--gl-surface-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)]"
            >
              <Download className="h-3.5 w-3.5 text-[var(--gl-primary)]" />
              <span>Import</span>
            </button>

            <span className="h-4 w-px bg-[var(--gl-border)]" aria-hidden="true" />

            <BaseMenu.Root modal={false}>
              <BaseMenu.Trigger
                disabled={items.length === 0 || exportingFormat !== null}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2.5 text-xs font-medium text-[var(--gl-fg)] transition-colors hover:bg-[var(--gl-surface-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] disabled:pointer-events-none disabled:opacity-45"
              >
                {exportingFormat !== null ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--gl-primary)]" />
                ) : (
                  <Upload className="h-3.5 w-3.5 text-[var(--gl-primary)]" />
                )}
                <span>Export</span>
                <ChevronDown className="h-3 w-3 text-[var(--gl-fg-muted)]" />
              </BaseMenu.Trigger>
              <BaseMenu.Portal>
                <BaseMenu.Positioner side="bottom" align="end" sideOffset={6} className="z-50 outline-none">
                  <BaseMenu.Popup
                    style={{ boxShadow: 'var(--gl-shadow-menu)' }}
                    className="min-w-[180px] origin-top-right overflow-hidden rounded-xl bg-[var(--gl-surface)] p-1 text-xs text-[var(--gl-fg)] outline-none transition-[opacity,transform] duration-[var(--gl-dur-fast)] ease-[var(--gl-ease-out)] data-[starting-style]:-translate-y-1 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 data-[ending-style]:-translate-y-1 data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0"
                  >
                    <BaseMenu.Item
                      onClick={() => void handleExport('json')}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 font-medium outline-none select-none transition-colors data-[highlighted]:bg-[var(--gl-primary-soft)] data-[highlighted]:text-[var(--gl-primary)]"
                    >
                      <span>JSON Backup</span>
                      <span className="font-mono text-[10px] text-[var(--gl-fg-muted)]">.json</span>
                    </BaseMenu.Item>
                    <BaseMenu.Item
                      onClick={() => void handleExport('csv')}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 font-medium outline-none select-none transition-colors data-[highlighted]:bg-[var(--gl-primary-soft)] data-[highlighted]:text-[var(--gl-primary)]"
                    >
                      <span>Spreadsheet ({LANG_DISPLAY_NAMES[displayTargetLang]})</span>
                      <span className="font-mono text-[10px] text-[var(--gl-fg-muted)]">.csv</span>
                    </BaseMenu.Item>
                    <BaseMenu.Item
                      onClick={() => void handleExport('anki')}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 font-medium outline-none select-none transition-colors data-[highlighted]:bg-[var(--gl-primary-soft)] data-[highlighted]:text-[var(--gl-primary)]"
                    >
                      <span>Anki Deck ({LANG_DISPLAY_NAMES[displayTargetLang]})</span>
                      <span className="font-mono text-[10px] text-[var(--gl-fg-muted)]">.tsv</span>
                    </BaseMenu.Item>
                  </BaseMenu.Popup>
                </BaseMenu.Positioner>
              </BaseMenu.Portal>
            </BaseMenu.Root>
          </div>

          {/* OneDrive Sync status / trigger button */}
          {(() => {
            const oneDriveActive =
              syncStatus?.providerId === 'onedrive' && Boolean(syncStatus.onedrive.connected);
            const hasSyncIssue = Boolean(syncStatus?.needsReconnect || syncStatus?.lastError);
            return (
              <Button
                variant="outline"
                size="sm"
                disabled={Boolean(syncStatus?.syncing)}
                onClick={() => void handleManualSync()}
                title={formatSyncTooltip(syncStatus)}
                className="relative"
              >
                {syncStatus?.syncing ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-[var(--gl-primary)]" />
                ) : oneDriveActive ? (
                  <RefreshCw className="h-3.5 w-3.5 text-[var(--gl-primary)]" />
                ) : (
                  <Cloud className="h-3.5 w-3.5 text-[var(--gl-fg-muted)]" />
                )}
                <span>Sync</span>
                {oneDriveActive && hasSyncIssue && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-[var(--gl-warning)]"
                    aria-hidden="true"
                  />
                )}
              </Button>
            );
          })()}

          <Button
            variant="primary"
            size="sm"
            onClick={() => void sendRpc({ type: 'OPEN_SETTINGS' })}
          >
            <Settings className="h-3.5 w-3.5" />
            Settings
          </Button>
        </div>
      </header>

      {statusMsg && (
        <div className="rounded-xl bg-[var(--gl-primary-soft)] px-4 py-2.5 text-xs font-medium text-[var(--gl-primary)]">
          {statusMsg}
        </div>
      )}

      {/* Master-Detail Split Pane */}
      <div className="grid min-h-[540px] flex-1 grid-cols-1 gap-5 lg:h-[calc(100vh-148px)] lg:grid-cols-[340px_minmax(0,1fr)]">
        {/* LEFT PANE: Saved Word List */}
        <Card className="flex min-h-[320px] flex-col overflow-hidden">
          <div className="space-y-2.5 border-b border-[var(--gl-border)] p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--gl-fg-muted)]" />
              <Input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search saved words…"
                className="h-9 rounded-xl pl-9 text-xs"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <GlSelect
                value={langFilter}
                onValueChange={setLangFilter}
                options={SOURCE_FILTER_OPTIONS}
                size="sm"
                ariaLabel="Filter by source language"
                className="h-8 flex-1 rounded-lg bg-[var(--gl-surface-subtle)]"
              />
              <span className="shrink-0 font-mono text-[11px] text-[var(--gl-fg-muted)]">
                {filtered.length}
                {filtered.length !== items.length ? ` / ${items.length}` : ''}
              </span>
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 py-12 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--gl-primary-soft)] text-[var(--gl-primary)]">
                <BookOpen className="h-4 w-4" />
              </div>
              <p className="m-0 text-xs font-semibold text-[var(--gl-fg)]">
                {items.length === 0 ? 'No saved words yet' : 'No matching words'}
              </p>
              <p className="m-0 max-w-[220px] text-[11px] leading-relaxed text-[var(--gl-fg-muted)]">
                {items.length === 0
                  ? 'Look up a word in dictionary mode and click the star icon to save it here.'
                  : 'Try clearing your search or switching the language filter.'}
              </p>
            </div>
          ) : (
            <div
              role="listbox"
              aria-label="Saved vocabulary words"
              className="glossa-scroll flex-1 space-y-1 overflow-y-auto p-2"
            >
              {filtered.map((item) => {
                const key = vocabKey(item);
                const active = key === selectedKey;
                return (
                  <div
                    key={key}
                    role="option"
                    aria-selected={active}
                    onClick={() => setSelectedKey(key)}
                    className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2.5 transition-colors ${
                      active
                        ? 'bg-[var(--gl-primary-soft)] ring-1 ring-inset ring-[var(--gl-primary-border)]'
                        : 'hover:bg-[var(--gl-surface-subtle)]'
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span
                        className={`truncate text-sm font-bold ${
                          active ? 'text-[var(--gl-primary)]' : 'text-[var(--gl-fg)]'
                        }`}
                      >
                        {item.term}
                      </span>
                      <Badge variant={active ? 'azure' : 'neutral'} className="shrink-0">
                        {LANG_DISPLAY_NAMES[item.sourceLang]}
                      </Badge>
                    </div>

                    <button
                      type="button"
                      title={`Remove "${item.term}"`}
                      aria-label={`Remove ${item.term}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteWord(item);
                      }}
                      className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--gl-fg-muted)] opacity-0 transition-all group-hover:opacity-100 hover:bg-[var(--gl-danger-soft)] hover:text-[var(--gl-danger)] focus:opacity-100 focus:outline-none"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* RIGHT PANE: Lazy Dictionary Detail */}
        <Card className="flex min-h-[420px] flex-col overflow-hidden">
          {!selectedItem ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2.5 px-6 py-16 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--gl-primary-soft)] text-[var(--gl-primary)]">
                <BookOpen className="h-5 w-5" />
              </div>
              <p className="m-0 text-sm font-semibold text-[var(--gl-fg)]">
                Select a word to view its dictionary entry
              </p>
              <p className="m-0 max-w-sm text-xs leading-relaxed text-[var(--gl-fg-muted)]">
                Meanings are looked up on demand in your chosen Target Language using your configured offline and online dictionaries.
              </p>
            </div>
          ) : (
            <>
              {/* Detail Header */}
              <div
                style={{ backgroundImage: 'var(--gl-grad-header)' }}
                className="relative flex flex-wrap items-center justify-between gap-3 border-b border-[var(--gl-border)] px-5 py-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="azure" className="text-[11px] font-semibold tracking-normal">
                    {selectedItem.sourceLang === displayTargetLang
                      ? `${LANG_DISPLAY_NAMES[selectedItem.sourceLang]} · Monolingual`
                      : `${LANG_DISPLAY_NAMES[selectedItem.sourceLang]} → ${LANG_DISPLAY_NAMES[displayTargetLang]}`}
                  </Badge>
                  <span className="text-[11px] text-[var(--gl-fg-muted)]">
                    Saved {formatSavedDate(selectedItem.createdAt)}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={entries.length === 0}
                    onClick={() => void handleCopyPrimary()}
                    title="Copy primary meaning"
                  >
                    {copiedNotice ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[var(--gl-success)]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </Button>
                  <Button
                    variant="danger"
                    size="xs"
                    onClick={() => void handleDeleteWord(selectedItem)}
                    title={`Remove "${selectedItem.term}"`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Remove</span>
                  </Button>
                </div>

                {/* Zero-height shimmer loading bar */}
                {detailLoading && (
                  <div className="pointer-events-none absolute right-0 bottom-0 left-0 h-[2px] overflow-hidden bg-transparent">
                    <div
                      className="glossa-loading-bar h-full w-1/3 rounded-full"
                      style={{ backgroundImage: 'var(--gl-grad-primary)' }}
                    />
                  </div>
                )}
              </div>

              {/* Detail Body */}
              <div className="glossa-scroll flex-1 overflow-y-auto p-6">
                {detailLoading && entries.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2.5 py-16 text-xs text-[var(--gl-fg-muted)]">
                    <Loader2 className="h-5 w-5 animate-spin text-[var(--gl-primary)]" />
                    <span>
                      Looking up <strong className="text-[var(--gl-fg)]">{selectedItem.term}</strong> in{' '}
                      {LANG_DISPLAY_NAMES[displayTargetLang]}…
                    </span>
                  </div>
                ) : detailError ? (
                  <div className="rounded-xl bg-[var(--gl-danger-soft)] px-4 py-3 text-xs font-medium text-[var(--gl-danger)]">
                    {detailError}
                  </div>
                ) : entries.length > 0 ? (
                  <div
                    className={`space-y-6 transition-opacity duration-150 ${
                      detailLoading ? 'opacity-60' : 'opacity-100'
                    }`}
                  >
                    {entries.map((entry, idx) => (
                      <div
                        key={`${entry.providerId}-${entry.headword}-${idx}`}
                        className={idx > 0 ? 'border-t border-[var(--gl-border)] pt-5' : ''}
                      >
                        <EntryView
                          entry={entry}
                          onPlayAudio={(url, slow) => void handlePlayAudio(url, slow)}
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
                    <p className="m-0 text-sm font-semibold text-[var(--gl-fg)]">
                      No entry found for “{selectedItem.term}”
                    </p>
                    <p className="m-0 max-w-sm text-xs leading-relaxed text-[var(--gl-fg-muted)]">
                      No active dictionary returned a{' '}
                      {LANG_DISPLAY_NAMES[selectedItem.sourceLang]} →{' '}
                      {LANG_DISPLAY_NAMES[displayTargetLang]} entry. Try switching the Target Language above or downloading the offline dictionary pack.
                    </p>
                    <Button
                      variant="soft"
                      size="sm"
                      onClick={() => void sendRpc({ type: 'OPEN_SETTINGS', tab: 'dictionaries' })}
                    >
                      <Database className="h-3.5 w-3.5" />
                      Manage Offline Dictionaries
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

createRoot(document.getElementById('app')!).render(<VocabularyPage />);
