import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import {
  type ConcreteLang,
  type LookupMode,
  type LookupResponse,
  type VocabularyItem,
} from '../../../src/core/models';
import { sendRpc } from '../../../src/core/messaging';
import type { TonePalette, ThemeMode } from '../../../src/core/settings';
import { classifySelection } from '../../../src/linguistics/classifier';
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

  // Heuristically choose initial mode on hover before background response arrives; always respect user mode overrides
  const heuristicMode = useMemo<LookupMode>(
    () => classifySelection(state.text).initialMode,
    [state.text],
  );
  const activeMode: LookupMode = state.tempMode ?? resp?.mode ?? heuristicMode;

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
          title="Look up with Glossa"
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
            width: `${LOOKUP_CARD_WIDTH}px`,
            maxWidth: `calc(100vw - ${MARGIN * 2}px)`,
            pointerEvents: 'auto',
          }}
          role="dialog"
          aria-label="Glossa Lookup Popover"
        >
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
      </PortalContainerContext.Provider>
    </div>
  );
}
