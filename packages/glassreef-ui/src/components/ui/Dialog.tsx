import { X } from 'lucide-react';
import { Dialog as RadixDialog } from 'radix-ui';
import type { ComponentPropsWithoutRef, HTMLAttributes, ReactNode } from 'react';

import { cn } from '@glassreef/core/lib/utils/cn';

export const Dialog = RadixDialog.Root;
export const DialogTrigger = RadixDialog.Trigger;
export const DialogPortal = RadixDialog.Portal;
export const DialogClose = RadixDialog.Close;

export interface DialogOverlayProps extends ComponentPropsWithoutRef<typeof RadixDialog.Overlay> {}

export function DialogOverlay({ className, ...props }: DialogOverlayProps) {
  return (
    <RadixDialog.Overlay
      className={cn(
        'fixed inset-0 z-50 bg-[#02070f]/75 backdrop-blur-md data-[state=open]:animate-in data-[state=closed]:animate-out',
        className,
      )}
      {...props}
    />
  );
}

export interface DialogContentProps extends ComponentPropsWithoutRef<typeof RadixDialog.Content> {
  hideCloseButton?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'full';
}

const DIALOG_SIZES: Record<NonNullable<DialogContentProps['size']>, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
  full: 'max-w-[95vw]',
};

export function DialogContent({
  className,
  children,
  hideCloseButton = false,
  size = 'md',
  ...props
}: DialogContentProps) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <RadixDialog.Content
        className={cn(
          'fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2',
          'max-h-[90vh] overflow-y-auto rounded-[var(--muse-radius-xl)]',
          'reef-glass-pane border border-[var(--glassreef-glass-border,var(--muse-border))] p-6 text-[var(--muse-text-primary)] shadow-[var(--glassreef-shadow-float)]',
          'focus-visible:outline-none',
          DIALOG_SIZES[size],
          className,
        )}
        {...props}
      >
        {children}
        {!hideCloseButton && (
          <RadixDialog.Close
            aria-label="Close dialog"
            className={cn(
              'absolute right-3 top-3 inline-flex min-h-11 min-w-11 items-center justify-center rounded-full',
              'text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)]',
              'transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)] cursor-pointer',
            )}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </RadixDialog.Close>
        )}
      </RadixDialog.Content>
    </DialogPortal>
  );
}

export interface DialogHeaderProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
}

export function DialogHeader({ className, ...props }: DialogHeaderProps) {
  return <div className={cn('mb-4 flex flex-col gap-1.5 pr-10', className)} {...props} />;
}

export interface DialogFooterProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
}

export function DialogFooter({ className, ...props }: DialogFooterProps) {
  return (
    <div
      className={cn('mt-6 flex flex-wrap items-center justify-end gap-2.5', className)}
      {...props}
    />
  );
}

export interface DialogTitleProps extends ComponentPropsWithoutRef<typeof RadixDialog.Title> {}

export function DialogTitle({ className, ...props }: DialogTitleProps) {
  return (
    <RadixDialog.Title
      className={cn('text-lg font-semibold leading-tight text-[var(--muse-text-primary)]', className)}
      {...props}
    />
  );
}

export interface DialogDescriptionProps
  extends ComponentPropsWithoutRef<typeof RadixDialog.Description> {}

export function DialogDescription({ className, ...props }: DialogDescriptionProps) {
  return (
    <RadixDialog.Description
      className={cn('text-sm leading-relaxed text-[var(--muse-text-secondary)]', className)}
      {...props}
    />
  );
}
