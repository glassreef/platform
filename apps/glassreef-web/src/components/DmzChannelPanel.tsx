import {
  CheckCircle2,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import type {
  DmzChannelStatusResponse,
  DmzDraftDto,
} from '@glassreef/core/lib/network/cloud-studio-client';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  approveDmzDraftAction,
  fetchDmzChannelStatus,
  generateDmzDraftAction,
  rejectDmzDraftAction,
  sendDmzMessageAction,
  syncDmzChannelAction,
} from '@glassreef/core/store';
import { CommonsOperatorOpsSection } from './CommonsOperatorOpsSection';

interface DmzChannelPanelProps {
  readonly channelId: string;
  readonly onNotice: (msg: string) => void;
  readonly onError: (msg: string | null) => void;
  readonly onMutated?: () => Promise<void> | void;
}

export function DmzChannelPanel({
  channelId,
  onNotice,
  onError,
  onMutated,
}: DmzChannelPanelProps) {
  const [status, setStatus] = useState<DmzChannelStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [roomInput, setRoomInput] = useState('');
  const [postText, setPostText] = useState('');
  const [visibility, setVisibility] = useState('public');

  const refresh = useCallback(async () => {
    try {
      const next = await fetchDmzChannelStatus(channelId);
      setStatus(next);
      const defaultVis = next.capabilities.visibility_options[0];
      if (defaultVis) {
        setVisibility((prev) =>
          next.capabilities.visibility_options.includes(prev) ? prev : defaultVis,
        );
      }
      onError(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : `Failed to load ${channelId} DMZ status.`);
    } finally {
      setLoading(false);
    }
  }, [channelId, onError]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      setLoading(true);
      setDraftEdits({});
      setRoomInput('');
      setPostText('');
      await refresh();
    });
    return () => {
      active = false;
    };
  }, [refresh]);

  if (loading && !status) {
    return (
      <div className="flex h-32 items-center justify-center gap-2 text-xs text-[var(--muse-text-muted)]">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading {channelId} channel…
      </div>
    );
  }

  if (!status) {
    return (
      <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-6 text-center text-xs text-[var(--muse-text-muted)]">
        Unable to load Tier-1 DMZ channel <code>{channelId}</code>.
      </div>
    );
  }

  const caps = status.capabilities;
  const senderLabel = (draft: DmzDraftDto) =>
    draft.sender_id || draft.sender_mxid || (draft.sender_acct ? `@${draft.sender_acct}` : 'unknown');
  const inboundBody = (draft: DmzDraftDto) => draft.inbound_text ?? draft.incoming_text ?? '';

  const handleSync = async () => {
    setBusy(true);
    onError(null);
    try {
      const res = await syncDmzChannelAction(channelId);
      onNotice(`Synced ${res.fetched} message(s) from ${caps.display_name}.`);
      await refresh();
      await onMutated?.();
    } catch (err) {
      onError(err instanceof Error ? err.message : `Failed to sync ${caps.display_name}.`);
    } finally {
      setBusy(false);
    }
  };

  const handleGenerate = async (draft: DmzDraftDto) => {
    setGeneratingId(draft.id);
    setBusy(true);
    onError(null);
    try {
      const res = await generateDmzDraftAction(channelId, draft.id);
      setDraftEdits((prev) => ({ ...prev, [draft.id]: res.draft.draft_text }));
      onNotice(`Generated zero-tool agent draft for ${senderLabel(draft)} — review before posting.`);
      await refresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to generate agent draft.');
    } finally {
      setGeneratingId(null);
      setBusy(false);
    }
  };

  const handleApprove = async (draft: DmzDraftDto) => {
    setBusy(true);
    onError(null);
    try {
      const text = (draftEdits[draft.id] ?? draft.draft_text).trim();
      await approveDmzDraftAction(channelId, draft.id, { text });
      onNotice(`Approved and published reply to ${senderLabel(draft)}.`);
      await refresh();
      await onMutated?.();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to approve and publish draft.');
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async (draft: DmzDraftDto) => {
    setBusy(true);
    onError(null);
    try {
      await rejectDmzDraftAction(channelId, draft.id);
      onNotice(`Rejected draft reply for ${senderLabel(draft)}.`);
      await refresh();
      await onMutated?.();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to reject draft.');
    } finally {
      setBusy(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = postText.trim();
    if (!text) return;
    if (caps.supports_rooms && !roomInput.trim()) return;
    setBusy(true);
    onError(null);
    try {
      await sendDmzMessageAction(channelId, {
        text,
        ...(caps.supports_rooms ? { room_id: roomInput.trim() } : {}),
        ...(caps.supports_visibility ? { visibility } : {}),
      });
      setPostText('');
      onNotice(`Published message via ${caps.display_name}.`);
      await refresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : `Failed to publish via ${caps.display_name}.`);
    } finally {
      setBusy(false);
    }
  };

  const metadataEntries = Object.entries(status.metadata || {}).filter(
    ([key, val]) => val !== null && val !== undefined && key !== 'commons_url' && key !== 'matrix_url',
  );

  return (
    <div className="space-y-4">
      {/* Header & Connection Status */}
      <div className="space-y-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-[var(--muse-text-primary)]">
              {caps.display_name}
            </span>
            <span className="rounded bg-[var(--muse-card)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-muted)]">
              {caps.protocol}
            </span>
            <span
              className={cn(
                'rounded px-1.5 py-0.5 font-mono text-[10px]',
                status.configured
                  ? 'bg-[var(--status-green-500)]/15 text-[var(--status-green-400)]'
                  : 'bg-[var(--muse-card)] text-[var(--muse-text-muted)]',
              )}
            >
              {status.configured ? 'CONNECTED' : 'NOT CONFIGURED'}
            </span>
          </div>
          <Button
            size="sm"
            variant="primary"
            disabled={busy || !status.configured}
            onClick={() => void handleSync()}
          >
            <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', busy && 'animate-spin')} />
            {caps.sync_label || 'Sync Messages'}
          </Button>
        </div>
        {caps.description ? (
          <p className="text-[11px] text-[var(--muse-text-muted)]">
            {caps.description} Inbound messages are quarantined into Kanban Triage (
            <code>source=external_commons</code>) and require human approval before posting.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-4 font-mono text-[11px] text-[var(--muse-text-muted)]">
          {metadataEntries.map(([key, val]) => (
            <span key={key}>
              {key}:{' '}
              <span className="text-[var(--muse-text-primary)]">
                {Array.isArray(val) ? (val.length ? val.join(', ') : 'none') : String(val)}
              </span>
            </span>
          ))}
          <span>
            reply_mode:{' '}
            <span className="text-[var(--muse-text-primary)]">{status.reply_mode}</span>
          </span>
          <span>
            federation:{' '}
            <span className="text-[var(--muse-text-primary)]">{status.federation_mode}</span>
          </span>
        </div>
        {!status.configured && caps.setup_hint ? (
          <div className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 font-mono text-[11px] text-[var(--muse-text-secondary)]">
            {caps.setup_hint}
          </div>
        ) : null}
      </div>

      {/* Pending HITL Draft Approvals */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-[var(--muse-text-primary)]">
          Pending Reply Approvals ({status.pending_drafts.length})
        </div>
        {status.pending_drafts.length === 0 ? (
          <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-6 text-center text-xs text-[var(--muse-text-muted)]">
            No pending reply drafts for {caps.display_name}. Inbound external messages will appear here for human review.
          </div>
        ) : (
          status.pending_drafts.map((draft) => (
            <div
              key={draft.id}
              className="space-y-2.5 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-[var(--muse-text-primary)]">
                    {senderLabel(draft)}
                  </span>
                  <span className="rounded bg-[var(--brand-violet-500)]/15 px-1.5 py-0.5 font-mono text-[10px] text-[var(--brand-violet-300)]">
                    {draft.card_id}
                  </span>
                  <span className="rounded bg-[var(--muse-card)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-muted)]">
                    {draft.room_id ? `room: ${draft.room_id} · ` : ''}
                    source: external_commons
                    {!draft.room_id && draft.visibility ? ` · ${draft.visibility}` : ''}
                  </span>
                </div>
                <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                  {draft.created_at.slice(0, 19).replace('T', ' ')}Z
                </span>
              </div>
              <blockquote className="rounded border-l-2 border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 py-2 text-[11px] text-[var(--muse-text-secondary)]">
                {inboundBody(draft)}
              </blockquote>
              <textarea
                rows={3}
                value={draftEdits[draft.id] ?? draft.draft_text}
                onChange={(e) =>
                  setDraftEdits((prev) => ({ ...prev, [draft.id]: e.target.value }))
                }
                className="w-full rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void handleGenerate(draft)}
                >
                  {generatingId === draft.id ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {generatingId === draft.id ? 'Drafting…' : 'Draft with Agent'}
                </Button>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void handleReject(draft)}
                  >
                    <XCircle className="mr-1 h-3.5 w-3.5" />
                    Reject
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy}
                    onClick={() => void handleApprove(draft)}
                  >
                    <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                    Approve &amp; Post
                  </Button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Direct Send / Publish Composer */}
      <form
        onSubmit={(e) => void handleSend(e)}
        className="space-y-2.5 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs"
      >
        <div className="font-semibold text-[var(--muse-text-primary)]">
          {caps.compose_title || `Send Message via ${caps.display_name}`}
        </div>
        {caps.supports_rooms ? (
          <input
            type="text"
            value={roomInput}
            onChange={(e) => setRoomInput(e.target.value)}
            placeholder="Room / Stream ID (e.g. !jointops:commons.glassreef.net)"
            className="w-full rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 font-mono text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
          />
        ) : null}
        <textarea
          rows={2}
          value={postText}
          onChange={(e) => setPostText(e.target.value)}
          placeholder={caps.compose_placeholder || 'Write a message...'}
          maxLength={caps.max_reply_chars > 500 ? caps.max_reply_chars : 500}
          className="w-full rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          {caps.supports_visibility && caps.visibility_options.length > 0 ? (
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value)}
              className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 text-xs text-[var(--muse-text-primary)]"
            >
              {caps.visibility_options.map((opt) => (
                <option key={opt} value={opt}>
                  {opt.charAt(0).toUpperCase() + opt.slice(1)}
                </option>
              ))}
            </select>
          ) : (
            <span />
          )}
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={
              busy ||
              !status.configured ||
              !postText.trim() ||
              (caps.supports_rooms && !roomInput.trim())
            }
          >
            <Send className="mr-1.5 h-3.5 w-3.5" />
            {caps.supports_rooms ? 'Send to Room' : 'Publish'}
          </Button>
        </div>
      </form>

      {channelId === 'commons' ? (
        <CommonsOperatorOpsSection onNotice={onNotice} onError={onError} />
      ) : null}
    </div>
  );
}
