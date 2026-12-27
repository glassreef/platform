import { useStore } from '@nanostores/react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  MessageCircle,
  Pencil,
  Send,
  ShieldAlert,
  Square,
  Terminal,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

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
import { EditorialMarkdown } from '@glassreef/ui/features/chats';
import type { KanbanTaskRow } from '@glassreef/core/lib/db/schema';
import {
  KanbanWorkflow,
  parseTimestampMs,
  type KanbanCommentDto,
  type KanbanEventDto,
  type KanbanRunDto,
  type KanbanTaskDetailResponse,
} from '@glassreef/core/lib/protocol/dtos';
import {
  $companions,
  $pendingDecisions,
  addKanbanComment,
  createSideChat,
  fetchKanbanTaskDetail,
  moveKanbanTask,
  reassignKanbanTask,
  respondToDecision,
  sendMessage,
  stopKanbanRun,
  updateKanbanTaskDetails,
} from '@glassreef/core/store';

function formatShortTime(ts: number | string | null | undefined): string {
  const ms = parseTimestampMs(ts);
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatDuration(
  startedAt: number | string | null | undefined,
  endedAt: number | string | null | undefined,
): string {
  const start = parseTimestampMs(startedAt);
  const end = parseTimestampMs(endedAt);
  if (!start || !end || end < start) return '';
  const secs = Math.max(1, Math.round((end - start) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

function extractWorkerOutput(events: readonly KanbanEventDto[], runId?: number | string): string {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (!ev || ev.kind !== 'worker_result') continue;
    if (runId !== undefined && ev.run_id !== undefined && String(ev.run_id) !== String(runId)) {
      continue;
    }
    const payload = ev.payload;
    if (payload && typeof payload === 'object') {
      const lastOutput = payload['last_output'];
      if (typeof lastOutput === 'string' && lastOutput.trim()) {
        return lastOutput.trim();
      }
    }
  }
  return '';
}

export interface KanbanCardDetailDrawerProps {
  task: KanbanTaskRow | null;
  columns: readonly string[];
  onClose: () => void;
  onDiscussInChat?: (profileName: string, sessionKey: string) => void;
}

export function KanbanCardDetailDrawer({
  task,
  columns,
  onClose,
  onDiscussInChat,
}: KanbanCardDetailDrawerProps) {
  const companions = useStore($companions);
  const pendingDecisions = useStore($pendingDecisions);

  const [detailsOpen, setDetailsOpen] = useState(true);
  const [runsOpen, setRunsOpen] = useState(false);
  const [detail, setDetail] = useState<KanbanTaskDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [comments, setComments] = useState<KanbanCommentDto[]>([]);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [stoppingRun, setStoppingRun] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [savingDetails, setSavingDetails] = useState(false);

  const taskId = task?.taskId;
  const taskBoardSlug = task?.boardSlug;
  const taskStatus = task?.status;
  const taskCommentCount = task?.commentCount;
  const taskKey = taskId
    ? `${taskId}:${taskBoardSlug ?? ''}:${taskStatus ?? ''}:${taskCommentCount ?? ''}`
    : undefined;
  const [prevTaskKey, setPrevTaskKey] = useState<string | undefined>(undefined);

  if (prevTaskKey !== taskKey) {
    setPrevTaskKey(taskKey);
    setEditingDetails(false);
    setSavingDetails(false);
    if (!taskId) {
      setDetail(null);
      setComments([]);
      setCommentText('');
      setLoadingDetail(false);
    } else {
      setLoadingDetail(true);
      setCommentText('');
    }
  }

  useEffect(() => {
    if (!taskId) return;
    let cancelled = false;
    void fetchKanbanTaskDetail(taskId, taskBoardSlug)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        setComments(Array.isArray(res?.comments) ? res.comments : []);
      })
      .catch(() => {
        if (cancelled) return;
        setDetail(null);
        setComments([]);
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDetail(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [taskId, taskBoardSlug, taskStatus, taskCommentCount]);

  const moveTargets = useMemo(() => {
    if (!task) return [];
    const cols = columns.length > 0 ? columns : KanbanWorkflow.fallbackColumns;
    return KanbanWorkflow.moveTargets(task.status, cols);
  }, [task, columns]);

  const relatedDecisions = useMemo(() => {
    if (!task) return [];
    return pendingDecisions.filter(
      (d) =>
        (task.assignee && d.profile === task.assignee) ||
        (d.summary ?? '').toLowerCase().includes(task.title.toLowerCase().slice(0, 16)),
    );
  }, [pendingDecisions, task]);

  if (!task) {
    return (
      <Sheet open={false} onOpenChange={() => undefined}>
        <SheetContent side="right" />
      </Sheet>
    );
  }

  const assignedCompanion = companions.find((c) => c.profileName === task.assignee);
  const isRunningStatus = task.status.toLowerCase() === 'running';
  const isRunning = isRunningStatus || Boolean(task.currentRunId);

  const handleAssigneeChange = async (nextAssignee: string) => {
    try {
      await reassignKanbanTask(task.taskId, nextAssignee, task.boardSlug);
      showToast({ title: 'Assignee updated', variant: 'success' });
    } catch (err: unknown) {
      showToast({
        title: 'Failed to reassign card',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const handleStatusChange = async (nextStatus: string) => {
    if (nextStatus === task.status) return;
    try {
      await moveKanbanTask(task.taskId, nextStatus, task.boardSlug);
      showToast({ title: `Moved to ${nextStatus}`, variant: 'success' });
    } catch (err: unknown) {
      showToast({
        title: 'Move not allowed',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const handleDiscuss = async () => {
    const profile = task.assignee ?? companions[0]?.profileName ?? 'default';
    try {
      const sessionKey = await createSideChat(profile, `Card: ${task.title}`);
      void sendMessage(
        profile,
        sessionKey,
        `Let's discuss Kanban card "${task.title}" (status: ${task.status}).\n\n${task.body ?? ''}`,
      );
      onClose();
      onDiscussInChat?.(profile, sessionKey);
    } catch (err: unknown) {
      showToast({
        title: 'Could not open chat',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const handleStopRun = async () => {
    setStoppingRun(true);
    try {
      await stopKanbanRun(task.taskId, task.boardSlug);
      showToast({ title: 'Active run stopped', variant: 'warning' });
    } catch (err: unknown) {
      showToast({
        title: 'Could not stop active run',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setStoppingRun(false);
    }
  };

  const handleStartEditDetails = () => {
    setEditTitle(detail?.task?.title || task.title);
    setEditBody(detail?.task?.body ?? task.body ?? '');
    setDetailsOpen(true);
    setEditingDetails(true);
  };

  const handleSaveDetails = async () => {
    const trimmedTitle = editTitle.trim();
    if (!trimmedTitle) return;
    setSavingDetails(true);
    try {
      await updateKanbanTaskDetails(
        task.taskId,
        { title: trimmedTitle, body: editBody },
        task.boardSlug,
      );
      setDetail((prev) =>
        prev?.task
          ? { ...prev, task: { ...prev.task, title: trimmedTitle, body: editBody } }
          : prev,
      );
      setEditingDetails(false);
      showToast({ title: 'Card details saved', variant: 'success' });
    } catch (err: unknown) {
      showToast({
        title: 'Failed to save card details',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setSavingDetails(false);
    }
  };

  const handleAddComment = async () => {
    if (!commentText.trim()) return;
    setSubmittingComment(true);
    try {
      const created = await addKanbanComment(task.taskId, commentText.trim(), task.boardSlug);
      if (created) {
        setComments((prev) => [...prev, created]);
      }
      setCommentText('');
      showToast({ title: 'Comment added', variant: 'success' });
    } catch (err: unknown) {
      showToast({
        title: 'Failed to add comment',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setSubmittingComment(false);
    }
  };

  return (
    <Sheet open={Boolean(task)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="max-w-lg">
        <SheetHeader>
          <div className="flex flex-wrap items-center gap-2">
            {!isRunningStatus ? (
              <span className="rounded-full bg-[var(--muse-pill-solid)] px-2.5 py-0.5 text-xs font-semibold capitalize text-[var(--muse-text-secondary)]">
                {task.status}
              </span>
            ) : null}
            {isRunning ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-amber-500)]/20 px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-amber-500)]">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Running
              </span>
            ) : null}
          </div>
          <SheetTitle className="mt-1">{detail?.task?.title || task.title}</SheetTitle>
          {!detail?.task?.latest_summary && !detail?.task?.result && task.latestSummary ? (
            <SheetDescription>{task.latestSummary}</SheetDescription>
          ) : null}
        </SheetHeader>

        <div className="space-y-5">
          {/* Full Final Output / Result */}
          {(() => {
            const detailTask = detail?.task;
            const runs: readonly KanbanRunDto[] = detail?.runs ?? [];
            const events: readonly KanbanEventDto[] = detail?.events ?? [];
            const latestRun = runs.length > 0 ? runs[runs.length - 1] : undefined;
            const finalSummary =
              detailTask?.result?.trim() ||
              detailTask?.latest_summary?.trim() ||
              latestRun?.summary?.trim() ||
              '';
            const workerOutput = extractWorkerOutput(events, latestRun?.id);
            const failureError = detailTask?.last_failure_error?.trim() || latestRun?.error?.trim();
            if (!finalSummary && !workerOutput && !failureError) return null;
            return (
              <section className="space-y-2.5 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-primary)]">
                    <CheckCircle2
                      className="h-3.5 w-3.5 text-[var(--accent-emerald-500)]"
                      aria-hidden="true"
                    />
                    <span>Final Output</span>
                  </h3>
                  {latestRun?.profile ? (
                    <span className="text-[11px] font-medium text-[var(--muse-text-muted)]">
                      {latestRun.profile}
                      {formatDuration(latestRun.started_at, latestRun.ended_at)
                        ? ` · ${formatDuration(latestRun.started_at, latestRun.ended_at)}`
                        : ''}
                    </span>
                  ) : null}
                </div>
                {finalSummary ? (
                  <div className="text-sm leading-relaxed text-[var(--muse-text-primary)]">
                    <EditorialMarkdown content={finalSummary} />
                  </div>
                ) : null}
                {workerOutput && workerOutput !== finalSummary ? (
                  <details className="rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 text-xs text-[var(--muse-text-secondary)]">
                    <summary className="cursor-pointer font-medium text-[var(--muse-text-primary)]">
                      Worker log excerpt
                    </summary>
                    <div className="mt-2 whitespace-pre-wrap leading-relaxed">
                      <EditorialMarkdown content={workerOutput} />
                    </div>
                  </details>
                ) : null}
                {failureError ? (
                  <div className="rounded-[var(--muse-radius-md)] border border-[var(--accent-rose-500)]/40 bg-[var(--accent-rose-500)]/10 p-2.5 text-xs text-[var(--accent-rose-500)]">
                    {failureError}
                  </div>
                ) : null}
              </section>
            );
          })()}
          {/* Live Companion Reassignment & Column Status Picker */}
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muse-text-secondary)]">
              <span>Assignee</span>
              <div className="flex items-center gap-2">
                <CompanionArtwork
                  name={assignedCompanion?.displayName ?? task.assignee ?? 'Unassigned'}
                  seed={task.assignee ?? 'default'}
                  src={assignedCompanion?.avatarDataUrl}
                  size="sm"
                />
                <select
                  aria-label="Reassign companion"
                  value={task.assignee ?? ''}
                  onChange={(e) => void handleAssigneeChange(e.target.value)}
                  className="min-h-11 min-w-0 flex-1 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-2.5 text-sm text-[var(--muse-text-primary)]"
                >
                  <option value="">Unassigned</option>
                  {companions.map((c) => (
                    <option key={c.profileName} value={c.profileName}>
                      {c.displayName}
                    </option>
                  ))}
                </select>
              </div>
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muse-text-secondary)]">
              <span>Move Column</span>
              <select
                aria-label="Move card to column"
                value={task.status}
                onChange={(e) => void handleStatusChange(e.target.value)}
                className="min-h-11 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-2.5 text-sm capitalize text-[var(--muse-text-primary)]"
              >
                <option value={task.status}>{task.status} (current)</option>
                {moveTargets.map((target) => (
                  <option key={target} value={target}>
                    Move to {target}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => void handleDiscuss()} className="flex-1">
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              <span>Discuss in Chat</span>
            </Button>
            {isRunning ? (
              <Button
                variant="danger"
                disabled={stoppingRun}
                onClick={() => void handleStopRun()}
              >
                <Square className="h-4 w-4" aria-hidden="true" />
                <span>{stoppingRun ? 'Stopping…' : 'Stop Active Run'}</span>
              </Button>
            ) : null}
          </div>

          {/* Inline Task Decisions */}
          {relatedDecisions.length > 0 ? (
            <section className="space-y-2 rounded-[var(--muse-radius-lg)] border border-[var(--accent-amber-500)]/45 bg-[var(--accent-amber-500)]/10 p-3.5">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--accent-amber-500)]">
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                <span>Pending Task Decisions</span>
              </h3>
              {relatedDecisions.map((decision) => (
                <div
                  key={decision.request_id}
                  className="rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3"
                >
                  <div className="text-sm font-semibold">{decision.title ?? 'Approval'}</div>
                  {decision.summary ? (
                    <p className="mt-1 text-xs text-[var(--muse-text-secondary)]">
                      {decision.summary}
                    </p>
                  ) : null}
                  <div className="mt-2.5 flex gap-2">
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
              ))}
            </section>
          ) : null}

          {/* Collapsible Details */}
          <section className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setDetailsOpen((prev) => !prev)}
                className="flex min-h-11 flex-1 items-center gap-2 text-left text-sm font-semibold cursor-pointer"
              >
                {detailsOpen ? (
                  <ChevronDown className="h-4 w-4 text-[var(--muse-text-muted)]" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-[var(--muse-text-muted)]" />
                )}
                <span>Details</span>
              </button>
              {!editingDetails ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="Edit card details"
                  onClick={handleStartEditDetails}
                  className="min-h-11 px-2.5 text-xs"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Edit</span>
                </Button>
              ) : null}
            </div>
            {detailsOpen ? (
              editingDetails ? (
                <div className="mt-2 space-y-3">
                  <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muse-text-secondary)]">
                    <span>Title</span>
                    <input
                      type="text"
                      aria-label="Card title"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="min-h-11 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 text-sm text-[var(--muse-text-primary)]"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muse-text-secondary)]">
                    <span>Description / Acceptance Criteria</span>
                    <textarea
                      aria-label="Card description and acceptance criteria"
                      rows={5}
                      value={editBody}
                      onChange={(e) => setEditBody(e.target.value)}
                      placeholder="Describe scope, acceptance criteria, or notes…"
                      className="rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)]"
                    />
                  </label>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={savingDetails}
                      onClick={() => setEditingDetails(false)}
                      className="min-h-11"
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={savingDetails || !editTitle.trim()}
                      onClick={() => void handleSaveDetails()}
                      className="min-h-11"
                    >
                      {savingDetails ? 'Saving…' : 'Save Details'}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="mt-2 space-y-2 text-sm text-[var(--muse-text-secondary)]">
                  <div className="leading-relaxed">
                    <EditorialMarkdown
                      content={detail?.task?.body || task.body || 'No additional description provided.'}
                    />
                  </div>
                  {task.progressTotal ? (
                    <div className="text-xs tabular-nums text-[var(--muse-text-muted)]">
                      Checklist progress: {task.progressDone ?? 0} / {task.progressTotal}
                    </div>
                  ) : null}
                </div>
              )
            ) : null}
          </section>

          {/* Collapsible Worker Runs History */}
          {(detail?.runs?.length ?? 0) > 0 ? (
            <section className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3.5">
              <button
                type="button"
                onClick={() => setRunsOpen((prev) => !prev)}
                className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-semibold cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  {runsOpen ? (
                    <ChevronDown className="h-4 w-4 text-[var(--muse-text-muted)]" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-[var(--muse-text-muted)]" />
                  )}
                  <Terminal className="h-3.5 w-3.5 text-[var(--muse-text-muted)]" aria-hidden="true" />
                  <span>Runs ({detail?.runs?.length ?? 0})</span>
                </span>
              </button>
              {runsOpen ? (
                <div className="mt-2 space-y-2.5">
                  {[...(detail?.runs ?? [])].toReversed().map((run) => {
                    const dur = formatDuration(run.started_at, run.ended_at);
                    const runOutput = extractWorkerOutput(detail?.events ?? [], run.id);
                    return (
                      <div
                        key={String(run.id)}
                        className="rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--muse-text-primary)]">
                            Run #{run.id} · {run.profile ?? 'default'}
                          </span>
                          <span className="text-[11px] text-[var(--muse-text-muted)]">
                            {run.outcome ?? run.status ?? 'done'}
                            {dur ? ` · ${dur}` : ''}
                          </span>
                        </div>
                        {run.summary ? (
                          <div className="mt-1.5 text-[var(--muse-text-secondary)]">
                            <EditorialMarkdown content={run.summary} />
                          </div>
                        ) : null}
                        {run.error ? (
                          <p className="mt-1.5 text-[var(--accent-rose-500)]">{run.error}</p>
                        ) : null}
                        {runOutput && runOutput !== run.summary ? (
                          <p className="mt-1.5 whitespace-pre-wrap text-[11px] text-[var(--muse-text-muted)]">
                            {runOutput}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </section>
          ) : null}

          {/* Comments List + Add Comment */}
          <section className="space-y-3">
            <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              <span>Comments ({Math.max(task.commentCount, comments.length)})</span>
              {loadingDetail ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : null}
            </h3>

            {comments.length > 0 ? (
              <div className="space-y-2">
                {comments.map((c, idx) => {
                  const ts = formatShortTime(c.created_at);
                  return (
                    <div
                      key={String(c.id ?? idx)}
                      className="rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[var(--muse-text-primary)]">
                          {c.author ?? 'You'}
                        </span>
                        {ts ? (
                          <span className="text-[11px] text-[var(--muse-text-muted)]">{ts}</span>
                        ) : null}
                      </div>
                      <div className="mt-1 text-sm text-[var(--muse-text-secondary)]">
                        <EditorialMarkdown content={c.body ?? ''} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : loadingDetail ? (
              <p className="text-xs text-[var(--muse-text-muted)]">Loading comments…</p>
            ) : (
              <p className="text-xs text-[var(--muse-text-muted)]">
                Add a note or follow-up instruction for this card.
              </p>
            )}

            <div className="flex items-end gap-2">
              <textarea
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                rows={2}
                placeholder="Write a comment…"
                aria-label="Add comment"
                className="min-h-11 flex-1 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)]"
              />
              <Button
                variant="primary"
                size="icon"
                aria-label="Post comment"
                disabled={submittingComment || !commentText.trim()}
                onClick={() => void handleAddComment()}
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
