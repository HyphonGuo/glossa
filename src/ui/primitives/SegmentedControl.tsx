import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  title?: string;
}

export interface SegmentedControlProps<T extends string> {
  value: T;
  onValueChange: (value: T) => void;
  options: Array<SegmentedOption<T>>;
  orientation?: 'horizontal' | 'vertical';
  size?: 'compact' | 'xs' | 'sm' | 'nav';
  surface?: 'surface' | 'subtle' | 'translucent' | 'transparent';
  role?: 'tablist' | 'radiogroup' | 'navigation';
  ariaLabel?: string;
  className?: string;
  optionClassName?: string;
}

interface PillInsets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

type MotionDir = 'none' | 'right' | 'left' | 'down' | 'up' | 'jump';

const LEAD_EASE = '220ms cubic-bezier(0.2, 0.9, 0.3, 1)';
const TRAIL_EASE = '340ms cubic-bezier(0.22, 1, 0.36, 1)';
const UNIFORM_EASE = '280ms cubic-bezier(0.22, 1, 0.36, 1)';

function pillTransitionFor(dir: MotionDir): string {
  switch (dir) {
    case 'right':
      return `right ${LEAD_EASE}, left ${TRAIL_EASE}, top ${UNIFORM_EASE}, bottom ${UNIFORM_EASE}`;
    case 'left':
      return `left ${LEAD_EASE}, right ${TRAIL_EASE}, top ${UNIFORM_EASE}, bottom ${UNIFORM_EASE}`;
    case 'down':
      return `bottom ${LEAD_EASE}, top ${TRAIL_EASE}, left ${UNIFORM_EASE}, right ${UNIFORM_EASE}`;
    case 'up':
      return `top ${LEAD_EASE}, bottom ${TRAIL_EASE}, left ${UNIFORM_EASE}, right ${UNIFORM_EASE}`;
    case 'jump':
      return `left ${UNIFORM_EASE}, right ${UNIFORM_EASE}, top ${UNIFORM_EASE}, bottom ${UNIFORM_EASE}`;
    default:
      return 'none';
  }
}

/**
 * Reusable segmented control / tab bar with a fluid water-drop sliding Azure pill.
 * Uses asymmetric leading/trailing edge timing (`left`/`right` or `top`/`bottom`) so the pill
 * stretches naturally along its direction of travel while staying strictly inside the track
 * with crisp un-distorted rounded corners and zero grey hover artifacts.
 */
