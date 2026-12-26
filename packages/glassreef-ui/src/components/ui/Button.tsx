import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ButtonHTMLAttributes, Ref } from 'react';

import { cn } from '@glassreef/core/lib/utils/cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-violet-500)] disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none',
  {
    variants: {
      variant: {
        primary:
          'bg-[var(--brand-violet-600)] text-[var(--glassreef-accent-fg,#ffffff)] hover:bg-[var(--brand-violet-500)] active:bg-[var(--brand-violet-700)] shadow-sm',
        secondary:
          'bg-[var(--muse-card)] text-[var(--muse-text-primary)] border border-[var(--muse-border)] hover:bg-[var(--muse-pill-solid)]',
        outline:
          'bg-transparent text-[var(--muse-text-primary)] border border-[var(--muse-border)] hover:bg-[var(--muse-card)]',
        ghost:
          'bg-transparent text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)] hover:bg-[var(--muse-card)]',
        pill:
          'bg-[var(--muse-pill)] text-[var(--muse-text-primary)] border border-[var(--muse-border)] hover:bg-[var(--muse-card)] rounded-full',
        danger:
          'bg-[var(--status-red-500)] text-white hover:opacity-90 active:opacity-80',
      },
      size: {
        sm: 'min-h-11 px-3.5 text-sm rounded-[var(--muse-radius-md)]',
        md: 'min-h-11 px-4 py-2.5 text-sm rounded-[var(--muse-radius-md)]',
        lg: 'min-h-12 px-5 py-3 text-base rounded-[var(--muse-radius-lg)]',
        icon: 'min-h-11 min-w-11 h-11 w-11 p-0 rounded-full',
        pill: 'min-h-11 px-4 text-sm rounded-full',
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
