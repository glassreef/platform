import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ButtonHTMLAttributes, Ref } from 'react';

import { cn } from '@glassreef/core/lib/utils/cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap font-semibold transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-violet-500)] disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none',
  {
    variants: {
      variant: {
        primary:
          'bg-gradient-to-r from-[var(--brand-violet-600)] to-[var(--reef-cyan,#0284c7)] text-[var(--glassreef-accent-fg,#031318)] shadow-[0_4px_16px_rgba(20,184,166,0.28)] hover:brightness-110 active:scale-[0.98]',
        secondary:
          'bg-[var(--muse-card)] text-[var(--muse-text-primary)] border border-[var(--glassreef-glass-border,var(--muse-border))] backdrop-blur-md hover:border-[var(--glassreef-glass-border-strong,var(--brand-violet-500))] hover:bg-[var(--muse-pill-solid)]',
        outline:
          'bg-transparent text-[var(--muse-text-primary)] border border-[var(--glassreef-glass-border,var(--muse-border))] hover:border-[var(--brand-violet-500)]/50 hover:bg-[var(--muse-card)]/70',
        ghost:
          'bg-transparent text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)] hover:bg-[var(--muse-pill)]',
        pill:
          'bg-[var(--muse-pill)] text-[var(--muse-text-primary)] border border-[var(--glassreef-glass-border,var(--muse-border))] backdrop-blur-md hover:border-[var(--brand-violet-500)]/45 hover:bg-[var(--muse-card)] rounded-full',
        danger:
          'bg-[var(--reef-coral-strong,var(--status-red-500))] text-white shadow-[0_4px_14px_rgba(244,63,94,0.28)] hover:brightness-110 active:scale-[0.98]',
      },
      size: {
        sm: 'min-h-10 px-3.5 text-xs rounded-[var(--muse-radius-md)]',
        md: 'min-h-10 px-4 py-2 text-sm rounded-[var(--muse-radius-md)]',
        lg: 'min-h-12 px-5 py-3 text-sm rounded-[var(--muse-radius-lg)]',
        icon: 'min-h-10 min-w-10 h-10 w-10 p-0 rounded-xl',
        pill: 'min-h-10 px-4 text-xs rounded-full',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  className,
  variant,
  size,
  asChild = false,
  type = 'button',
  ref,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot.Root : 'button';
  return (
    <Comp
      ref={ref}
      type={asChild ? undefined : type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { buttonVariants };
