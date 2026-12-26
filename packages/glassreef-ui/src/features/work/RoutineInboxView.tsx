import { useEffect } from 'react';
import { useStore } from '@nanostores/react';
import { Clock, Inbox } from 'lucide-react';

import { CompanionArtwork } from '@glassreef/ui/components/ui';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $activeServer,
  $companions,
  $inboxItems,
  loadWorkData,
  markInboxRead,
  openConversation,
} from '@glassreef/core/store';

export interface RoutineInboxViewProps {
  onOpenSession?: (profileName: string, sessionKey: string) => void;
}

function formatRelativeTime(timestampMs: number): string {
  const diffMin = Math.max(0, Math.round((Date.now() - timestampMs) / 60_000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return new Date(timestampMs).toLocaleDateString();
}

export function RoutineInboxView({ onOpenSession }: RoutineInboxViewProps) {
  const activeServer = useStore($activeServer);
  const items = useStore($inboxItems);
  const companions = useStore($companions);

  useEffect(() => {
    if (activeServer && !activeServer.isDemo) {
      void loadWorkData();
    }
  }, [activeServer]);

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-[var(--muse-radius-xl)] border border-dashed border-[var(--muse-border)] px-6 py-16 text-center">
        <Inbox className="h-10 w-10 text-[var(--muse-text-muted)]" aria-hidden="true" />
        <h3 className="mt-3 text-base font-semibold text-[var(--muse-text-primary)]">
          Routine Inbox is Clear
        </h3>
        <p className="mt-1 max-w-sm text-sm text-[var(--muse-text-secondary)]">
          Scheduled briefings and automated deliveries will appear here when your agents finish a
          run.
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {items.map((item) => {
        const companion = companions.find((c) => c.profileName === item.profileName);
        return (
          <button
            key={`${item.profileName}:${item.itemId}`}
            type="button"
            onClick={() => {
              void markInboxRead(item.itemId, item.profileName);
              void openConversation(item.profileName, item.sessionId);
              onOpenSession?.(item.profileName, item.sessionId);
            }}
            className={cn(
              'flex min-h-[124px] flex-col justify-between rounded-[var(--muse-radius-card)] border p-4 text-left transition-colors cursor-pointer',
              item.unread
                ? 'border-[var(--brand-violet-500)]/55 bg-[var(--muse-card)] hover:bg-[var(--muse-pill-solid)]'
                : 'border-[var(--muse-border)] bg-[var(--muse-card)]/80 hover:bg-[var(--muse-card)]',
            )}
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <CompanionArtwork
                    name={companion?.displayName ?? item.profileName}
                    seed={item.profileName}
                    src={companion?.avatarDataUrl}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[var(--muse-text-primary)]">
                      {item.jobName}
                    </div>
                    <div className="text-xs text-[var(--muse-text-muted)]">
                      {companion?.displayName ?? item.profileName}
                    </div>
                  </div>
                </div>
                {item.unread ? (
                  <span
                    aria-label="Unread delivery"
                    className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--brand-violet-500)]"
                  />
                ) : null}
              </div>

              <p className="line-clamp-3 text-xs leading-relaxed text-[var(--muse-text-secondary)]">
                {item.preview}
              </p>
            </div>

            <div className="mt-3 flex items-center justify-between text-[11px] text-[var(--muse-text-muted)]">
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock className="h-3 w-3" aria-hidden="true" />
                {formatRelativeTime(item.deliveredAt)}
              </span>
              {item.running ? (
                <span className="font-semibold text-[var(--accent-amber-500)]">Running…</span>
              ) : null}
            </div>
          </button>
        );
      })}
    </div>
  );
}
