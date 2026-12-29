import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import {
  type ConcreteLang,
  type DefaultLookupMode,
  type LookupMode,
  type LookupResponse,
  type VocabularyItem,
} from '../../../src/core/models';
import { sendRpc } from '../../../src/core/messaging';
import type { TonePalette, ThemeMode } from '../../../src/core/settings';
import { classifySelection } from '../../../src/linguistics/classifier';
import { GlossaLogo } from '../../../src/ui/components/GlossaLogo';
import { LOOKUP_CARD_WIDTH, LookupCard } from '../../../src/ui/components/LookupCard';
import { PortalContainerContext } from '../../../src/ui/lib/portal-context';
import { useResolvedDarkMode } from '../../../src/ui/lib/theme';

export interface PopoverTriggerState {
  phase: 'hidden' | 'icon' | 'open';
  anchorRect: { top: number; left: number; bottom: number; right: number; width: number; height: number } | null;
  text: string;
  contextSentence: string;
  pageLang: string;
  tempSourceLang?: ConcreteLang;
  tempTargetLang?: ConcreteLang;
  tempMode?: LookupMode;
  loading: boolean;
  response: LookupResponse | null;
  errorMessage: string | null;
}

interface PopoverAppProps {
  state: PopoverTriggerState;
  defaultTargetLang: ConcreteLang;
  defaultMode: DefaultLookupMode;
  theme: ThemeMode;
  tonePalette: TonePalette;
  slowSpeechRate: number;
  onExpandFromIcon: () => void;
  onClose: () => void;
  onRequestLookup: (opts: {
    modeOverride?: LookupMode;
    sourceLangOverride?: ConcreteLang | null;
    targetLangOverride?: ConcreteLang | null;
  }) => void;
  onSavedStateChange: (item: VocabularyItem | undefined) => void;
}

const POPOVER_EST_HEIGHT = 360;
const MARGIN = 12;

