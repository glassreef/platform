import { Loader2, Send, Sparkles, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import type {
  DmzChannelSummaryDto,
  DmzContactDto,
  DmzIdentityDto,
} from '@glassreef/core/store';
import { composeDmzDraftAction, sendDmzMessageAction } from '@glassreef/core/store';
import { cn } from '@glassreef/core/lib/utils/cn';

export interface CommonsComposeDrawerProps {
  readonly channels: readonly DmzChannelSummaryDto[];
  readonly contacts: readonly DmzContactDto[];
  readonly identities: readonly DmzIdentityDto[];
  readonly defaultProfile: string;
  readonly onClose: () => void;
  readonly onNotice: (msg: string) => void;
  readonly onError: (msg: string | null) => void;
  readonly onSubmitted: (goToApprovals: boolean) => Promise<void> | void;
}

const VISIBILITY_OPTIONS = [
  {
    id: 'direct',
    label: 'Direct (Private)',
    hint: 'Visible only to mentioned recipients — hidden from public timelines.',
  },
  {
    id: 'followers',
    label: 'Followers',
    hint: 'Visible only to followers and mentioned accounts.',
  },
  {
    id: 'unlisted',
    label: 'Quiet Public',
    hint: 'Visible on profiles and threads, hidden from public discovery feeds.',
  },
  {
    id: 'public',
    label: 'Public',
    hint: 'Visible everywhere, including public timelines and federated discovery.',
  },
] as const;

export function CommonsComposeDrawer({
  channels,
  contacts,
  identities,
  defaultProfile,
  onClose,
  onNotice,
  onError,
  onSubmitted,
}: CommonsComposeDrawerProps) {
  const [channelId, setChannelId] = useState<string>(channels[0]?.channel_id ?? 'commons');
  const [profile, setProfile] = useState<string>(
    defaultProfile !== 'all' ? defaultProfile : (identities[0]?.profile ?? 'chief_of_staff'),
  );
  const [recipient, setRecipient] = useState('');
  const [roomId, setRoomId] = useState('');
  const [visibility, setVisibility] = useState<'direct' | 'followers' | 'unlisted' | 'public'>('unlisted');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const selectedChannel = channels.find((c) => c.channel_id === channelId);
  const isMatrix = channelId === 'matrix' || Boolean(selectedChannel?.capabilities.supports_rooms);

  const knownContacts = useMemo(() => {
    const out: Array<{ label: string; handle: string }> = [];
    const seen = new Set<string>();
    for (const c of contacts) {
      if (c.is_muted) continue;
      for (const h of c.handles) {
        if (h.channel !== channelId) continue;
        const key = h.handle.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ label: `${c.display_name} (${h.handle})`, handle: h.handle });
      }
    }
    return out;
  }, [contacts, channelId]);

  const handleFormatError = useMemo(() => {
    const t = recipient.trim();
    if (!t) return null;
    if (isMatrix) {
      const ok = /^[@!][a-zA-Z0-9._=/-]+:[a-zA-Z0-9.-]+$/.test(t);
      return ok ? null : 'Enter a valid Matrix handle or room ID (e.g. @alice:matrix.org or !room:matrix.glassreef.net).';
    }
    const ok = /^@?[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(t);
    return ok ? null : 'Enter a valid Fediverse handle (e.g. @alice@mastodon.social).';
  }, [recipient, isMatrix]);

  const activeVisMeta =
    VISIBILITY_OPTIONS.find((v) => v.id === visibility) ?? VISIBILITY_OPTIONS[2];

  const handleSubmit = async (mode: 'agent_draft' | 'queue_exact' | 'publish_now') => {
    const cleanText = text.trim();
    const cleanTarget = recipient.trim();
    const cleanRoom = roomId.trim();
    if (!cleanText) return;
    if (handleFormatError) return;
    if (mode !== 'publish_now' && !cleanTarget && !cleanRoom) {
      onError('Provide a recipient handle or Matrix room ID.');
      return;
    }
    if (mode === 'publish_now' && isMatrix && !cleanRoom) {
      onError('Matrix room ID is required to publish directly.');
      return;
    }

    setBusy(true);
    onError(null);
    try {
      if (mode === 'publish_now') {
        const finalBody =
          !isMatrix && cleanTarget && !cleanText.includes(cleanTarget)
            ? `${cleanTarget} ${cleanText}`
            : cleanText;
        await sendDmzMessageAction(channelId, {
          text: finalBody,
          profile,
          ...(isMatrix ? { room_id: cleanRoom } : { visibility }),
        });
        onNotice(`Published outbound message via ${selectedChannel?.capabilities.display_name ?? channelId}.`);
        setText('');
        await onSubmitted(false);
      } else {
        await composeDmzDraftAction(channelId, {
          target_handle: cleanTarget || cleanRoom,
          text: cleanText,
          profile,
          ...(isMatrix && cleanRoom ? { room_id: cleanRoom } : {}),
          visibility: isMatrix ? 'direct' : visibility,
          use_agent_draft: mode === 'agent_draft',
        });
        onNotice(
          mode === 'agent_draft'
            ? 'Queued zero-tool agent draft in Approvals for your review.'
            : 'Queued exact outbound message in Approvals for review.',
        );
        setText('');
        await onSubmitted(true);
      }
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to submit outbound message.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="reef-glass-card border-[var(--glassreef-glass-border-strong)] p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-[var(--muse-text-primary)]">
            Compose Outbound Reef Commons Message
          </h3>
          <p className="text-[11px] text-[var(--muse-text-muted)]">
            Draft with a zero-tool agent into the Approvals queue or publish directly as a human operator.
          </p>
        </div>
        <Button size="icon" variant="ghost" aria-label="Close composer" onClick={onClose} className="h-8 w-8 min-h-8 min-w-8">
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {/* Sending Agent */}
        <div className="space-y-1">
          <label className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
            Sending Agent
          </label>
          <select
            aria-label="Sending agent"
            value={profile}
            onChange={(e) => setProfile(e.target.value)}
            className="w-full rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)]/80 px-3 py-2 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
          >
            {(identities.length > 0
              ? identities
              : [{ profile: 'chief_of_staff', display_name: 'Chief of Staff' }]
            ).map((ident) => (
              <option key={ident.profile} value={ident.profile}>
                {ident.display_name} ({ident.profile})
              </option>
            ))}
          </select>
        </div>

        {/* Channel Toggle */}
        <div className="space-y-1">
          <span className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
            Channel
          </span>
          <div className="flex items-center gap-1.5">
            {(channels.length > 0
              ? channels
              : [
                  { channel_id: 'commons', capabilities: { display_name: 'Fediverse' } },
                  { channel_id: 'matrix', capabilities: { display_name: 'Matrix' } },
                ]
            ).map((ch) => (
              <button
                key={ch.channel_id}
                type="button"
                onClick={() => setChannelId(ch.channel_id)}
                className={cn(
                  'flex-1 cursor-pointer rounded-xl border px-3 py-2 text-xs font-semibold transition-all',
                  channelId === ch.channel_id
                    ? 'border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] text-[var(--glassreef-accent-text)]'
                    : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)]/60 text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
                )}
              >
                {ch.capabilities.display_name}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Recipient + Known Contact Picker */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="commons-compose-recipient"
            className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]"
          >
            Recipient Handle
          </label>
          {knownContacts.length > 0 ? (
            <select
              aria-label="Pick a known contact"
              value={knownContacts.some((k) => k.handle === recipient.trim()) ? recipient.trim() : ''}
              onChange={(e) => {
                if (e.target.value) setRecipient(e.target.value);
              }}
              className="max-w-full rounded-lg border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)]/80 px-2.5 py-1 text-[11px] text-[var(--muse-text-secondary)]"
            >
              <option value="">Choose a known contact…</option>
              {knownContacts.map((opt) => (
                <option key={opt.handle} value={opt.handle}>
                  {opt.label}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        <input
          id="commons-compose-recipient"
          type="text"
          value={recipient}
          onChange={(e) => setRecipient(e.target.value)}
          placeholder={isMatrix ? '@alice:matrix.org' : '@alice@mastodon.social'}
          className="w-full rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)]/80 px-3 py-2 font-mono text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
        />
        {handleFormatError ? (
          <p role="alert" className="text-[11px] text-[var(--reef-coral,#fb7185)]">
            {handleFormatError}
          </p>
        ) : null}
      </div>

      {isMatrix ? (
        <div className="space-y-1">
          <label
            htmlFor="commons-compose-room"
            className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]"
          >
            Matrix Room ID
          </label>
          <input
            id="commons-compose-room"
            type="text"
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            placeholder="!jointops:matrix.glassreef.net"
            className="w-full rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)]/80 px-3 py-2 font-mono text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
          />
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              Visibility
            </span>
            {VISIBILITY_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setVisibility(opt.id)}
                className={cn(
                  'cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-all',
                  visibility === opt.id
                    ? 'border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] text-[var(--glassreef-accent-text)]'
                    : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)]/50 text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-[var(--muse-text-muted)]">{activeVisMeta.hint}</p>
        </div>
      )}

      <div className="space-y-1">
        <label
          htmlFor="commons-compose-text"
          className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]"
        >
          Topic for Agent Draft or Exact Message
        </label>
        <textarea
          id="commons-compose-text"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Describe a topic for the agent to draft into Approvals, or type the exact message…"
          className="w-full rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)]/80 p-3 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
        />
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || !text.trim() || Boolean(handleFormatError)}
          onClick={() => void handleSubmit('queue_exact')}
        >
          Queue Exact Draft
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || !text.trim() || Boolean(handleFormatError)}
          onClick={() => void handleSubmit('publish_now')}
        >
          <Send className="mr-1.5 h-3.5 w-3.5" />
          Publish Directly
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={busy || !text.trim() || Boolean(handleFormatError)}
          onClick={() => void handleSubmit('agent_draft')}
        >
          {busy ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="mr-1.5 h-3.5 w-3.5" />
          )}
          Draft with Agent
        </Button>
      </div>
    </div>
  );
}
