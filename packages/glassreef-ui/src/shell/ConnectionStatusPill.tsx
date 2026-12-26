import { useStore } from '@nanostores/react';
import { AlertTriangle, Loader2, RefreshCw, Sparkles, WifiOff } from 'lucide-react';
import { useState } from 'react';

import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $activeServer,
  $connectionState,
  reconnectActiveServer,
} from '@glassreef/core/store';

export interface ConnectionStatusPillProps {
  onReauthenticate?: () => void;
  className?: string;
}

/**
 * Drop-in Layer-2 connection health pill for vertical Command Center headers:
 * - `Demo` (when `activeServer.isDemo === true`)
 * - `Live` (green dot when WebSocket & REST are healthy)
 * - `Syncing…` (spinner during initial connect or reconnect)
 * - `Offline · Reconnect` (1-click `reconnectActiveServer()`)
 * - `Session Expired · Sign In` (1-click opens re-auth modal or scrolls to `<SessionExpiredBanner />`)
 */
export function ConnectionStatusPill({
  onReauthenticate,
  className,
}: ConnectionStatusPillProps) {
  const activeServer = useStore($activeServer);
  const connectionState = useStore($connectionState);
  const [reconnecting, setReconnecting] = useState(false);

  if (!activeServer) {
    return null;
  }

  if (activeServer.isDemo) {
    return (
      <span
        data-testid="connection-status-pill"
        className={cn(
          'inline-flex min-h-8 items-center gap-1.5 rounded-full border border-[var(--brand-violet-500)]/35 bg-[var(--glassreef-accent-soft,rgba(124,58,237,0.14))] px-2.5 py-0.5 text-xs font-medium text-[var(--glassreef-accent-text,var(--brand-violet-200))]',
          className,
        )}
      >
        <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Demo</span>
      </span>
    );
  }

  if (connectionState === 'session_expired') {
    return (
      <button
        type="button"
        data-testid="connection-status-pill"
        onClick={() => {
          if (onReauthenticate) {
            onReauthenticate();
          } else if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('glassreef:open-reauth-modal'));
          }
        }}
        className={cn(
          'inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--status-red-500)]/45 bg-[var(--status-red-500)]/15 px-2.5 py-0.5 text-xs font-semibold text-[var(--status-red-500)] transition-colors hover:bg-[var(--status-red-500)]/25',
          className,
        )}
      >
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Session Expired · Sign In</span>
      </button>
    );
  }

  if (connectionState === 'connecting' || connectionState === 'reconnecting' || reconnecting) {
    return (
      <span
        data-testid="connection-status-pill"
        className={cn(
          'inline-flex min-h-8 items-center gap-1.5 rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] px-2.5 py-0.5 text-xs font-medium text-[var(--muse-text-secondary)]',
          className,
        )}
      >
        <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--brand-violet-500)]" aria-hidden="true" />
        <span>Syncing…</span>
      </span>
    );
  }

  if (connectionState === 'offline') {
    return (
      <button
        type="button"
        data-testid="connection-status-pill"
        onClick={() => {
          setReconnecting(true);
          void reconnectActiveServer().finally(() => setReconnecting(false));
        }}
        className={cn(
          'inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--status-amber-500)]/45 bg-[var(--status-amber-500)]/15 px-2.5 py-0.5 text-xs font-medium text-[var(--status-amber-500)] transition-colors hover:bg-[var(--status-amber-500)]/25',
          className,
        )}
      >
        <WifiOff className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Offline · Reconnect</span>
        <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
      </button>
    );
  }

  return (
    <span
      data-testid="connection-status-pill"
      className={cn(
        'inline-flex min-h-8 items-center gap-1.5 rounded-full border border-[var(--status-green-500)]/35 bg-[var(--status-green-500)]/12 px-2.5 py-0.5 text-xs font-medium text-[var(--status-green-500)]',
        className,
      )}
    >
      <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-green-500)]" />
      <span>Live</span>
    </span>
  );
}
