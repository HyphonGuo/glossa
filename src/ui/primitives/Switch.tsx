import { Switch as BaseSwitch } from '@base-ui/react/switch';
import { cn } from '../lib/cn';

export interface GlSwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel?: string;
  className?: string;
}

export function GlSwitch({ checked, onCheckedChange, ariaLabel, className }: GlSwitchProps) {
  return (
    <BaseSwitch.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      aria-label={ariaLabel}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent bg-[var(--gl-border-strong)] p-0.5 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] focus-visible:ring-offset-1 data-[checked]:bg-[var(--gl-primary)]',
        className,
      )}
    >
      <BaseSwitch.Thumb className="block h-4 w-4 rounded-full bg-white shadow-xs transition-transform duration-150 data-[checked]:translate-x-4" />
    </BaseSwitch.Root>
  );
}
