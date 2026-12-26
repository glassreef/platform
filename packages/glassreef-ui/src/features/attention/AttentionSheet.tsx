import { useStore } from '@nanostores/react';
import {
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Inbox,
  Loader2,
  MessageCircle,
  ShieldAlert,
  Zap,
} from 'lucide-react';

import {
  Button,
  CompanionArtwork,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  showToast,
} from '@glassreef/ui/components/ui';
import {
  $attentionSummary,
  $companions,
  $kanbanTasks,
  markAllAttentionRead,
  markInboxRead,
  openConversation,
  respondToDecision,
} from '@glassreef/core/store';

export interface AttentionSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChat?: (profileName: string, sessionKey: string) => void;
  onOpenBoard?: () => void;
}

export function AttentionSheet({
  open,
  onOpenChange,
  onOpenChat,
  onOpenBoard,
}: AttentionSheetProps) {
  const summary = useStore($attentionSummary);
  const companions = useStore($companions);
  const kanbanTasks = useStore($kanbanTasks);

  const runningKanbanTasks = kanbanTasks.filter(
    (t) => t.status.toLowerCase() === 'running' || Boolean(t.currentRunId),
  );

  const isEmpty =
    summary.pendingDecisions.length === 0 &&
    summary.workingNow.length === 0 &&
    runningKanbanTasks.length === 0 &&
    summary.boardReview.length === 0 &&
    summary.unreadInbox.length === 0 &&
    summary.finishedUnread.length === 0;

  const companionFor = (profile?: string) =>
    companions.find((c) => c.profileName === (profile ?? 'default'));

  const handleMarkAllRead = async () => {
    await markAllAttentionRead();
    showToast({ title: 'Marked all items as read', variant: 'success' });
  };

  const handleOpenSession = (profileName: string, sessionKey: string) => {
    void openConversation(profileName, sessionKey);
    onOpenChat?.(profileName, sessionKey);
    onOpenChange(false);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="max-w-md">
        <SheetHeader>
          <div className="flex items-center justify-between gap-2">
            <SheetTitle>Activity & Attention</SheetTitle>
            {!isEmpty ? (
              <Button variant="ghost" size="sm" onClick={() => void handleMarkAllRead()}>
                <CheckCheck className="h-4 w-4" aria-hidden="true" />
                <span>Mark all read</span>
              </Button>
            ) : null}
          </div>
          <SheetDescription>
            Live approvals, running tasks, board reviews, and unread deliveries.
          </SheetDescription>
        </SheetHeader>

        {isEmpty ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <CheckCircle2
              className="h-12 w-12 text-[var(--status-green-500)]"
              aria-hidden="true"
            />
            <h3 className="mt-3 text-base font-semibold text-[var(--muse-text-primary)]">
              All Caught Up
            </h3>
            <p className="mt-1 max-w-xs text-sm text-[var(--muse-text-secondary)]">
              No pending decisions, active runs, or unread briefings need your attention right now.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {/* 1. Needs Your Decision */}
            {summary.pendingDecisions.length > 0 ? (
              <section className="space-y-2.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--accent-amber-500)]">
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  <span>Needs Your Decision ({summary.pendingDecisions.length})</span>
                </h3>
                {summary.pendingDecisions.map((decision) => {
                  const comp = companionFor(decision.profile);
                  return (
                    <div
                      key={decision.request_id}
                      className="rounded-[var(--muse-radius-lg)] border border-[var(--accent-amber-500)]/40 bg-[var(--muse-card)] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start gap-2.5">
                        <CompanionArtwork
                          name={comp?.displayName ?? decision.profile ?? 'Hermes'}
                          seed={decision.profile ?? 'default'}
                          src={comp?.avatarDataUrl}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold">
                            {decision.title ?? 'Approval Required'}
                          </div>
                          {decision.summary ? (
                            <p className="mt-0.5 text-xs text-[var(--muse-text-secondary)]">
                              {decision.summary}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      {decision.command ? (
                        <code className="block overflow-x-auto rounded bg-[var(--muse-bg)] px-2.5 py-1.5 font-mono text-xs text-[var(--muse-text-primary)]">
                          {decision.command}
                        </code>
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => void respondToDecision(decision, 'allow_once')}
                        >
                          Allow
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => void respondToDecision(decision, 'deny')}
                        >
                          Deny
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </section>
            ) : null}

            {/* 2. Working Now (live phases + running Kanban cards) */}
            {summary.workingNow.length > 0 || runningKanbanTasks.length > 0 ? (
              <section className="space-y-2.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--brand-violet-500)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>
                    Working Now ({summary.workingNow.length + runningKanbanTasks.length})
                  </span>
                </h3>
                <div className="space-y-2">
                  {summary.workingNow.map((item) => {
                    const comp = companionFor(item.profileName);
                    return (
                      <button
                        key={`${item.profileName}:${item.sessionKey}`}
                        type="button"
                        onClick={() => handleOpenSession(item.profileName, item.sessionKey)}
                        className="flex min-h-12 w-full items-center gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3 text-left hover:bg-[var(--muse-pill-solid)] cursor-pointer"
                      >
                        <CompanionArtwork
                          name={comp?.displayName ?? item.profileName}
                          seed={item.profileName}
                          src={comp?.avatarDataUrl}
                          size="sm"
                          isWorking
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-semibold">{item.title}</div>
                          <div className="truncate text-xs text-[var(--brand-violet-500)]">
                            {item.phase}
                          </div>
                        </div>
                      </button>
                    );
                  })}

                  {runningKanbanTasks.map((task) => {
                    const comp = companionFor(task.assignee);
                    return (
                      <button
                        key={`${task.boardSlug}:${task.taskId}`}
                        type="button"
                        onClick={() => {
                          onOpenBoard?.();
                          onOpenChange(false);
                        }}
                        className="flex min-h-12 w-full items-center gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3 text-left hover:bg-[var(--muse-pill-solid)] cursor-pointer"
                      >
                        <CompanionArtwork
                          name={comp?.displayName ?? task.assignee ?? 'Kanban'}
                          seed={task.assignee ?? task.taskId}
                          src={comp?.avatarDataUrl}
                          size="sm"
                          isWorking
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-sm font-semibold">
                            <Zap className="h-3.5 w-3.5 text-[var(--accent-amber-500)]" />
                            <span className="truncate">{task.title}</span>
                          </div>
                          <div className="truncate text-xs text-[var(--muse-text-secondary)]">
                            {task.latestSummary ?? 'Running on Kanban board…'}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* 3. Board Review */}
            {summary.boardReview.length > 0 ? (
              <section className="space-y-2.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Board Review ({summary.boardReview.length})</span>
                </h3>
                <div className="space-y-2">
                  {summary.boardReview.map((task) => (
                    <button
                      key={`${task.boardSlug}:${task.taskId}`}
                      type="button"
                      onClick={() => {
                        onOpenBoard?.();
                        onOpenChange(false);
                      }}
                      className="flex min-h-12 w-full flex-col rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3 text-left hover:bg-[var(--muse-pill-solid)] cursor-pointer"
                    >
                      <div className="text-sm font-semibold">{task.title}</div>
                      {task.latestSummary ? (
                        <div className="mt-0.5 truncate text-xs text-[var(--muse-text-secondary)]">
                          {task.latestSummary}
                        </div>
                      ) : null}
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {/* 4. Routine Inbox */}
            {summary.unreadInbox.length > 0 ? (
              <section className="space-y-2.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  <Inbox className="h-4 w-4" aria-hidden="true" />
                  <span>Routine Inbox ({summary.unreadInbox.length})</span>
                </h3>
                <div className="space-y-2">
                  {summary.unreadInbox.map((item) => (
                    <button
                      key={`${item.profileName}:${item.itemId}`}
                      type="button"
                      onClick={() => {
                        void markInboxRead(item.itemId, item.profileName);
                        handleOpenSession(item.profileName, item.sessionId);
                      }}
                      className="flex min-h-12 w-full flex-col rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3 text-left hover:bg-[var(--muse-pill-solid)] cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold">{item.jobName}</span>
                        <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--brand-violet-500)]" />
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs text-[var(--muse-text-secondary)]">
                        {item.preview}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {/* 5. Finished & Unread */}
            {summary.finishedUnread.length > 0 ? (
              <section className="space-y-2.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  <span>Finished & Unread ({summary.finishedUnread.length})</span>
                </h3>
                <div className="space-y-2">
                  {summary.finishedUnread.map((conv) => {
                    const comp = companionFor(conv.profileName);
                    return (
                      <button
                        key={`${conv.profileName}:${conv.sessionKey}`}
                        type="button"
                        onClick={() => handleOpenSession(conv.profileName, conv.sessionKey)}
                        className="flex min-h-12 w-full items-center gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3 text-left hover:bg-[var(--muse-pill-solid)] cursor-pointer"
                      >
                        <CompanionArtwork
                          name={comp?.displayName ?? conv.profileName}
                          seed={conv.profileName}
                          src={comp?.avatarDataUrl}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-semibold">{conv.title}</div>
                          {conv.preview ? (
                            <div className="truncate text-xs text-[var(--muse-text-secondary)]">
                              {conv.preview}
                            </div>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