export function SegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  orientation = 'horizontal',
  size = 'sm',
  surface = 'subtle',
  role,
  ariaLabel,
  className,
  optionClassName,
}: SegmentedControlProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const valueRef = useRef(value);
  valueRef.current = value;

  const hasMountedRef = useRef(false);
  const prevValueRef = useRef(value);
  const prevRectRef = useRef<PillInsets | null>(null);
  const lastSizeRef = useRef<{ w: number; h: number } | null>(null);

  const [pill, setPill] = useState<PillInsets | null>(null);
  const [motionDir, setMotionDir] = useState<MotionDir>('none');

  const readActiveInsets = useCallback((): PillInsets | null => {
    const container = containerRef.current;
    const btn = itemRefs.current.get(valueRef.current);
    if (!container || !btn) return null;
    return {
      left: btn.offsetLeft,
      right: Math.max(0, container.clientWidth - (btn.offsetLeft + btn.offsetWidth)),
      top: btn.offsetTop,
      bottom: Math.max(0, container.clientHeight - (btn.offsetTop + btn.offsetHeight)),
    };
  }, []);

  useLayoutEffect(() => {
    const next = readActiveInsets();
    const prev = prevRectRef.current;
    const valueChanged = hasMountedRef.current && prevValueRef.current !== value;

    let dir: MotionDir = 'none';
    if (valueChanged && next && prev) {
      const sameRow = Math.abs(next.top - prev.top) <= 2;
      const sameCol = Math.abs(next.left - prev.left) <= 2;
      if (orientation === 'horizontal' && sameRow) {
        dir = next.left >= prev.left ? 'right' : 'left';
      } else if (orientation === 'vertical' && sameCol) {
        dir = next.top >= prev.top ? 'down' : 'up';
      } else {
        dir = 'jump';
      }
    }

    prevValueRef.current = value;
    prevRectRef.current = next;
    hasMountedRef.current = true;
    setMotionDir(dir);
    setPill(next);
  }, [value, options.length, orientation, readActiveInsets]);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    lastSizeRef.current = { w: el.clientWidth, h: el.clientHeight };

    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      const prev = lastSizeRef.current;
      // Ignore ResizeObserver's immediate initial callback when container dimensions haven't changed
      if (prev && prev.w === w && prev.h === h) return;
      lastSizeRef.current = { w, h };
      const next = readActiveInsets();
      prevRectRef.current = next;
      setMotionDir('none');
      setPill(next);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [readActiveInsets]);

  const isNav = size === 'nav';
  const isVertical = orientation === 'vertical';

  const containerSurface =
    surface === 'surface'
      ? 'bg-[var(--gl-surface)] shadow-2xs'
      : surface === 'translucent'
        ? 'bg-[var(--gl-surface)]/85 shadow-2xs'
        : surface === 'transparent'
          ? 'bg-transparent'
          : 'bg-[var(--gl-surface-subtle)]';

  const containerRadius = size === 'compact' ? 'rounded-lg p-0.5' : isNav ? 'p-0' : 'rounded-xl p-1';
  const pillRadius = size === 'compact' ? 'rounded-md' : isNav ? 'rounded-xl' : 'rounded-lg';

  const buttonPadding =
    size === 'compact'
      ? 'h-6 rounded-md px-2 text-[11px] leading-none'
      : size === 'xs'
        ? 'rounded-lg px-2.5 py-1 text-[11px]'
        : isNav
          ? 'w-full justify-start gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-xs'
          : 'gap-1.5 rounded-lg px-3 py-1.5 text-xs';

  return (
    <div
      ref={containerRef}
      role={role}
      aria-label={ariaLabel}
      className={cn(
        'relative',
        isVertical ? 'flex flex-col gap-1' : 'inline-flex flex-wrap items-center gap-0.5',
        size === 'compact' && 'h-7 flex-nowrap gap-0',
        containerSurface,
        containerRadius,
        className,
      )}
    >
      {/* Fluid water-drop active pill (asymmetric leading/trailing edge glide) */}
      {pill && (
        <span
          aria-hidden="true"
          style={{
            left: `${pill.left}px`,
            right: `${pill.right}px`,
            top: `${pill.top}px`,
            bottom: `${pill.bottom}px`,
            backgroundImage: 'var(--gl-grad-primary)',
            boxShadow: isNav
              ? 'inset 0 1px 0 rgba(255, 255, 255, 0.26), var(--gl-shadow-primary)'
              : 'inset 0 1px 0 rgba(255, 255, 255, 0.24), 0 1px 4px rgba(0, 116, 207, 0.32)',
            transition: pillTransitionFor(motionDir),
          }}
          className={cn('glossa-sliding-pill pointer-events-none absolute z-0', pillRadius)}
        />
      )}

      {options.map((opt) => {
        const active = opt.value === value;
        const itemRole =
          role === 'tablist' ? 'tab' : role === 'radiogroup' ? 'radio' : undefined;
        return (
          <button
            key={opt.value}
            ref={(node) => {
              if (node) itemRefs.current.set(opt.value, node);
              else itemRefs.current.delete(opt.value);
            }}
            type="button"
            role={itemRole}
            aria-selected={role === 'tablist' ? active : undefined}
            aria-checked={role === 'radiogroup' ? active : undefined}
            title={opt.title}
            onClick={() => onValueChange(opt.value)}
            className={cn(
              'relative z-10 inline-flex cursor-pointer items-center justify-center font-semibold transition-[color] duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)]',
              buttonPadding,
              active
                ? 'text-white'
                : isNav
                  ? 'text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-primary-soft)]/55 hover:text-[var(--gl-fg)]'
                  : 'text-[var(--gl-fg-secondary)] hover:text-[var(--gl-fg)]',
              optionClassName,
            )}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {opt.badge != null && (
              <span
                className={cn(
                  'rounded-md px-1.5 py-px font-mono text-[10px] transition-[color,background-color] duration-200',
                  active
                    ? 'bg-white/20 text-white'
                    : 'bg-[var(--gl-surface)] text-[var(--gl-fg-muted)]',
                )}
              >
                {opt.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
