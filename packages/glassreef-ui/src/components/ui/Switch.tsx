import { Switch as RadixSwitch } from 'radix-ui';
import type { ComponentPropsWithoutRef } from 'react';

import { cn } from '@glassreef/core/lib/utils/cn';

export interface SwitchProps extends ComponentPropsWithoutRef<typeof RadixSwitch.Root> {
  label?: string;
}

export function Switch({ className, label, ...props }: SwitchProps) {
  return (
    <RadixSwitch.Root
      aria-label={label}
      className={cn(
        'group relative inline-flex min-h-11 min-w-12 shrink-0 items-center justify-center cursor-pointer',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-violet-500)] rounded-full',
        'disabled:cursor-not-allowed disabled:opacity-45',
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          'inline-flex h-7 w-12 items-center rounded-full border border-[var(--muse-border)] p-0.5 transition-colors',
          'bg-[var(--muse-pill-solid)] group-data-[state=checked]:border-[var(--brand-violet-500)] group-data-[state=checked]:bg-[var(--brand-violet-600)]',
        )}
      >
        <RadixSwitch.Thumb
          className={cn(
            'block h-5.5 w-5.5 rounded-full bg-white shadow-sm transition-transform',
            'translate-x-0 data-[state=checked]:translate-x-5',
          )}
        />
      </span>
    </RadixSwitch.Root>
  );
}
