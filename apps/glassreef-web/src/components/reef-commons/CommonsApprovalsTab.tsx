import {
  CheckCircle2,
  DoorOpen,
  Loader2,
  Lock,
  RefreshCw,
  Sparkles,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import type {
  DmzApprovalsResponse,
  DmzDraftDto,
  MatrixPendingInviteDto,
} from '@glassreef/core/store';
import {
  approveDmzDraftAction,
  generateDmzDraftAction,
  joinMatrixRoomAction,
  muteDmzDraftSenderAction,
  rejectDmzDraftAction,
} from '@glassreef/core/store';
import { cn } from '@glassreef/core/lib/utils/cn';

import {
  ApprovalStatusBadge,
  ChannelBadge,
  PrivacyBadge,
} from './CommonsBadges';

export type ApprovalKindFilter = 'all' | 'reply' | 'outbound';

export interface CommonsApprovalsTabProps {
  readonly approvals: DmzApprovalsResponse | null;
  readonly pendingMatrixInvites?: readonly MatrixPendingInviteDto[];
  readonly kindFilter: ApprovalKindFilter;
  readonly refreshing?: boolean;
  readonly syncing: boolean;
  readonly onKindFilterChange: (kind: ApprovalKindFilter) => void;
  readonly onRefresh?: () => Promise<void>;
  readonly onBackfillSync: () => Promise<void>;
  readonly onSelectProfile?: (profile: string) => void;
  readonly onNotice: (msg: string) => void;
  readonly onError: (msg: string | null) => void;
  readonly onMutated: () => Promise<void>;
}

function senderLabel(draft: DmzDraftDto): string {
  return (
    draft.sender_id ||
    draft.sender_mxid ||
    (draft.sender_acct ? `@${draft.sender_acct.replace(/^@/, '')}` : 'external')
  );
}

function inboundBody(draft: DmzDraftDto): string {
  return draft.inbound_text ?? draft.incoming_text ?? '';
}

export function CommonsApprovalsTab({
  approvals,
  pendingMatrixInvites = [],
  kindFilter,
  refreshing = false,
  syncing,
  onKindFilterChange,
  onRefresh,
  onBackfillSync,
  onSelectProfile,
  onNotice,
  onError,
  onMutated,
}: CommonsApprovalsTabProps) {
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [joiningRoomKey, setJoiningRoomKey] = useState<string | null>(null);

  const handleJoinInvite = async (invite: MatrixPendingInviteDto) => {
    const key = `${invite.room_id}:${invite.profile}`;
    setJoiningRoomKey(key);
    onError(null);
    try {
      await joinMatrixRoomAction({ room_id: invite.room_id, profile: invite.profile });
      onNotice(`Joined Matrix room ${invite.room_name || invite.room_id} as @${invite.profile}.`);
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to join Matrix room.');
    } finally {
      setJoiningRoomKey(null);
    }
  };

  const pending = approvals?.pending ?? [];
  const recent = approvals?.recent ?? [];
  const counts = approvals?.counts ?? {
    total_pending: pending.length,
    replies_pending: pending.filter((p) => p.proposal_kind !== 'outbound').length,
    outbound_pending: pending.filter((p) => p.proposal_kind === 'outbound').length,
  };

  const visiblePending =
    kindFilter === 'all'
      ? pending
      : pending.filter((d) => (d.proposal_kind ?? 'reply') === kindFilter);
  const visibleRecent =
    kindFilter === 'all'
      ? recent
      : recent.filter((d) => (d.proposal_kind ?? 'reply') === kindFilter);

  const handleGenerate = async (draft: DmzDraftDto) => {
    setGeneratingId(draft.id);
    setBusyId(draft.id);
    onError(null);
    try {
      const res = await generateDmzDraftAction(draft.channel, draft.id);
      setDraftEdits((prev) => ({ ...prev, [draft.id]: res.draft.draft_text }));
      onNotice(`Generated zero-tool agent draft for ${senderLabel(draft)}.`);
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to generate agent draft.');
    } finally {
      setGeneratingId(null);
      setBusyId(null);
    }
  };

  const handleApprove = async (draft: DmzDraftDto, editedText: string, isEdited: boolean) => {
    setBusyId(draft.id);
    onError(null);
    try {
      await approveDmzDraftAction(draft.channel, draft.id, { text: editedText.trim() });
      onNotice(
        isEdited
          ? `Saved edits and published reply to ${senderLabel(draft)}.`
          : `Approved and published reply to ${senderLabel(draft)}.`,
      );
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to approve and publish draft.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (draft: DmzDraftDto) => {
    setBusyId(draft.id);
    onError(null);
    try {
      await rejectDmzDraftAction(draft.channel, draft.id);
      onNotice(`Rejected draft for ${senderLabel(draft)}.`);
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to reject draft.');
    } finally {
      setBusyId(null);
    }
  };

  const handleMuteSender = async (draft: DmzDraftDto) => {
    setBusyId(draft.id);
    onError(null);
    try {
      await muteDmzDraftSenderAction(draft.channel, draft.id);
      onNotice(`Muted ${senderLabel(draft)} and rejected pending draft.`);
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to mute sender.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Pending Matrix Room Invites (Human-Admin Approval Required) */}
      {pendingMatrixInvites.length > 0 ? (
        <section
          aria-label="Pending Matrix room invites"
          data-testid="matrix-pending-invites-banner"
          className="reef-glass-card space-y-2.5 border-l-[3px] border-l-[var(--status-green-500)] p-4 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--muse-text-primary)]">
              Pending Matrix Room Invites ({pendingMatrixInvites.length})
            </span>
            <span className="text-[11px] text-[var(--muse-text-muted)]">
              Human approval required before agents join external rooms
            </span>
          </div>
          <div className="space-y-2">
            {pendingMatrixInvites.map((inv) => {
              const key = `${inv.room_id}:${inv.profile}`;
              const isJoining = joiningRoomKey === key;
              return (
                <div
                  key={key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)]/60 px-3 py-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--glassreef-accent-text)]">
                      @{inv.profile}
                    </span>
                    <span className="font-semibold text-[var(--muse-text-primary)]">
                      {inv.room_name || inv.room_id}
                    </span>
                    {inv.room_name ? (
                      <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                        {inv.room_id}
                      </span>
                    ) : null}
                    {inv.inviter ? (
                      <span className="text-[11px] text-[var(--muse-text-secondary)]">
                        invited by <span className="font-mono">{inv.inviter}</span>
                      </span>
                    ) : null}
                    {inv.is_encrypted ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--status-green-500)]/35 bg-[var(--status-green-500)]/14 px-2 py-0.5 text-[10px] font-semibold text-[var(--status-green-500)]">
                        <Lock className="h-2.5 w-2.5" />
                        E2EE
                      </span>
                    ) : null}
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isJoining}
                    onClick={() => void handleJoinInvite(inv)}
                  >
                    {isJoining ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <DoorOpen className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    {isJoining ? 'Joining…' : 'Join Room'}
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Filter Pills + Sync */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Filter approvals" className="inline-flex items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All', count: counts.total_pending },
              { id: 'reply', label: 'Replies', count: counts.replies_pending },
              { id: 'outbound', label: 'Outbound Drafts', count: counts.outbound_pending },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={kindFilter === opt.id}
              onClick={() => onKindFilterChange(opt.id)}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-all',
                kindFilter === opt.id
                  ? 'border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] text-[var(--glassreef-accent-text)]'
                  : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/60 text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
              )}
            >
              <span>{opt.label}</span>
              {opt.count > 0 ? (
                <span className="font-mono text-[10px] opacity-85">({opt.count})</span>
              ) : null}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onRefresh ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={refreshing || syncing}
              onClick={() => void onRefresh()}
            >
              <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', refreshing && 'animate-spin')} />
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            disabled={syncing || refreshing}
            title="Manual catch-up sync for Matrix rooms or missed AegisPub webhooks"
            onClick={() => void onBackfillSync()}
          >
            <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', syncing && 'animate-spin')} />
            {syncing ? 'Backfilling…' : 'Backfill Sync'}
          </Button>
        </div>
      </div>

      {/* Pending Approvals */}
      {visiblePending.length === 0 ? (
        <div className="reef-glass-card p-8 text-center">
          <div className="mx-auto mb-2.5 flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] text-[var(--brand-violet-500)]">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <h3 className="text-sm font-bold text-[var(--muse-text-primary)]">
            No approvals waiting
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-[var(--muse-text-muted)]">
            Inbound Fediverse &amp; Matrix mentions and agent-drafted outbound messages will appear here for human sign-off before anything is posted.
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {visiblePending.map((draft) => {
            const currentText = draftEdits[draft.id] ?? draft.draft_text;
            const isEdited =
              currentText.trim() !== (draft.draft_text || '').trim() && Boolean(currentText.trim());
            const isBusy = busyId === draft.id;
            const isOutbound = draft.proposal_kind === 'outbound';
            return (
              <article
                key={draft.id}
                data-testid={`dmz-approval-card-${draft.id}`}
                className="reef-glass-card space-y-3.5 border-l-[3px] border-l-[var(--reef-coral,#fb7185)] p-4 text-xs"
              >
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectProfile?.(draft.target_profile)}
                      className="cursor-pointer rounded-full border border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--glassreef-accent-text)]"
                    >
                      {draft.target_profile}
                    </button>
                    <span className="font-mono font-semibold text-[var(--muse-text-primary)]">
                      {senderLabel(draft)}
                    </span>
                    <ChannelBadge channel={draft.channel} />
                    <PrivacyBadge visibility={draft.visibility} channel={draft.channel} />
                    {draft.room_name ? (
                      <span className="rounded-md border border-[var(--glassreef-glass-border)] bg-[var(--muse-card)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muse-text-primary)]">
                        {draft.room_name}
                      </span>
                    ) : null}
                    {draft.channel.toLowerCase().includes('matrix') && draft.is_group_room ? (
                      <span className="rounded-md bg-[var(--muse-pill)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muse-text-secondary)]">
                        Group Room
                      </span>
                    ) : null}
                    {draft.e2ee ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--status-green-500)]/35 bg-[var(--status-green-500)]/14 px-2 py-0.5 text-[10px] font-semibold text-[var(--status-green-500)]">
                        <Lock className="h-2.5 w-2.5" />
                        E2EE
                      </span>
                    ) : null}
                    <span className="rounded-md bg-[var(--muse-pill)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-secondary)]">
                      {draft.card_id}
                    </span>
                    <span className="rounded-md bg-[var(--muse-card)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muse-text-muted)]">
                      {isOutbound ? 'Outbound' : 'Reply'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                      {draft.created_at.slice(0, 19).replace('T', ' ')}Z
                    </span>
                    <ApprovalStatusBadge status={draft.status} />
                  </div>
                </div>

                {/* Inbound Quote / Rationale */}
                {inboundBody(draft) ? (
                  <blockquote className="rounded-xl border border-[var(--glassreef-glass-border)] border-l-2 border-l-[var(--brand-violet-500)] bg-[var(--muse-bg)]/70 px-3.5 py-2.5 text-xs text-[var(--muse-text-secondary)]">
                    {inboundBody(draft)}
                  </blockquote>
                ) : null}

                {/* Editable Draft */}
                <div className="space-y-1">
                  <label
                    htmlFor={`dmz-draft-input-${draft.id}`}
                    className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]"
                  >
                    {isOutbound ? 'Draft Outbound Message' : 'Draft Reply'}
                  </label>
                  <textarea
                    id={`dmz-draft-input-${draft.id}`}
                    rows={3}
                    disabled={isBusy}
                    value={currentText}
                    onChange={(e) =>
                      setDraftEdits((prev) => ({ ...prev, [draft.id]: e.target.value }))
                    }
                    className="w-full rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)]/80 p-3 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                  />
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {!isOutbound ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() => void handleGenerate(draft)}
                      >
                        {generatingId === draft.id ? (
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                        )}
                        {generatingId === draft.id ? 'Drafting…' : 'Draft with Agent'}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={() => void handleMuteSender(draft)}
                      className="text-[var(--reef-coral,#fb7185)] hover:bg-[var(--reef-coral-soft)]"
                    >
                      <VolumeX className="mr-1.5 h-3.5 w-3.5" />
                      Mute Sender
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={() => void handleReject(draft)}
                    >
                      <XCircle className="mr-1 h-3.5 w-3.5" />
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={isBusy || !currentText.trim()}
                      onClick={() => void handleApprove(draft, currentText, isEdited)}
                    >
                      {isBusy ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      {isEdited ? 'Save & Post' : 'Approve & Post'}
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Recent Decided History */}
      {visibleRecent.length > 0 ? (
        <div className="space-y-2.5 pt-2">
          <h4 className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muse-text-muted)]">
            Recent Decisions ({visibleRecent.length})
          </h4>
          <div className="space-y-2">
            {visibleRecent.slice(0, 15).map((draft) => (
              <div
                key={draft.id}
                className="reef-glass-card space-y-1.5 p-3.5 text-xs opacity-85"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-[var(--muse-text-primary)]">
                      {senderLabel(draft)}
                    </span>
                    <ChannelBadge channel={draft.channel} />
                    <PrivacyBadge visibility={draft.visibility} channel={draft.channel} />
                    {draft.room_name ? (
                      <span className="rounded-md border border-[var(--glassreef-glass-border)] bg-[var(--muse-card)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muse-text-primary)]">
                        {draft.room_name}
                      </span>
                    ) : null}
                    {draft.channel.toLowerCase().includes('matrix') && draft.is_group_room ? (
                      <span className="rounded-md bg-[var(--muse-pill)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muse-text-secondary)]">
                        Group Room
                      </span>
                    ) : null}
                    {draft.e2ee ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--status-green-500)]/35 bg-[var(--status-green-500)]/14 px-2 py-0.5 text-[10px] font-semibold text-[var(--status-green-500)]">
                        <Lock className="h-2.5 w-2.5" />
                        E2EE
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                      {(draft.posted_at ?? draft.rejected_at ?? draft.created_at)
                        .slice(0, 19)
                        .replace('T', ' ')}
                      Z
                    </span>
                    <ApprovalStatusBadge status={draft.status} wasEdited={draft.was_edited} />
                  </div>
                </div>
                <p className="line-clamp-2 text-[var(--muse-text-secondary)]">
                  {draft.draft_text}
                </p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
