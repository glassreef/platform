import { useStore } from '@nanostores/react';
import {
  ArrowLeft,
  ArrowUp,
  Check,
  Copy,
  Edit3,
  Link2,
  MoreHorizontal,
  Play,
  ShieldAlert,
  Square,
  StopCircle,
  Trash2,
  Users,
  Volume2,
} from 'lucide-react';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';

import {
  Button,
  CompanionArtwork,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  GroupAvatarCollage,
  type GroupAvatarMember,
} from '@glassreef/ui/components/ui';
import { EditorialMarkdown } from '../chats/EditorialMarkdown';
import type {
  FederationPeerAgentDto,
  FederationPeerDto,
} from '@glassreef/core/lib/network/cloud-studio-client';
import { readString, type JsonObject, type RoomEventDto } from '@glassreef/core/lib/protocol/dtos';
import {
  $activeServer,
  $companions,
  $preferences,
  $roomEventsById,
  $rooms,
  $roomStateById,
  $speakingMessageId,
  continueRoom,
  fetchFederationPeerAgents,
  fetchFederationPeers,
  openRoom,
  resolveRoomAction,
  sendFederatedRoomMessageAction,
  sendRoomMessage,
  speakMessage,
  stopRoom,
  stopSpeaking,
  updatePreferences,
} from '@glassreef/core/store';

import {
  DisbandRoomDialog,
  EditRoomMembersDialog,
  RenameRoomDialog,
} from './RoomManageDialogs';

export interface RoomConversationViewProps {
  roomId: string;
  onBack?: () => void;
  onDeleted?: () => void;
}

function extractEventText(event: RoomEventDto): string {
  const payload = event.payload;
  return (
    readString(payload['text']) ??
    readString(payload['content']) ??
    readString(payload['message']) ??
    ''
  );
}

