import { useStore } from '@nanostores/react';
import {
  Archive,
  ArchiveRestore,
  ChevronRight,
  Edit3,
  MessageSquare,
  Mic,
  MoreHorizontal,
  Pin,
  PinOff,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';

import {
  Button,
  CompanionArtwork,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  GroupAvatarCollage,
  showToast,
  type GroupAvatarMember,
} from '@glassreef/ui/components/ui';
import type { CompanionRow, ConversationRow } from '@glassreef/core/lib/db/schema';
import type { RoomMemberDto } from '@glassreef/core/lib/protocol/dtos';
import {
  $archivedConversations,
  $companions,
  $preferences,
  $recentFeed,
  $streamingPhaseByConversation,
  archiveConversation,
  conversationMapKey,
  deleteConversation,
  openCompanionMainChat,
  pinConversation,
  renameConversation,
  unarchiveConversation,
  undoArchive,
} from '@glassreef/core/store';

export interface ChatsHubViewProps {
  selectedConversationKey?: string | null;
  onOpenChat: (profileName: string, sessionKey: string) => void;
  onOpenRoom: (roomId: string) => void;
  onOpenCompanionProfile: (profileName: string) => void;
  onOpenVoice: (profileName: string) => void;
  onCreateRoom: () => void;
}

const CHANNEL_BADGES: Readonly<Record<string, string>> = {
  telegram: 'Telegram',
  discord: 'Discord',
  slack: 'Slack',
  whatsapp: 'WhatsApp',
  signal: 'Signal',
  cron: 'Routine',
  automation: 'Routine',
};

function formatRelativeTime(ms: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function parseRoomMembers(
  conv: ConversationRow,
  companionsByProfile: ReadonlyMap<string, CompanionRow>,
): GroupAvatarMember[] {
  if (!conv.roomMembersJson) return [];
  try {
    const parsed = JSON.parse(conv.roomMembersJson) as RoomMemberDto[];
    return parsed.map((m, idx) => {
      const profile = m.profile ?? m.handle ?? `member-${idx}`;
      const comp = companionsByProfile.get(profile);
      return {
        id: m.member_id ?? profile,
        name: comp?.displayName ?? m.display_name ?? profile,
        avatarUrl: comp?.avatarDataUrl,
      };
    });
  } catch {
    return [];
  }
}

export function ChatsHubView({
  selectedConversationKey,
  onOpenChat,
  onOpenRoom,
  onOpenCompanionProfile,
  onOpenVoice,
  onCreateRoom,
}: ChatsHubViewProps) {
  const companions = useStore($companions);
  const recentFeed = useStore($recentFeed);
  const archived = useStore($archivedConversations);
  const streamingPhases = useStore($streamingPhaseByConversation);
  const prefs = useStore($preferences);

  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ConversationRow | null>(null);
  const [renameText, setRenameText] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ConversationRow | null>(null);

  const companionsByProfile = useMemo(
    () => new Map(companions.map((c) => [c.profileName, c])),
    [companions],
  );

  const workingProfiles = useMemo(() => {
    const set = new Set<string>();
    for (const conv of recentFeed) {
      if (conv.running || streamingPhases[conversationMapKey(conv.profileName, conv.sessionKey)]) {
        set.add(conv.profileName);
      }
    }
    return set;
  }, [recentFeed, streamingPhases]);

  const handleOpenCompanionMain = async (profileName: string) => {
    const sessionKey = await openCompanionMainChat(profileName);
    if (sessionKey) {
      onOpenChat(profileName, sessionKey);
    }
  };

  const handleArchive = async (conv: ConversationRow) => {
    await archiveConversation(conv.profileName, conv.sessionKey);
    showToast({
      title: `Archived "${conv.title}"`,
      description: 'You can restore it anytime from Archived chats.',
      actionLabel: 'Undo',
      onAction: () => {
        void undoArchive();
      },
    });
  };

  const handleConfirmRename = async (e: FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameText.trim()) return;
    await renameConversation(renameTarget.profileName, renameTarget.sessionKey, renameText.trim());
    setRenameTarget(null);
    setRenameText('');
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    await deleteConversation(deleteTarget.profileName, deleteTarget.sessionKey);
    setDeleteTarget(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-[var(--muse-bg)] px-4 py-5 text-[var(--muse-text-primary)]">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        {/* Companion Portrait Carousel */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--muse-text-secondary)]">
              Companions
            </h2>
            <Button variant="ghost" size="sm" onClick={() => setDirectoryOpen(true)}>
              All Companions
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          <div className="flex gap-3 overflow-x-auto pb-2">
            {companions.map((comp) => {
              const isWorking = workingProfiles.has(comp.profileName);
              return (
                <div
                  key={comp.profileName}
                  className={`group relative h-[200px] w-[150px] shrink-0 overflow-hidden rounded-[var(--muse-radius-card)] border transition-all ${
                    comp.active
                      ? 'border-[var(--brand-violet-500)] ring-2 ring-[var(--brand-violet-500)]/30'
                      : 'border-[var(--muse-border)] hover:border-[var(--brand-violet-500)]/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleOpenCompanionMain(comp.profileName)}
                    className="relative block h-full w-full text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-violet-500)]"
                  >
                    <CompanionArtwork
                      name={comp.displayName}
                      seed={comp.profileName}
                      src={comp.avatarDataUrl}
                      size="portrait"
                      className="h-full w-full rounded-none border-0"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/90 via-black/55 to-transparent"
                    />
                    {isWorking && (
                      <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/75 px-2 py-0.5 text-[11px] font-medium text-[var(--status-green-500)] backdrop-blur-sm">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--status-green-500)]" />
                        Working
                      </span>
                    )}
                    <div className="absolute inset-x-2.5 bottom-2.5 space-y-0.5">
                      <div className="truncate text-sm font-semibold text-white">
                        {comp.displayName}
                      </div>
                      {comp.description ? (
                        <div className="line-clamp-2 text-[11px] leading-snug text-stone-300">
                          {comp.description}
                        </div>
                      ) : null}
                    </div>
                  </button>

                  {/* Companion Quick Menu */}
                  <div className="absolute right-1 top-1">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          aria-label={`${comp.displayName} actions`}
                          className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm hover:bg-black/75 cursor-pointer"
                        >
                          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onSelect={() => void handleOpenCompanionMain(comp.profileName)}
                        >
                          <MessageSquare className="h-4 w-4" aria-hidden="true" />
                          Main Chat
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => onOpenVoice(comp.profileName)}>
                          <Mic className="h-4 w-4" aria-hidden="true" />
                          Voice Chat
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => onOpenCompanionProfile(comp.profileName)}>
                          <User className="h-4 w-4" aria-hidden="true" />
                          Profile &amp; Mind
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Unified Recent Feed */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--muse-text-secondary)]">
              Recent
            </h2>
            <Button variant="pill" size="pill" onClick={onCreateRoom}>
              <Users className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
              New Group Chat
            </Button>
          </div>

          {recentFeed.length === 0 ? (
            <div className="rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-surface)] p-6 text-center text-sm text-[var(--muse-text-secondary)]">
              Tap any companion above to start chatting, or create a Multi-Agent Group Room.
            </div>
          ) : (
            <div className="space-y-1.5">
              {recentFeed.map((conv) => {
                const mapKey = conversationMapKey(conv.profileName, conv.sessionKey);
                const isSelected = selectedConversationKey === mapKey || selectedConversationKey === conv.roomId;
                const comp = companionsByProfile.get(conv.profileName);
                const livePhase = streamingPhases[mapKey];
                const channelBadge = conv.source
                  ? CHANNEL_BADGES[conv.source.toLowerCase()]
                  : undefined;

                return (
                  <div
                    key={mapKey}
                    className={`group flex items-center gap-2 rounded-[var(--muse-radius-lg)] border p-2 transition-colors ${
                      isSelected
                        ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)]/12'
                        : 'border-[var(--muse-border)]/70 bg-[var(--muse-surface)] hover:border-[var(--muse-border)] hover:bg-[var(--muse-card)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        conv.isRoom
                          ? onOpenRoom(conv.roomId ?? conv.sessionKey)
                          : onOpenChat(conv.profileName, conv.sessionKey)
                      }
                      className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-1.5 text-left cursor-pointer"
                    >
                      {conv.isRoom ? (
                        <GroupAvatarCollage
                          members={parseRoomMembers(conv, companionsByProfile)}
                          size="md"
                        />
                      ) : (
                        <CompanionArtwork
                          name={comp?.displayName ?? conv.profileName}
                          seed={conv.profileName}
                          src={comp?.avatarDataUrl}
                          size="md"
                          isWorking={conv.running || Boolean(livePhase)}
                        />
                      )}

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-sm font-semibold text-[var(--muse-text-primary)]">
                              {conv.title}
                            </span>
                            {conv.pinned ? (
                              <Pin
                                className="h-3.5 w-3.5 shrink-0 text-[var(--brand-violet-500)]"
                                aria-label="Pinned"
                              />
                            ) : null}
                            {channelBadge ? (
                              <span className="shrink-0 rounded-full bg-[var(--muse-pill-solid)] px-2 py-0.5 text-[10px] font-semibold text-[var(--muse-text-secondary)]">
                                {channelBadge}
                              </span>
                            ) : null}
                          </div>
                          <span className="shrink-0 text-[11px] text-[var(--muse-text-muted)] tabular-nums">
                            {formatRelativeTime(conv.updatedAt)}
                          </span>
                        </div>

                        {livePhase ? (
                          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--status-green-500)]">
                            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--status-green-500)]" />
                            <span className="truncate">{livePhase}</span>
                          </div>
                        ) : prefs.showMessagePreviews && conv.preview ? (
                          <div className="truncate text-xs text-[var(--muse-text-secondary)]">
                            {conv.preview}
                          </div>
                        ) : (
                          <div className="truncate text-xs text-[var(--muse-text-muted)]">
                            {conv.isRoom ? 'Group Room' : comp?.displayName ?? conv.profileName}
                          </div>
                        )}
                      </div>
                    </button>

                    {/* Row Overflow Menu */}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Actions for ${conv.title}`}
                        >
                          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onSelect={() =>
                            void pinConversation(conv.profileName, conv.sessionKey, !conv.pinned)
                          }
                        >
                          {conv.pinned ? (
                            <>
                              <PinOff className="h-4 w-4" aria-hidden="true" />
                              Unpin
                            </>
                          ) : (
                            <>
                              <Pin className="h-4 w-4" aria-hidden="true" />
                              Pin to top
                            </>
                          )}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => {
                            setRenameTarget(conv);
                            setRenameText(conv.title);
                          }}
                        >
                          <Edit3 className="h-4 w-4" aria-hidden="true" />
                          Rename
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void handleArchive(conv)}>
                          <Archive className="h-4 w-4" aria-hidden="true" />
                          Archive
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          destructive
                          onSelect={() => setDeleteTarget(conv)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                );
              })}
            </div>
          )}

          {/* Archived Chats Entry */}
          <button
            type="button"
            onClick={() => setArchivedOpen(true)}
            className="flex min-h-11 w-full items-center justify-between rounded-[var(--muse-radius-md)] border border-[var(--muse-border)]/70 bg-[var(--muse-surface)] px-4 text-xs font-medium text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)] cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Archive className="h-4 w-4" aria-hidden="true" />
              Archived chats ({archived.length})
            </span>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </section>
      </div>

      {/* CompanionDirectoryModal */}
      <Dialog open={directoryOpen} onOpenChange={setDirectoryOpen}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>All Companions</DialogTitle>
            <DialogDescription>
              Jump directly into any companion&apos;s Main Chat, Voice Chat, or Profile &amp; Mind.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {companions.map((comp) => (
              <div
                key={comp.profileName}
                className="flex items-center justify-between gap-3 rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <CompanionArtwork
                    name={comp.displayName}
                    seed={comp.profileName}
                    src={comp.avatarDataUrl}
                    size="md"
                    isWorking={workingProfiles.has(comp.profileName)}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[var(--muse-text-primary)]">
                      {comp.displayName}
                    </div>
                    <div className="truncate text-xs text-[var(--muse-text-secondary)]">
                      {comp.description ?? comp.model ?? comp.profileName}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="primary"
                    size="icon"
                    aria-label={`Chat with ${comp.displayName}`}
                    onClick={() => {
                      setDirectoryOpen(false);
                      void handleOpenCompanionMain(comp.profileName);
                    }}
                  >
                    <MessageSquare className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={`Voice chat with ${comp.displayName}`}
                    onClick={() => {
                      setDirectoryOpen(false);
                      onOpenVoice(comp.profileName);
                    }}
                  >
                    <Mic className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`${comp.displayName} profile`}
                    onClick={() => {
                      setDirectoryOpen(false);
                      onOpenCompanionProfile(comp.profileName);
                    }}
                  >
                    <User className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* ArchivedChatsModal */}
      <Dialog open={archivedOpen} onOpenChange={setArchivedOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Archived Chats</DialogTitle>
            <DialogDescription>
              Restore archived conversations back to your Recent list or delete them permanently.
            </DialogDescription>
          </DialogHeader>
          {archived.length === 0 ? (
            <p className="rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-5 text-center text-xs text-[var(--muse-text-muted)]">
              No archived chats.
            </p>
          ) : (
            <div className="space-y-2">
              {archived.map((conv) => (
                <div
                  key={conversationMapKey(conv.profileName, conv.sessionKey)}
                  className="flex items-center justify-between gap-2 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-[var(--muse-text-primary)]">
                      {conv.title}
                    </div>
                    <div className="truncate text-xs text-[var(--muse-text-muted)]">
                      {conv.profileName} · {formatRelativeTime(conv.updatedAt)}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void unarchiveConversation(conv.profileName, conv.sessionKey)}
                    >
                      <ArchiveRestore className="h-4 w-4" aria-hidden="true" />
                      Restore
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${conv.title}`}
                      onClick={() => setDeleteTarget(conv)}
                    >
                      <Trash2 className="h-4 w-4 text-[var(--status-red-500)]" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Rename Conversation Dialog */}
      <Dialog open={renameTarget !== null} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Rename Conversation</DialogTitle>
            <DialogDescription>Choose a clear title for this thread.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleConfirmRename(e)} className="space-y-4">
            <input
              type="text"
              value={renameText}
              onChange={(e) => setRenameText(e.target.value)}
              aria-label="Conversation title"
              className="min-h-11 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3.5 text-sm text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              autoFocus
            />
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setRenameTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={!renameText.trim()}>
                Save Title
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Delete Conversation?</DialogTitle>
            <DialogDescription>
              &ldquo;{deleteTarget?.title}&rdquo; will be permanently deleted from this server and
              cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void handleConfirmDelete()}>
              Delete Permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
