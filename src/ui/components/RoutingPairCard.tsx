import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  GripVertical,
  RotateCcw,
} from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { ProviderMetaDTO, RoutingPairDTO } from '../../core/messaging';
import { Badge } from '../primitives/Badge';
import { Button } from '../primitives/Button';

interface RoutingPairCardProps {
  pair: RoutingPairDTO;
  providerById: Map<string, ProviderMetaDTO>;
  expanded: boolean;
  onToggleExpand: () => void;
  onReorder: (pair: RoutingPairDTO, fromIdx: number, toIdx: number) => void;
  onReset: (pairKey: string) => void;
}

interface DragState {
  fromIdx: number;
  targetIdx: number;
  translateY: number;
  rowStep: number;
}

interface DragSession {
  pointerId: number;
  fromIdx: number;
  targetIdx: number;
  startY: number;
  slotTops: number[];
  slotCenters: number[];
  rowStep: number;
  active: boolean;
}

export function RoutingPairCard({
  pair,
  providerById,
  expanded,
  onToggleExpand,
  onReorder,
  onReset,
}: RoutingPairCardProps) {
  const listRef = useRef<HTMLOListElement>(null);
  const sessionRef = useRef<DragSession | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [optimisticIds, setOptimisticIds] = useState<string[] | null>(null);

  const idsSignature = pair.providerIds.join(',');
  useEffect(() => {
    setOptimisticIds(null);
  }, [idsSignature]);

  const activeIds = optimisticIds ?? pair.providerIds;
  const canReorder = activeIds.length > 1;
  const orderSummary = activeIds
    .map((pid) => providerById.get(pid)?.name ?? pid)
    .join(' → ');

  const handlePointerDown = (evt: ReactPointerEvent<HTMLLIElement>, idx: number) => {
    if (!canReorder || evt.button !== 0) return;
    if ((evt.target as HTMLElement).closest('button')) return;

    const listEl = listRef.current;
    if (!listEl) return;
    const rects = Array.from(listEl.children).map((el) => el.getBoundingClientRect());
    if (rects.length < 2) return;

    const slotTops = rects.map((r) => r.top);
    const slotCenters = rects.map((r) => r.top + r.height / 2);
    const rowStep = rects[1]!.top - rects[0]!.top;

    sessionRef.current = {
      pointerId: evt.pointerId,
      fromIdx: idx,
      targetIdx: idx,
      startY: evt.clientY,
      slotTops,
      slotCenters,
      rowStep,
      active: false,
    };
    evt.currentTarget.setPointerCapture(evt.pointerId);
  };

  const handlePointerMove = (evt: ReactPointerEvent<HTMLLIElement>) => {
    const session = sessionRef.current;
    if (!session || session.pointerId !== evt.pointerId) return;

    const rawDelta = evt.clientY - session.startY;
    if (!session.active) {
      if (Math.abs(rawDelta) < 3) return;
      session.active = true;
    }

    const firstTop = session.slotTops[0]!;
    const lastTop = session.slotTops[session.slotTops.length - 1]!;
    const originTop = session.slotTops[session.fromIdx]!;
    const minDelta = firstTop - originTop - 4;
    const maxDelta = lastTop - originTop + 4;
    const translateY = Math.max(minDelta, Math.min(maxDelta, rawDelta));

    const dragCenter = session.slotCenters[session.fromIdx]! + translateY;
    let targetIdx = session.fromIdx;
    for (let i = 0; i < session.slotCenters.length; i++) {
      if (i < session.fromIdx && dragCenter < session.slotCenters[i]!) {
        targetIdx = Math.min(targetIdx, i);
      } else if (i > session.fromIdx && dragCenter > session.slotCenters[i]!) {
        targetIdx = Math.max(targetIdx, i);
      }
    }

    session.targetIdx = targetIdx;
    setDragState({
      fromIdx: session.fromIdx,
      targetIdx,
      translateY,
      rowStep: session.rowStep,
    });
  };

  const finishDrag = (evt: ReactPointerEvent<HTMLLIElement>, commit: boolean) => {
    const session = sessionRef.current;
    if (!session || session.pointerId !== evt.pointerId) return;

    try {
      evt.currentTarget.releasePointerCapture(evt.pointerId);
    } catch {
      // Capture may already have been released
    }

    const { active, fromIdx, targetIdx } = session;
    sessionRef.current = null;
    setDragState(null);

    if (commit && active && targetIdx !== fromIdx) {
      const next = [...activeIds];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(targetIdx, 0, moved!);
      setOptimisticIds(next);
      onReorder(pair, fromIdx, targetIdx);
    }
  };

  return (
    <div className="rounded-2xl bg-[var(--gl-surface-subtle)] transition-colors">
      {/* Collapsible Header */}
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)]"
        >
          <ChevronRight
            className={`h-4 w-4 shrink-0 text-[var(--gl-fg-muted)] transition-transform duration-200 ease-[var(--gl-ease-out)] ${
              expanded ? 'rotate-90' : ''
            }`}
          />
          <Badge variant="azure" className="shrink-0 text-[11px] font-semibold tracking-normal">
            {pair.pairLabel}
          </Badge>
          {pair.isCustomized && (
            <Badge variant="warning" className="shrink-0">
              Custom
            </Badge>
          )}
          {!expanded && (
            <span className="min-w-0 truncate text-xs text-[var(--gl-fg-muted)]">
              {orderSummary}
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-2">
          {!expanded && (
            <span className="rounded-md bg-[var(--gl-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--gl-fg-muted)]">
              {activeIds.length}
            </span>
          )}
          {pair.isCustomized && (
            <Button
              variant="ghost"
              size="xs"
              onClick={(evt) => {
                evt.stopPropagation();
                onReset(pair.key);
              }}
              title={`Reset ${pair.pairLabel} to default order`}
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </Button>
          )}
        </div>
      </div>

      {/* Smooth CSS Grid Accordion for Sortable List */}
      <div
        className="glossa-accordion"
        data-open={expanded ? 'true' : 'false'}
        aria-hidden={!expanded}
        inert={!expanded}
      >
        <div className="glossa-accordion-inner">
          <div className="border-t border-[var(--gl-border)] px-4 pt-3 pb-4">
            {canReorder && (
              <p className="mt-0 mb-2 text-[11px] text-[var(--gl-fg-muted)]">
                Drag rows to adjust lookup priority (top provider runs first).
              </p>
            )}
            <ol
            ref={listRef}
            className={`relative m-0 list-none space-y-1.5 p-0 ${dragState ? 'select-none' : ''}`}
          >
            {activeIds.map((pid, idx) => {
              const meta = providerById.get(pid);
              const label = meta?.name ?? pid;
              const disabled = meta ? !meta.enabled : false;
              const isDragging = dragState?.fromIdx === idx;

              let shiftY = 0;
              let displayRank = idx + 1;
              if (dragState) {
                if (isDragging) {
                  displayRank = dragState.targetIdx + 1;
                } else if (dragState.fromIdx < idx && idx <= dragState.targetIdx) {
                  shiftY = -dragState.rowStep;
                  displayRank = idx;
                } else if (dragState.targetIdx <= idx && idx < dragState.fromIdx) {
                  shiftY = dragState.rowStep;
                  displayRank = idx + 2;
                }
              }

              return (
                <li
                  key={pid}
                  onPointerDown={(e) => handlePointerDown(e, idx)}
                  onPointerMove={handlePointerMove}
                  onPointerUp={(e) => finishDrag(e, true)}
                  onPointerCancel={(e) => finishDrag(e, false)}
                  data-provider-id={pid}
                  style={
                    isDragging
                      ? {
                          transform: `translate3d(0, ${dragState.translateY}px, 0) scale(1.01)`,
                          zIndex: 20,
                          boxShadow: 'var(--gl-shadow-menu)',
                        }
                      : dragState
                        ? {
                            transform: shiftY !== 0 ? `translate3d(0, ${shiftY}px, 0)` : 'translate3d(0, 0, 0)',
                            transition: 'transform 160ms cubic-bezier(0.2, 0, 0, 1)',
                          }
                        : undefined
                  }
                  className={`relative flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs select-none ${
                    canReorder ? 'touch-none' : ''
                  } ${
                    isDragging
                      ? 'cursor-grabbing bg-[var(--gl-surface-hover)] ring-1 ring-[var(--gl-primary-border)]'
                      : `${canReorder ? 'cursor-grab' : ''} bg-[var(--gl-surface)] hover:bg-[var(--gl-surface-hover)]/60`
                  } ${disabled ? 'opacity-55' : ''}`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {canReorder && (
                      <GripVertical
                        className={`h-3.5 w-3.5 shrink-0 transition-colors ${
                          isDragging ? 'text-[var(--gl-primary)]' : 'text-[var(--gl-fg-muted)]'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--gl-primary-soft)] font-mono text-[10px] font-bold text-[var(--gl-primary)]">
                      {displayRank}
                    </span>
                    <span className="truncate font-semibold text-[var(--gl-fg)]">
                      {label}
                    </span>
                    {meta && (
                      <Badge
                        variant={
                          meta.locality === 'offline'
                            ? 'success'
                            : meta.locality === 'on-device-ai'
                              ? 'azure'
                              : 'neutral'
                        }
                      >
                        {meta.locality === 'on-device-ai'
                          ? 'On-Device'
                          : meta.locality === 'offline'
                            ? 'Offline'
                            : 'Cloud'}
                      </Badge>
                    )}
                    {disabled && <Badge variant="warning">Disabled</Badge>}
                  </div>

                  {canReorder && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        disabled={idx === 0}
                        onClick={() => onReorder(pair, idx, idx - 1)}
                        title="Move up"
                        aria-label={`Move ${label} up for ${pair.pairLabel}`}
                      >
                        <ChevronUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        disabled={idx === activeIds.length - 1}
                        onClick={() => onReorder(pair, idx, idx + 1)}
                        title="Move down"
                        aria-label={`Move ${label} down for ${pair.pairLabel}`}
                      >
                        <ChevronDown className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
