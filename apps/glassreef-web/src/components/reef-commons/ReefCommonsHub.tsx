import { useStore } from '@nanostores/react';
import {
  CheckCircle2,
  Globe,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import type {
  DmzActivityItemDto,
  DmzApprovalsResponse,
  DmzChannelSummaryDto,
  DmzContactDto,
  DmzIdentityDto,
} from '@glassreef/core/store';
import {
  $dmzUpdatedTick,
  fetchDmzActivity,
  fetchDmzApprovals,
  fetchDmzContacts,
  fetchDmzIdentities,
  syncDmzChannelAction,
} from '@glassreef/core/store';
import { cn } from '@glassreef/core/lib/utils/cn';

import { CommonsOperatorOpsSection } from '../CommonsOperatorOpsSection';
import { CommonsActivityTab } from './CommonsActivityTab';
import {
  CommonsApprovalsTab,
  type ApprovalKindFilter,
} from './CommonsApprovalsTab';
import { CommonsComposeDrawer } from './CommonsComposeDrawer';
import { CommonsContactsTab } from './CommonsContactsTab';
import { CommonsIdentitiesTab } from './CommonsIdentitiesTab';

type HubTab = 'approvals' | 'activity' | 'contacts' | 'identities' | 'ops';

export interface ReefCommonsHubProps {
  readonly channels: readonly DmzChannelSummaryDto[];
  readonly onNotice: (msg: string) => void;
  readonly onError: (msg: string | null) => void;
  readonly onMutated?: () => Promise<void> | void;
}

export function ReefCommonsHub({
  channels,
  onNotice,
  onError,
  onMutated,
}: ReefCommonsHubProps) {
  const dmzUpdatedTick = useStore($dmzUpdatedTick);
  const [tab, setTab] = useState<HubTab>('approvals');
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [profileFilter, setProfileFilter] = useState<string>('all');
  const [kindFilter, setKindFilter] = useState<ApprovalKindFilter>('all');
  const [composerOpen, setComposerOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [approvals, setApprovals] = useState<DmzApprovalsResponse | null>(null);
  const [activity, setActivity] = useState<readonly DmzActivityItemDto[]>([]);
  const [contacts, setContacts] = useState<readonly DmzContactDto[]>([]);
  const [identities, setIdentities] = useState<readonly DmzIdentityDto[]>([]);

  const loadHub = useCallback(async () => {
    try {
      const [appRes, actRes, conRes, idRes] = await Promise.all([
        fetchDmzApprovals({
          channel_id: channelFilter,
          profile: profileFilter,
        }).catch(() => null),
        fetchDmzActivity({
          channel_id: channelFilter,
          profile: profileFilter,
          limit: 80,
        }).catch(() => [] as readonly DmzActivityItemDto[]),
        fetchDmzContacts({ channel_id: channelFilter }).catch(
          () => [] as readonly DmzContactDto[],
        ),
        fetchDmzIdentities().catch(() => [] as readonly DmzIdentityDto[]),
      ]);
      setApprovals(appRes);
      setActivity(actRes);
      setContacts(conRes);
      setIdentities(idRes);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load Reef Commons hub.');
    } finally {
      setLoading(false);
    }
  }, [channelFilter, onError, profileFilter]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      await loadHub();
    });
    return () => {
      active = false;
    };
  }, [loadHub, dmzUpdatedTick]);

  const handleMutated = async () => {
    await loadHub();
    await onMutated?.();
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    onError(null);
    try {
      await handleMutated();
    } finally {
      setRefreshing(false);
    }
  };

  const handleBackfillSync = async () => {
    setSyncing(true);
    onError(null);
    try {
      const configured = channels.filter(
        (c) => c.configured && (channelFilter === 'all' || c.channel_id === channelFilter),
      );
      if (configured.length === 0) {
        onNotice('No configured DMZ channels to backfill.');
      } else {
        const results = await Promise.all(
          configured.map((c) => syncDmzChannelAction(c.channel_id)),
        );
        const total = results.reduce((sum, r) => sum + (r.fetched || 0), 0);
        onNotice(`Backfill sync checked ${configured.length} channel(s) (${total} new message(s)).`);
      }
      await handleMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to backfill DMZ channels.');
    } finally {
      setSyncing(false);
    }
  };

  const pendingTotal = approvals?.counts.total_pending ?? 0;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {/* Top Control Strip: Agent Scope + Channel Filter + Compose Button */}
      <div className="reef-glass-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by Reef agent"
            value={profileFilter}
            onChange={(e) => setProfileFilter(e.target.value)}
            className="rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)]/80 px-3 py-1.5 text-xs font-semibold text-[var(--muse-text-primary)]"
          >
            <option value="all">All Reef Agents</option>
            {identities.map((id) => (
              <option key={id.profile} value={id.profile}>
                {id.display_name} ({id.profile})
              </option>
            ))}
          </select>

          <div
            role="group"
            aria-label="Filter by DMZ channel"
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)]/55 p-0.5"
          >
            <button
              type="button"
              onClick={() => setChannelFilter('all')}
              className={cn(
                'cursor-pointer rounded-lg px-2.5 py-1 text-xs font-semibold transition-all',
                channelFilter === 'all'
                  ? 'bg-[var(--glassreef-accent-soft)] text-[var(--glassreef-accent-text)]'
                  : 'text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
              )}
            >
              All Channels
            </button>
            {channels.map((ch) => (
              <button
                key={ch.channel_id}
                type="button"
                onClick={() => setChannelFilter(ch.channel_id)}
                className={cn(
                  'inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all',
                  channelFilter === ch.channel_id
                    ? 'bg-[var(--glassreef-accent-soft)] text-[var(--glassreef-accent-text)]'
                    : 'text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
                )}
              >
                <span>{ch.capabilities.display_name}</span>
                {ch.pending_count > 0 ? (
                  <span className="rounded-full bg-[var(--muse-pill)] px-1.5 py-0.2 font-mono text-[10px]">
                    {ch.pending_count}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>

        <Button
          size="sm"
          variant="primary"
          onClick={() => setComposerOpen((prev) => !prev)}
        >
          <MessageSquarePlus className="mr-1.5 h-4 w-4" />
          New Message
        </Button>
      </div>

      {/* Collapsible Outbound Compose Drawer */}
      {composerOpen ? (
        <CommonsComposeDrawer
          channels={channels}
          contacts={contacts}
          identities={identities}
          defaultProfile={profileFilter}
          onClose={() => setComposerOpen(false)}
          onNotice={onNotice}
          onError={onError}
          onSubmitted={async (goToApprovals) => {
            if (goToApprovals) setTab('approvals');
            else setTab('activity');
            await handleMutated();
          }}
        />
      ) : null}

      {/* 5-Tab Reef Commons Hub Navigation */}
      <div
        role="tablist"
        aria-label="Reef Commons management sections"
        className="flex flex-wrap items-center gap-2 border-b border-[var(--glassreef-glass-border)] pb-3"
      >
        <HubTabButton
          active={tab === 'approvals'}
          icon={<CheckCircle2 className="h-4 w-4" />}
          label="Approvals"
          badge={pendingTotal > 0 ? pendingTotal : undefined}
          coralBadge={pendingTotal > 0}
          onClick={() => setTab('approvals')}
        />
        <HubTabButton
          active={tab === 'activity'}
          icon={<MessageSquare className="h-4 w-4" />}
          label="Activity"
          onClick={() => setTab('activity')}
        />
        <HubTabButton
          active={tab === 'contacts'}
          icon={<Users className="h-4 w-4" />}
          label="Contacts"
          badge={contacts.length > 0 ? contacts.length : undefined}
          onClick={() => setTab('contacts')}
        />
        <HubTabButton
          active={tab === 'identities'}
          icon={<Globe className="h-4 w-4" />}
          label="Identities"
          onClick={() => setTab('identities')}
        />
        <HubTabButton
          active={tab === 'ops'}
          icon={<ShieldCheck className="h-4 w-4" />}
          label="Operator Ops"
          onClick={() => setTab('ops')}
        />
      </div>

      {/* Active Tab Surface */}
      {loading ? (
        <div className="flex h-36 items-center justify-center gap-2 text-xs text-[var(--muse-text-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading Reef Commons workspace…
        </div>
      ) : (
        <>
          {tab === 'approvals' ? (
            <CommonsApprovalsTab
              approvals={approvals}
              kindFilter={kindFilter}
              pendingMatrixInvites={
                channels.find((c) => c.channel_id === 'matrix')?.pending_invites ?? []
              }
              refreshing={refreshing}
              syncing={syncing}
              onKindFilterChange={setKindFilter}
              onRefresh={handleRefresh}
              onBackfillSync={handleBackfillSync}
              onSelectProfile={(prof) => setProfileFilter(prof)}
              onNotice={onNotice}
              onError={onError}
              onMutated={handleMutated}
            />
          ) : null}

          {tab === 'activity' ? (
            <CommonsActivityTab
              items={activity}
              contacts={contacts}
              refreshing={refreshing}
              onRefresh={handleRefresh}
            />
          ) : null}

          {tab === 'contacts' ? (
            <CommonsContactsTab
              contacts={contacts}
              identities={identities}
              onNotice={onNotice}
              onError={onError}
              onMutated={handleMutated}
            />
          ) : null}

          {tab === 'identities' ? (
            <CommonsIdentitiesTab
              identities={identities}
              onNotice={onNotice}
              onError={onError}
              onMutated={handleMutated}
            />
          ) : null}

          {tab === 'ops' ? (
            <CommonsOperatorOpsSection onNotice={onNotice} onError={onError} />
          ) : null}
        </>
      )}
    </div>
  );
}

function HubTabButton({
  active,
  icon,
  label,
  badge,
  coralBadge = false,
  onClick,
}: {
  readonly active: boolean;
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly badge?: number;
  readonly coralBadge?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        'inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all',
        active
          ? 'border-[var(--glassreef-glass-border-strong)] bg-gradient-to-r from-[var(--brand-violet-600)] to-[var(--reef-cyan,#0284c7)] text-[var(--glassreef-accent-fg,#031318)] shadow-sm'
          : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/70 text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
      )}
    >
      {icon}
      <span>{label}</span>
      {badge !== undefined ? (
        <span
          className={cn(
            'rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold',
            active
              ? 'bg-black/20 text-current'
              : coralBadge
                ? 'reef-coral-pill'
                : 'bg-[var(--muse-pill)] text-[var(--muse-text-secondary)]',
          )}
        >
          {badge}
        </span>
      ) : null}
    </button>
  );
}
