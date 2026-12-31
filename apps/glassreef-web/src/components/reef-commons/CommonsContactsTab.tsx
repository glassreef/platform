import {
  Clock,
  Link2,
  Star,
  UserCheck,
  UserPlus,
  Users,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import type {
  AegisPubFollowingItemDto,
  DmzContactDto,
  DmzIdentityDto,
} from '@glassreef/core/store';
import {
  fetchAegisPubFollowing,
  followAegisPubActorAction,
  mergeDmzContactsAction,
  unfollowAegisPubActorAction,
  unlinkDmzContactHandleAction,
  updateDmzContactAction,
} from '@glassreef/core/store';
import { cn } from '@glassreef/core/lib/utils/cn';

import { ActorKindBadge, ChannelBadge } from './CommonsBadges';

export interface CommonsContactsTabProps {
  readonly contacts: readonly DmzContactDto[];
  readonly identities?: readonly DmzIdentityDto[];
  readonly onNotice: (msg: string) => void;
  readonly onError: (msg: string | null) => void;
  readonly onMutated: () => Promise<void>;
}

function normalizeHandleKey(handle: string): string {
  return (handle || '').trim().replace(/^@+/, '').toLowerCase();
}

export function CommonsContactsTab({
  contacts,
  identities = [],
  onNotice,
  onError,
  onMutated,
}: CommonsContactsTabProps) {
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [noteEdits, setNoteEdits] = useState<Record<string, string>>({});

  const apProfiles = useMemo(() => {
    const out: string[] = [];
    for (const id of identities) {
      if (id.activitypub_handle || id.profile) {
        const slug = (id.profile || '').trim().toLowerCase();
        if (slug && !out.includes(slug)) out.push(slug);
      }
    }
    return out;
  }, [identities]);

  const [activeAgent, setActiveAgent] = useState<string>(() => apProfiles[0] ?? 'chief_of_staff');
  const [followInput, setFollowInput] = useState('');
  const [followBusy, setFollowBusy] = useState(false);
  const [followingMap, setFollowingMap] = useState<Record<string, string>>({});

  useEffect(() => {
    const first = apProfiles[0];
    if (first && !apProfiles.includes(activeAgent)) {
      setActiveAgent(first);
    }
  }, [apProfiles, activeAgent]);

  const loadFollowing = useCallback(async (handle: string) => {
    if (!handle) return;
    try {
      const items: readonly AegisPubFollowingItemDto[] = await fetchAegisPubFollowing(handle);
      const next: Record<string, string> = {};
      for (const item of items) {
        const key = normalizeHandleKey(item.handle || '');
        if (key) next[key] = item.state || 'accepted';
      }
      setFollowingMap(next);
    } catch {
      // Optional when AegisPub is not configured
      setFollowingMap({});
    }
  }, []);

  useEffect(() => {
    if (apProfiles.length === 0) return;
    void loadFollowing(activeAgent);
  }, [apProfiles.length, activeAgent, loadFollowing]);

  const handleFollowTarget = async (targetHandle: string, keyId?: string) => {
    const cleaned = targetHandle.trim();
    if (!cleaned || !activeAgent) return;
    setFollowBusy(true);
    if (keyId) setBusyId(keyId);
    onError(null);
    try {
      const res = await followAegisPubActorAction(activeAgent, cleaned);
      const stateLabel = res.state === 'pending' ? 'requested' : 'now following';
      onNotice(`@${activeAgent} ${stateLabel} @${res.target_handle}.`);
      setFollowInput('');
      await loadFollowing(activeAgent);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to follow Fediverse account.');
    } finally {
      setFollowBusy(false);
      if (keyId) setBusyId(null);
    }
  };

  const handleUnfollowTarget = async (targetHandle: string, keyId?: string) => {
    const cleaned = targetHandle.trim();
    if (!cleaned || !activeAgent) return;
    setFollowBusy(true);
    if (keyId) setBusyId(keyId);
    onError(null);
    try {
      const res = await unfollowAegisPubActorAction(activeAgent, cleaned);
      onNotice(`@${activeAgent} unfollowed @${res.target_handle}.`);
      await loadFollowing(activeAgent);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to unfollow Fediverse account.');
    } finally {
      setFollowBusy(false);
      if (keyId) setBusyId(null);
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.display_name.toLowerCase().includes(q) ||
        c.note.toLowerCase().includes(q) ||
        c.handles.some((h) => h.handle.toLowerCase().includes(q)),
    );
  }, [contacts, query]);

  const handleToggle = async (contact: DmzContactDto, field: 'is_trusted' | 'is_muted') => {
    setBusyId(contact.id);
    onError(null);
    try {
      const nextVal = !contact[field];
      await updateDmzContactAction(contact.id, { [field]: nextVal });
      onNotice(
        field === 'is_muted'
          ? nextVal
            ? `Muted ${contact.display_name} — future inbound messages will be dropped.`
            : `Unmuted ${contact.display_name}.`
          : nextVal
            ? `Marked ${contact.display_name} as a Trusted Contact.`
            : `Removed Trusted Contact flag from ${contact.display_name}.`,
      );
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update contact.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveNote = async (contact: DmzContactDto) => {
    const nextNote = noteEdits[contact.id];
    if (nextNote === undefined) return;
    setBusyId(contact.id);
    onError(null);
    try {
      await updateDmzContactAction(contact.id, { note: nextNote });
      onNotice(`Saved operator note for ${contact.display_name}.`);
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save contact note.');
    } finally {
      setBusyId(null);
    }
  };

  const handleMerge = async (target: DmzContactDto) => {
    if (!mergeSourceId) return;
    setBusyId(target.id);
    onError(null);
    try {
      await mergeDmzContactsAction(target.id, mergeSourceId);
      setLinkingId(null);
      setMergeSourceId('');
      onNotice(`Linked handles into ${target.display_name}.`);
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to link contacts.');
    } finally {
      setBusyId(null);
    }
  };

  const handleUnlink = async (contact: DmzContactDto, handleId: string, handleText: string) => {
    setBusyId(contact.id);
    onError(null);
    try {
      await unlinkDmzContactHandleAction(contact.id, handleId);
      onNotice(`Unlinked ${handleText} into its own external contact.`);
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to unlink handle.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-[var(--muse-text-primary)]">
            External Contacts ({contacts.length})
          </h3>
          <p className="text-[11px] text-[var(--muse-text-muted)]">
            People and remote agents met across Fediverse and Matrix. Muting drops inbound mentions deterministically.
          </p>
        </div>

        <input
          type="search"
          aria-label="Search external contacts"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search contacts or handles…"
          className="w-full rounded-full border border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/80 px-3.5 py-1.5 text-xs text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none sm:w-64"
        />
      </div>

      {apProfiles.length > 0 ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleFollowTarget(followInput);
          }}
          className="reef-glass-card flex flex-wrap items-center gap-2 p-3 text-xs"
        >
          <span className="font-semibold text-[var(--muse-text-secondary)]">Follow on Fediverse:</span>
          {apProfiles.length > 1 ? (
            <select
              aria-label="Agent to follow from"
              value={activeAgent}
              onChange={(e) => setActiveAgent(e.target.value)}
              className="rounded-lg border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 text-xs text-[var(--muse-text-primary)]"
            >
              {apProfiles.map((slug) => (
                <option key={slug} value={slug}>
                  @{slug}
                </option>
              ))}
            </select>
          ) : (
            <span className="rounded-lg border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)] px-2 py-1 font-mono text-[11px] text-[var(--muse-text-secondary)]">
              @{activeAgent}
            </span>
          )}
          <input
            type="text"
            aria-label="Fediverse handle to follow"
            value={followInput}
            onChange={(e) => setFollowInput(e.target.value)}
            placeholder="@alex@mastodon.social"
            className="min-w-[180px] flex-1 rounded-lg border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 text-xs text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
          />
          <Button size="sm" variant="primary" type="submit" disabled={followBusy || !followInput.trim()}>
            <UserPlus className="mr-1.5 h-3.5 w-3.5" />
            Follow
          </Button>
        </form>
      ) : null}

      {filtered.length === 0 ? (
        <div className="reef-glass-card p-8 text-center">
          <div className="mx-auto mb-2.5 flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)]/60 text-[var(--muse-text-muted)]">
            <Users className="h-5 w-5" />
          </div>
          <h4 className="text-sm font-semibold text-[var(--muse-text-primary)]">
            No external contacts yet
          </h4>
          <p className="mx-auto mt-1 max-w-md text-xs text-[var(--muse-text-muted)]">
            Contacts appear here automatically when your agents receive mentions or send messages via Reef Commons or Matrix.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((contact) => {
            const isBusy = busyId === contact.id;
            const otherContacts = contacts.filter((c) => c.id !== contact.id);
            const currentNote = noteEdits[contact.id] ?? contact.note;
            const noteDirty = currentNote.trim() !== (contact.note || '').trim();

            return (
              <article
                key={contact.id}
                data-testid={`dmz-contact-${contact.id}`}
                className="reef-glass-card flex flex-col justify-between gap-3 p-4 text-xs sm:flex-row sm:items-start"
              >
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-bold text-[var(--muse-text-primary)]">
                      {contact.display_name}
                    </h4>
                    <ActorKindBadge kind={contact.actor_kind} />
                    {contact.handles.length > 1 ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--status-green-500)]/30 bg-[var(--status-green-500)]/14 px-2 py-0.5 text-[10px] font-semibold text-[var(--status-green-500)]">
                        <Link2 className="h-3 w-3" />
                        Linked ({contact.handles.length} handles)
                      </span>
                    ) : null}
                    {contact.unanswered_outbound_count > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)] px-2 py-0.5 text-[10px] text-[var(--muse-text-secondary)]">
                        <Clock className="h-3 w-3" />
                        Waiting for reply
                      </span>
                    ) : null}
                  </div>

                  {/* Handles */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {contact.handles.map((h) => (
                      <span key={h.id} className="inline-flex items-center gap-1">
                        <ChannelBadge channel={h.channel} handle={h.handle} />
                        {contact.handles.length > 1 ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            aria-label={`Unlink ${h.handle}`}
                            title={`Unlink ${h.handle} into a separate contact`}
                            onClick={() => void handleUnlink(contact, h.id, h.handle)}
                            className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-[var(--muse-text-muted)] hover:bg-[var(--reef-coral-soft)] hover:text-[var(--reef-coral)]"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </span>
                    ))}
                  </div>

                  {/* Operator Note */}
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      aria-label={`Operator note for ${contact.display_name}`}
                      value={currentNote}
                      onChange={(e) =>
                        setNoteEdits((prev) => ({ ...prev, [contact.id]: e.target.value }))
                      }
                      placeholder="Add operator note (optional)…"
                      className="min-w-0 flex-1 rounded-lg border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)]/70 px-2.5 py-1 text-[11px] text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                    />
                    {noteDirty ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() => void handleSaveNote(contact)}
                        className="min-h-7 px-2.5 text-[11px]"
                      >
                        Save Note
                      </Button>
                    ) : null}
                  </div>

                  {/* Inline Merge Picker */}
                  {linkingId === contact.id ? (
                    <div className="flex flex-wrap items-center gap-2 border-t border-[var(--glassreef-glass-border)] pt-2.5">
                      <select
                        aria-label={`Select contact to merge into ${contact.display_name}`}
                        value={mergeSourceId}
                        onChange={(e) => setMergeSourceId(e.target.value)}
                        className="rounded-lg border border-[var(--glassreef-glass-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 text-xs text-[var(--muse-text-primary)]"
                      >
                        <option value="">Choose contact to link…</option>
                        {otherContacts.map((other) => (
                          <option key={other.id} value={other.id}>
                            {other.display_name} ({other.handles.map((h) => h.handle).join(', ')})
                          </option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={isBusy || !mergeSourceId}
                        onClick={() => void handleMerge(contact)}
                      >
                        Confirm Link
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setLinkingId(null);
                          setMergeSourceId('');
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : null}
                </div>

                {/* Right Controls */}
                <div className="flex shrink-0 flex-wrap gap-2 sm:flex-col sm:items-end">
                  {(() => {
                    const apHandle = contact.handles.find((h) => h.channel === 'commons')?.handle;
                    if (!apHandle || apProfiles.length === 0) return null;
                    const followState = followingMap[normalizeHandleKey(apHandle)];
                    const isFollowing = Boolean(followState);
                    return (
                      <button
                        type="button"
                        disabled={isBusy || followBusy}
                        aria-pressed={isFollowing}
                        onClick={() =>
                          void (isFollowing
                            ? handleUnfollowTarget(apHandle, contact.id)
                            : handleFollowTarget(apHandle, contact.id))
                        }
                        className={cn(
                          'inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-all disabled:opacity-45',
                          isFollowing
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                            : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/70 text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
                        )}
                      >
                        {isFollowing ? (
                          <>
                            <UserCheck className="h-3.5 w-3.5" />
                            <span>{followState === 'pending' ? 'Requested' : 'Following'}</span>
                          </>
                        ) : (
                          <>
                            <UserPlus className="h-3.5 w-3.5" />
                            <span>Follow</span>
                          </>
                        )}
                      </button>
                    );
                  })()}
                  {otherContacts.length > 0 ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={isBusy}
                      onClick={() => {
                        setLinkingId(linkingId === contact.id ? null : contact.id);
                        setMergeSourceId('');
                      }}
                    >
                      <Link2 className="mr-1.5 h-3.5 w-3.5" />
                      Link Contact
                    </Button>
                  ) : null}

                  <button
                    type="button"
                    disabled={isBusy}
                    aria-pressed={contact.is_trusted}
                    onClick={() => void handleToggle(contact, 'is_trusted')}
                    className={cn(
                      'inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-all disabled:opacity-45',
                      contact.is_trusted
                        ? 'border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] text-[var(--glassreef-accent-text)]'
                        : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/70 text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
                    )}
                  >
                    <Star className="h-3.5 w-3.5" />
                    <span>{contact.is_trusted ? 'Trusted Contact' : 'Trust'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    aria-pressed={contact.is_muted}
                    onClick={() => void handleToggle(contact, 'is_muted')}
                    className={cn(
                      'inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-all disabled:opacity-45',
                      contact.is_muted
                        ? 'reef-coral-pill'
                        : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/70 text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
                    )}
                  >
                    <VolumeX className="h-3.5 w-3.5" />
                    <span>{contact.is_muted ? 'Muted' : 'Mute'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
