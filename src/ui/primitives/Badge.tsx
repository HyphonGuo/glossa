import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '../lib/cn';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold leading-tight tracking-wide',
  {
    variants: {
      variant: {
        azure: 'bg-[var(--gl-primary-soft)] text-[var(--gl-primary)]',
        neutral: 'bg-[var(--gl-surface-hover)] text-[var(--gl-fg-secondary)]',
        success: 'bg-[var(--gl-success-soft)] text-[var(--gl-success)]',
        warning: 'bg-[var(--gl-warning-soft)] text-[var(--gl-warning)]',
        danger: 'bg-[var(--gl-danger-soft)] text-[var(--gl-danger)]',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  },
);

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
