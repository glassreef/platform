import { useStore } from '@nanostores/react';
import { Check, Copy, Loader2, LogOut, Trash2, UserPlus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import type { SavedServerRow } from '@glassreef/core/lib/db/schema';
import {
  EdgeRequestError,
  edgeSession,
  type EdgeCreatedInvitation,
  type EdgeMember,
} from '@glassreef/core/lib/network/edge-session';
import { $edgeUser, $edgeWorkspaceRoles, buildInvitationLink, syncEdgeWorkspaces } from '@glassreef/core/store';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@glassreef/ui/components/ui';

export interface WorkspaceMembersModalProps {
  /** The cloud workspace to manage; `null` keeps the dialog closed. */
  readonly server: SavedServerRow | null;
  readonly onOpenChange: (open: boolean) => void;
}

type Role = EdgeMember['role'];

function describeError(err: unknown): string {
  if (err instanceof EdgeRequestError) {
    switch (err.code) {
      case 'last_owner':
        return 'A workspace needs at least one owner. Make someone else an owner first.';
      case 'invalid_email':
        return 'Enter a valid email address.';
      case 'glassreef_role_required':
        return 'Only workspace owners can do that.';
      case 'member_not_found':
        return 'That person is no longer a member.';
      case 'workspace_not_found':
        return 'You no longer have access to this workspace.';
      default:
        return `The request was refused (${err.code}).`;
    }
  }
  return err instanceof Error ? err.message : 'Something went wrong.';
}

/**
 * Lists the members of a cloud workspace. Owners can invite people, change roles and remove
 * members; members see the list and can leave. Every rule is enforced by the edge; this screen
 * only hides controls the signed-in user cannot use.
 */
export function WorkspaceMembersModal({ server, onOpenChange }: WorkspaceMembersModalProps) {
  const me = useStore($edgeUser);
  const roles = useStore($edgeWorkspaceRoles);
  const workspaceId = server?.edgeWorkspaceId ?? null;
  const serverId = server?.id ?? null;

  const [members, setMembers] = useState<EdgeMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Role>('member');
  const [inviting, setInviting] = useState(false);
  const [invitation, setInvitation] = useState<EdgeCreatedInvitation | null>(null);
  const [copied, setCopied] = useState(false);

  const myRole: Role | null =
    members?.find((m) => m.userId === me?.id)?.role ?? (serverId ? (roles[serverId] ?? null) : null);
  const isOwner = myRole === 'owner';

  const load = useCallback(async (id: string): Promise<void> => {
    try {
      setMembers(await edgeSession.listMembers(id));
      setError(null);
    } catch (err) {
      setError(describeError(err));
    }
  }, []);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    void (async () => {
      // The signed-in user is needed to tell "you" apart; a fresh page may not have it yet.
      if (!$edgeUser.get()) await syncEdgeWorkspaces().catch(() => undefined);
      if (!cancelled) await load(workspaceId);
    })();
    return () => {
      cancelled = true;
      setMembers(null);
      setError(null);
      setInvitation(null);
      setConfirmRemove(null);
      setInviteEmail('');
      setCopied(false);
    };
  }, [workspaceId, load]);

  const handleRoleChange = async (member: EdgeMember, role: Role) => {
    if (!workspaceId || role === member.role) return;
    setBusyUserId(member.userId);
    try {
      await edgeSession.setMemberRole(workspaceId, member.userId, role);
      await load(workspaceId);
      if (member.userId === me?.id) await syncEdgeWorkspaces().catch(() => undefined);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusyUserId(null);
    }
  };

  const handleRemove = async (member: EdgeMember) => {
    if (!workspaceId) return;
    setBusyUserId(member.userId);
    setConfirmRemove(null);
    try {
      await edgeSession.removeMember(workspaceId, member.userId);
      if (member.userId === me?.id) {
        // Leaving: the workspace and its local data go away, so there is nothing left to show.
        onOpenChange(false);
        await syncEdgeWorkspaces().catch(() => undefined);
        return;
      }
      await load(workspaceId);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusyUserId(null);
    }
  };

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!workspaceId || !inviteEmail.trim()) return;
    setInviting(true);
    setInvitation(null);
    setCopied(false);
    try {
      setInvitation(await edgeSession.createInvitation(workspaceId, inviteEmail.trim(), inviteRole));
      setInviteEmail('');
      setError(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setInviting(false);
    }
  };

  const invitationLink = invitation ? buildInvitationLink(invitation.token) : '';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(invitationLink);
      setCopied(true);
    } catch {
      setError('Could not copy. Select the link and copy it by hand.');
    }
  };

  const inputClass =
    'min-h-11 min-w-0 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 text-sm text-[var(--muse-text-primary)]';

  return (
    <Dialog open={server !== null} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="space-y-4" data-testid="workspace-members-modal">
        <DialogHeader>
          <DialogTitle>Members of {server?.name ?? 'workspace'}</DialogTitle>
          <DialogDescription>
            Owners can invite people, change roles and connect apps. Members can use the workspace.
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <p role="alert" className="rounded-[var(--muse-radius-md)] border border-[var(--status-red-500)]/40 bg-[var(--status-red-500)]/10 px-3 py-2 text-xs text-[var(--muse-text-primary)]">
            {error}
          </p>
        ) : null}

        {members === null && !error ? (
          <div className="flex items-center gap-2 text-sm text-[var(--muse-text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Loading members…</span>
          </div>
        ) : null}

        {members ? (
          <ul className="space-y-2" aria-label="Workspace members">
            {members.map((member) => {
              const isMe = member.userId === me?.id;
              const busy = busyUserId === member.userId;
              const label = member.email ?? 'No email on record';
              return (
                <li
                  key={member.userId}
                  data-testid="workspace-member-row"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3"
                >
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {label}
                      {isMe ? <span className="ml-2 text-xs text-[var(--muse-text-muted)]">You</span> : null}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isOwner ? (
                      <select
                        aria-label={`Role for ${label}`}
                        value={member.role}
                        disabled={busy}
                        onChange={(e) => void handleRoleChange(member, e.target.value === 'owner' ? 'owner' : 'member')}
                        className="min-h-11 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-surface)] px-2 text-xs text-[var(--muse-text-primary)]"
                      >
                        <option value="owner">Owner</option>
                        <option value="member">Member</option>
                      </select>
                    ) : (
                      <span className="px-2 text-xs capitalize text-[var(--muse-text-secondary)]">{member.role}</span>
                    )}
                    {confirmRemove === member.userId ? (
                      <>
                        <Button variant="danger" size="sm" disabled={busy} onClick={() => void handleRemove(member)}>
                          {isMe ? 'Confirm leave' : 'Confirm remove'}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setConfirmRemove(null)}>
                          Cancel
                        </Button>
                      </>
                    ) : isMe ? (
                      <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirmRemove(member.userId)}>
                        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Leave</span>
                      </Button>
                    ) : isOwner ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={busy}
                        aria-label={`Remove ${label}`}
                        onClick={() => setConfirmRemove(member.userId)}
                        className="text-[var(--status-red-500)] hover:bg-[var(--status-red-500)]/15 hover:text-[var(--status-red-500)]"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}

        {isOwner ? (
          <form onSubmit={(e) => void handleInvite(e)} className="space-y-2 border-t border-[var(--muse-border)] pt-4">
            <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Invite someone</span>
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="name@example.com"
                aria-label="Email address to invite"
                className={`${inputClass} flex-1`}
              />
              <select
                aria-label="Role for the invited person"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value === 'owner' ? 'owner' : 'member')}
                className={inputClass}
              >
                <option value="member">Member</option>
                <option value="owner">Owner</option>
              </select>
              <Button type="submit" variant="primary" disabled={inviting || !inviteEmail.trim()}>
                {inviting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : 'Create invitation'}
              </Button>
            </div>
            {invitation ? (
              <div
                data-testid="invitation-link-panel"
                className="space-y-2 rounded-[var(--muse-radius-lg)] border border-[var(--brand-violet-500)]/40 bg-[var(--brand-violet-600)]/10 p-3"
              >
                <p className="text-xs text-[var(--muse-text-secondary)]">
                  Send this link to <strong>{invitation.email}</strong>. It works once, only for that email address, until{' '}
                  {new Date(invitation.expiresAt).toLocaleDateString()}. It is shown only now.
                </p>
                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    value={invitationLink}
                    aria-label="Invitation link"
                    onFocus={(e) => e.currentTarget.select()}
                    className={`${inputClass} flex-1 font-mono text-xs`}
                  />
                  <Button type="button" variant="secondary" size="sm" onClick={() => void handleCopy()}>
                    {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </Button>
                </div>
              </div>
            ) : null}
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
