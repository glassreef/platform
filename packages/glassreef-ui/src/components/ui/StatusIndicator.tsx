import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Clock,
  PauseCircle,
  XOctagon,
  type LucideIcon,
} from 'lucide-react';

import { cn } from '@glassreef/core/lib/utils/cn';

export type StatusKind =
  | 'connected'
  | 'connecting'
  | 'failed'
  | 'active'
  | 'paused'
  | 'warning'
  | 'neutral';

interface StatusVisual {
  colorClass: string;
  Icon: LucideIcon;
  defaultLabel: string;
}

const STATUS_VISUALS: Record<StatusKind, StatusVisual> = {
  connected: {
    colorClass: 'text-[var(--status-green-500)]',
    Icon: CheckCircle2,
    defaultLabel: 'Connected',
  },
  active: {
    colorClass: 'text-[var(--status-green-500)]',
    Icon: CheckCircle2,
    defaultLabel: 'Active',
  },
  connecting: {
    colorClass: 'text-[var(--status-amber-500)]',
    Icon: Clock,
    defaultLabel: 'Connecting',
  },
  warning: {
    colorClass: 'text-[var(--status-amber-500)]',
    Icon: AlertTriangle,
    defaultLabel: 'Warning',
  },
  failed: {
    colorClass: 'text-[var(--status-red-500)]',
    Icon: XOctagon,
    defaultLabel: 'Disconnected',
  },
  paused: {
    colorClass: 'text-[var(--muse-text-secondary)]',
    Icon: PauseCircle,
    defaultLabel: 'Paused',
  },
  neutral: {
    colorClass: 'text-[var(--muse-text-secondary)]',
    Icon: Circle,
    defaultLabel: 'Idle',
  },
};

export interface StatusIndicatorProps {
  kind: StatusKind;
  label?: string;
  showLabel?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

export function StatusIndicator({
  kind,
  label,
  showLabel = false,
  size = 'sm',
  className,
}: StatusIndicatorProps) {
  const { colorClass, Icon, defaultLabel } = STATUS_VISUALS[kind];
  const resolvedLabel = label ?? defaultLabel;

  return (
    <span
      role="status"
      aria-label={showLabel ? undefined : resolvedLabel}
      className={cn('inline-flex items-center gap-1.5', colorClass, className)}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4',
          kind === 'connecting' && 'animate-pulse',
        )}
      />
      {showLabel ? (
        <span className="text-xs font-medium text-[var(--muse-text-primary)]">{resolvedLabel}</span>
      ) : null}
    </span>
  );
}
