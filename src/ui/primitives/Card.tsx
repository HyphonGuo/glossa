import type { HTMLAttributes } from 'react';
import { cn } from '../lib/cn';

export function Card({ className, style, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      style={{ boxShadow: 'var(--gl-shadow-card)', ...style }}
      className={cn(
        'rounded-2xl bg-[var(--gl-surface)] text-[var(--gl-fg)]',
        className,
      )}
      {...props}
    />
  );
}
