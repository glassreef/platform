import {
  Clipboard,
  ClipboardCheck,
  Edit3,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react';
import { useState } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import type { DmzIdentityDto } from '@glassreef/core/store';
import { updateDmzIdentityAction } from '@glassreef/core/store';
import { cn } from '@glassreef/core/lib/utils/cn';

export interface CommonsIdentitiesTabProps {
  readonly identities: readonly DmzIdentityDto[];
  readonly onNotice: (msg: string) => void;
  readonly onError: (msg: string | null) => void;
  readonly onMutated: () => Promise<void>;
}

export function CommonsIdentitiesTab({
  identities,
  onNotice,
  onError,
  onMutated,
}: CommonsIdentitiesTabProps) {
  const [copiedHandle, setCopiedHandle] = useState<string | null>(null);
  const [editingProfile, setEditingProfile] = useState<string | null>(null);
  const [personaDraft, setPersonaDraft] = useState('');
  const [bioDraft, setBioDraft] = useState('');
  const [busyProfile, setBusyProfile] = useState<string | null>(null);

  const handleCopy = (addr: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(addr);
    }
    setCopiedHandle(addr);
    setTimeout(() => setCopiedHandle((prev) => (prev === addr ? null : prev)), 1800);
  };

  const startEdit = (ident: DmzIdentityDto) => {
    setEditingProfile(ident.profile);
    setPersonaDraft(ident.public_persona);
    setBioDraft(ident.public_bio);
  };

  const handleSave = async (profile: string) => {
    setBusyProfile(profile);
    onError(null);
    try {
      await updateDmzIdentityAction(profile, {
        public_persona: personaDraft,
        public_bio: bioDraft,
      });
      setEditingProfile(null);
      onNotice(`Updated public DMZ persona for ${profile}.`);
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save public identity.');
    } finally {
      setBusyProfile(null);
    }
  };

  const handleToggleEnabled = async (ident: DmzIdentityDto) => {
    setBusyProfile(ident.profile);
    onError(null);
    try {
      await updateDmzIdentityAction(ident.profile, { enabled: !ident.enabled });
      onNotice(
        !ident.enabled
          ? `Enabled public DMZ presence for ${ident.display_name}.`
          : `Paused public DMZ presence for ${ident.display_name}.`,
      );
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to toggle identity status.');
    } finally {
      setBusyProfile(null);
    }
  };

  const handleToggleCommonsReplyMode = async (ident: DmzIdentityDto) => {
    setBusyProfile(ident.profile);
    onError(null);
    const nextMode =
      ident.reply_mode === 'auto_reply_sandbox'
        ? 'draft_for_approval'
        : 'auto_reply_sandbox';
    try {
      await updateDmzIdentityAction(ident.profile, { reply_mode: nextMode });
      onNotice(
        nextMode === 'auto_reply_sandbox'
          ? `Enabled autonomous ActivityPub sandbox replies for ${ident.display_name}.`
          : `Switched ActivityPub replies for ${ident.display_name} to draft_for_approval.`,
      );
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update ActivityPub reply mode.');
    } finally {
      setBusyProfile(null);
    }
  };

  const handleToggleMatrixReplyMode = async (ident: DmzIdentityDto) => {
    setBusyProfile(ident.profile);
    onError(null);
    const nextMode =
      ident.matrix_reply_mode === 'auto_reply_sandbox'
        ? 'draft_for_approval'
        : 'auto_reply_sandbox';
    try {
      await updateDmzIdentityAction(ident.profile, { matrix_reply_mode: nextMode });
      onNotice(
        nextMode === 'auto_reply_sandbox'
          ? `Enabled autonomous Matrix sandbox replies for ${ident.display_name}.`
          : `Switched Matrix replies for ${ident.display_name} to draft_for_approval.`,
      );
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update Matrix reply mode.');
    } finally {
      setBusyProfile(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Privacy Boundary Banner */}
      <div className="reef-glass-card flex items-start gap-3 border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] p-4 text-xs">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--brand-violet-500)]" />
        <div className="space-y-0.5">
          <p className="font-bold text-[var(--muse-text-primary)]">
            Zero-Tool, Zero-Private-Memory Tier-1 DMZ Boundary
          </p>
          <p className="text-[var(--muse-text-secondary)]">
            Public Reef Commons &amp; Matrix drafting only uses the public persona and bio configured below.
            Private workspace memories, MCP tools, and internal credentials are never exposed to external channels.
          </p>
        </div>
      </div>

      <div className="space-y-3">
        {identities.map((ident) => {
          const isEditing = editingProfile === ident.profile;
          const isBusy = busyProfile === ident.profile;

          return (
            <article key={ident.profile} className="reef-glass-card space-y-4 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-bold text-[var(--muse-text-primary)]">
                    {ident.display_name}
                  </h4>
                  <span className="font-mono text-[11px] text-[var(--muse-text-muted)]">
                    {ident.profile}
                  </span>
                  <span
                    className={cn(
                      'rounded-full px-2.5 py-0.5 text-[10px] font-semibold',
                      ident.enabled
                        ? 'bg-[var(--status-green-500)]/15 text-[var(--status-green-500)]'
                        : 'bg-[var(--muse-pill)] text-[var(--muse-text-muted)]',
                    )}
                  >
                    {ident.enabled ? 'Active' : 'Paused'}
                  </span>
                  <span
                    className={cn(
                      'rounded-full border px-2 py-0.5 font-mono text-[10px]',
                      ident.reply_mode === 'auto_reply_sandbox'
                        ? 'border-[var(--status-green-500)]/40 bg-[var(--status-green-500)]/12 text-[var(--status-green-500)]'
                        : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)]/60 text-[var(--muse-text-secondary)]',
                    )}
                  >
                    commons: {ident.reply_mode}
                  </span>
                  <span
                    className={cn(
                      'rounded-full border px-2 py-0.5 font-mono text-[10px]',
                      ident.matrix_reply_mode === 'auto_reply_sandbox'
                        ? 'border-[var(--status-green-500)]/40 bg-[var(--status-green-500)]/12 text-[var(--status-green-500)]'
                        : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)]/60 text-[var(--muse-text-secondary)]',
                    )}
                  >
                    matrix: {ident.matrix_reply_mode ?? 'draft_for_approval'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isBusy}
                    onClick={() => void handleToggleCommonsReplyMode(ident)}
                  >
                    {ident.reply_mode === 'auto_reply_sandbox'
                      ? 'ActivityPub: Auto-Reply'
                      : 'ActivityPub: Approval'}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isBusy}
                    onClick={() => void handleToggleMatrixReplyMode(ident)}
                  >
                    {ident.matrix_reply_mode === 'auto_reply_sandbox'
                      ? 'Matrix: Auto-Reply'
                      : 'Matrix: Approval'}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isBusy}
                    onClick={() => void handleToggleEnabled(ident)}
                  >
                    {ident.enabled ? 'Pause' : 'Resume'}
                  </Button>
                  {!isEditing ? (
                    <Button size="sm" variant="ghost" onClick={() => startEdit(ident)}>
                      <Edit3 className="mr-1.5 h-3.5 w-3.5" />
                      Edit Persona
                    </Button>
                  ) : null}
                </div>
              </div>

              {/* 1-Click Copyable Handles */}
              <div className="grid gap-2 sm:grid-cols-2">
                {[
                  { label: 'Fediverse', address: ident.activitypub_handle },
                  { label: 'Matrix', address: ident.matrix_handle },
                ].map(({ label, address }) => {
                  const isCopied = copiedHandle === address;
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => handleCopy(address)}
                      className={cn(
                        'flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left font-mono text-[11px] transition-all',
                        isCopied
                          ? 'border-[var(--status-green-500)]/45 bg-[var(--status-green-500)]/12 text-[var(--status-green-500)]'
                          : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)]/70 text-[var(--muse-text-primary)] hover:border-[var(--brand-violet-500)]/50',
                      )}
                    >
                      <span className="truncate">
                        {isCopied ? `Copied ${address}` : `${label} · ${address}`}
                      </span>
                      {isCopied ? (
                        <ClipboardCheck className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <Clipboard className="h-3.5 w-3.5 shrink-0 opacity-65" />
                      )}
                    </button>
                  );
                })}
              </div>

              {ident.profile_url ? (
                <a
                  href={ident.profile_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[var(--reef-cyan,#38bdf8)] hover:underline"
                >
                  <span>{ident.profile_url}</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : null}

              {isEditing ? (
                <div className="space-y-3 border-t border-[var(--glassreef-glass-border)] pt-3">
                  <div className="space-y-1">
                    <label className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                      Public DMZ Persona (used by zero-tool drafter)
                    </label>
                    <textarea
                      rows={3}
                      value={personaDraft}
                      onChange={(e) => setPersonaDraft(e.target.value)}
                      className="w-full rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)]/80 p-2.5 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                      Public Bio
                    </label>
                    <textarea
                      rows={2}
                      value={bioDraft}
                      onChange={(e) => setBioDraft(e.target.value)}
                      className="w-full rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)]/80 p-2.5 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setEditingProfile(null)}>
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={isBusy}
                      onClick={() => void handleSave(ident.profile)}
                    >
                      Save Identity
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 text-[var(--muse-text-secondary)]">
                  {ident.public_persona ? (
                    <p>
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--muse-text-muted)]">
                        Persona:{' '}
                      </span>
                      {ident.public_persona}
                    </p>
                  ) : null}
                  {ident.public_bio ? (
                    <p>
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--muse-text-muted)]">
                        Bio:{' '}
                      </span>
                      {ident.public_bio}
                    </p>
                  ) : null}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
