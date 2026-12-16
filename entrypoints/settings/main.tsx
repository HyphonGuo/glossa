import {
  BookOpen,
  Cloud,
  Database,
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
  type SyncStatusDTO,
} from '../../src/core/messaging';
import type { ConcreteLang } from '../../src/core/models';
import {
  DEFAULT_USER_SETTINGS,
  type SyncProviderId,
  type ThemeMode,
  type TonePalette,
  type TriggerMode,
  type UserSettings,
} from '../../src/core/settings';
import type { PackRecord, YomitanPackRecord } from '../../src/storage/db';
import { GitHubGistSyncProvider } from '../../src/sync/gist-provider';
import { WebDavSyncProvider } from '../../src/sync/webdav-provider';
import { ConfigForm } from '../../src/ui/components/ConfigForm';
import { useResolvedDarkMode } from '../../src/ui/lib/theme';
import { Badge } from '../../src/ui/primitives/Badge';
import { Button } from '../../src/ui/primitives/Button';
import { Card } from '../../src/ui/primitives/Card';
import { Input } from '../../src/ui/primitives/Input';
import { GlSelect, type SelectOption } from '../../src/ui/primitives/Select';
import { GlSwitch } from '../../src/ui/primitives/Switch';

type SettingsTab = 'general' | 'providers' | 'dictionaries' | 'sync';
const VALID_TABS = new Set<SettingsTab>(['general', 'providers', 'dictionaries', 'sync']);

const gistSchema = new GitHubGistSyncProvider().configSchema;
const webdavSchema = new WebDavSyncProvider().configSchema;

const TARGET_LANG_OPTIONS: Array<SelectOption<ConcreteLang>> = [
  { value: 'zh-Hans', label: 'Simplified Chinese (简体中文 · Default)' },
  { value: 'zh-Hant', label: 'Traditional Chinese (繁體中文)' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: 'Japanese (日本語)' },
];

