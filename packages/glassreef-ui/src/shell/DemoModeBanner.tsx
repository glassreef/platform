import { useStore } from '@nanostores/react';
import { Plug, Sparkles } from 'lucide-react';

import { listVisibleDemoPresets } from '@glassreef/core/lib/demo/demo-catalog';
import { $activeServer } from '@glassreef/core/store';
import { Button } from '@glassreef/ui/components/ui';

export interface DemoModeBannerProps {
  onSwitchDemo?: () => void;
  onConnectServer: () => void;
  showSwitchDemo?: boolean;
}

export function DemoModeBanner({
  onSwitchDemo,
  onConnectServer,
  showSwitchDemo,
}: DemoModeBannerProps) {
  const activeServer = useStore($activeServer);

  if (!activeServer?.isDemo) {
    return null;
  }

  const canSwitchDemo =
    Boolean(onSwitchDemo) && (showSwitchDemo ?? listVisibleDemoPresets().length > 1);

  return (
    <div
      role="region"
      aria-label="Demo mode banner"
      className="flex items-center justify-between gap-2 border-b border-[var(--brand-violet-600)]/30 bg-[var(--brand-violet-900)]/25 px-3 py-1 text-xs text-[var(--muse-text-primary)] sm:text-sm"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--brand-violet-500)] sm:h-4 sm:w-4" aria-hidden="true" />
        <span className="truncate font-medium">Demo · {activeServer.name}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {canSwitchDemo && onSwitchDemo ? (
          <Button
            variant="pill"
            size="sm"
            onClick={onSwitchDemo}
            className="h-9 min-h-11 px-2.5 text-xs sm:px-3"
          >
            Switch Demo
          </Button>
        ) : null}
        <Button
          variant="primary"
          size="sm"
          onClick={onConnectServer}
          className="h-9 min-h-11 px-2.5 text-xs sm:px-3"
        >
          <Plug className="h-3.5 w-3.5" aria-hidden="true" />
          Connect
        </Button>
      </div>
    </div>
  );
}
