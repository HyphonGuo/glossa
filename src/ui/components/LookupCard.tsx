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
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import {
  type ConcreteLang,
  type LookupMode,
  type LookupResponse,
} from '../../core/models';
import { sendRpc } from '../../core/messaging';
import { EntryView } from './EntryView';
import { TranslationView } from './TranslationView';
import { Button } from '../primitives/Button';
import { GlSelect, type SelectOption } from '../primitives/Select';

export const LOOKUP_CARD_WIDTH = 520;

export const LANGUAGE_OPTIONS: Array<SelectOption<ConcreteLang>> = [
  { value: 'zh-Hans', label: '简体中文' },
  { value: 'zh-Hant', label: '繁體中文' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' },
];

export interface LookupCardProps {
  surface: 'hover' | 'popup';
  activeSourceLang: ConcreteLang | null;
  activeTargetLang: ConcreteLang;
  detectingSourceLang?: boolean;
  activeMode?: LookupMode;
  hasTempLangOverride: boolean;
  loading: boolean;
  response: LookupResponse | null;
  errorMessage: string | null;
  copiedNotice: boolean;
  onSourceChange: (lang: ConcreteLang) => void;
  onTargetChange: (lang: ConcreteLang) => void;
  onSwapLanguages: () => void;
  onResetLanguages: () => void;
  onModeChange: (mode: LookupMode) => void;
  onToggleSave: () => void;
  onPlayAudio: (audioUrl?: string, slow?: boolean) => void;
  onCopyPrimary: () => void;
  onModelDownloaded: () => void;
  onClose?: () => void;
  onHeaderMouseDown?: (evt: ReactMouseEvent<HTMLDivElement>) => void;
  searchSlot?: ReactNode;
  emptyStateSlot?: ReactNode;
  footerLeftSlot?: ReactNode;
  footerRightSlot?: ReactNode;
}

export function LookupCard({
  surface,
  activeSourceLang,
  activeTargetLang,
  detectingSourceLang = false,
  activeMode,
  hasTempLangOverride,
  loading,
  response,
  errorMessage,
  copiedNotice,
  onSourceChange,
  onTargetChange,
  onSwapLanguages,
  onResetLanguages,
  onModeChange,
  onToggleSave,
  onPlayAudio,
  onCopyPrimary,
  onModelDownloaded,
  onClose,
  onHeaderMouseDown,
  searchSlot,
  emptyStateSlot,
  footerLeftSlot,
  footerRightSlot,
}: LookupCardProps) {
  const currentMode: LookupMode = activeMode ?? response?.mode ?? 'dictionary';
  const canSave = Boolean(
    response && response.mode === 'dictionary' && response.dictionaryEntries.length > 0,
  );
  const isSaved = Boolean(canSave && response?.savedItem);
  const hasCopyableResult = Boolean(
    response?.translation?.translatedText || response?.dictionaryEntries[0]?.senses[0],
  );

  return (
    <div
      style={surface === 'hover' ? { boxShadow: 'var(--gl-shadow-popover)' } : undefined}
      className={
        surface === 'hover'
          ? 'flex max-h-[480px] flex-col overflow-hidden rounded-2xl bg-[var(--gl-surface)] text-[var(--gl-fg)]'
          : 'flex min-h-[240px] max-h-[560px] w-full flex-col overflow-hidden bg-[var(--gl-surface)] text-[var(--gl-fg)]'
      }
    >
      {/* Unified Header Bar */}
      <div
        onMouseDown={onHeaderMouseDown}
        style={{ backgroundImage: 'var(--gl-grad-header)' }}
        className={`relative flex select-none items-center justify-between gap-2 px-3 py-2 ${
          surface === 'hover' ? 'cursor-move' : ''
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {/* Brand badge */}
          <span
            style={{ backgroundImage: 'var(--gl-grad-primary)' }}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold text-white shadow-[var(--gl-shadow-primary)]"
          >
            G
          </span>

          {/* Fixed-width Source ▾ ⇄ Target ▾ selector (shows progress ring while inferring source lang) */}
          <div className="inline-flex h-7 shrink-0 items-center rounded-lg bg-[var(--gl-surface)]/85 p-0.5 shadow-2xs backdrop-blur-xs">
            <GlSelect
              value={activeSourceLang}
              onValueChange={onSourceChange}
              options={LANGUAGE_OPTIONS}
              placeholder="Auto"
              loading={detectingSourceLang}
              size="compact"
              ariaLabel="Temporary source language"
              title="Change source language"
              className="w-[88px] shrink-0 px-2"
            />
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={!activeSourceLang}
              onClick={onSwapLanguages}
              title="Swap source and target languages"
              aria-label="Swap source and target languages"
              className="h-6 w-5 shrink-0 text-[var(--gl-primary)] hover:bg-[var(--gl-primary-soft)]"
            >
              <ArrowLeftRight className="h-3 w-3" />
            </Button>
            <GlSelect
              value={activeTargetLang}
              onValueChange={onTargetChange}
              options={LANGUAGE_OPTIONS}
              size="compact"
              ariaLabel="Temporary target language"
              title="Change target language"
              className="w-[88px] shrink-0 px-2"
            />
          </div>

          {/* Always-interactive h-7 Mode Control (users can always switch between Dict and Trans) */}
          <div className="inline-flex h-7 shrink-0 items-center rounded-lg bg-[var(--gl-surface)]/85 p-0.5 text-[11px] font-semibold shadow-2xs">
            <button
              type="button"
              onClick={() => onModeChange('dictionary')}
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
              onClick={() => onModeChange('translation')}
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
          </div>

          {hasTempLangOverride && (
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={onResetLanguages}
              title="Reset temporary language override"
              aria-label="Reset temporary language override"
              className="h-6 w-6 shrink-0 text-[var(--gl-primary)] hover:bg-[var(--gl-primary-soft)]"
            >
              <RotateCcw className="h-3 w-3" />
            </Button>
          )}
        </div>

        {/* Right-side action icons (Save button always shown in both hover & toolbar popup) */}
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={!canSave}
            onClick={onToggleSave}
            title={
              !canSave
                ? 'Look up a word in dictionary mode to save'
                : isSaved
                  ? 'Remove from Vocabulary'
                  : 'Save to Vocabulary'
            }
            aria-label={isSaved ? 'Remove from Vocabulary' : 'Save to Vocabulary'}
            className={isSaved ? 'text-[var(--gl-warning)] hover:bg-[var(--gl-warning-soft)]' : ''}
          >
            <Star className="h-3.5 w-3.5" fill={isSaved ? 'currentColor' : 'none'} />
          </Button>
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
          {surface === 'hover' && onClose && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              title="Close"
              aria-label="Close"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        {/* Zero-layout-shift absolute loading bar along header bottom edge */}
        {loading && response && (
          <div className="pointer-events-none absolute right-0 bottom-0 left-0 h-[2px] overflow-hidden bg-[var(--gl-primary-soft)]">
            <div
              style={{ backgroundImage: 'var(--gl-grad-primary)' }}
              className="glossa-loading-bar h-full w-1/3 rounded-full"
            />
          </div>
        )}
      </div>

      {/* Optional Search Input (Toolbar Popup) */}
      {searchSlot}

      {/* Scrollable Content Body */}
      <div className="glossa-scroll flex-1 overflow-y-auto px-3.5 py-3">
        {loading && !response ? (
          <div className="space-y-2.5 py-3">
            <div className="h-5 w-36 animate-pulse rounded-md bg-[var(--gl-surface-hover)]" />
            <div className="h-3.5 w-full animate-pulse rounded bg-[var(--gl-surface-subtle)]" />
            <div className="h-3.5 w-4/5 animate-pulse rounded bg-[var(--gl-surface-subtle)]" />
          </div>
        ) : errorMessage ? (
          <div className="rounded-xl bg-[var(--gl-danger-soft)] p-3 text-xs font-medium text-[var(--gl-danger)]">
            {errorMessage}
          </div>
        ) : response?.mode === 'dictionary' && response.dictionaryEntries.length > 0 ? (
          <div className="space-y-4">
            {response.dictionaryEntries.map((entry, idx) => (
              <EntryView key={idx} entry={entry} onPlayAudio={onPlayAudio} />
            ))}
          </div>
        ) : response?.translation ? (
          <TranslationView
            result={response.translation}
            onPlayAudio={(slow) => onPlayAudio(undefined, slow)}
            onModelDownloaded={onModelDownloaded}
          />
        ) : response?.error ? (
          <div className="flex flex-col items-start gap-2.5 rounded-xl bg-[var(--gl-surface-subtle)] p-3.5 text-xs text-[var(--gl-fg-secondary)]">
            <div>{response.error.message}</div>
            {response.mode === 'dictionary' && activeSourceLang !== activeTargetLang && (
              <Button variant="soft" size="xs" onClick={() => onModeChange('translation')}>
                Switch to Translation
              </Button>
            )}
          </div>
        ) : (
          emptyStateSlot ?? null
        )}
      </div>

      {/* Always-visible Unified Footer Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-t border-[var(--gl-border)] bg-[var(--gl-surface-subtle)] px-3.5 text-[11px] text-[var(--gl-fg-muted)]">
        <div className="min-w-0 flex-1 truncate">{footerLeftSlot}</div>

        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            disabled={!hasCopyableResult}
            onClick={onCopyPrimary}
            className="inline-flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-[11px] font-semibold text-[var(--gl-fg-secondary)] hover:text-[var(--gl-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] disabled:pointer-events-none disabled:opacity-40"
          >
            {copiedNotice ? (
              <>
                <Check className="h-3 w-3 text-[var(--gl-success)]" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                <span>Copy</span>
              </>
            )}
          </button>
          {footerRightSlot}
        </div>
      </div>
    </div>
  );
}
