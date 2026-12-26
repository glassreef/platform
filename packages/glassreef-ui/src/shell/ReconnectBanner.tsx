import { useStore } from '@nanostores/react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useState } from 'react';

import { $needsReauthConnectors, startConnectorOAuth } from '@glassreef/core/store';
import { Button, showToast } from '@glassreef/ui/components/ui';

export interface ReconnectBannerProps {
  className?: string;
}

/**
 * Actionable banner displayed whenever one or more OAuth connectors enter
 * `needs_reauth` (revoked consent or refresh token expiry).
 */
export function ReconnectBanner({ className }: ReconnectBannerProps) {
  const expired = useStore($needsReauthConnectors);
  const [busyProvider, setBusyProvider] = useState<string | null>(null);

  if (expired.length === 0) return null;

  const first = expired[0]!;
  const extraCount = expired.length - 1;

  const handleReconnect = async () => {
    setBusyProvider(first.provider);
    try {
      const returnUrl = typeof window !== 'undefined' ? window.location.href : '/';
      const authorizeUrl = await startConnectorOAuth(first.provider, { returnUrl });
      window.open(authorizeUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : 'Unable to start reconnect flow',
        variant: 'danger',
      });
    } finally {
      setBusyProvider(null);
    }
  };

  return (
    <div
      role="alert"
      className={`flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200 ${className ?? ''}`}
    >
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
        <span>
          <strong>{first.displayName}</strong>
          {extraCount > 0 ? ` (+${extraCount} more)` : ''} needs reconnection so agents can keep
          accessing your account.
        </span>
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={busyProvider === first.provider}
        onClick={() => void handleReconnect()}
      >
        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
        {busyProvider === first.provider ? 'Opening…' : `Reconnect ${first.displayName}`}
      </Button>
    </div>
  );
}
