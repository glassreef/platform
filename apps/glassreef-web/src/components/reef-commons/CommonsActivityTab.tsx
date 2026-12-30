import { MessageSquare, RefreshCw } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import type { DmzActivityItemDto, DmzContactDto } from '@glassreef/core/store';
import { cn } from '@glassreef/core/lib/utils/cn';

import { ChannelBadge, PrivacyBadge } from './CommonsBadges';

export interface CommonsActivityTabProps {
  readonly items: readonly DmzActivityItemDto[];
  readonly contacts: readonly DmzContactDto[];
  readonly refreshing: boolean;
  readonly onRefresh: () => Promise<void>;
}

export function CommonsActivityTab({
  items,
  contacts,
  refreshing,
  onRefresh,
}: CommonsActivityTabProps) {
  const [contactFilter, setContactFilter] = useState<string>('all');

  const visible =
    contactFilter === 'all'
      ? items
      : items.filter((item) => item.contact_id === contactFilter);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-[var(--muse-text-primary)]">
            Recent Reef Commons Activity
          </h3>
          <p className="text-[11px] text-[var(--muse-text-muted)]">
            Chronological log of all inbound and outbound exchanges across Fediverse and Matrix.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter activity by contact"
            value={contactFilter}
            onChange={(e) => setContactFilter(e.target.value)}
            className="rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/80 px-3 py-1.5 text-xs font-medium text-[var(--muse-text-primary)]"
          >
            <option value="all">All Contacts</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.display_name}
              </option>
            ))}
          </select>

          <Button size="sm" variant="secondary" disabled={refreshing} onClick={() => void onRefresh()}>
            <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', refreshing && 'animate-spin')} />
            Refresh
          </Button>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="reef-glass-card p-8 text-center">
          <div className="mx-auto mb-2.5 flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)]/60 text-[var(--muse-text-muted)]">
            <MessageSquare className="h-5 w-5" />
          </div>
          <h4 className="text-sm font-semibold text-[var(--muse-text-primary)]">
            No DMZ activity yet
          </h4>
          <p className="mx-auto mt-1 max-w-md text-xs text-[var(--muse-text-muted)]">
            Incoming mentions, Matrix room messages, and approved outbound replies will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {visible.map((item) => {
            const isInbound = item.direction === 'inbound';
            return (
              <article
                key={item.id}
                className={cn(
                  'reef-glass-card space-y-2 border-l-[3px] p-4 text-xs',
                  isInbound
                    ? 'border-l-[var(--reef-cyan,#38bdf8)]'
                    : 'border-l-[var(--brand-violet-500)]',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'rounded-full px-2.5 py-0.5 text-[10px] font-semibold',
                        isInbound
                          ? 'bg-sky-500/15 text-sky-400'
                          : item.status === 'draft_pending_approval'
                            ? 'bg-amber-500/15 text-amber-400'
                            : 'bg-[var(--status-green-500)]/15 text-[var(--status-green-500)]',
                      )}
                    >
                      {isInbound
                        ? `From ${item.actor_name} → ${item.profile}`
                        : `${item.profile} → ${item.actor_name}`}
                    </span>
                    {item.actor_handle ? (
                      <span className="font-mono text-[11px] text-[var(--muse-text-muted)]">
                        {item.actor_handle}
                      </span>
                    ) : null}
                    <ChannelBadge channel={item.channel} />
                    <PrivacyBadge visibility={item.visibility} channel={item.channel} />
                  </div>
                  <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                    {item.created_at.slice(0, 19).replace('T', ' ')}Z
                  </span>
                </div>
                <p className="whitespace-pre-wrap leading-relaxed text-[var(--muse-text-primary)]">
                  {item.text}
                </p>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