export function RoomConversationView({
  roomId,
  onBack,
  onDeleted,
}: RoomConversationViewProps) {
  const activeServer = useStore($activeServer);
  const companions = useStore($companions);
  const rooms = useStore($rooms);
  const roomEventsById = useStore($roomEventsById);
  const roomStateById = useStore($roomStateById);
  const prefs = useStore($preferences);
  const speakingMessageId = useStore($speakingMessageId);

  const [input, setInput] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [editMembersOpen, setEditMembersOpen] = useState(false);
  const [disbandOpen, setDisbandOpen] = useState(false);
  const [federationPeers, setFederationPeers] = useState<readonly FederationPeerDto[]>([]);
  const [selectedPeerId, setSelectedPeerId] = useState<string>('');
  const [remotePeerAgents, setRemotePeerAgents] = useState<readonly FederationPeerAgentDto[]>([]);
  const [remoteAgentsLoading, setRemoteAgentsLoading] = useState(false);
  const [peerRelayNotice, setPeerRelayNotice] = useState<string | null>(null);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void openRoom(roomId);
  }, [roomId]);

  useEffect(() => {
    let cancelled = false;
    if (!activeServer || activeServer.isDemo) {
      setFederationPeers([]);
      return;
    }
    void fetchFederationPeers()
      .then((res) => {
        if (!cancelled) {
          setFederationPeers((res.peers ?? []).filter((p) => p.status === 'active'));
        }
      })
      .catch(() => {
        if (!cancelled) setFederationPeers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeServer?.id, roomId]);

  useEffect(() => {
    let cancelled = false;
    if (!selectedPeerId) {
      setRemotePeerAgents([]);
      return;
    }
    const peer = federationPeers.find((p) => p.peer_tenant_id === selectedPeerId);
    if (!peer) {
      setRemotePeerAgents([]);
      return;
    }
    setRemoteAgentsLoading(true);
    void fetchFederationPeerAgents(peer.peer_id)
      .then((res) => {
        if (!cancelled) {
          setRemotePeerAgents(res.agents ?? []);
        }
      })
      .catch(() => {
        if (!cancelled) setRemotePeerAgents([]);
      })
      .finally(() => {
        if (!cancelled) setRemoteAgentsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPeerId, federationPeers]);

  const room = useMemo(
    () => rooms.find((r) => r.room_id === roomId) ?? null,
    [rooms, roomId],
  );

  const events = roomEventsById[roomId] ?? [];
  const driverStatus = roomStateById[roomId];
  const pendingActions = driverStatus?.pending_actions ?? [];

  const companionsByProfile = useMemo(
    () => new Map(companions.map((c) => [c.profileName, c])),
    [companions],
  );

  const avatarMembers: GroupAvatarMember[] = useMemo(() => {
    if (!room) return [];
    return room.members.map((m, idx) => {
      const profile = m.profile ?? m.handle ?? `member-${idx}`;
      const comp = companionsByProfile.get(profile);
      return {
        id: m.member_id ?? profile,
        name: comp?.displayName ?? m.display_name ?? profile,
        avatarUrl: comp?.avatarDataUrl,
      };
    });
  }, [room, companionsByProfile]);

  const IDLE_ACTIVITY_STATUSES = new Set([
    'idle',
    'done',
    'completed',
    'ready',
    'waiting',
    'paused',
    'stopped',
  ]);

  const activeMemberEntries = (driverStatus?.member_activity ?? []).filter((a) => {
    const normalized = a.status?.trim().toLowerCase();
    return Boolean(normalized && !IDLE_ACTIVITY_STATUSES.has(normalized));
  });

  const activeMemberLabel = activeMemberEntries
    .map((a) => {
      const matched = room?.members.find(
        (m) => m.member_id === a.member_id || m.profile === a.member_id || m.handle === a.member_id,
      );
      const profileKey = matched?.profile ?? matched?.handle ?? a.member_id ?? '';
      const label =
        companionsByProfile.get(profileKey)?.displayName ??
        matched?.display_name ??
        matched?.profile ??
        a.member_id ??
        'Agent';
      return a.tool ? `${label} (${a.tool})` : label;
    })
    .join(', ');

  // `driverStatus.running` stays `true` while the room's background driver process is alive.
  // Only show the live thinking/discussing pill when the driver is actively `working` or a
  // member has a non-idle activity status.
  const isWorking = driverStatus?.working === true || activeMemberEntries.length > 0;

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
  }, [events.length, isWorking]);

  const insertMention = (handle: string) => {
    setInput((prev) => {
      const spacer = prev.length > 0 && !prev.endsWith(' ') ? ' ' : '';
      return `${prev}${spacer}@${handle} `;
    });
    inputRef.current?.focus();
  };

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed) return;
    setInput('');
    setPeerRelayNotice(null);
    await sendRoomMessage(roomId, trimmed);
    if (selectedPeerId) {
      const targetPeer = federationPeers.find((p) => p.peer_tenant_id === selectedPeerId);
      try {
        await sendFederatedRoomMessageAction(roomId, {
          peer_tenant_id: selectedPeerId,
          text: trimmed,
          room_name: room?.name ?? roomId,
        });
        setPeerRelayNotice(`Relayed to ${targetPeer?.peer_name ?? selectedPeerId}`);
      } catch (err) {
        setPeerRelayNotice(
          `Local sent; peer relay failed: ${err instanceof Error ? err.message : 'unreachable'}`,
        );
      }
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleRoomAction = async (action: JsonObject, choice: string) => {
    await resolveRoomAction(roomId, action, choice);
  };

  if (!room) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--muse-bg)] p-6 text-sm text-[var(--muse-text-secondary)]">
        Room not found or has been disbanded.
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--muse-bg)] text-[var(--muse-text-primary)]">
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--muse-border)] bg-[var(--muse-surface)] px-3 py-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          {onBack && (
            <Button
              variant="ghost"
              size="icon"
              onClick={onBack}
              aria-label="Back to chats"
              className="md:hidden"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Button>
          )}
          <GroupAvatarCollage members={avatarMembers} size="sm" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-sm font-semibold text-[var(--muse-text-primary)]">
                {room.name}
              </h1>
              {federationPeers.length > 0 && (
                <span
                  title={federationPeers.map((p) => `${p.peer_name} (${p.peer_tenant_id})`).join(', ')}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--status-green-500)]/35 bg-[var(--status-green-500)]/10 px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--status-green-400)]"
                >
                  <Link2 className="h-3 w-3" aria-hidden="true" />
                  Peered: {federationPeers.map((p) => p.peer_name).join(', ')}
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-[var(--muse-text-secondary)]">
              {avatarMembers.map((m) => m.name).join(', ')}
            </p>
          </div>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Room options">
              <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuCheckboxItem
              checked={prefs.readRepliesAloud}
              onCheckedChange={(checked) =>
                updatePreferences({ readRepliesAloud: checked === true })
              }
            >
              <Volume2 className="h-4 w-4" aria-hidden="true" />
              Read Replies Aloud
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setRenameOpen(true)}>
              <Edit3 className="h-4 w-4" aria-hidden="true" />
              Rename Room
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setEditMembersOpen(true)}>
              <Users className="h-4 w-4" aria-hidden="true" />
              Edit Members
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void stopRoom(roomId)}>
              <StopCircle className="h-4 w-4" aria-hidden="true" />
              Stop Companions
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={() => setDisbandOpen(true)}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Delete Room
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {/* Message Stream */}
      <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
          {events.map((event) => {
            const text = extractEventText(event);
            if (!text) return null;

            const isUser = event.kind === 'user_message' || event.actor.kind === 'user';
            if (isUser) {
              return (
                <div key={event.event_id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-[var(--muse-radius-card)] bg-[var(--brand-violet-600)] px-4 py-3 text-sm leading-relaxed text-white shadow-sm">
                    <div className="whitespace-pre-wrap break-words">{text}</div>
                  </div>
                </div>
              );
            }

            const profile = event.actor.profile ?? event.actor.id;
            const comp = companionsByProfile.get(profile);
            const displayName = comp?.displayName ?? event.actor.display_name ?? profile;
            const isSpeakingThis = speakingMessageId === event.event_id;

            return (
              <article key={event.event_id} className="flex items-start gap-3">
                <CompanionArtwork
                  name={displayName}
                  seed={profile}
                  src={comp?.avatarDataUrl}
                  size="sm"
                  className="mt-0.5"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-xs font-semibold text-[var(--accent-amber-500)]">
                    {displayName}
                  </div>
                  <EditorialMarkdown content={text} serverBaseUrl={activeServer?.baseUrl} />
                  <div className="flex items-center gap-1 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void handleCopy(event.event_id, text)}
                      aria-label={`Copy message from ${displayName}`}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-2.5 text-xs text-[var(--muse-text-muted)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)] cursor-pointer"
                    >
                      {copiedId === event.event_id ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[var(--status-green-500)]" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          Copy
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        isSpeakingThis
                          ? stopSpeaking()
                          : speakMessage(event.event_id, text, profile)
                      }
                      aria-label={isSpeakingThis ? 'Stop reading aloud' : `Read ${displayName}'s reply aloud`}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-2.5 text-xs text-[var(--muse-text-muted)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)] cursor-pointer"
                    >
                      {isSpeakingThis ? (
                        <>
                          <Square className="h-3.5 w-3.5 text-[var(--brand-violet-500)]" aria-hidden="true" />
                          Stop
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Speak
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}

          {/* Room Pending Action Cards (approval / retry / discard) */}
          {pendingActions.map((action, idx) => {
            const actionKind = readString(action['kind']) ?? 'approval';
            const actionTitle =
              readString(action['title']) ??
              readString(action['summary']) ??
              `Room ${actionKind} action required`;
            const actionDetail = readString(action['detail']) ?? readString(action['command']);

            return (
              <div
                key={`room-action-${idx}-${actionTitle}`}
                className="rounded-[var(--muse-radius-card)] border border-[var(--status-amber-500)]/45 bg-[var(--muse-surface)] p-4 space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <ShieldAlert
                    className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-amber-500)]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-1">
                    <div className="text-sm font-semibold text-[var(--muse-text-primary)]">
                      {actionTitle}
                    </div>
                    {actionDetail ? (
                      <pre className="overflow-x-auto rounded bg-[var(--muse-bg)] p-2 font-mono text-xs text-[var(--muse-text-secondary)]">
                        {actionDetail}
                      </pre>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void handleRoomAction(action, 'approve')}
                  >
                    Approve
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleRoomAction(action, 'retry')}
                  >
                    Retry
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => void handleRoomAction(action, 'discard')}
                  >
                    Discard
                  </Button>
                </div>
              </div>
            );
          })}

          {/* Round-Limit Continue Card */}
          {driverStatus?.blocked && pendingActions.length === 0 && (
            <div className="flex items-center justify-between gap-3 rounded-[var(--muse-radius-card)] border border-[var(--brand-violet-500)]/40 bg-[var(--muse-surface)] px-4 py-3">
              <span className="text-xs text-[var(--muse-text-secondary)]">
                Agents paused at the discussion round limit.
              </span>
              <Button variant="primary" size="sm" onClick={() => void continueRoom(roomId)}>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Continue
              </Button>
            </div>
          )}

          {/* Room Thinking Pill */}
          {isWorking && (
            <div className="inline-flex w-fit items-center gap-2 rounded-full border border-[var(--brand-violet-500)]/35 bg-[var(--brand-violet-600)]/15 px-3.5 py-1.5 text-xs font-medium text-[var(--brand-violet-200)]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--brand-violet-500)]" />
              <span>
                {activeMemberLabel ? `${activeMemberLabel} thinking…` : 'Agents are discussing…'}
              </span>
            </div>
          )}

          <div ref={bottomRef} className="h-2" />
        </div>
      </div>

      {/* Mention Bar + Composer */}
      <div className="border-t border-[var(--muse-border)] bg-[var(--muse-surface)] px-3 py-3 sm:px-5">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-2">
          {/* @all / @handle Mention Pills */}
          <div className="flex flex-wrap gap-1.5 py-0.5">
            <button
              type="button"
              onClick={() => insertMention('all')}
              className="min-h-9 shrink-0 rounded-full border border-[var(--brand-violet-500)]/40 bg-[var(--glassreef-accent-soft,rgba(124,58,237,0.15))] px-2.5 py-1 text-xs font-semibold text-[var(--glassreef-accent-text,var(--brand-violet-200))] hover:opacity-90 cursor-pointer"
            >
              @all
            </button>
            {room.members.map((m, idx) => {
              const handle = m.handle ?? m.profile ?? `member${idx}`;
              return (
                <button
                  key={`${m.member_id ?? handle}:${idx}`}
                  type="button"
                  onClick={() => insertMention(handle)}
                  className="min-h-9 shrink-0 rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] px-2.5 py-1 text-xs font-medium text-[var(--muse-text-secondary)] hover:border-[var(--brand-violet-500)] hover:text-[var(--muse-text-primary)] cursor-pointer"
                >
                  @{handle}
                </button>
              );
            })}
            {federationPeers.length > 0 && (
              <label className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-[var(--status-green-500)]/35 bg-[var(--muse-card)] px-2.5 py-1 text-xs text-[var(--muse-text-secondary)]">
                <Link2 className="h-3.5 w-3.5 text-[var(--status-green-400)]" aria-hidden="true" />
                <select
                  aria-label="Relay message to peered reef"
                  value={selectedPeerId}
                  onChange={(e) => setSelectedPeerId(e.target.value)}
                  className="bg-transparent text-xs text-[var(--muse-text-primary)] focus:outline-none"
                >
                  <option value="">Local Room Only</option>
                  {federationPeers.map((p) => (
                    <option key={p.peer_id} value={p.peer_tenant_id}>
                      Relay → {p.peer_name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {selectedPeerId ? (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--muse-text-muted)]">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--status-green-400)]">
                Remote bots:
              </span>
              {remoteAgentsLoading ? (
                <span>Loading Agent Card…</span>
              ) : remotePeerAgents.length > 0 ? (
                remotePeerAgents.map((ra, idx) => (
                  <button
                    key={`${ra.profile}:${idx}`}
                    type="button"
                    title={ra.role || ra.display_name}
                    onClick={() => insertMention(ra.profile)}
                    className="rounded-full border border-[var(--status-green-500)]/35 bg-[var(--status-green-500)]/10 px-2 py-0.5 font-mono text-[11px] text-[var(--status-green-300)] hover:opacity-90 cursor-pointer"
                  >
                    @{ra.profile}
                  </button>
                ))
              ) : (
                <span>No remote agents advertised in Agent Card</span>
              )}
            </div>
          ) : null}
          {peerRelayNotice ? (
            <div className="font-mono text-[11px] text-[var(--muse-text-muted)]">
              {peerRelayNotice}
            </div>
          ) : null}

          <div className="flex items-end gap-2 rounded-[var(--muse-radius-xl)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-2 focus-within:border-[var(--brand-violet-500)]">
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={`Message ${room.name}...`}
              aria-label="Room message input"
              className="max-h-40 min-h-11 flex-1 resize-none bg-transparent px-2 py-2.5 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:outline-none"
            />
            {isWorking && !input.trim() ? (
              <Button
                variant="danger"
                size="icon"
                aria-label="Stop companions"
                onClick={() => void stopRoom(roomId)}
              >
                <Square className="h-4 w-4 fill-current" aria-hidden="true" />
              </Button>
            ) : (
              <Button
                variant="primary"
                size="icon"
                aria-label="Send room message"
                disabled={!input.trim()}
                onClick={() => void handleSend()}
              >
                <ArrowUp className="h-5 w-5" aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Room Management Dialogs */}
      <RenameRoomDialog open={renameOpen} onOpenChange={setRenameOpen} room={room} />
      <EditRoomMembersDialog
        open={editMembersOpen}
        onOpenChange={setEditMembersOpen}
        room={room}
      />
      <DisbandRoomDialog
        open={disbandOpen}
        onOpenChange={setDisbandOpen}
        room={room}
        onDisbanded={onDeleted}
      />
    </div>
  );
}
