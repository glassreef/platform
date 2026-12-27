import { useStore } from '@nanostores/react';
import {
  Archive,
  ArchiveRestore,
  Check,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  showToast,
} from '@glassreef/ui/components/ui';
import type { CompanionRow, ConversationRow } from '@glassreef/core/lib/db/schema';
import {
  $archivedConversations,
  $conversations,
  $streamingPhaseByConversation,
  archiveConversation,
  conversationMapKey,
  createSideChat,
  deleteConversation,
  openCompanionMainChat,
  pinConversation,
  renameConversation,
  unarchiveConversation,
} from '@glassreef/core/store';

export interface SideChatsPeekPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companion: CompanionRow;
  activeSessionKey?: string;
  onSelectChat: (profileName: string, sessionKey: string) => void;
}

export function SideChatsPeekPanel({
  open,
  onOpenChange,
  companion,
  activeSessionKey,
  onSelectChat,
}: SideChatsPeekPanelProps) {
  const conversations = useStore($conversations);
  const archivedConversations = useStore($archivedConversations);
  const streamingPhases = useStore($streamingPhaseByConversation);
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const allProfileChats = useMemo(
    () =>
      [...conversations, ...archivedConversations]
        .filter((c) => !c.isRoom && c.profileName === companion.profileName)
        .toSorted((a, b) => b.updatedAt - a.updatedAt),
    [conversations, archivedConversations, companion.profileName],
  );

  const activeTotalCount = useMemo(
    () => allProfileChats.filter((c) => !c.archived).length,
    [allProfileChats],
  );
  const archivedTotalCount = useMemo(
    () => allProfileChats.filter((c) => c.archived).length,
    [allProfileChats],
  );

  const visibleChats = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allProfileChats
      .filter((c) => (showArchived ? c.archived : !c.archived))
      .filter(
        (c) =>
          !q ||
          c.title.toLowerCase().includes(q) ||
          (c.preview?.toLowerCase().includes(q) ?? false),
      );
  }, [allProfileChats, showArchived, query]);

  const activeNow = useMemo(
    () =>
      showArchived
        ? []
        : visibleChats.filter(
            (c) =>
              c.running || Boolean(streamingPhases[conversationMapKey(c.profileName, c.sessionKey)]),
          ),
    [visibleChats, streamingPhases, showArchived],
  );

  const pinned = useMemo(
    () => (showArchived ? [] : visibleChats.filter((c) => c.pinned && !activeNow.includes(c))),
    [visibleChats, activeNow, showArchived],
  );

  const recent = useMemo(
    () => visibleChats.filter((c) => !activeNow.includes(c) && !pinned.includes(c)),
    [visibleChats, activeNow, pinned],
  );

  const isMainSession = (conv: ConversationRow): boolean =>
    Boolean(companion.canonicalSessionId && conv.sessionKey === companion.canonicalSessionId) ||
    conv.title === 'Bot Chat';

  const handleNewChat = async () => {
    setCreating(true);
    try {
      const nextKey = await createSideChat(companion.profileName, 'New Chat');
      onSelectChat(companion.profileName, nextKey);
      onOpenChange(false);
    } catch (err: unknown) {
      showToast({
        title: 'Could not start new chat',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleCommitRename = async (conv: ConversationRow) => {
    const trimmed = renameDraft.trim();
    setRenamingKey(null);
    if (!trimmed || trimmed === conv.title) return;
    try {
      await renameConversation(conv.profileName, conv.sessionKey, trimmed);
      showToast({ title: 'Session renamed', variant: 'success' });
    } catch (err: unknown) {
      showToast({
        title: 'Failed to rename session',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const handleArchiveToggle = async (conv: ConversationRow) => {
    try {
      if (conv.archived) {
        await unarchiveConversation(conv.profileName, conv.sessionKey);
        showToast({ title: 'Session restored', variant: 'success' });
      } else {
        await archiveConversation(conv.profileName, conv.sessionKey);
        showToast({ title: 'Session archived', variant: 'success' });
        if (conv.sessionKey === activeSessionKey) {
          const fallback = await openCompanionMainChat(companion.profileName);
          if (fallback) onSelectChat(companion.profileName, fallback);
        }
      }
    } catch (err: unknown) {
      showToast({
        title: conv.archived ? 'Failed to restore session' : 'Failed to archive session',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const handleDelete = async (conv: ConversationRow) => {
    try {
      await deleteConversation(conv.profileName, conv.sessionKey);
      showToast({ title: 'Session deleted', variant: 'success' });
      if (conv.sessionKey === activeSessionKey) {
        const fallback = await openCompanionMainChat(companion.profileName);
        if (fallback) onSelectChat(companion.profileName, fallback);
      }
    } catch (err: unknown) {
      showToast({
        title: 'Failed to delete session',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const renderRow = (conv: ConversationRow) => {
    const mapKey = conversationMapKey(conv.profileName, conv.sessionKey);
    const livePhase = streamingPhases[mapKey];
    const selected = conv.sessionKey === activeSessionKey;
    const isMain = isMainSession(conv);
    const isRenaming = renamingKey === conv.sessionKey;

    return (
      <div
        key={conv.sessionKey}
        className={`flex min-h-14 w-full items-center gap-2 rounded-[var(--muse-radius-md)] border px-3 py-2 transition-colors ${
          selected
            ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)]/15'
            : 'border-transparent bg-[var(--muse-card)] hover:border-[var(--muse-border)]'
        }`}
      >
        {isRenaming ? (
          <form
            className="flex flex-1 items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void handleCommitRename(conv);
            }}
          >
            <input
              type="text"
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              aria-label="Rename session"
              autoFocus
              className="h-8 min-w-0 flex-1 rounded-md border border-[var(--brand-violet-500)] bg-[var(--muse-bg)] px-2 text-xs text-[var(--muse-text-primary)] focus:outline-none"
            />
            <Button type="submit" variant="ghost" size="icon" aria-label="Save title" className="h-7 w-7">
              <Check className="h-3.5 w-3.5 text-[var(--status-green-500)]" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Cancel rename"
              onClick={() => setRenamingKey(null)}
              className="h-7 w-7"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </form>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                onSelectChat(conv.profileName, conv.sessionKey);
                onOpenChange(false);
              }}
              className="flex min-w-0 flex-1 flex-col gap-0.5 text-left cursor-pointer"
            >
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-medium text-[var(--muse-text-primary)]">
                  {isMain && conv.title === 'Bot Chat' ? 'Main Chat' : conv.title}
                </span>
                {isMain ? (
                  <span className="shrink-0 rounded-full bg-[var(--glassreef-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--glassreef-accent-text)]">
                    Main
                  </span>
                ) : null}
                {conv.pinned ? (
                  <Pin className="h-3 w-3 shrink-0 text-[var(--brand-violet-500)]" aria-hidden="true" />
                ) : null}
              </div>
              {livePhase ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--status-green-500)]">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--status-green-500)]" />
                  {livePhase}
                </span>
              ) : conv.preview ? (
                <span className="truncate text-xs text-[var(--muse-text-secondary)]">
                  {conv.preview}
                </span>
              ) : null}
            </button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Session options for ${conv.title}`}
                  className="h-8 w-8 shrink-0"
                >
                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => {
                    void pinConversation(conv.profileName, conv.sessionKey, !conv.pinned);
                  }}
                >
                  {conv.pinned ? (
                    <>
                      <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Unpin</span>
                    </>
                  ) : (
                    <>
                      <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Pin</span>
                    </>
                  )}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    setRenamingKey(conv.sessionKey);
                    setRenameDraft(conv.title);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Rename</span>
                </DropdownMenuItem>
                {!isMain ? (
                  <>
                    <DropdownMenuItem onSelect={() => void handleArchiveToggle(conv)}>
                      {conv.archived ? (
                        <>
                          <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Restore</span>
                        </>
                      ) : (
                        <>
                          <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Archive</span>
                        </>
                      )}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => void handleDelete(conv)}
                      className="text-[var(--status-red-500)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Delete</span>
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </div>
    );
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>{companion.displayName} · Sessions</SheetTitle>
          <SheetDescription>Switch, rename, pin, archive, or start a focused side chat.</SheetDescription>
        </SheetHeader>

        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muse-text-muted)]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search sessions..."
                aria-label="Search agent sessions"
                className="min-h-11 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] pl-9 pr-3 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              />
            </div>
            <Button
              variant="primary"
              size="sm"
              disabled={creating}
              onClick={() => void handleNewChat()}
            >
              <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
              New
            </Button>
          </div>

          {/* Active | Archived Filter */}
          <div className="inline-flex rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-0.5">
            <button
              type="button"
              onClick={() => setShowArchived(false)}
              className={`rounded-[var(--muse-radius-sm)] px-3 py-1.5 text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                !showArchived
                  ? 'bg-[var(--brand-violet-600)] text-[var(--glassreef-accent-fg,#ffffff)]'
                  : 'text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]'
              }`}
            >
              Active ({activeTotalCount})
            </button>
            <button
              type="button"
              onClick={() => setShowArchived(true)}
              className={`rounded-[var(--muse-radius-sm)] px-3 py-1.5 text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                showArchived
                  ? 'bg-[var(--brand-violet-600)] text-[var(--glassreef-accent-fg,#ffffff)]'
                  : 'text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]'
              }`}
            >
              Archived ({archivedTotalCount})
            </button>
          </div>

          {activeNow.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--status-green-500)]">
                ACTIVE NOW
              </h3>
              <div className="space-y-1.5">{activeNow.map(renderRow)}</div>
            </section>
          )}

          {pinned.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                Pinned
              </h3>
              <div className="space-y-1.5">{pinned.map(renderRow)}</div>
            </section>
          )}

          <section className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              {showArchived ? `Archived (${recent.length})` : `Sessions (${recent.length})`}
            </h3>
            {recent.length === 0 ? (
              <p className="rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4 text-center text-xs text-[var(--muse-text-muted)]">
                {showArchived ? 'No archived sessions.' : 'No matching sessions found.'}
              </p>
            ) : (
              <div className="space-y-1.5">{recent.map(renderRow)}</div>
            )}
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
