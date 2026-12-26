import { atom } from 'nanostores';

export type ToastVariant = 'default' | 'success' | 'warning' | 'danger';

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
}

export const $toasts = atom<readonly ToastMessage[]>([]);

let toastCounter = 0;

export function showToast(input: Omit<ToastMessage, 'id'>): string {
  toastCounter += 1;
  const id = `toast-${toastCounter}-${Date.now()}`;
  $toasts.set([...$toasts.get(), { ...input, id }]);
  return id;
}

export function dismissToast(id: string): void {
  $toasts.set($toasts.get().filter((item) => item.id !== id));
}
