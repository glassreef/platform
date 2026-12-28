import { X } from 'lucide-react';
import { Dialog as RadixDialog } from 'radix-ui';
import type { ComponentPropsWithoutRef, HTMLAttributes, ReactNode } from 'react';

import { cn } from '@glassreef/core/lib/utils/cn';

export const Sheet = RadixDialog.Root;
export const SheetTrigger = RadixDialog.Trigger;
export const SheetClose = RadixDialog.Close;
export const SheetPortal = RadixDialog.Portal;

export type SheetSide = 'right' | 'left' | 'bottom';

export interface SheetContentProps extends ComponentPropsWithoutRef<typeof RadixDialog.Content> {
  side?: SheetSide;
  hideCloseButton?: boolean;
}

const SHEET_SIDE_STYLES: Record<SheetSide, string> = {
  right:
    'inset-y-0 right-0 h-full w-full max-w-md border-l border-[var(--muse-border)] rounded-l-[var(--muse-radius-xl)]',
  left:
    'inset-y-0 left-0 h-full w-full max-w-sm border-r border-[var(--muse-border)] rounded-r-[var(--muse-radius-xl)]',
  bottom:
    'inset-x-0 bottom-0 max-h-[88vh] w-full border-t border-[var(--muse-border)] rounded-t-[var(--muse-radius-xl)]',
};

export function SheetContent({
  side = 'right',
  hideCloseButton = false,
  className,
  children,
  ...props
}: SheetContentProps) {
  return (
    <SheetPortal>
      <RadixDialog.Overlay className="fixed inset-0 z-50 bg-[#02070f]/72 backdrop-blur-md" />
      <RadixDialog.Content
        className={cn(
          'fixed z-50 flex flex-col reef-glass-pane text-[var(--muse-text-primary)] shadow-[var(--glassreef-shadow-float)] focus-visible:outline-none',
          SHEET_SIDE_STYLES[side],
          className,
        )}
        {...props}
      >
        {side === 'bottom' && (
          <div className="mx-auto mt-2.5 h-1.5 w-10 shrink-0 rounded-full bg-[var(--muse-border)]" />
        )}
        {!hideCloseButton && (
          <RadixDialog.Close
            aria-label="Close panel"
            className={cn(
              'absolute right-3 top-3 z-10 inline-flex min-h-11 min-w-11 items-center justify-center rounded-full',
              'text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)]',
              'transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)] cursor-pointer',
            )}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </RadixDialog.Close>
        )}
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </RadixDialog.Content>
    </SheetPortal>
  );
}

export interface SheetHeaderProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
}

export function SheetHeader({ className, ...props }: SheetHeaderProps) {
  return <div className={cn('mb-4 flex flex-col gap-1 pr-10', className)} {...props} />;
}

export interface SheetTitleProps extends ComponentPropsWithoutRef<typeof RadixDialog.Title> {}

export function SheetTitle({ className, ...props }: SheetTitleProps) {
  return (
    <RadixDialog.Title
      className={cn('text-lg font-semibold text-[var(--muse-text-primary)]', className)}
      {...props}
    />
  );
}

export interface SheetDescriptionProps
  extends ComponentPropsWithoutRef<typeof RadixDialog.Description> {}

export function SheetDescription({ className, ...props }: SheetDescriptionProps) {
  return (
    <RadixDialog.Description
      className={cn('text-sm text-[var(--muse-text-secondary)]', className)}
      {...props}
    />
  );
}
