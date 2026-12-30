import { cn } from '@glassreef/core/lib/utils/cn';

export function formatChannelLabel(channel?: string | null): string {
  const lower = (channel || '').toLowerCase();
  if (lower === 'matrix') return 'Matrix';
  if (lower === 'commons' || lower === 'activitypub' || lower === 'fediverse') return 'Fediverse';
  return channel || 'DMZ';
}

export function ChannelBadge({
  channel,
  handle,
}: {
  readonly channel: string;
  readonly handle?: string;
}) {
  const label = formatChannelLabel(channel);
  const isMatrix = label === 'Matrix';
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
        isMatrix
          ? 'border-[var(--status-green-500)]/30 bg-[var(--status-green-500)]/14 text-[var(--status-green-500)]'
          : 'border-[var(--reef-cyan,#38bdf8)]/30 bg-[var(--reef-cyan,#38bdf8)]/14 text-[var(--reef-cyan,#38bdf8)]',
      )}
    >
      <span>{label}</span>
      {handle ? <span className="font-mono font-normal opacity-85">{handle}</span> : null}
    </span>
  );
}

export function PrivacyBadge({
  visibility,
  channel,
}: {
  readonly visibility?: string | null;
  readonly channel?: string | null;
}) {
  const isMatrix = (channel || '').toLowerCase() === 'matrix';
  const raw = isMatrix ? 'direct' : (visibility || 'unlisted').toLowerCase();
  const level =
    raw === 'public' || raw === 'unlisted' || raw === 'followers' || raw === 'private' || raw === 'direct'
      ? raw === 'private'
        ? 'followers'
        : raw
      : 'unlisted';

  const config: Record<
    'public' | 'unlisted' | 'followers' | 'direct',
    { readonly label: string; readonly title: string; readonly classes: string }
  > = {
    public: {
      label: 'Public',
      title: 'Visible to everyone on public feeds and timelines',
      classes:
        'border-[var(--reef-coral-border,rgba(251,113,133,0.35))] bg-[var(--reef-coral-soft,rgba(251,113,133,0.15))] text-[var(--reef-coral,#fb7185)]',
    },
    unlisted: {
      label: 'Quiet Public',
      title: 'Visible on profiles and threads, hidden from public discovery timelines',
      classes: 'border-amber-500/35 bg-amber-500/14 text-amber-400',
    },
    followers: {
      label: 'Followers',
      title: 'Visible only to followers and mentioned accounts',
      classes: 'border-sky-500/35 bg-sky-500/14 text-sky-400',
    },
    direct: {
      label: isMatrix ? 'Room / DM' : 'Direct',
      title: isMatrix ? 'Scoped to this Matrix room or direct thread' : 'Private direct message',
      classes: 'border-[var(--status-green-500)]/35 bg-[var(--status-green-500)]/14 text-[var(--status-green-500)]',
    },
  };

  const item = config[level];
  return (
    <span
      title={item.title}
      data-privacy-level={level}
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
        item.classes,
      )}
    >
      {item.label}
    </span>
  );
}

export function ApprovalStatusBadge({
  status,
  wasEdited,
}: {
  readonly status: string;
  readonly wasEdited?: boolean;
}) {
  if (status === 'pending_approval') {
    return (
      <span className="reef-coral-pill inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-semibold">
        Pending Approval
      </span>
    );
  }
  if (status === 'posted') {
    return (
      <span className="inline-flex items-center rounded-full border border-[var(--status-green-500)]/35 bg-[var(--status-green-500)]/14 px-2.5 py-0.5 text-[10px] font-semibold text-[var(--status-green-500)]">
        {wasEdited ? 'Edited & Posted' : 'Approved & Posted'}
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center rounded-full border border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--muse-text-muted)]">
        Rejected
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--muse-text-secondary)]">
      {status}
    </span>
  );
}

export function ActorKindBadge({ kind }: { readonly kind: string }) {
  const labels: Readonly<Record<string, string>> = {
    external_human: 'External Person',
    external_agent: 'Remote Agent',
    federated_peer: 'Federated Peer',
  };
  return (
    <span className="inline-flex items-center rounded-full border border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)]/75 px-2 py-0.5 text-[10px] font-medium text-[var(--muse-text-secondary)]">
      {labels[kind.toLowerCase()] ?? kind.replace(/_/g, ' ')}
    </span>
  );
}
