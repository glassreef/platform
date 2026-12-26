import { Check } from 'lucide-react';
import { DropdownMenu as RadixDropdownMenu } from 'radix-ui';
import type { ComponentPropsWithoutRef } from 'react';

import { cn } from '@glassreef/core/lib/utils/cn';

export const DropdownMenu = RadixDropdownMenu.Root;
export const DropdownMenuTrigger = RadixDropdownMenu.Trigger;
export const DropdownMenuGroup = RadixDropdownMenu.Group;
export const DropdownMenuPortal = RadixDropdownMenu.Portal;
export const DropdownMenuSub = RadixDropdownMenu.Sub;
export const DropdownMenuRadioGroup = RadixDropdownMenu.RadioGroup;

export interface DropdownMenuContentProps
  extends ComponentPropsWithoutRef<typeof RadixDropdownMenu.Content> {}

export function DropdownMenuContent({
  className,
  sideOffset = 6,
  ...props
}: DropdownMenuContentProps) {
  return (
    <RadixDropdownMenu.Portal>
      <RadixDropdownMenu.Content
        sideOffset={sideOffset}
        className={cn(
          'z-50 min-w-48 overflow-hidden rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)]',
          'bg-[var(--muse-surface)] p-1.5 text-[var(--muse-text-primary)] shadow-xl',
          className,
        )}
        {...props}
      />
    </RadixDropdownMenu.Portal>
  );
}

export interface DropdownMenuItemProps
  extends ComponentPropsWithoutRef<typeof RadixDropdownMenu.Item> {
  destructive?: boolean;
}

export function DropdownMenuItem({
  className,
  destructive = false,
  ...props
}: DropdownMenuItemProps) {
  return (
    <RadixDropdownMenu.Item
      className={cn(
        'relative flex min-h-11 select-none items-center gap-2.5 rounded-[var(--muse-radius-md)] px-3 text-sm outline-none transition-colors cursor-pointer',
        'data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
        destructive
          ? 'text-[var(--status-red-500)] data-[highlighted]:bg-[var(--status-red-500)]/15'
          : 'text-[var(--muse-text-primary)] data-[highlighted]:bg-[var(--muse-card)]',
        className,
      )}
      {...props}
    />
  );
}

export interface DropdownMenuCheckboxItemProps
  extends ComponentPropsWithoutRef<typeof RadixDropdownMenu.CheckboxItem> {}

export function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  ...props
}: DropdownMenuCheckboxItemProps) {
  return (
    <RadixDropdownMenu.CheckboxItem
      checked={checked}
      className={cn(
        'relative flex min-h-11 select-none items-center gap-2.5 rounded-[var(--muse-radius-md)] pl-9 pr-3 text-sm outline-none transition-colors cursor-pointer',
        'text-[var(--muse-text-primary)] data-[highlighted]:bg-[var(--muse-card)] data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
        className,
      )}
      {...props}
    >
      <span className="absolute left-3 flex h-4 w-4 items-center justify-center">
        <RadixDropdownMenu.ItemIndicator>
          <Check className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
        </RadixDropdownMenu.ItemIndicator>
      </span>
      {children}
    </RadixDropdownMenu.CheckboxItem>
  );
}

export interface DropdownMenuLabelProps
  extends ComponentPropsWithoutRef<typeof RadixDropdownMenu.Label> {}

export function DropdownMenuLabel({ className, ...props }: DropdownMenuLabelProps) {
  return (
    <RadixDropdownMenu.Label
      className={cn(
        'px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]',
        className,
      )}
      {...props}
    />
  );
}

export interface DropdownMenuSeparatorProps
  extends ComponentPropsWithoutRef<typeof RadixDropdownMenu.Separator> {}

export function DropdownMenuSeparator({ className, ...props }: DropdownMenuSeparatorProps) {
  return (
    <RadixDropdownMenu.Separator
      className={cn('-mx-1 my-1 h-px bg-[var(--muse-border)]', className)}
      {...props}
    />
  );
}
