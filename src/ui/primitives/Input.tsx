import type { InputHTMLAttributes } from 'react';
import { cn } from '../lib/cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {}

export function Input({ className, ...props }: InputProps) {
  return (
    <input
      className={cn(
        'h-9 w-full rounded-xl bg-[var(--gl-surface-subtle)] px-3 text-xs text-[var(--gl-fg)] placeholder:text-[var(--gl-fg-muted)] transition-all duration-150 hover:bg-[var(--gl-surface-hover)] focus:bg-[var(--gl-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--gl-primary)] disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
