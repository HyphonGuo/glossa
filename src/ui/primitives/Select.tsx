import { Select as BaseSelect } from '@base-ui/react/select';
import { Check, ChevronDown, Loader2 } from 'lucide-react';
import { cn } from '../lib/cn';
import { usePortalContainer } from '../lib/portal-context';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
}

export interface GlSelectProps<T extends string = string> {
  value: T | null;
  onValueChange: (value: T) => void;
  options: Array<SelectOption<T>>;
  placeholder?: string;
  loading?: boolean;
  ariaLabel?: string;
  title?: string;
  size?: 'compact' | 'sm' | 'md';
  className?: string;
}

export function GlSelect<T extends string = string>({
  value,
  onValueChange,
  options,
  placeholder = 'Auto',
  loading = false,
  ariaLabel,
  title,
  size = 'md',
  className,
}: GlSelectProps<T>) {
  const portalContainer = usePortalContainer();
  const activeLabel = value != null ? (options.find((o) => o.value === value)?.label ?? value) : null;

  return (
    <BaseSelect.Root
      modal={false}
      value={value}
      onValueChange={(next) => {
        if (next != null) onValueChange(next as T);
      }}
    >
      <BaseSelect.Trigger
        aria-label={ariaLabel}
        title={title}
        className={cn(
          'group inline-flex cursor-pointer items-center justify-between gap-1.5 rounded-xl bg-[var(--gl-surface-subtle)] text-[var(--gl-fg)] transition-all duration-150 hover:bg-[var(--gl-surface-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] data-[popup-open]:bg-[var(--gl-primary-soft)] data-[popup-open]:text-[var(--gl-primary)]',
          size === 'compact' &&
            'h-6 gap-1 rounded-md bg-transparent px-1.5 text-[11px] font-semibold hover:bg-[var(--gl-surface-hover)]',
          size === 'sm' && 'h-8 rounded-lg px-2.5 text-xs font-medium',
          size === 'md' && 'h-9 w-full px-3 text-xs font-medium',
          className,
        )}
      >
        <BaseSelect.Value className="min-w-0 flex-1 truncate text-left leading-normal">
          {loading ? (
            <span
              aria-label="Detecting language"
              className="inline-flex items-center justify-center text-[var(--gl-primary)]"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            </span>
          ) : activeLabel ? (
            activeLabel
          ) : (
            <span className="text-[var(--gl-fg-muted)]">{placeholder}</span>
          )}
        </BaseSelect.Value>
        <BaseSelect.Icon className="flex shrink-0 text-[var(--gl-fg-muted)] transition-transform duration-150 group-data-[popup-open]:rotate-180 group-data-[popup-open]:text-[var(--gl-primary)]">
          <ChevronDown className={size === 'compact' ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>

      <BaseSelect.Portal container={portalContainer}>
        <BaseSelect.Positioner
          alignItemWithTrigger={false}
          side="bottom"
          align="start"
          sideOffset={6}
          className="z-[2147483647] outline-none"
        >
          <BaseSelect.Popup
            style={{
              width: 'var(--anchor-width)',
              boxShadow: 'var(--gl-shadow-menu)',
            }}
            className="pointer-events-auto box-border origin-top overflow-hidden rounded-xl bg-[var(--gl-surface)] p-1 text-[var(--gl-fg)] outline-none transition-[opacity,transform] duration-[var(--gl-dur-fast)] ease-[var(--gl-ease-out)] data-[starting-style]:-translate-y-1 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 data-[ending-style]:-translate-y-1 data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0"
          >
            <BaseSelect.List className="glossa-scroll max-h-[240px] space-y-0.5 overflow-y-auto">
              {options.map((opt) => (
                <BaseSelect.Item
                  key={opt.value}
                  value={opt.value}
                  className={cn(
                    'flex cursor-pointer items-center justify-between rounded-lg font-medium text-[var(--gl-fg)] outline-none select-none transition-colors data-[highlighted]:bg-[var(--gl-primary-soft)] data-[highlighted]:text-[var(--gl-primary)] data-[selected]:bg-[var(--gl-primary-soft)]/60 data-[selected]:font-semibold data-[selected]:text-[var(--gl-primary)]',
                    size === 'compact'
                      ? 'gap-1 px-1.5 py-1.5 text-[11px]'
                      : 'gap-2 px-2.5 py-2 text-xs',
                  )}
                >
                  <BaseSelect.ItemText className="min-w-0 truncate">{opt.label}</BaseSelect.ItemText>
                  <BaseSelect.ItemIndicator className="shrink-0 text-[var(--gl-primary)]">
                    <Check className={size === 'compact' ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
