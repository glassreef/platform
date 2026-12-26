import { useStore } from '@nanostores/react';
import { X } from 'lucide-react';
import { Toast as RadixToast } from 'radix-ui';
import type { ComponentPropsWithoutRef } from 'react';

import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $toasts,
  dismissToast,
  showToast,
  type ToastMessage,
  type ToastVariant,
} from '@glassreef/core/store/toast-store';

export const ToastProvider = RadixToast.Provider;

export interface ToastViewportProps extends ComponentPropsWithoutRef<typeof RadixToast.Viewport> {}

export function ToastViewport({ className, ...props }: ToastViewportProps) {
  return (
    <RadixToast.Viewport
      className={cn(
        'fixed bottom-4 right-4 z-[100] flex max-h-screen w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 outline-none',
        className,
      )}
      {...props}
    />
  );
}

export interface ToastProps extends ComponentPropsWithoutRef<typeof RadixToast.Root> {
  variant?: 'default' | 'success' | 'warning' | 'danger';
}

const TOAST_VARIANT_STYLES: Record<NonNullable<ToastProps['variant']>, string> = {
  default: 'border-[var(--muse-border)] bg-[var(--muse-surface)] text-[var(--muse-text-primary)]',
  success: 'border-[var(--status-green-500)]/40 bg-[var(--muse-surface)] text-[var(--muse-text-primary)]',
  warning: 'border-[var(--status-amber-500)]/40 bg-[var(--muse-surface)] text-[var(--muse-text-primary)]',
  danger: 'border-[var(--status-red-500)]/40 bg-[var(--muse-surface)] text-[var(--muse-text-primary)]',
};

export function Toast({ className, variant = 'default', ...props }: ToastProps) {
  return (
    <RadixToast.Root
      className={cn(
        'group pointer-events-auto relative flex w-full items-center justify-between gap-3 overflow-hidden',
        'rounded-[var(--muse-radius-lg)] border p-3.5 shadow-xl',
        TOAST_VARIANT_STYLES[variant],
        className,
      )}
      {...props}
    />
  );
}

export interface ToastTitleProps extends ComponentPropsWithoutRef<typeof RadixToast.Title> {}

export function ToastTitle({ className, ...props }: ToastTitleProps) {
  return <RadixToast.Title className={cn('text-sm font-semibold', className)} {...props} />;
}

export interface ToastDescriptionProps
  extends ComponentPropsWithoutRef<typeof RadixToast.Description> {}

export function ToastDescription({ className, ...props }: ToastDescriptionProps) {
  return (
    <RadixToast.Description
      className={cn('text-xs text-[var(--muse-text-secondary)]', className)}
      {...props}
    />
  );
}

export interface ToastActionProps extends ComponentPropsWithoutRef<typeof RadixToast.Action> {}

export function ToastAction({ className, ...props }: ToastActionProps) {
  return (
    <RadixToast.Action
      className={cn(
        'inline-flex min-h-11 shrink-0 items-center justify-center rounded-full px-3.5 text-xs font-semibold',
        'bg-[var(--brand-violet-600)] text-white hover:bg-[var(--brand-violet-500)] transition-colors cursor-pointer',
        className,
      )}
      {...props}
    />
  );
}

export interface ToastCloseProps extends ComponentPropsWithoutRef<typeof RadixToast.Close> {}

export function ToastClose({ className, ...props }: ToastCloseProps) {
  return (
    <RadixToast.Close
      aria-label="Dismiss notification"
      className={cn(
        'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full',
        'text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)] cursor-pointer',
        className,
      )}
      {...props}
    >
      <X className="h-4 w-4" aria-hidden="true" />
    </RadixToast.Close>
  );
}

export { dismissToast, showToast, type ToastMessage, type ToastVariant };

export function Toaster() {
  const messages = useStore($toasts);

  return (
    <ToastProvider swipeDirection="right">
      {messages.map((item) => (
        <Toast
          key={item.id}
          variant={item.variant}
          duration={item.durationMs ?? 5000}
          open
          onOpenChange={(open) => {
            if (!open) {
              dismissToast(item.id);
            }
          }}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <ToastTitle>{item.title}</ToastTitle>
            {item.description ? <ToastDescription>{item.description}</ToastDescription> : null}
          </div>
          {item.actionLabel && item.onAction ? (
            <ToastAction
              altText={item.actionLabel}
              onClick={() => {
                item.onAction?.();
                dismissToast(item.id);
              }}
            >
              {item.actionLabel}
            </ToastAction>
          ) : null}
          <ToastClose />
        </Toast>
      ))}
      <ToastViewport />
    </ToastProvider>
  );
}