const TRIGGER_OPTIONS: Array<SelectOption<TriggerMode>> = [
  { value: 'icon', label: 'Show floating Glossa icon on select' },
  { value: 'instant', label: 'Open popover immediately on select' },
  { value: 'alt-select', label: 'Hold Alt while selecting' },
  { value: 'manual', label: 'Manual only (Alt+D / right-click)' },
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

const SYNC_OPTIONS: Array<SelectOption<SyncProviderId>> = [
  { value: 'chrome-sync', label: 'Tier 1: Browser Account Sync (chrome.storage.sync)' },
  { value: 'github-gist', label: 'Tier 2: GitHub Gist (Cross-Browser Chrome ↔ Edge)' },
  { value: 'webdav', label: 'Tier 2: WebDAV (Nextcloud / Jianguoyun / Self-Hosted)' },
  { value: 'disabled', label: 'Disabled (Local IndexedDB only)' },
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

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function SettingsPage() {
  const hashTab = window.location.hash.replace('#', '') as SettingsTab;
  const [tab, setTab] = useState<SettingsTab>(VALID_TABS.has(hashTab) ? hashTab : 'general');
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [providers, setProviders] = useState<ProviderMetaDTO[]>([]);
  const [packs, setPacks] = useState<PackRecord[]>([]);
  const [yomitanPacks, setYomitanPacks] = useState<YomitanPackRecord[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatusDTO | null>(null);
  const [packMsg, setPackMsg] = useState<string | null>(null);
  const [domainInput, setDomainInput] = useState('');
  const yomitanInputRef = useRef<HTMLInputElement>(null);

  useResolvedDarkMode(settings.theme, true);

  const refreshAll = async () => {
    const [s, p, pk, st] = await Promise.all([
      sendRpc({ type: 'GET_SETTINGS' }),
      sendRpc({ type: 'LIST_PROVIDERS' }),
      sendRpc({ type: 'PACKS_STATUS' }),
      sendRpc({ type: 'SYNC_STATUS' }),
    ]);
    setSettings(s);
    setProviders(p);
    setPacks(pk.packs);
    setYomitanPacks(pk.yomitanPacks);
    setSyncStatus(st);
  };

  useEffect(() => {
    void refreshAll();
  }, []);

  const updateSettings = async (patch: Partial<UserSettings>) => {
    const updated = await sendRpc({ type: 'SAVE_SETTINGS', patch });
    setSettings(updated);
  };

  const handleYomitanFile = async (evt: ChangeEvent<HTMLInputElement>) => {
    const file = evt.target.files?.[0];
    if (!file) return;
    setPackMsg(`Importing ${file.name}…`);
    try {
      const buf = await file.arrayBuffer();
      const b64 = arrayBufferToBase64(buf);
      const installed = await sendRpc({
        type: 'PACKS_IMPORT_YOMITAN',
        filename: file.name,
        bytesBase64: b64,
      });
      setPackMsg(`Imported "${installed.title}" (${installed.entryCount.toLocaleString()} entries).`);
      await refreshAll();
    } catch (err) {
      setPackMsg(err instanceof Error ? err.message : 'Failed importing Yomitan zip');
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

  const quotaPct =
    syncStatus?.quotaUsedBytes && syncStatus?.quotaMaxBytes
      ? Math.min(100, Math.round((syncStatus.quotaUsedBytes / syncStatus.quotaMaxBytes) * 100))
      : 0;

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

                <div className="flex items-center justify-between gap-4 border-t border-[var(--gl-border)] pt-3.5">
                  <div>
                    <div className="text-xs font-semibold text-[var(--gl-fg)]">
                      Preload Monolingual Tab
                    </div>
                    <div className="text-[11px] text-[var(--gl-fg-muted)]">
                      Fetch monolingual definitions automatically alongside bilingual lookups.
                    </div>
                  </div>
                  <GlSwitch
                    checked={settings.eagerMonolingualTab}
                    onCheckedChange={(checked) =>
                      void updateSettings({ eagerMonolingualTab: checked })
                    }
                    ariaLabel="Preload monolingual tab"
                  />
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
        {tab === 'providers' && (
          <div className="space-y-6">
            <div>
              <h2 className="m-0 text-lg font-bold text-[var(--gl-fg)]">
                Translation & Dictionary Providers
              </h2>
              <p className="mt-1 mb-0 text-xs text-[var(--gl-fg-muted)]">
                Enable, test, or configure free built-in translation and offline/online dictionary providers.
              </p>
            </div>

            {(['translation', 'dictionary'] as const).map((kind) => (
              <section key={kind} className="space-y-3">
                <h3 className="m-0 text-[11px] font-bold uppercase tracking-wider text-[var(--gl-fg-muted)]">
                  {kind === 'translation' ? 'Translation Providers' : 'Dictionary Providers'}
                </h3>
                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                  {providers
                    .filter((p) => p.kind === kind)
                    .map((p) => (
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
              </section>
            ))}
          </div>
        )}

        {/* TAB 3: Offline Dictionaries */}
        {tab === 'dictionaries' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="m-0 text-lg font-bold text-[var(--gl-fg)]">
                  Offline Dictionaries & Yomitan Packs
                </h2>
                <p className="mt-1 mb-0 text-xs text-[var(--gl-fg-muted)]">
                  Bundled ECDICT Core & CC-CEDICT live in local IndexedDB for fast offline lookups. Import any Yomitan `.zip` pack below.
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                onClick={async () => {
                  setPackMsg('Hydrating bundled core packs…');
                  await sendRpc({ type: 'PACKS_HYDRATE_CORE' });
                  setPackMsg('Core offline packs ready.');
                  await refreshAll();
                }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Hydrate Core Packs
              </Button>
            </div>

            {packMsg && (
              <div className="rounded-xl bg-[var(--gl-primary-soft)] px-4 py-2.5 text-xs font-medium text-[var(--gl-primary)]">
                {packMsg}
              </div>
            )}

            <section className="space-y-2.5">
              <h3 className="m-0 text-[11px] font-bold uppercase tracking-wider text-[var(--gl-fg-muted)]">
                Core IndexedDB Packs
              </h3>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {packs.length === 0 ? (
                  <div className="rounded-2xl bg-[var(--gl-surface-subtle)] p-5 text-xs text-[var(--gl-fg-muted)]">
                    No packs hydrated yet. Click "Hydrate Core Packs" above to index ECDICT & CC-CEDICT.
                  </div>
                ) : (
                  packs.map((pk) => (
                    <div
                      key={pk.packId}
                      className="rounded-2xl bg-[var(--gl-surface-subtle)] p-4 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[var(--gl-fg)]">{pk.packId}</span>
                        <Badge variant={pk.status === 'ready' ? 'success' : 'warning'}>
                          {pk.status}
                        </Badge>
                      </div>
                      <div className="mt-1.5 text-[var(--gl-fg-muted)]">
                        {pk.entryCount.toLocaleString()} entries · v{pk.version}
                      </div>
                      {pk.errorMessage && (
                        <div className="mt-1.5 text-[var(--gl-danger)]">{pk.errorMessage}</div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="m-0 text-[11px] font-bold uppercase tracking-wider text-[var(--gl-fg-muted)]">
                  User-Imported Yomitan Packs (.zip)
                </h3>
                <input
                  ref={yomitanInputRef}
                  type="file"
                  accept=".zip"
                  onChange={handleYomitanFile}
                  className="hidden"
                />
                <Button variant="soft" size="sm" onClick={() => yomitanInputRef.current?.click()}>
                  <Upload className="h-3.5 w-3.5" />
                  Import Yomitan .zip
                </Button>
              </div>

              {yomitanPacks.length === 0 ? (
                <div className="rounded-2xl bg-[var(--gl-surface-subtle)] p-8 text-center text-xs text-[var(--gl-fg-muted)]">
                  No Yomitan dictionaries imported. Supports standard `term_bank_*.json` and `term_meta_bank_*.json` (pitch accent & frequency).
                </div>
              ) : (
                <div className="divide-y divide-[var(--gl-border)] overflow-hidden rounded-2xl bg-[var(--gl-surface-subtle)]">
                  {yomitanPacks.map((yp) => (
                    <div key={yp.packId} className="flex items-center justify-between p-4 text-xs">
                      <div>
                        <div className="font-bold text-[var(--gl-fg)]">{yp.title}</div>
                        <div className="mt-0.5 text-[var(--gl-fg-muted)]">
                          {yp.sourceLang} → {yp.targetLang} · {yp.entryCount.toLocaleString()} entries · rev {yp.revision}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <GlSwitch
                          checked={yp.enabled}
                          ariaLabel={`Enable ${yp.title}`}
                          onCheckedChange={async (enabled) => {
                            await sendRpc({
                              type: 'PACKS_TOGGLE_YOMITAN',
                              packId: yp.packId,
                              enabled,
                            });
                            await refreshAll();
                          }}
                        />
                        <Button
                          variant="danger"
                          size="icon-sm"
                          title="Remove pack"
                          onClick={async () => {
                            await sendRpc({ type: 'PACKS_DELETE_YOMITAN', packId: yp.packId });
                            await refreshAll();
                          }}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* TAB 4: Sync */}
        {tab === 'sync' && (
          <div className="w-full space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="m-0 text-lg font-bold text-[var(--gl-fg)]">
                  Cross-Device Vocabulary Sync
                </h2>
                <p className="mt-1 mb-0 text-xs text-[var(--gl-fg-muted)]">
                  Deterministic LWW + tombstone + tag set-union merge across browser accounts or Chrome ↔ Edge via Gist/WebDAV.
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                onClick={async () => {
                  const st = await sendRpc({ type: 'SYNC_NOW' });
                  setSyncStatus(st);
                  await refreshAll();
                }}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncStatus?.syncing ? 'animate-spin' : ''}`} />
                {syncStatus?.syncing ? 'Syncing…' : 'Sync Now'}
              </Button>
            </div>

            <div className="space-y-4 rounded-2xl bg-[var(--gl-surface-subtle)] p-5 text-xs">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-[var(--gl-fg)]">Active Sync Tier</label>
                  <span className="text-[11px] text-[var(--gl-fg-muted)]">
                    {syncStatus?.lastSyncedAt
                      ? `Last synced ${new Date(syncStatus.lastSyncedAt).toLocaleString()}`
                      : 'Not synced yet'}
                  </span>
                </div>
                <GlSelect
                  value={settings.sync.providerId}
                  onValueChange={(val) =>
                    void updateSettings({
                      sync: { ...settings.sync, providerId: val },
                    }).then(refreshAll)
                  }
                  options={SYNC_OPTIONS}
                  ariaLabel="Active sync tier"
                  className="bg-[var(--gl-surface)]"
                />
              </div>

              {syncStatus?.lastError && (
                <div className="rounded-lg bg-[var(--gl-danger-soft)] px-3 py-2 font-medium text-[var(--gl-danger)]">
                  {syncStatus.lastError}
                </div>
              )}

              {settings.sync.providerId === 'chrome-sync' && syncStatus?.quotaMaxBytes && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex justify-between text-[11px] text-[var(--gl-fg-muted)]">
                    <span>Sharded + Compressed Quota Usage</span>
                    <span>
                      {(syncStatus.quotaUsedBytes ?? 0).toLocaleString()} /{' '}
                      {syncStatus.quotaMaxBytes.toLocaleString()} B ({quotaPct}%)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--gl-border)]">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${quotaPct}%`,
                        backgroundColor: quotaPct >= 80 ? 'var(--gl-warning)' : 'var(--gl-primary)',
                      }}
                    />
                  </div>
                  {quotaPct >= 80 && (
                    <div className="text-[11px] font-medium text-[var(--gl-warning)]">
                      Approaching browser sync quota — switch to GitHub Gist or WebDAV for unlimited cross-browser sync.
                    </div>
                  )}
                </div>
              )}

              {settings.sync.providerId === 'github-gist' && (
                <ConfigForm
                  schema={gistSchema}
                  initialConfig={settings.sync.configs['github-gist'] ?? {}}
                  configuredSecrets={[]}
                  onSave={async (cfg, secrets) => {
                    await requestOptionalOriginPermission('https://api.github.com/');
                    await updateSettings({
                      sync: {
                        ...settings.sync,
                        configs: { ...settings.sync.configs, 'github-gist': cfg },
                      },
                    });
                    if (Object.keys(secrets).length > 0) {
                      await sendRpc({
                        type: 'SET_PROVIDER_SECRETS',
                        providerId: 'sync:github-gist',
                        secrets,
                      });
                    }
                  }}
                  onTest={() => sendRpc({ type: 'SYNC_TEST', providerId: 'github-gist' })}
                />
              )}

              {settings.sync.providerId === 'webdav' && (
                <ConfigForm
                  schema={webdavSchema}
                  initialConfig={settings.sync.configs.webdav ?? {}}
                  configuredSecrets={[]}
                  onSave={async (cfg, secrets) => {
                    if (typeof cfg.endpointUrl === 'string' && cfg.endpointUrl) {
                      await requestOptionalOriginPermission(cfg.endpointUrl);
                    }
                    await updateSettings({
                      sync: {
                        ...settings.sync,
                        configs: { ...settings.sync.configs, webdav: cfg },
                      },
                    });
                    if (Object.keys(secrets).length > 0) {
                      await sendRpc({
                        type: 'SET_PROVIDER_SECRETS',
                        providerId: 'sync:webdav',
                        secrets,
                      });
                    }
                  }}
                  onTest={() => sendRpc({ type: 'SYNC_TEST', providerId: 'webdav' })}
                />
              )}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

createRoot(document.getElementById('app')!).render(<SettingsPage />);
