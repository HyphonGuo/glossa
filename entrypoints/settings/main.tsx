import {
  BookOpen,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Database,
  Loader2,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  Plug,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/ui/styles/extension-pages.css';
import {
  sendRpc,
  type ProviderMetaDTO,
  type RoutingPairDTO,
  type SyncStatusDTO,
} from '../../src/core/messaging';
import type { BaseLang, ConcreteLang, LookupMode } from '../../src/core/models';
import {
  DEFAULT_USER_SETTINGS,
  type ThemeMode,
  type TonePalette,
  type TriggerMode,
  type UserSettings,
} from '../../src/core/settings';
import type { PackRecord } from '../../src/storage/db';
import { OFFLINE_PACK_CATALOG, type OfflinePackSpec } from '../../src/storage/offline-catalog';
import type { PackWorkerEvent, PackWorkerPayload } from '../../src/storage/pack-worker';
import {
  ONEDRIVE_PERMISSION_ORIGINS,
  ONEDRIVE_SYNC_FILENAME,
} from '../../src/sync/onedrive-provider';
import { ConfigForm } from '../../src/ui/components/ConfigForm';
import { OfflinePackCard } from '../../src/ui/components/OfflinePackCard';
import { RoutingPairCard } from '../../src/ui/components/RoutingPairCard';
import { useResolvedDarkMode } from '../../src/ui/lib/theme';
import { Badge } from '../../src/ui/primitives/Badge';
import { Button } from '../../src/ui/primitives/Button';
import { Card } from '../../src/ui/primitives/Card';
import { Input } from '../../src/ui/primitives/Input';
import { GlSelect, type SelectOption } from '../../src/ui/primitives/Select';
import { GlSwitch } from '../../src/ui/primitives/Switch';

type SettingsTab = 'general' | 'providers' | 'dictionaries' | 'sync';
type ProviderSubTab = 'dictionary' | 'translation' | 'routing';
type DictSubTab = 'en' | 'zh' | 'ja' | 'enrichments' | 'custom';
const VALID_TABS = new Set<SettingsTab>(['general', 'providers', 'dictionaries', 'sync']);

const TARGET_LANG_OPTIONS: Array<SelectOption<ConcreteLang>> = [
  { value: 'zh-Hans', label: '简体中文 (Default)' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' },
];

const TRIGGER_OPTIONS: Array<SelectOption<TriggerMode>> = [
  { value: 'icon', label: 'Show floating Glossa icon on select' },
  { value: 'instant', label: 'Open popover immediately on select' },
  { value: 'manual', label: 'Manual only (right-click context menu)' },
];

const DEFAULT_MODE_SEGMENTS: Array<{ value: LookupMode; label: string }> = [
  { value: 'dictionary', label: 'Dictionary' },
  { value: 'translation', label: 'Translation' },
];

const THEME_SEGMENTS: Array<{ value: ThemeMode; label: string; icon: typeof Sun }> = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

const TONE_OPTIONS: Array<SelectOption<TonePalette>> = [
  { value: 'classic', label: 'Classic (Red / Green / Azure / Purple)' },
  { value: 'colorblind', label: 'Colorblind-Safe (Okabe-Ito)' },
  { value: 'subtle', label: 'Subtle' },
];

async function requestOptionalOriginPermission(rawUrl: string): Promise<void> {
  if (!chrome.permissions?.request) return;
  try {
    const parsed = new URL(rawUrl);
    const origin = `${parsed.protocol}//${parsed.host}/*`;
    await chrome.permissions.request({ origins: [origin] });
  } catch {
    // User declined or invalid URL
  }
}

async function requestPackPermissions(origins: string[]): Promise<boolean> {
  if (!chrome.permissions?.request || origins.length === 0) return true;
  try {
    const already = await chrome.permissions.contains({ origins });
    if (already) return true;
    return await chrome.permissions.request({ origins });
  } catch {
    return true;
  }
}

function SettingsPage() {
  const hashTab = window.location.hash.replace('#', '') as SettingsTab;
  const [tab, setTab] = useState<SettingsTab>(VALID_TABS.has(hashTab) ? hashTab : 'general');
  const [providerSubTab, setProviderSubTab] = useState<ProviderSubTab>('dictionary');
  const [routingKindFilter, setRoutingKindFilter] = useState<'dictionary' | 'translation'>('dictionary');
  const [routingLangFilter, setRoutingLangFilter] = useState<'all' | BaseLang>('all');
  const [expandedRoutingKeys, setExpandedRoutingKeys] = useState<Set<string>>(() => new Set());
  const [dictSubTab, setDictSubTab] = useState<DictSubTab>('en');
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [providers, setProviders] = useState<ProviderMetaDTO[]>([]);
  const [routingPairs, setRoutingPairs] = useState<RoutingPairDTO[]>([]);
  const [packs, setPacks] = useState<PackRecord[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatusDTO | null>(null);
  const [oneDriveClientId, setOneDriveClientId] = useState('');
  const [oneDriveBusy, setOneDriveBusy] = useState(false);
  const [syncActionError, setSyncActionError] = useState<string | null>(null);
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const [packMsg, setPackMsg] = useState<string | null>(null);
  const [domainInput, setDomainInput] = useState('');
  const yomitanInputRef = useRef<HTMLInputElement>(null);

  // Dedicated Web Worker for offline dictionary downloads, parsing, and IndexedDB indexing
  // (avoids Chrome/Edge MV3 30s Service Worker termination and keeps Settings UI smooth)
  const workerRef = useRef<Worker | null>(null);
  const workerPendingRef = useRef(
    new Map<string, { resolve: (val: unknown) => void; reject: (err: Error) => void }>(),
  );
  const workerReqSeqRef = useRef(0);

  const getPackWorker = () => {
    if (workerRef.current) return workerRef.current;
    const worker = new Worker(
      new URL('../../src/storage/pack-worker.ts', import.meta.url),
      { type: 'module' },
    );
    worker.onmessage = (evt: MessageEvent<PackWorkerEvent>) => {
      const msg = evt.data;
      if (!msg) return;
      if (msg.type === 'PROGRESS') {
        setPacks((prev) => {
          const idx = prev.findIndex((p) => p.packId === msg.pack.packId);
          if (idx === -1) return [...prev, msg.pack];
          const next = [...prev];
          next[idx] = msg.pack;
          return next;
        });
        return;
      }
      const pending = workerPendingRef.current.get(msg.requestId);
      if (!pending) return;
      workerPendingRef.current.delete(msg.requestId);
      if (msg.type === 'DONE') {
        pending.resolve(msg.payload);
      } else {
        pending.reject(new Error(msg.message));
      }
    };
    workerRef.current = worker;
    return worker;
  };

  const callPackWorker = <T = unknown>(
    req: PackWorkerPayload,
    transfer: Transferable[] = [],
  ): Promise<T> => {
    const worker = getPackWorker();
    const requestId = `pw-${++workerReqSeqRef.current}`;
    return new Promise<T>((resolve, reject) => {
      workerPendingRef.current.set(requestId, {
        resolve: (v) => resolve(v as T),
        reject,
      });
      worker.postMessage({ ...req, requestId }, transfer);
    });
  };

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
      for (const p of workerPendingRef.current.values()) {
        p.reject(new Error('Settings tab closed'));
      }
      workerPendingRef.current.clear();
    };
  }, []);

  useResolvedDarkMode(settings.theme, true);

  const refreshPacks = async () => {
    const pk = await callPackWorker<{ packs: PackRecord[] }>({ type: 'STATUS' });
    setPacks(pk.packs);
  };

  const refreshAll = async () => {
    const [s, p, rp, pk, st] = await Promise.all([
      sendRpc({ type: 'GET_SETTINGS' }),
      sendRpc({ type: 'LIST_PROVIDERS' }),
      sendRpc({ type: 'LIST_ROUTING_PAIRS' }),
      callPackWorker<{ packs: PackRecord[] }>({ type: 'STATUS' }),
      sendRpc({ type: 'SYNC_STATUS' }),
    ]);
    setSettings(s);
    setProviders(p);
    setRoutingPairs(rp);
    setPacks(pk.packs);
    setSyncStatus(st);
    setOneDriveClientId(s.sync.onedriveClientId ?? '');
  };

  useEffect(() => {
    void refreshAll();
  }, []);

  const hasActivePackJob = packs.some(
    (p) =>
      p.status === 'downloading' ||
      p.status === 'parsing' ||
      p.status === 'indexing' ||
      p.status === 'deleting',
  );

  useEffect(() => {
    if (!hasActivePackJob) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasActivePackJob]);

  const handleDownloadPack = async (spec: OfflinePackSpec) => {
    setPackMsg(null);
    const granted = await requestPackPermissions(spec.permissionOrigins);
    if (!granted) {
      setPackMsg(
        `Permission is required to download ${spec.title} directly from ${spec.sourceName}.`,
      );
      return;
    }
    try {
      await callPackWorker<PackRecord>({ type: 'DOWNLOAD', packId: spec.packId });
      await refreshPacks();
      void sendRpc({ type: 'CACHE_CLEAR' }).catch(() => {});
    } catch (err) {
      await refreshPacks();
      if (!(err instanceof Error && /cancelled/i.test(err.message))) {
        setPackMsg(err instanceof Error ? err.message : `Failed downloading ${spec.title}`);
      }
    }
  };

  const handleCancelPack = async (spec: OfflinePackSpec) => {
    await callPackWorker({ type: 'CANCEL', packId: spec.packId });
    await refreshPacks();
  };

  const handleDeletePack = async (spec: OfflinePackSpec) => {
    await callPackWorker({ type: 'DELETE', packId: spec.packId });
    await refreshPacks();
    void sendRpc({ type: 'CACHE_CLEAR' }).catch(() => {});
    setPackMsg(`Removed ${spec.title} from local IndexedDB.`);
  };

  const updateSettings = async (patch: Partial<UserSettings>) => {
    const updated = await sendRpc({ type: 'SAVE_SETTINGS', patch });
    setSettings(updated);
  };

  const handleReorderRoutingProvider = async (
    pair: RoutingPairDTO,
    fromIdx: number,
    toIdx: number,
  ) => {
    if (
      fromIdx === toIdx ||
      fromIdx < 0 ||
      toIdx < 0 ||
      fromIdx >= pair.providerIds.length ||
      toIdx >= pair.providerIds.length
    ) {
      return;
    }
    const nextOrder = [...pair.providerIds];
    const [moved] = nextOrder.splice(fromIdx, 1);
    nextOrder.splice(toIdx, 0, moved!);

    const nextOverrides = { ...settings.routingOverrides };
    if (nextOrder.join(',') === pair.defaultProviderIds.join(',')) {
      delete nextOverrides[pair.key];
    } else {
      nextOverrides[pair.key] = nextOrder;
    }
    await updateSettings({ routingOverrides: nextOverrides });
    const rp = await sendRpc({ type: 'LIST_ROUTING_PAIRS' });
    setRoutingPairs(rp);
  };

  const toggleRoutingCard = (pairKey: string) => {
    setExpandedRoutingKeys((prev) => {
      const next = new Set(prev);
      if (next.has(pairKey)) next.delete(pairKey);
      else next.add(pairKey);
      return next;
    });
  };

  const handleResetRoutingPair = async (pairKey: string) => {
    const nextOverrides = { ...settings.routingOverrides };
    delete nextOverrides[pairKey];
    await updateSettings({ routingOverrides: nextOverrides });
    const rp = await sendRpc({ type: 'LIST_ROUTING_PAIRS' });
    setRoutingPairs(rp);
  };

  const handleYomitanFile = async (evt: ChangeEvent<HTMLInputElement>) => {
    const file = evt.target.files?.[0];
    if (!file) return;
    setPackMsg(`Importing & normalizing ${file.name}…`);
    try {
      const buf = await file.arrayBuffer();
      const installed = await callPackWorker<PackRecord>(
        { type: 'IMPORT', filename: file.name, bytes: buf },
        [buf],
      );
      setPackMsg(`Imported "${installed.title}" (${installed.entryCount.toLocaleString()} entries).`);
      await refreshPacks();
      void sendRpc({ type: 'CACHE_CLEAR' }).catch(() => {});
    } catch (err) {
      setPackMsg(err instanceof Error ? err.message : 'Failed importing archive');
    } finally {
      evt.target.value = '';
    }
  };

  const handleAddDomain = async (e: FormEvent) => {
    e.preventDefault();
    const clean = domainInput.trim().toLowerCase();
    if (!clean) return;
    await updateSettings({
      disabledDomains: Array.from(new Set([...settings.disabledDomains, clean])),
    });
    setDomainInput('');
  };

  const navItems: Array<{ id: SettingsTab; label: string; icon: typeof SlidersHorizontal }> = [
    { id: 'general', label: 'General', icon: SlidersHorizontal },
    { id: 'providers', label: 'Providers', icon: Plug },
    { id: 'dictionaries', label: 'Offline Dictionaries', icon: Database },
    { id: 'sync', label: 'Sync', icon: Cloud },
  ];

  const handleOneDriveSignIn = async () => {
    setSyncActionError(null);
    const granted = await requestPackPermissions(ONEDRIVE_PERMISSION_ORIGINS);
    if (!granted) {
      setSyncActionError('Microsoft sign-in requires permission to connect to Microsoft Graph / OneDrive.');
      return;
    }
    setOneDriveBusy(true);
    try {
      const st = await sendRpc({
        type: 'ONEDRIVE_SIGN_IN',
        clientId: oneDriveClientId.trim() || undefined,
      });
      setSyncStatus(st);
      await refreshAll();
    } catch (err) {
      setSyncActionError(err instanceof Error ? err.message : 'OneDrive sign-in failed');
    } finally {
      setOneDriveBusy(false);
    }
  };

  const handleOneDriveSignOut = async () => {
    setSyncActionError(null);
    setOneDriveBusy(true);
    try {
      const st = await sendRpc({ type: 'ONEDRIVE_SIGN_OUT' });
      setSyncStatus(st);
      await refreshAll();
    } finally {
      setOneDriveBusy(false);
    }
  };

  const handleCopyRedirectUri = async () => {
    const uri = syncStatus?.onedrive.redirectUri;
    if (!uri) return;
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedRedirect(true);
      setTimeout(() => setCopiedRedirect(false), 1500);
    } catch {
      // Ignore clipboard error
    }
  };

  return (
    <div
      className="mx-auto flex min-h-screen max-w-5xl gap-7 px-6 py-8"
      data-tone-palette={settings.tonePalette}
    >
      {/* Sidebar */}
      <aside className="w-60 shrink-0 space-y-6">
        <div className="flex items-center gap-3 px-2">
          <span
            style={{ backgroundImage: 'var(--gl-grad-primary)' }}
            className="flex h-10 w-10 items-center justify-center rounded-2xl text-sm font-bold text-white shadow-[var(--gl-shadow-primary)]"
          >
            G
          </span>
          <div>
            <h1 className="m-0 text-base font-bold leading-tight text-[var(--gl-fg)]">Glossa</h1>
            <p className="m-0 text-[11px] text-[var(--gl-fg-muted)]">Dictionary & Translator</p>
          </div>
        </div>

        <nav className="space-y-1">
          {navItems.map((n) => {
            const Icon = n.icon;
            const active = tab === n.id;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => {
                  setTab(n.id);
                  window.location.hash = n.id;
                }}
                style={active ? { backgroundImage: 'var(--gl-grad-primary)' } : undefined}
                className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] ${
                  active
                    ? 'text-white shadow-[var(--gl-shadow-primary)]'
                    : 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)] hover:text-[var(--gl-fg)]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{n.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="pt-2">
          <Button
            variant="soft"
            size="md"
            onClick={() => void sendRpc({ type: 'OPEN_VOCABULARY' })}
            className="w-full justify-start rounded-xl"
          >
            <BookOpen className="h-4 w-4" />
            <span>Open Vocabulary</span>
          </Button>
        </div>
      </aside>

      {/* Main Content (consistent full width across all 4 tabs) */}
      <Card className="min-w-0 flex-1 p-7">
        {/* TAB 1: General (Reorganized into Language & Lookup, Appearance, Interaction) */}
        {tab === 'general' && (
          <div className="w-full space-y-7">
            <div>
              <h2 className="m-0 text-lg font-bold text-[var(--gl-fg)]">General Settings</h2>
              <p className="mt-1 mb-0 text-xs text-[var(--gl-fg-muted)]">
                Configure default languages, display preferences, and hover trigger behavior.
              </p>
            </div>

            {/* Section 1: Language & Lookup */}
            <section className="space-y-3">
              <h3 className="m-0 text-[11px] font-bold uppercase tracking-wider text-[var(--gl-fg-muted)]">
                Language & Lookup
              </h3>
              <div className="space-y-4 rounded-2xl bg-[var(--gl-surface-subtle)] p-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-[var(--gl-fg)]">
                      Default Target Language
                    </label>
                    <GlSelect
                      value={settings.targetLang}
                      onValueChange={(val) => void updateSettings({ targetLang: val })}
                      options={TARGET_LANG_OPTIONS}
                      ariaLabel="Default target language"
                      className="bg-[var(--gl-surface)]"
                    />
                    <p className="m-0 text-[11px] text-[var(--gl-fg-muted)]">
                      Temporarily overridable per hover without changing this default.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-[var(--gl-fg)]">
                      Pinyin Tone Colors
                    </label>
                    <GlSelect
                      value={settings.tonePalette}
                      onValueChange={(val) => void updateSettings({ tonePalette: val })}
                      options={TONE_OPTIONS}
                      ariaLabel="Pinyin tone color palette"
                      className="bg-[var(--gl-surface)]"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--gl-border)] pt-3.5">
                  <div>
                    <div className="text-xs font-semibold text-[var(--gl-fg)]">
                      Default Lookup Mode
                    </div>
                    <div className="text-[11px] text-[var(--gl-fg-muted)]">
                      Mode used initially when selecting text or opening the popup; switchable anytime.
                    </div>
                  </div>
                  <div className="inline-flex rounded-xl bg-[var(--gl-surface)] p-1 shadow-2xs">
                    {DEFAULT_MODE_SEGMENTS.map((seg) => {
                      const active = settings.defaultMode === seg.value;
                      return (
                        <button
                          key={seg.value}
                          type="button"
                          onClick={() => void updateSettings({ defaultMode: seg.value })}
                          style={
                            active ? { backgroundImage: 'var(--gl-grad-primary)' } : undefined
                          }
                          className={`inline-flex cursor-pointer items-center rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] ${
                            active
                              ? 'text-white shadow-2xs'
                              : 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)] hover:text-[var(--gl-fg)]'
                          }`}
                        >
                          {seg.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* Section 2: Appearance */}
            <section className="space-y-3">
              <h3 className="m-0 text-[11px] font-bold uppercase tracking-wider text-[var(--gl-fg-muted)]">
                Appearance
              </h3>
              <div className="rounded-2xl bg-[var(--gl-surface-subtle)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold text-[var(--gl-fg)]">Theme</div>
                    <div className="text-[11px] text-[var(--gl-fg-muted)]">
                      Applies across hover popover, popup, vocabulary, and settings.
                    </div>
                  </div>
                  <div className="inline-flex rounded-xl bg-[var(--gl-surface)] p-1 shadow-2xs">
                    {THEME_SEGMENTS.map((seg) => {
                      const SegIcon = seg.icon;
                      const active = settings.theme === seg.value;
                      return (
                        <button
                          key={seg.value}
                          type="button"
                          onClick={() => void updateSettings({ theme: seg.value })}
                          style={
                            active ? { backgroundImage: 'var(--gl-grad-primary)' } : undefined
                          }
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] ${
                            active
                              ? 'text-white shadow-2xs'
                              : 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)] hover:text-[var(--gl-fg)]'
                          }`}
                        >
                          <SegIcon className="h-3.5 w-3.5" />
                          <span>{seg.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* Section 3: Interaction */}
            <section className="space-y-3">
              <h3 className="m-0 text-[11px] font-bold uppercase tracking-wider text-[var(--gl-fg-muted)]">
                Interaction
              </h3>
              <div className="space-y-4 rounded-2xl bg-[var(--gl-surface-subtle)] p-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-[var(--gl-fg)]">
                    Selection Trigger Mode
                  </label>
                  <GlSelect
                    value={settings.triggerMode}
                    onValueChange={(val) => void updateSettings({ triggerMode: val })}
                    options={TRIGGER_OPTIONS}
                    ariaLabel="Selection trigger mode"
                    className="bg-[var(--gl-surface)]"
                  />
                </div>

                <div className="space-y-2.5 border-t border-[var(--gl-border)] pt-3.5">
                  <div>
                    <div className="text-xs font-semibold text-[var(--gl-fg)]">Disabled Domains</div>
                    <div className="text-[11px] text-[var(--gl-fg-muted)]">
                      Suppress automatic hover triggers on specific websites.
                    </div>
                  </div>
                  <form onSubmit={handleAddDomain} className="flex gap-2">
                    <Input
                      type="text"
                      value={domainInput}
                      onChange={(e) => setDomainInput(e.target.value)}
                      placeholder="example.com"
                      className="bg-[var(--gl-surface)]"
                    />
                    <Button type="submit" variant="primary" size="md">
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </Button>
                  </form>
                  {settings.disabledDomains.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {settings.disabledDomains.map((d) => (
                        <span
                          key={d}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--gl-surface)] px-2.5 py-1 text-xs text-[var(--gl-fg-secondary)] shadow-2xs"
                        >
                          {d}
                          <button
                            type="button"
                            onClick={() =>
                              void updateSettings({
                                disabledDomains: settings.disabledDomains.filter((x) => x !== d),
                              })
                            }
                            aria-label={`Remove ${d}`}
                            className="cursor-pointer text-[var(--gl-fg-muted)] hover:text-[var(--gl-danger)]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: Providers */}
        {tab === 'providers' && (() => {
          const dictProviders = providers.filter((p) => p.kind === 'dictionary');
          const transProviders = providers.filter((p) => p.kind === 'translation');
          const providerById = new Map(providers.map((p) => [p.id, p]));
          const customOrderCount = routingPairs.filter((r) => r.isCustomized).length;

          const providerTabs: Array<{ id: ProviderSubTab; label: string; countText?: string }> = [
            { id: 'dictionary', label: 'Dictionary', countText: String(dictProviders.length) },
            { id: 'translation', label: 'Translation', countText: String(transProviders.length) },
            {
              id: 'routing',
              label: 'Lookup Order',
              countText: customOrderCount > 0 ? `${customOrderCount} custom` : undefined,
            },
          ];

          const renderProviderCards = (list: ProviderMetaDTO[]) => (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {list.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-col justify-between rounded-2xl bg-[var(--gl-surface-subtle)] p-4 transition-colors"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-[var(--gl-fg)]">{p.name}</span>
                          <Badge
                            variant={
                              p.locality === 'offline'
                                ? 'success'
                                : p.locality === 'on-device-ai'
                                  ? 'azure'
                                  : 'neutral'
                            }
                          >
                            {p.locality === 'on-device-ai'
                              ? 'On-Device'
                              : p.locality === 'offline'
                                ? 'Offline'
                                : 'Cloud'}
                          </Badge>
                        </div>
                        <p className="mt-1 mb-0 text-xs leading-relaxed text-[var(--gl-fg-muted)]">
                          {p.description}
                        </p>
                      </div>
                      <GlSwitch
                        checked={p.enabled}
                        ariaLabel={`Enable ${p.name}`}
                        onCheckedChange={async (enabled) => {
                          const nextDisabled = enabled
                            ? settings.disabledProviders.filter((id) => id !== p.id)
                            : Array.from(new Set([...settings.disabledProviders, p.id]));
                          await updateSettings({ disabledProviders: nextDisabled });
                          await refreshAll();
                        }}
                      />
                    </div>

                    {p.kind === 'dictionary' && p.supportedPairs.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {p.supportedPairs.map((pair) => (
                          <Badge
                            key={pair}
                            variant="azure"
                            className="font-mono text-[10px] tracking-normal"
                          >
                            {pair}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>

                  <ConfigForm
                    schema={p.configSchema}
                    initialConfig={settings.providerConfigs[p.id] ?? {}}
                    configuredSecrets={p.configuredSecrets}
                    onSave={async (cfg, secrets) => {
                      const customUrl = String(cfg.baseUrl ?? cfg.endpoint ?? '');
                      if (customUrl) {
                        await requestOptionalOriginPermission(customUrl);
                      }
                      await updateSettings({
                        providerConfigs: {
                          ...settings.providerConfigs,
                          [p.id]: cfg,
                        },
                      });
                      if (Object.keys(secrets).length > 0) {
                        await sendRpc({
                          type: 'SET_PROVIDER_SECRETS',
                          providerId: p.id,
                          secrets,
                        });
                      }
                      await refreshAll();
                    }}
                    onTest={() => sendRpc({ type: 'CHECK_PROVIDER_HEALTH', providerId: p.id })}
                  />
                </div>
              ))}
            </div>
          );

          const filteredRouting = routingPairs.filter((rp) => {
            if (rp.kind !== routingKindFilter) return false;
            if (routingLangFilter !== 'all') {
              return rp.sourceBase === routingLangFilter;
            }
            return true;
          });

          return (
            <div className="space-y-5">
              <div>
                <h2 className="m-0 text-lg font-bold text-[var(--gl-fg)]">
                  Translation & Dictionary Providers
                </h2>
                <p className="mt-1 mb-0 text-xs text-[var(--gl-fg-muted)]">
                  Enable, configure, test, and prioritize offline and online providers per language pair.
                </p>
              </div>

              {/* Consistent segmented sub-tab bar */}
              <div
                role="tablist"
                aria-label="Provider sections"
                className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-[var(--gl-surface-subtle)] p-1"
              >
                {providerTabs.map((pt) => {
                  const active = providerSubTab === pt.id;
                  return (
                    <button
                      key={pt.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setProviderSubTab(pt.id)}
                      style={active ? { backgroundImage: 'var(--gl-grad-primary)' } : undefined}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] ${
                        active
                          ? 'text-white shadow-2xs'
                          : 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)] hover:text-[var(--gl-fg)]'
                      }`}
                    >
                      <span>{pt.label}</span>
                      {pt.countText && (
                        <span
                          className={`rounded-md px-1.5 py-px font-mono text-[10px] ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-[var(--gl-surface)] text-[var(--gl-fg-muted)]'
                          }`}
                        >
                          {pt.countText}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {providerSubTab === 'dictionary' && renderProviderCards(dictProviders)}
              {providerSubTab === 'translation' && renderProviderCards(transProviders)}

              {providerSubTab === 'routing' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="m-0 text-xs text-[var(--gl-fg-muted)]">
                      Click any language pair to expand, then drag providers to adjust priority order.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex rounded-xl bg-[var(--gl-surface-subtle)] p-1">
                        {(['dictionary', 'translation'] as const).map((k) => {
                          const active = routingKindFilter === k;
                          return (
                            <button
                              key={k}
                              type="button"
                              onClick={() => setRoutingKindFilter(k)}
                              style={active ? { backgroundImage: 'var(--gl-grad-primary)' } : undefined}
                              className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold capitalize transition-all ${
                                active
                                  ? 'text-white shadow-2xs'
                                  : 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)] hover:text-[var(--gl-fg)]'
                              }`}
                            >
                              {k}
                            </button>
                          );
                        })}
                      </div>

                      <div className="inline-flex rounded-xl bg-[var(--gl-surface-subtle)] p-1">
                        {(
                          [
                            { id: 'all', label: 'All' },
                            { id: 'en', label: 'English' },
                            { id: 'zh', label: 'Chinese' },
                            { id: 'ja', label: 'Japanese' },
                          ] as const
                        ).map((f) => {
                          const active = routingLangFilter === f.id;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setRoutingLangFilter(f.id)}
                              style={active ? { backgroundImage: 'var(--gl-grad-primary)' } : undefined}
                              className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-all ${
                                active
                                  ? 'text-white shadow-2xs'
                                  : 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)] hover:text-[var(--gl-fg)]'
                              }`}
                            >
                              {f.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {filteredRouting.map((pair) => (
                      <RoutingPairCard
                        key={pair.key}
                        pair={pair}
                        providerById={providerById}
                        expanded={expandedRoutingKeys.has(pair.key)}
                        onToggleExpand={() => toggleRoutingCard(pair.key)}
                        onReorder={(p, fromIdx, toIdx) =>
                          void handleReorderRoutingProvider(p, fromIdx, toIdx)
                        }
                        onReset={(key) => void handleResetRoutingPair(key)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* TAB 3: Offline Dictionaries */}
        {tab === 'dictionaries' && (() => {
          const packMap = new Map(packs.map((p) => [p.packId, p]));
          const importedPacks = packs.filter((p) => p.origin === 'imported');
          const dictSpecs = OFFLINE_PACK_CATALOG.filter((s) => s.category === 'dictionary');
          const enrichSpecs = OFFLINE_PACK_CATALOG.filter((s) => s.category === 'enrichment');
          const readyFullCount = dictSpecs.filter(
            (s) => packMap.get(s.packId)?.status === 'ready' && packMap.get(s.packId)?.tier !== 'starter',
          ).length;
          const totalIndexed = packs
            .filter((p) => p.status === 'ready')
            .reduce((sum, p) => sum + (p.entryCount || 0), 0);

          const isSpecActive = (s: OfflinePackSpec) => {
            const st = packMap.get(s.packId)?.status;
            return st === 'downloading' || st === 'parsing' || st === 'indexing' || st === 'deleting';
          };
          const countReadyFull = (list: OfflinePackSpec[]) =>
            list.filter(
              (s) => packMap.get(s.packId)?.status === 'ready' && packMap.get(s.packId)?.tier !== 'starter',
            ).length;

          const enSpecs = dictSpecs.filter((s) => s.sourceBase === 'en');
          const zhSpecs = dictSpecs.filter((s) => s.sourceBase === 'zh');
          const jaSpecs = dictSpecs.filter((s) => s.sourceBase === 'ja');

          const subTabs: Array<{
            id: DictSubTab;
            label: string;
            countText?: string;
            activeJob?: boolean;
          }> = [
            {
              id: 'en',
              label: 'English',
              countText: `${countReadyFull(enSpecs)}/${enSpecs.length}`,
              activeJob: enSpecs.some(isSpecActive),
            },
            {
              id: 'zh',
              label: 'Chinese',
              countText: `${countReadyFull(zhSpecs)}/${zhSpecs.length}`,
              activeJob: zhSpecs.some(isSpecActive),
            },
            {
              id: 'ja',
              label: 'Japanese',
              countText: `${countReadyFull(jaSpecs)}/${jaSpecs.length}`,
              activeJob: jaSpecs.some(isSpecActive),
            },
            {
              id: 'enrichments',
              label: 'Shared Enrichments',
              countText: `${countReadyFull(enrichSpecs)}/${enrichSpecs.length}`,
              activeJob: enrichSpecs.some(isSpecActive),
            },
            {
              id: 'custom',
              label: 'Custom',
              countText: importedPacks.length > 0 ? String(importedPacks.length) : undefined,
              activeJob: importedPacks.some((p) => p.status === 'deleting'),
            },
          ];

          const activeSpecGroup: Record<
            Exclude<DictSubTab, 'custom'>,
            { subtitle: string; specs: OfflinePackSpec[] }
          > = {
            en: {
              subtitle:
                'Standardized fields: IPA (UK/US), POS, glosses, examples, synonyms, inflections, proficiency badges.',
              specs: enSpecs,
            },
            zh: {
              subtitle:
                'Standardized fields: Simplified Chinese headword, tone-colored Pinyin, POS, glosses, examples.',
              specs: zhSpecs,
            },
            ja: {
              subtitle:
                'Standardized fields: Kanji headword, Kana furigana, pitch accent SVG, POS, glosses, Kanji breakdown.',
              specs: jaSpecs,
            },
            enrichments: {
              subtitle:
                'Automatically joined across all downloaded dictionaries of the matching language (Pitch Accent SVG, Kanji Breakdown, UK/US IPA).',
              specs: enrichSpecs,
            },
          };

          return (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="m-0 text-lg font-bold text-[var(--gl-fg)]">
                    Offline Dictionaries
                  </h2>
                  <p className="mt-1 mb-0 text-xs text-[var(--gl-fg-muted)]">
                    Download full open-licensed dictionaries directly from upstream into Glossa’s standardized IndexedDB tables for instant offline lookups.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="azure">
                    {readyFullCount} / {dictSpecs.length} Full Installed
                  </Badge>
                  {totalIndexed > 0 && (
                    <Badge variant="neutral">{totalIndexed.toLocaleString()} entries</Badge>
                  )}
                </div>
              </div>

              {/* Consistent segmented sub-tab bar */}
              <div
                role="tablist"
                aria-label="Offline dictionary categories"
                className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-[var(--gl-surface-subtle)] p-1"
              >
                {subTabs.map((st) => {
                  const active = dictSubTab === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setDictSubTab(st.id)}
                      style={active ? { backgroundImage: 'var(--gl-grad-primary)' } : undefined}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] ${
                        active
                          ? 'text-white shadow-2xs'
                          : 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)] hover:text-[var(--gl-fg)]'
                      }`}
                    >
                      {st.activeJob && <Loader2 className="h-3 w-3 animate-spin" />}
                      <span>{st.label}</span>
                      {st.countText && (
                        <span
                          className={`rounded-md px-1.5 py-px font-mono text-[10px] ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-[var(--gl-surface)] text-[var(--gl-fg-muted)]'
                          }`}
                        >
                          {st.countText}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {packMsg && (
                <div className="rounded-xl bg-[var(--gl-primary-soft)] px-4 py-2.5 text-xs font-medium text-[var(--gl-primary)]">
                  {packMsg}
                </div>
              )}

              {dictSubTab !== 'custom' ? (
                <section className="space-y-3">
                  <p className="m-0 text-xs text-[var(--gl-fg-muted)]">
                    {activeSpecGroup[dictSubTab].subtitle}
                  </p>
                  <div className="grid grid-cols-1 gap-3">
                    {activeSpecGroup[dictSubTab].specs.map((spec) => (
                      <OfflinePackCard
                        key={spec.packId}
                        spec={spec}
                        record={packMap.get(spec.packId)}
                        onDownload={handleDownloadPack}
                        onCancel={handleCancelPack}
                        onDelete={handleDeletePack}
                      />
                    ))}
                  </div>
                </section>
              ) : (
                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="m-0 text-xs text-[var(--gl-fg-muted)]">
                      Import custom Yomitan/Yomichan `.zip` archives — normalized once into Glossa’s standard provider-agnostic tables.
                    </p>
                    <input
                      ref={yomitanInputRef}
                      type="file"
                      accept=".zip"
                      onChange={handleYomitanFile}
                      className="hidden"
                    />
                    <Button variant="primary" size="sm" onClick={() => yomitanInputRef.current?.click()}>
                      <Upload className="h-3.5 w-3.5" />
                      Import .zip Archive
                    </Button>
                  </div>

                  {importedPacks.length === 0 ? (
                    <div className="rounded-2xl bg-[var(--gl-surface-subtle)] p-8 text-center text-xs text-[var(--gl-fg-muted)]">
                      No custom archives imported yet. Supports `term_bank_*.json`, `kanji_bank_*.json`, and `term_meta_bank_*.json` (pitch, frequency, IPA).
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--gl-border)] overflow-hidden rounded-2xl bg-[var(--gl-surface-subtle)]">
                      {importedPacks.map((yp) => {
                        const deleting = yp.status === 'deleting';
                        const delPct = Math.max(0, Math.min(100, yp.deletePct ?? 0));
                        return (
                          <div key={yp.packId} className="space-y-2.5 p-4 text-xs">
                            <div className="flex items-center justify-between gap-3">
                              <div>
                                <div className="flex items-center gap-2 font-bold text-[var(--gl-fg)]">
                                  <span>{yp.title}</span>
                                  {deleting && (
                                    <Badge variant="danger">
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                      Deleting
                                    </Badge>
                                  )}
                                </div>
                                <div className="mt-0.5 text-[var(--gl-fg-muted)]">
                                  {yp.category === 'dictionary'
                                    ? `${yp.sourceLang.toUpperCase()} → ${(yp.targetLang ?? yp.sourceLang).toUpperCase()}`
                                    : `${yp.sourceLang.toUpperCase()} Enrichment`}{' '}
                                  · {yp.entryCount.toLocaleString()} entries · v{yp.version}
                                </div>
                              </div>
                              <div className="flex items-center gap-3">
                                <GlSwitch
                                  checked={yp.enabled}
                                  ariaLabel={`Enable ${yp.title}`}
                                  onCheckedChange={async (enabled) => {
                                    await callPackWorker({ type: 'TOGGLE', packId: yp.packId, enabled });
                                    await refreshPacks();
                                    void sendRpc({ type: 'CACHE_CLEAR' }).catch(() => {});
                                  }}
                                />
                                <Button
                                  variant="danger"
                                  size="icon-sm"
                                  disabled={deleting}
                                  title="Remove pack"
                                  onClick={async () => {
                                    await callPackWorker({ type: 'DELETE', packId: yp.packId });
                                    await refreshPacks();
                                    void sendRpc({ type: 'CACHE_CLEAR' }).catch(() => {});
                                  }}
                                >
                                  {deleting ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-4 w-4" />
                                  )}
                                </Button>
                              </div>
                            </div>
                            {deleting && (
                              <div className="space-y-1">
                                <div className="flex items-center justify-between text-[11px] text-[var(--gl-danger)]">
                                  <span>{yp.deleteDetail ?? 'Removing entries…'}</span>
                                  <span className="font-mono font-semibold">{delPct}%</span>
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gl-border)]">
                                  <div
                                    className="h-full rounded-full transition-all duration-150"
                                    style={{
                                      width: `${Math.max(3, delPct)}%`,
                                      backgroundColor: 'var(--gl-danger)',
                                    }}
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}
            </div>
          );
        })()}

        {/* TAB 4: Sync */}
        {tab === 'sync' && (() => {
          const settingsSync = syncStatus?.settingsSync;
          const od = syncStatus?.onedrive;
          const connected = Boolean(od?.connected && settings.sync.providerId === 'onedrive');
          const needsReconnect = Boolean(syncStatus?.needsReconnect);
          const hasClientId = Boolean(oneDriveClientId.trim() || od?.hasBuiltInClientId);

          return (
            <div className="w-full space-y-6">
              <div>
                <h2 className="m-0 text-lg font-bold text-[var(--gl-fg)]">Sync</h2>
                <p className="mt-1 mb-0 text-xs text-[var(--gl-fg-muted)]">
                  Sync extension preferences automatically with your browser account, and back up your saved vocabulary via OneDrive.
                </p>
              </div>

              {/* Channel A: Extension Settings Sync via Edge / Chrome Account */}
              <section className="space-y-3">
                <h3 className="m-0 text-[11px] font-bold uppercase tracking-wider text-[var(--gl-fg-muted)]">
                  Extension Settings (Edge / Chrome Account)
                </h3>
                <div className="space-y-3 rounded-2xl bg-[var(--gl-surface-subtle)] p-5 text-xs">
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-[var(--gl-fg)]">
                          Browser Account Sync
                        </span>
                        <Badge variant={settingsSync?.enabled ? 'success' : 'neutral'}>
                          {settingsSync?.enabled ? 'Enabled' : 'Local Only'}
                        </Badge>
                      </div>
                      <p className="m-0 leading-relaxed text-[var(--gl-fg-muted)]">
                        Syncs target language, default mode, theme, provider routing order, and disabled domains across your signed-in Edge or Chrome profiles.
                      </p>
                    </div>
                    <GlSwitch
                      checked={Boolean(settingsSync?.enabled ?? true)}
                      ariaLabel="Sync extension settings via browser account"
                      onCheckedChange={async (enabled) => {
                        const st = await sendRpc({ type: 'SET_SETTINGS_ACCOUNT_SYNC', enabled });
                        setSyncStatus(st);
                      }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--gl-border)] pt-3 text-[11px] text-[var(--gl-fg-muted)]">
                    <span>
                      Offline dictionaries, lookup cache, and OAuth tokens always stay local to this device.
                    </span>
                    {settingsSync?.enabled && (
                      <span className="shrink-0 font-mono">
                        {(settingsSync.usedBytes / 1024).toFixed(1)} KB /{' '}
                        {Math.round(settingsSync.maxBytes / 1024)} KB
                      </span>
                    )}
                  </div>
                </div>
              </section>

              {/* Channel B: Vocabulary Sync via OneDrive App Folder */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="m-0 text-[11px] font-bold uppercase tracking-wider text-[var(--gl-fg-muted)]">
                    Vocabulary Sync (OneDrive)
                  </h3>
                  {connected && (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={syncStatus?.syncing || oneDriveBusy}
                      onClick={async () => {
                        setSyncActionError(null);
                        const st = await sendRpc({ type: 'SYNC_NOW' });
                        setSyncStatus(st);
                      }}
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${syncStatus?.syncing ? 'animate-spin' : ''}`}
                      />
                      {syncStatus?.syncing ? 'Syncing…' : 'Sync Now'}
                    </Button>
                  )}
                </div>

                <div className="space-y-4 rounded-2xl bg-[var(--gl-surface-subtle)] p-5 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-[var(--gl-fg)]">
                          Microsoft OneDrive
                        </span>
                        {connected && !needsReconnect && (
                          <Badge variant="success">
                            <CheckCircle2 className="h-3 w-3" />
                            Connected
                          </Badge>
                        )}
                        {connected && needsReconnect && (
                          <Badge variant="warning">Reconnect Needed</Badge>
                        )}
                        {!connected && <Badge variant="neutral">Not Connected</Badge>}
                      </div>
                      <p className="m-0 leading-relaxed text-[var(--gl-fg-muted)]">
                        Stores only minimal word records in your private sandboxed{' '}
                        <code className="rounded bg-[var(--gl-surface)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--gl-fg-secondary)]">
                          Apps/Glossa/{ONEDRIVE_SYNC_FILENAME}
                        </code>{' '}
                        folder using least-privilege OAuth 2.0 PKCE (<code className="font-mono text-[11px]">Files.ReadWrite.AppFolder</code>).
                      </p>
                    </div>
                  </div>

                  {(syncActionError || syncStatus?.lastError) && (
                    <div className="rounded-xl bg-[var(--gl-danger-soft)] px-3.5 py-2.5 font-medium text-[var(--gl-danger)]">
                      {syncActionError || syncStatus?.lastError}
                    </div>
                  )}

                  {connected ? (
                    <div className="space-y-4 border-t border-[var(--gl-border)] pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--gl-surface)] px-3.5 py-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="truncate font-semibold text-[var(--gl-fg)]">
                            {od?.accountName || od?.accountEmail || 'Microsoft Account'}
                          </div>
                          {od?.accountName && od?.accountEmail && (
                            <div className="truncate text-[11px] text-[var(--gl-fg-muted)]">
                              {od.accountEmail}
                            </div>
                          )}
                          <div className="text-[11px] text-[var(--gl-fg-muted)]">
                            {syncStatus?.lastSyncedAt
                              ? `Last synced ${new Date(syncStatus.lastSyncedAt).toLocaleString('en-US', {
                                  year: 'numeric',
                                  month: 'short',
                                  day: 'numeric',
                                  hour: 'numeric',
                                  minute: '2-digit',
                                })}`
                              : 'Not synced yet'}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {needsReconnect && (
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={oneDriveBusy}
                              onClick={() => void handleOneDriveSignIn()}
                            >
                              {oneDriveBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <LogIn className="h-3.5 w-3.5" />
                              )}
                              Reconnect
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={oneDriveBusy}
                            onClick={() => void handleOneDriveSignOut()}
                          >
                            <LogOut className="h-3.5 w-3.5" />
                            Sign Out
                          </Button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <div className="font-semibold text-[var(--gl-fg)]">
                            Automatic Vocabulary Sync
                          </div>
                          <div className="text-[11px] text-[var(--gl-fg-muted)]">
                            Push changes 15 seconds after edits and pull automatically every 15 minutes or when opening Vocabulary.
                          </div>
                        </div>
                        <GlSwitch
                          checked={settings.sync.autoSync}
                          ariaLabel="Enable automatic OneDrive vocabulary sync"
                          onCheckedChange={(autoSync) =>
                            void updateSettings({
                              sync: { ...settings.sync, autoSync },
                            })
                          }
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4 border-t border-[var(--gl-border)] pt-4">
                      {!od?.hasBuiltInClientId && (
                        <div className="space-y-3">
                          <div className="space-y-1.5">
                            <label className="block font-semibold text-[var(--gl-fg)]">
                              Microsoft Entra Application (Client) ID
                            </label>
                            <Input
                              type="text"
                              value={oneDriveClientId}
                              onChange={(e) => setOneDriveClientId(e.target.value)}
                              onBlur={() => {
                                if (oneDriveClientId.trim() !== (settings.sync.onedriveClientId ?? '')) {
                                  void updateSettings({
                                    sync: {
                                      ...settings.sync,
                                      onedriveClientId: oneDriveClientId.trim(),
                                    },
                                  });
                                }
                              }}
                              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                              className="bg-[var(--gl-surface)] font-mono text-xs"
                            />
                            <p className="m-0 text-[11px] text-[var(--gl-fg-muted)]">
                              Public SPA Client ID (no client secret needed). Synced automatically with your browser settings.
                            </p>
                          </div>

                          {od?.redirectUri && (
                            <div className="space-y-1.5">
                              <label className="block font-semibold text-[var(--gl-fg)]">
                                Redirect URI (Single-page application platform)
                              </label>
                              <div className="flex items-center gap-2">
                                <code className="min-w-0 flex-1 truncate rounded-xl bg-[var(--gl-surface)] px-3 py-2 font-mono text-[11px] text-[var(--gl-fg-secondary)]">
                                  {od.redirectUri}
                                </code>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => void handleCopyRedirectUri()}
                                >
                                  {copiedRedirect ? (
                                    <>
                                      <Check className="h-3.5 w-3.5 text-[var(--gl-success)]" />
                                      Copied
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3.5 w-3.5" />
                                      Copy
                                    </>
                                  )}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="flex items-center gap-2.5">
                        <Button
                          variant="primary"
                          size="md"
                          disabled={!hasClientId || oneDriveBusy}
                          onClick={() => void handleOneDriveSignIn()}
                        >
                          {oneDriveBusy ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <LogIn className="h-4 w-4" />
                          )}
                          {oneDriveBusy ? 'Signing in…' : 'Sign in with Microsoft'}
                        </Button>
                        {!hasClientId && (
                          <span className="text-[11px] text-[var(--gl-fg-muted)]">
                            Enter your Entra Client ID above to connect OneDrive.
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            </div>
          );
        })()}
      </Card>
    </div>
  );
}

createRoot(document.getElementById('app')!).render(<SettingsPage />);