function computeInitialPosition(rect: PopoverTriggerState['anchorRect']): { x: number; y: number } {
  if (!rect) return { x: MARGIN, y: MARGIN };
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let x = rect.left;
  if (x + LOOKUP_CARD_WIDTH > vw - MARGIN) {
    x = Math.max(MARGIN, vw - LOOKUP_CARD_WIDTH - MARGIN);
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
  defaultMode,
  theme,
  tonePalette,
  slowSpeechRate,
  onExpandFromIcon,
  onClose,
  onRequestLookup,
  onSavedStateChange,
}: PopoverAppProps) {
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 16, y: 16 });
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [portalRootEl, setPortalRootEl] = useState<HTMLDivElement | null>(null);

  const dragOffset = useRef<{ dx: number; dy: number } | null>(null);
  const isDark = useResolvedDarkMode(theme, false);

  // Promote the Shadow DOM root into the browser's Top Layer whenever visible so it always
  // paints above host-page stacking contexts, sticky headers, z-index: 2147483647 overlays, and dialogs.
  useLayoutEffect(() => {
    if (!portalRootEl || state.phase === 'hidden') return;
    const el = portalRootEl as HTMLDivElement & {
      showPopover?: () => void;
      hidePopover?: () => void;
    };
    if (typeof el.showPopover !== 'function') return;
    try {
      // Re-promote to the very top of the Top Layer on every open/re-selection
      if (el.matches(':popover-open')) {
        el.hidePopover?.();
      }
      el.showPopover();
    } catch {
      // Fallback safely to fixed z-index: 2147483647 if Top Layer is unavailable
    }
    return () => {
      try {
        if (el.matches(':popover-open')) el.hidePopover?.();
      } catch {
        // Ignore cleanup errors on detached nodes
      }
    };
  }, [portalRootEl, state.phase, state.text, state.anchorRect?.top, state.anchorRect?.left]);

  useEffect(() => {
    if (state.phase === 'open' && state.anchorRect) {
      setPos(computeInitialPosition(state.anchorRect));
    }
  }, [state.phase, state.anchorRect?.top, state.anchorRect?.left, state.text]);

  const resp = state.response;
  const canSave = Boolean(resp && resp.mode === 'dictionary' && resp.dictionaryEntries.length > 0);
  const activeSourceLang: ConcreteLang | null = state.tempSourceLang ?? resp?.sourceLang ?? null;
  const activeTargetLang: ConcreteLang = state.tempTargetLang ?? resp?.targetLang ?? defaultTargetLang;
  const detectingSourceLang = state.loading && !state.tempSourceLang && !resp;
  const hasTempLangOverride = Boolean(state.tempSourceLang || state.tempTargetLang);

  const activeMode: LookupMode =
    state.tempMode ??
    resp?.mode ??
    (defaultMode === 'auto' ? classifySelection(state.text).initialMode : defaultMode);

  const handleToggleSave = async () => {
    if (!canSave || !resp) return;
    if (resp.savedItem) {
      await sendRpc({
        type: 'VOCAB_DELETE',
        sourceLang: resp.savedItem.sourceLang,
        term: resp.savedItem.term,
      });
      onSavedStateChange(undefined);
      return;
    }

    const entry = resp.dictionaryEntries[0]!;
    const saved = await sendRpc({
      type: 'VOCAB_UPSERT',
      item: {
        term: entry.headword,
        sourceLang: entry.sourceLang,
      },
    });
    onSavedStateChange(saved);
  };

  const handlePlayAudio = async (audioUrl?: string, slow = false) => {
    const text = resp?.dictionaryEntries[0]?.headword || state.text;
    const lang: ConcreteLang = activeSourceLang ?? 'en';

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

  if (state.phase === 'hidden') return null;

  // Compact floating Azure Blue selection trigger icon (rendered in Top Layer)
  if (state.phase === 'icon' && state.anchorRect) {
    const iconLeft = Math.min(window.innerWidth - 38, Math.max(8, state.anchorRect.right + 6));
    const iconTop = Math.min(window.innerHeight - 38, Math.max(8, state.anchorRect.bottom + 4));
    return (
      <div
        ref={setPortalRootEl}
        popover="manual"
        className={`glossa-root glossa-top-layer ${isDark ? 'dark' : ''}`}
        data-tone-palette={tonePalette}
      >
        <div
          style={{
            position: 'fixed',
            left: `${iconLeft}px`,
            top: `${iconTop}px`,
            pointerEvents: 'auto',
          }}
        >
          <button
            type="button"
            onClick={onExpandFromIcon}
            title="Look up with Glossa"
            aria-label="Look up selection with Glossa"
            style={{
              background: 'linear-gradient(135deg, #1ea0ff 0%, #0074cf 56%, #004d94 100%)',
              boxShadow: '0 6px 16px -4px rgba(0, 120, 212, 0.55)',
            }}
            className="glossa-enter-fab flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-full border border-white/30 text-white transition-transform hover:scale-105 active:scale-95"
          >
            <GlossaLogo variant="glyph" ariaLabel="" className="h-[22px] w-[22px]" />
          </button>
        </div>
      </div>
    );
  }

  const handleSwapLanguages = () => {
    if (!activeSourceLang) return;
    onRequestLookup({
      sourceLangOverride: activeTargetLang,
      targetLangOverride: activeSourceLang,
      modeOverride: state.tempMode,
    });
  };

  const handleSourceChange = (nextSource: ConcreteLang) => {
    onRequestLookup({
      sourceLangOverride: nextSource,
      targetLangOverride: state.tempTargetLang ?? undefined,
      modeOverride: state.tempMode,
    });
  };

  const handleTargetChange = (nextTarget: ConcreteLang) => {
    onRequestLookup({
      sourceLangOverride: state.tempSourceLang ?? undefined,
      targetLangOverride: nextTarget,
      modeOverride: state.tempMode,
    });
  };

  const handleResetTempLanguages = () => {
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

  return (
    <div
      ref={setPortalRootEl}
      popover="manual"
      className={`glossa-root glossa-top-layer ${isDark ? 'dark' : ''}`}
      data-tone-palette={tonePalette}
    >
      <PortalContainerContext.Provider value={portalRootEl}>
        <div
          style={{
            position: 'fixed',
            left: `${pos.x}px`,
            top: `${pos.y}px`,
            width: `${LOOKUP_CARD_WIDTH}px`,
            maxWidth: `calc(100vw - ${MARGIN * 2}px)`,
            pointerEvents: 'auto',
          }}
          role="dialog"
          aria-label="Glossa Lookup Popover"
        >
          <div className="glossa-enter-popover">
          <LookupCard
            surface="hover"
            activeSourceLang={activeSourceLang}
            activeTargetLang={activeTargetLang}
            detectingSourceLang={detectingSourceLang}
            activeMode={activeMode}
            hasTempLangOverride={hasTempLangOverride}
            loading={state.loading}
            response={resp}
            errorMessage={state.errorMessage}
            copiedNotice={copiedNotice}
            onSourceChange={handleSourceChange}
            onTargetChange={handleTargetChange}
            onSwapLanguages={handleSwapLanguages}
            onResetLanguages={handleResetTempLanguages}
            onModeChange={(mode) => onRequestLookup({ modeOverride: mode })}
            onToggleSave={() => void handleToggleSave()}
            onPlayAudio={(url, slow) => void handlePlayAudio(url, slow)}
            onCopyPrimary={() => void handleCopyPrimary()}
            onModelDownloaded={() => onRequestLookup({ modeOverride: 'translation' })}
            onClose={onClose}
            onHeaderMouseDown={handleDragStart}
          />
          </div>
        </div>
      </PortalContainerContext.Provider>
    </div>
  );
}
