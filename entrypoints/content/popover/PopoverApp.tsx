import {
  ArrowLeftRight,
  BookOpen,
  Check,
  Copy,
  RotateCcw,
  Settings,
  Star,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import {
  isSameBaseLang,
  type ConcreteLang,
  type DictionaryEntry,
  type LookupMode,
  type LookupResponse,
  type VocabularyItem,
} from '../../../src/core/models';
import { sendRpc } from '../../../src/core/messaging';
import type { TonePalette, ThemeMode } from '../../../src/core/settings';
import { EntryView } from '../../../src/ui/components/EntryView';
import { TranslationView } from '../../../src/ui/components/TranslationView';
import { PortalContainerContext } from '../../../src/ui/lib/portal-context';
import { useResolvedDarkMode } from '../../../src/ui/lib/theme';
import { Button } from '../../../src/ui/primitives/Button';
import { GlSelect, type SelectOption } from '../../../src/ui/primitives/Select';

export interface PopoverTriggerState {
  phase: 'hidden' | 'icon' | 'open';
  anchorRect: { top: number; left: number; bottom: number; right: number; width: number; height: number } | null;
  text: string;
  contextSentence: string;
  pageLang: string;
  tempSourceLang?: ConcreteLang;
  tempTargetLang?: ConcreteLang;
  loading: boolean;
  response: LookupResponse | null;
  monolingualLoading: boolean;
  monolingualEntries: DictionaryEntry[] | null;
  errorMessage: string | null;
}

interface PopoverAppProps {
  state: PopoverTriggerState;
  defaultTargetLang: ConcreteLang;
  theme: ThemeMode;
  tonePalette: TonePalette;
  slowSpeechRate: number;
  onExpandFromIcon: () => void;
  onClose: () => void;
  onRequestLookup: (opts: {
    modeOverride?: LookupMode;
    sourceLangOverride?: ConcreteLang | null;
    targetLangOverride?: ConcreteLang | null;
    monolingualTab?: boolean;
  }) => void;
  onSavedStateChange: (item: VocabularyItem | undefined) => void;
}

const LANG_OPTIONS: Array<SelectOption<ConcreteLang>> = [
  { value: 'zh-Hans', label: '简中' },
  { value: 'zh-Hant', label: '繁中' },
  { value: 'en', label: 'EN' },
  { value: 'ja', label: '日本語' },
];

const POPOVER_WIDTH = 468;
const POPOVER_EST_HEIGHT = 360;
const MARGIN = 12;

function computeInitialPosition(rect: PopoverTriggerState['anchorRect']): { x: number; y: number } {
  if (!rect) return { x: MARGIN, y: MARGIN };
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let x = rect.left;
  if (x + POPOVER_WIDTH > vw - MARGIN) {
    x = Math.max(MARGIN, vw - POPOVER_WIDTH - MARGIN);
  }
  x = Math.max(MARGIN, x);

  let y = rect.bottom + 8;
  if (y + POPOVER_EST_HEIGHT > vh - MARGIN && rect.top - POPOVER_EST_HEIGHT - 8 > MARGIN) {
    y = rect.top - POPOVER_EST_HEIGHT - 8;
  } else if (y + 180 > vh - MARGIN) {
    y = Math.max(MARGIN, vh - POPOVER_EST_HEIGHT - MARGIN);
  }

  return { x, y };
}

export function PopoverApp({
  state,
  defaultTargetLang,
  theme,
  tonePalette,
  slowSpeechRate,
  onExpandFromIcon,
  onClose,
  onRequestLookup,
  onSavedStateChange,
}: PopoverAppProps) {
  const [activeTab, setActiveTab] = useState<'primary' | 'monolingual'>('primary');
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 16, y: 16 });
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [portalRootEl, setPortalRootEl] = useState<HTMLDivElement | null>(null);

  const dragOffset = useRef<{ dx: number; dy: number } | null>(null);
  const isDark = useResolvedDarkMode(theme, false);

  useEffect(() => {
    if (state.phase === 'open' && state.anchorRect) {
      setPos(computeInitialPosition(state.anchorRect));
      setActiveTab('primary');
    }
  }, [state.phase, state.anchorRect?.top, state.anchorRect?.left, state.text]);

  const resp = state.response;
  const canSave = Boolean(resp && resp.mode === 'dictionary' && resp.dictionaryEntries.length > 0);
  const isSaved = Boolean(canSave && resp?.savedItem);
  const activeSourceLang: ConcreteLang = state.tempSourceLang ?? resp?.sourceLang ?? 'en';
  const activeTargetLang: ConcreteLang = state.tempTargetLang ?? resp?.targetLang ?? defaultTargetLang;
  const isSameLang = isSameBaseLang(activeSourceLang, activeTargetLang);
  const currentMode: LookupMode = isSameLang ? 'dictionary' : (resp?.mode ?? 'dictionary');
  const hasTempLangOverride = Boolean(state.tempSourceLang || state.tempTargetLang);

  const showMonolingualTab = currentMode === 'dictionary' && resp != null && !isSameLang;

  const handleToggleSave = async () => {
    if (!canSave || !resp) return;
    if (resp.savedItem) {
      await sendRpc({ type: 'VOCAB_DELETE', id: resp.savedItem.id });
      onSavedStateChange(undefined);
      return;
    }

    const entry = resp.dictionaryEntries[0]!;
    const reading = entry.reading || entry.phonetics[0]?.text;
    const saved = await sendRpc({
      type: 'VOCAB_UPSERT',
      item: {
        term: entry.headword,
        reading,
        sourceLang: entry.sourceLang,
        targetLang: entry.targetLang,
        savedSenses: entry.senses,
        tags: [],
      },
    });
    onSavedStateChange(saved);
  };

  const handlePlayAudio = async (audioUrl?: string, slow = false) => {
    const text = resp?.dictionaryEntries[0]?.headword || state.text;
    const lang: ConcreteLang = activeSourceLang;

    if (audioUrl && !slow) {
      try {
        const audio = new Audio(audioUrl);
        await audio.play();
        return;
      } catch {
        const proxied = await sendRpc({ type: 'PLAY_AUDIO_URL', url: audioUrl }).catch(() => ({
          ok: false,
        }));
        if (proxied.ok) return;
      }
    }

    await sendRpc({
      type: 'SPEAK_TTS',
      text,
      lang,
      rate: slow ? slowSpeechRate : 1.0,
    }).catch(() => {});
  };

  const handleCopyPrimary = async () => {
    const textToCopy =
      resp?.translation?.translatedText ??
      resp?.dictionaryEntries[0]?.senses[0]?.glosses.join('; ') ??
      '';
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 1200);
    } catch {
      // Clipboard blocked on insecure context
    }
  };

  // Keyboard shortcuts while popover is open ([S] save/unsave, [A]/[Shift+A] audio, [C] copy, [Esc] close)
  useEffect(() => {
    if (state.phase !== 'open') return;
    const onKeyDown = (evt: KeyboardEvent) => {
      const target = evt.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (evt.key === 'Escape') {
        evt.preventDefault();
        onClose();
        return;
      }

      if (inInput) return;

      if (evt.key === 's' || evt.key === 'S') {
        if (!canSave) return;
        evt.preventDefault();
        void handleToggleSave();
      } else if (evt.key === 'a' || evt.key === 'A') {
        evt.preventDefault();
        const primaryAudio = resp?.dictionaryEntries[0]?.phonetics.find((p) => p.audioUrl)?.audioUrl;
        void handlePlayAudio(evt.shiftKey ? undefined : primaryAudio, evt.shiftKey);
      } else if (evt.key === 'c' || evt.key === 'C') {
        evt.preventDefault();
        void handleCopyPrimary();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [state.phase, resp, canSave, activeSourceLang]);

  if (state.phase === 'hidden') return null;

  // Compact floating Azure Blue selection trigger icon
  if (state.phase === 'icon' && state.anchorRect) {
    const iconLeft = Math.min(window.innerWidth - 38, Math.max(8, state.anchorRect.right + 6));
    const iconTop = Math.min(window.innerHeight - 38, Math.max(8, state.anchorRect.bottom + 4));
    return (
      <div
        className={`glossa-root ${isDark ? 'dark' : ''}`}
        data-tone-palette={tonePalette}
        style={{ position: 'fixed', left: `${iconLeft}px`, top: `${iconTop}px`, pointerEvents: 'auto' }}
      >
        <button
          type="button"
          onClick={onExpandFromIcon}
          title="Look up with Glossa (Alt+D)"
          aria-label="Look up selection with Glossa"
          style={{
            background: 'linear-gradient(135deg, #0f8ce8 0%, #0062b0 100%)',
            boxShadow: '0 6px 16px -4px rgba(0, 120, 212, 0.55)',
          }}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-white/30 text-xs font-bold text-white transition-transform hover:scale-105 active:scale-95"
        >
          G
        </button>
      </div>
    );
  }

  const handleSwapLanguages = () => {
    setActiveTab('primary');
    const nextSrc = activeTargetLang;
    const nextTgt = activeSourceLang;
    onRequestLookup({
      sourceLangOverride: nextSrc,
      targetLangOverride: nextTgt,
      modeOverride: isSameBaseLang(nextSrc, nextTgt) ? 'dictionary' : undefined,
    });
  };

  const handleSourceChange = (nextSource: ConcreteLang) => {
    setActiveTab('primary');
    const nextTarget = state.tempTargetLang ?? activeTargetLang;
    onRequestLookup({
      sourceLangOverride: nextSource,
      targetLangOverride: state.tempTargetLang ?? undefined,
      modeOverride: isSameBaseLang(nextSource, nextTarget) ? 'dictionary' : undefined,
    });
  };

  const handleTargetChange = (nextTarget: ConcreteLang) => {
    setActiveTab('primary');
    onRequestLookup({
      sourceLangOverride: state.tempSourceLang ?? undefined,
      targetLangOverride: nextTarget,
      modeOverride: isSameBaseLang(activeSourceLang, nextTarget) ? 'dictionary' : undefined,
    });
  };

  const handleResetTempLanguages = () => {
    setActiveTab('primary');
    onRequestLookup({
      sourceLangOverride: null,
      targetLangOverride: null,
    });
  };

  const handleDragStart = (evt: ReactMouseEvent<HTMLDivElement>) => {
    if ((evt.target as HTMLElement).closest('button, select, input, [role="combobox"]')) return;
    dragOffset.current = { dx: evt.clientX - pos.x, dy: evt.clientY - pos.y };
    const onMove = (mEvt: MouseEvent) => {
      if (!dragOffset.current) return;
      setPos({
        x: Math.max(8, Math.min(window.innerWidth - 120, mEvt.clientX - dragOffset.current.dx)),
        y: Math.max(8, Math.min(window.innerHeight - 80, mEvt.clientY - dragOffset.current.dy)),
      });
    };
    const onUp = () => {
      dragOffset.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleMonolingualTabClick = () => {
    setActiveTab('monolingual');
    if (!state.monolingualEntries && !resp?.monolingualEntries && !state.monolingualLoading) {
      onRequestLookup({ modeOverride: 'dictionary', monolingualTab: true });
    }
  };

  const effectiveMonolingualEntries = state.monolingualEntries ?? resp?.monolingualEntries ?? [];

  return (
    <div
      ref={setPortalRootEl}
      className={`glossa-root ${isDark ? 'dark' : ''}`}
      data-tone-palette={tonePalette}
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
      }}
    >
      <PortalContainerContext.Provider value={portalRootEl}>
        <div
          style={{
            position: 'fixed',
            left: `${pos.x}px`,
            top: `${pos.y}px`,
            width: `${POPOVER_WIDTH}px`,
            maxWidth: `calc(100vw - ${MARGIN * 2}px)`,
            pointerEvents: 'auto',
          }}
          role="dialog"
          aria-label="Glossa Lookup Popover"
        >
        <div
          style={{ boxShadow: 'var(--gl-shadow-popover)' }}
          className="flex max-h-[480px] flex-col overflow-hidden rounded-2xl bg-[var(--gl-surface)] text-[var(--gl-fg)]"
        >
          {/* Header / Drag Bar (relative so loading bar overlays cleanly with 0px layout shift) */}
          <div
            onMouseDown={handleDragStart}
            style={{ backgroundImage: 'var(--gl-grad-header)' }}
            className="relative flex cursor-move select-none items-center justify-between gap-2 px-3 py-2"
          >
            <div className="flex min-w-0 items-center gap-1.5">
              {/* Brand badge */}
              <span
                style={{ backgroundImage: 'var(--gl-grad-primary)' }}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold text-white shadow-[var(--gl-shadow-primary)]"
              >
                G
              </span>

              {/* Fixed-width Temporary Source ▾ ⇄ Target ▾ Language Switch (h-7, fits 日本語 with zero truncation) */}
              <div className="inline-flex h-7 shrink-0 items-center rounded-lg bg-[var(--gl-surface)]/85 p-0.5 shadow-2xs backdrop-blur-xs">
                <GlSelect
                  value={activeSourceLang}
                  onValueChange={handleSourceChange}
                  options={LANG_OPTIONS}
                  size="compact"
                  ariaLabel="Temporary source language"
                  title="Temporarily change source language for this hover"
                  className="w-[68px] shrink-0 px-1.5"
                />
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={handleSwapLanguages}
                  title="Swap source and target languages temporarily"
                  aria-label="Swap source and target languages"
                  className="h-6 w-5 shrink-0 text-[var(--gl-primary)] hover:bg-[var(--gl-primary-soft)]"
                >
                  <ArrowLeftRight className="h-3 w-3" />
                </Button>
                <GlSelect
                  value={activeTargetLang}
                  onValueChange={handleTargetChange}
                  options={LANG_OPTIONS}
                  size="compact"
                  ariaLabel="Temporary target language"
                  title="Temporarily change target language for this hover"
                  className="w-[68px] shrink-0 px-1.5"
                />
              </div>

              {/* Uniform h-7 Mode Control (identical height in Dict-only and Dict|Trans modes) */}
              <div className="inline-flex h-7 shrink-0 items-center rounded-lg bg-[var(--gl-surface)]/85 p-0.5 text-[11px] font-semibold shadow-2xs">
                {isSameLang ? (
                  <span
                    style={{ backgroundImage: 'var(--gl-grad-primary)' }}
                    className="inline-flex h-6 items-center justify-center rounded-md px-2 leading-none text-white shadow-2xs"
                  >
                    Dict
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onRequestLookup({ modeOverride: 'dictionary' })}
                      style={
                        currentMode === 'dictionary'
                          ? { backgroundImage: 'var(--gl-grad-primary)' }
                          : undefined
                      }
                      className={`inline-flex h-6 cursor-pointer items-center justify-center rounded-md px-2 leading-none transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] ${
                        currentMode === 'dictionary'
                          ? 'text-white shadow-2xs'
                          : 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)]'
                      }`}
                    >
                      Dict
                    </button>
                    <button
                      type="button"
                      onClick={() => onRequestLookup({ modeOverride: 'translation' })}
                      style={
                        currentMode === 'translation'
                          ? { backgroundImage: 'var(--gl-grad-primary)' }
                          : undefined
                      }
                      className={`inline-flex h-6 cursor-pointer items-center justify-center rounded-md px-2 leading-none transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] ${
                        currentMode === 'translation'
                          ? 'text-white shadow-2xs'
                          : 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)]'
                      }`}
                    >
                      Trans
                    </button>
                  </>
                )}
              </div>

              {hasTempLangOverride && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={handleResetTempLanguages}
                  title="Reset temporary language override"
                  aria-label="Reset temporary language override"
                  className="h-6 w-6 shrink-0 text-[var(--gl-primary)] hover:bg-[var(--gl-primary-soft)]"
                >
                  <RotateCcw className="h-3 w-3" />
                </Button>
              )}
            </div>

            {/* Right-side icons: Save/Unsave (dict only), Vocabulary, Settings, Close */}
            <div className="flex shrink-0 items-center gap-0.5">
              {canSave && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => void handleToggleSave()}
                  title={isSaved ? 'Remove from Vocabulary (S)' : 'Save to Vocabulary (S)'}
                  aria-label={isSaved ? 'Remove from Vocabulary' : 'Save to Vocabulary'}
                  className={isSaved ? 'text-[var(--gl-warning)] hover:bg-[var(--gl-warning-soft)]' : ''}
                >
                  <Star className="h-3.5 w-3.5" fill={isSaved ? 'currentColor' : 'none'} />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => void sendRpc({ type: 'OPEN_VOCABULARY' })}
                title="Open Vocabulary"
                aria-label="Open Vocabulary"
              >
                <BookOpen className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => void sendRpc({ type: 'OPEN_SETTINGS' })}
                title="Open Settings"
                aria-label="Open Settings"
              >
                <Settings className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onClose}
                title="Close (Esc)"
                aria-label="Close"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>

            {/* Zero-layout-shift absolute loading bar along header bottom edge */}
            {state.loading && resp && (
              <div className="pointer-events-none absolute right-0 bottom-0 left-0 h-[2px] overflow-hidden bg-[var(--gl-primary-soft)]">
                <div
                  style={{ backgroundImage: 'var(--gl-grad-primary)' }}
                  className="glossa-loading-bar h-full w-1/3 rounded-full"
                />
              </div>
            )}
          </div>

          {/* Sub-tabs: fixed h-9 (36px) so 中|日 toggle never shifts bar height */}
          {(showMonolingualTab || resp?.isAmbiguousKanji) && (
            <div
              className={`flex h-9 shrink-0 items-center border-b border-[var(--gl-border)] bg-[var(--gl-surface)] px-3.5 text-xs ${
                showMonolingualTab ? 'justify-between' : 'justify-end'
              }`}
            >
              {showMonolingualTab && (
                <div className="flex h-full items-stretch gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveTab('primary')}
                    className={`inline-flex h-full cursor-pointer items-center border-b-2 px-1 font-semibold transition-colors focus:outline-none focus-visible:text-[var(--gl-primary)] ${
                      activeTab === 'primary'
                        ? 'border-[var(--gl-primary)] text-[var(--gl-primary)]'
                        : 'border-transparent text-[var(--gl-fg-muted)] hover:text-[var(--gl-fg)]'
                    }`}
                  >
                    Bilingual
                  </button>
                  <button
                    type="button"
                    onClick={handleMonolingualTabClick}
                    className={`inline-flex h-full cursor-pointer items-center border-b-2 px-1 font-semibold transition-colors focus:outline-none focus-visible:text-[var(--gl-primary)] ${
                      activeTab === 'monolingual'
                        ? 'border-[var(--gl-primary)] text-[var(--gl-primary)]'
                        : 'border-transparent text-[var(--gl-fg-muted)] hover:text-[var(--gl-fg)]'
                    }`}
                  >
                    Monolingual ({activeSourceLang.toUpperCase()})
                  </button>
                </div>
              )}

              {resp?.isAmbiguousKanji && (
                <div className="inline-flex h-6 items-center rounded-lg bg-[var(--gl-surface-subtle)] p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSourceChange('zh-Hans')}
                    style={
                      activeSourceLang.startsWith('zh')
                        ? { backgroundImage: 'var(--gl-grad-primary)' }
                        : undefined
                    }
                    className={`inline-flex h-5 cursor-pointer items-center justify-center rounded-md px-2 leading-none transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] ${
                      activeSourceLang.startsWith('zh')
                        ? 'text-white shadow-2xs'
                        : 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)]'
                    }`}
                  >
                    中
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSourceChange('ja')}
                    style={
                      activeSourceLang === 'ja'
                        ? { backgroundImage: 'var(--gl-grad-primary)' }
                        : undefined
                    }
                    className={`inline-flex h-5 cursor-pointer items-center justify-center rounded-md px-2 leading-none transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] ${
                      activeSourceLang === 'ja'
                        ? 'text-white shadow-2xs'
                        : 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)]'
                    }`}
                  >
                    日
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Body */}
          <div className="glossa-scroll flex-1 overflow-y-auto px-3.5 py-3">
            {activeTab === 'monolingual' ? (
              state.monolingualLoading ? (
                <div className="space-y-2 py-3">
                  <div className="h-4 w-28 animate-pulse rounded bg-[var(--gl-surface-hover)]" />
                  <div className="h-3 w-full animate-pulse rounded bg-[var(--gl-surface-subtle)]" />
                </div>
              ) : effectiveMonolingualEntries.length > 0 ? (
                <div className="space-y-4">
                  {effectiveMonolingualEntries.map((entry, idx) => (
                    <EntryView key={idx} entry={entry} onPlayAudio={handlePlayAudio} />
                  ))}
                </div>
              ) : (
                <div className="py-5 text-center text-xs text-[var(--gl-fg-muted)]">
                  No monolingual dictionary entry found for "{state.text}".
                </div>
              )
            ) : state.loading && !resp ? (
              <div className="space-y-2.5 py-3">
                <div className="h-5 w-36 animate-pulse rounded-md bg-[var(--gl-surface-hover)]" />
                <div className="h-3.5 w-full animate-pulse rounded bg-[var(--gl-surface-subtle)]" />
                <div className="h-3.5 w-4/5 animate-pulse rounded bg-[var(--gl-surface-subtle)]" />
              </div>
            ) : state.errorMessage ? (
              <div className="rounded-xl bg-[var(--gl-danger-soft)] p-3 text-xs font-medium text-[var(--gl-danger)]">
                {state.errorMessage}
              </div>
            ) : resp?.mode === 'dictionary' && resp.dictionaryEntries.length > 0 ? (
              <div className="space-y-4">
                {resp.dictionaryEntries.map((entry, idx) => (
                  <EntryView key={idx} entry={entry} onPlayAudio={handlePlayAudio} />
                ))}
              </div>
            ) : resp?.translation ? (
              <TranslationView
                result={resp.translation}
                fallbackFromDictionary={resp.fallbackFrom === 'dictionary'}
                onPlayAudio={(slow) => void handlePlayAudio(undefined, slow)}
                onModelDownloaded={() => onRequestLookup({ modeOverride: 'translation' })}
              />
            ) : resp?.error ? (
              <div className="py-4 text-xs text-[var(--gl-fg-muted)]">{resp.error.message}</div>
            ) : null}
          </div>

          {/* Footer keyboard hints */}
          <div className="flex items-center justify-between border-t border-[var(--gl-border)] bg-[var(--gl-surface-subtle)] px-3 py-1.5 text-[10px] text-[var(--gl-fg-muted)]">
            <span>
              {canSave ? `[S] ${isSaved ? 'Unsave' : 'Save'} · ` : ''}[A] Audio · [Esc] Close
            </span>
            <button
              type="button"
              onClick={() => void handleCopyPrimary()}
              className="inline-flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 font-semibold text-[var(--gl-fg-secondary)] hover:text-[var(--gl-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)]"
            >
              {copiedNotice ? (
                <>
                  <Check className="h-3 w-3 text-[var(--gl-success)]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>[C] Copy</span>
                </>
              )}
            </button>
          </div>
        </div>
        </div>
      </PortalContainerContext.Provider>
    </div>
  );
}
