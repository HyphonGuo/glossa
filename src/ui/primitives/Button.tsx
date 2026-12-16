import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../lib/cn';

const buttonVariants = cva(
  'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg font-medium transition-all duration-150 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gl-primary)] focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-45',
  {
    variants: {
      variant: {
        primary:
          'bg-[image:var(--gl-grad-primary)] text-[var(--gl-primary-fg)] shadow-[var(--gl-shadow-primary)] hover:bg-[image:var(--gl-grad-primary-hover)] hover:brightness-105 active:scale-[0.98]',
        soft:
          'bg-[var(--gl-primary-soft)] text-[var(--gl-primary)] hover:bg-[var(--gl-primary-soft-hover)]',
        outline:
          'bg-[var(--gl-surface-subtle)] text-[var(--gl-fg)] hover:bg-[var(--gl-surface-hover)]',
        ghost:
          'bg-transparent text-[var(--gl-fg-secondary)] hover:bg-[var(--gl-surface-hover)] hover:text-[var(--gl-fg)]',
        danger:
          'bg-transparent text-[var(--gl-danger)] hover:bg-[var(--gl-danger-soft)]',
      },
      size: {
        xs: 'h-6 px-2 text-[11px] rounded-md',
        sm: 'h-8 px-3 text-xs',
        md: 'h-9 px-3.5 text-xs',
        'icon-xs': 'h-6 w-6 rounded-md p-0',
        'icon-sm': 'h-7 w-7 rounded-lg p-0',
      },
    },
    defaultVariants: {
      variant: 'outline',
      size: 'sm',
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
