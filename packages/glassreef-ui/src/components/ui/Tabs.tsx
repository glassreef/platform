import { Tabs as RadixTabs } from 'radix-ui';
import type { ComponentPropsWithoutRef } from 'react';

import { cn } from '@glassreef/core/lib/utils/cn';

export const Tabs = RadixTabs.Root;

export interface TabsListProps extends ComponentPropsWithoutRef<typeof RadixTabs.List> {
  variant?: 'segmented' | 'underline';
}

export function TabsList({ className, variant = 'segmented', ...props }: TabsListProps) {
  return (
    <RadixTabs.List
      className={cn(
        variant === 'segmented'
          ? 'inline-flex items-center gap-1 rounded-xl border border-[var(--glassreef-glass-border,var(--muse-border))] bg-[var(--muse-pill)]/75 p-1 backdrop-blur-md'
          : 'inline-flex items-center gap-2 border-b border-[var(--muse-border)]',
        className,
      )}
      {...props}
    />
  );
}

export interface TabsTriggerProps extends ComponentPropsWithoutRef<typeof RadixTabs.Trigger> {
  variant?: 'segmented' | 'underline';
}

export function TabsTrigger({ className, variant = 'segmented', ...props }: TabsTriggerProps) {
  return (
    <RadixTabs.Trigger
      className={cn(
        'inline-flex min-h-9 items-center justify-center gap-1.5 whitespace-nowrap px-3.5 text-xs font-semibold transition-all cursor-pointer select-none',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-violet-500)]',
        'disabled:pointer-events-none disabled:opacity-45',
        variant === 'segmented'
          ? 'rounded-lg text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)] data-[state=active]:bg-gradient-to-r data-[state=active]:from-[var(--brand-violet-600)] data-[state=active]:to-[var(--reef-cyan,#0284c7)] data-[state=active]:text-[var(--glassreef-accent-fg,#031318)] data-[state=active]:shadow-sm'
          : 'border-b-2 border-transparent pb-2.5 text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)] data-[state=active]:border-[var(--brand-violet-500)] data-[state=active]:text-[var(--muse-text-primary)]',
        className,
      )}
      {...props}
    />
  );
}

export interface TabsContentProps extends ComponentPropsWithoutRef<typeof RadixTabs.Content> {}

export function TabsContent({ className, ...props }: TabsContentProps) {
  return (
    <RadixTabs.Content
      className={cn(
        'mt-4 focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)]',
        className,
      )}
      {...props}
    />
  );
}
