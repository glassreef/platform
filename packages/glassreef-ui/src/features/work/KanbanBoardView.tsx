import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { useStore } from '@nanostores/react';
import {
  CheckSquare,
  ChevronDown,
  Columns3,
  LayoutGrid,
  Loader2,
  MessageCircle,
  MessageSquare,
  Minimize2,
  MoreHorizontal,
  Plus,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';

import {
  Button,
  CompanionArtwork,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  showToast,
} from '@glassreef/ui/components/ui';
import type { CompanionRow, KanbanTaskRow } from '@glassreef/core/lib/db/schema';
import { KanbanWorkflow } from '@glassreef/core/lib/protocol/dtos';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $companions,
  $kanbanBoards,
  $kanbanTasks,
  $selectedBoardSlug,
  createSideChat,
  deleteKanbanTask,
  moveKanbanTask,
  selectBoard,
  sendMessage,
} from '@glassreef/core/store';
import { KanbanCardDetailDrawer } from './KanbanCardDetailDrawer';
import { NewKanbanCardModal } from './NewKanbanCardModal';

export interface KanbanBoardViewProps {
  onOpenChat?: (profileName: string, sessionKey: string) => void;
  /** Optional custom label for the primary create button (e.g. `"Analyze Ticker"`, `"New Ticket"`). */
  newCardLabel?: string;
  /** Hide the inline board dropdown when a parent Loop Stepper already switches all boards. */
  hideBoardSelector?: boolean;
  /** Optional extra quick-action controls rendered in the top-right Kanban toolbar. */
  toolbarSlot?: ReactNode;
  /** Optional domain badge renderer injected into each Kanban card header row. */
  renderCardBadges?: (task: KanbanTaskRow) => ReactNode;
}

const DEFAULT_COLUMNS = ['triage', 'todo', 'ready', 'running', 'review', 'blocked', 'done'] as const;

const STATUS_BADGE_CLASSES: Readonly<Record<string, string>> = {
  triage: 'bg-[var(--muse-pill-solid)] text-[var(--muse-text-secondary)]',
  todo: 'bg-[var(--muse-pill-solid)] text-[var(--muse-text-primary)]',
  ready: 'bg-[var(--glassreef-accent-soft)] text-[var(--brand-violet-500)]',
  running: 'bg-[var(--accent-amber-500)]/18 text-[var(--accent-amber-500)]',
  review: 'bg-sky-500/18 text-sky-400',
  blocked: 'bg-[var(--reef-coral-soft,rgba(251,113,133,0.16))] text-[var(--reef-coral,#fb7185)]',
  done: 'bg-[var(--status-green-500)]/18 text-[var(--status-green-500)]',
};

const STATUS_LEFT_ACCENT: Readonly<Record<string, string>> = {
  triage: 'border-l-[var(--muse-text-muted)]/60',
  todo: 'border-l-[var(--reef-cyan,#38bdf8)]/70',
  ready: 'border-l-[var(--brand-violet-500)]',
  running: 'border-l-[var(--accent-amber-500)]',
  review: 'border-l-sky-400',
  blocked: 'border-l-[var(--reef-coral,#fb7185)]',
  done: 'border-l-[var(--status-green-500)]',
};

const COLUMN_DOT_COLOR: Readonly<Record<string, string>> = {
  triage: 'bg-[var(--muse-text-muted)]',
  todo: 'bg-[var(--reef-cyan,#38bdf8)]',
  ready: 'bg-[var(--brand-violet-500)]',
  running: 'bg-[var(--accent-amber-500)]',
  review: 'bg-sky-400',
  blocked: 'bg-[var(--reef-coral,#fb7185)]',
  done: 'bg-[var(--status-green-500)]',
};

interface KanbanCardItemProps {
  task: KanbanTaskRow;
  companion?: CompanionRow;
  columns: readonly string[];
  draggable?: boolean;
  renderCardBadges?: (task: KanbanTaskRow) => ReactNode;
  onSelect: (task: KanbanTaskRow) => void;
  onMove: (task: KanbanTaskRow, targetStatus: string) => void;
  onDelete: (task: KanbanTaskRow) => void;
  onDiscuss: (task: KanbanTaskRow) => void;
}

function KanbanCardItem({
  task,
  companion,
  columns,
  draggable = false,
  renderCardBadges,
  onSelect,
  onMove,
  onDelete,
  onDiscuss,
}: KanbanCardItemProps) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: task.taskId,
    disabled: !draggable,
    data: { task },
  });

  const style = transform ? { transform: CSS.Translate.toString(transform) } : undefined;
  const moveTargets = KanbanWorkflow.moveTargets(task.status, columns);
  const isRunningStatus = task.status.toLowerCase() === 'running';
  const isRunning = isRunningStatus || Boolean(task.currentRunId);
  const statusKey = task.status.toLowerCase();
  const statusClass =
    STATUS_BADGE_CLASSES[statusKey] ??
    'bg-[var(--muse-pill-solid)] text-[var(--muse-text-secondary)]';
  const leftAccentClass =
    STATUS_LEFT_ACCENT[statusKey] ?? 'border-l-[var(--glassreef-glass-border)]';

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...(draggable ? { ...attributes, ...listeners } : {})}
      className={cn(
        'reef-glass-card group border-l-[3px] p-4 hover:-translate-y-0.5',
        leftAccentClass,
        draggable && 'cursor-grab active:cursor-grabbing',
        isDragging && 'z-40 opacity-85 shadow-2xl ring-2 ring-[var(--brand-violet-500)]',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => onSelect(task)}
          className="min-h-11 min-w-0 flex-1 text-left cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {!isRunningStatus ? (
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize',
                  statusClass,
                )}
              >
                {task.status}
              </span>
            ) : null}
            {isRunning ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-amber-500)]/20 px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-amber-500)]">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Running
              </span>
            ) : null}
            {renderCardBadges?.(task)}
          </div>
          <h3 className="mt-2 text-sm font-semibold leading-snug text-[var(--muse-text-primary)]">
            {task.title}
          </h3>
          {task.latestSummary || task.body ? (
            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--muse-text-secondary)]">
              {task.latestSummary ?? task.body}
            </p>
          ) : null}
        </button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Card actions for ${task.title}`}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onDiscuss(task)}>
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              <span>Discuss in Chat</span>
            </DropdownMenuItem>
            {moveTargets.length > 0 ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Move to</DropdownMenuLabel>
                {moveTargets.map((target) => (
                  <DropdownMenuItem key={target} onSelect={() => onMove(task, target)}>
                    <span className="capitalize">{target}</span>
                  </DropdownMenuItem>
                ))}
              </>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onDelete(task)} className="text-[var(--status-red-500)]">
              Delete Card
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--muse-border)]/70 pt-2.5 text-xs text-[var(--muse-text-muted)]">
        <div className="flex items-center gap-2 min-w-0">
          {task.assignee ? (
            <>
              <CompanionArtwork
                name={companion?.displayName ?? task.assignee}
                seed={task.assignee}
                src={companion?.avatarDataUrl}
                size="xs"
              />
              <span className="truncate">{companion?.displayName ?? task.assignee}</span>
            </>
          ) : (
            <span>Unassigned</span>
          )}
        </div>

        <div className="flex items-center gap-3 tabular-nums">
          {task.progressTotal ? (
            <span className="inline-flex items-center gap-1">
              <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
              {task.progressDone ?? 0}/{task.progressTotal}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1">
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            {task.commentCount}
          </span>
        </div>
      </div>
    </div>
  );
}

interface SwimlaneColumnProps {
  column: string;
  count: number;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  children: ReactNode;
}

function SwimlaneColumn({
  column,
  count,
  collapsed = false,
  onToggleCollapse,
  children,
}: SwimlaneColumnProps) {
  const { setNodeRef, isOver } = useDroppable({ id: column });
  const isLocked = KanbanWorkflow.lockedColumns.has(column.toLowerCase());

  const dotColor = COLUMN_DOT_COLOR[column.toLowerCase()] ?? 'bg-[var(--muse-text-muted)]';

  if (collapsed && !isOver) {
    return (
      <button
        ref={setNodeRef}
        type="button"
        onClick={onToggleCollapse}
        title={`Expand ${column} (${count})`}
        aria-label={`Expand ${column} column (${count} cards)`}
        className={cn(
          'flex w-10 shrink-0 flex-col items-center gap-2.5 rounded-2xl border py-3 px-1 transition-all cursor-pointer backdrop-blur-md',
          'border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/35 text-[var(--muse-text-muted)] hover:border-[var(--glassreef-glass-border-strong)] hover:bg-[var(--muse-card)]/65 hover:text-[var(--muse-text-primary)]',
        )}
      >
        <span className={cn('h-2 w-2 rounded-full', dotColor)} aria-hidden="true" />
        <span className="rounded-md bg-[var(--muse-pill)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums">
          {count}
        </span>
        <span
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] [writing-mode:vertical-rl] rotate-180 select-none opacity-75"
        >
          {column}
        </span>
      </button>
    );
  }

  return (
    <div
      ref={setNodeRef}
      className={cn(
        'flex min-w-[220px] flex-1 basis-[230px] flex-col rounded-2xl border p-3 backdrop-blur-md transition-all',
        isOver && !isLocked
          ? 'border-[var(--brand-violet-500)] bg-[var(--glassreef-accent-soft)] shadow-[0_0_24px_rgba(45,212,191,0.16)]'
          : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-surface)]/55',
      )}
    >
      <div className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--glassreef-glass-border)] pb-2.5 px-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn('h-2 w-2 shrink-0 rounded-full', dotColor)} aria-hidden="true" />
          <span className="truncate font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--muse-text-primary)]">
            {column}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className="rounded-lg border border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)]/80 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--muse-text-secondary)]">
            {count}
          </span>
          {onToggleCollapse ? (
            <button
              type="button"
              onClick={onToggleCollapse}
              title={`Collapse ${column} column`}
              aria-label={`Collapse ${column} column`}
              className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-[var(--muse-text-muted)] transition-colors hover:bg-[var(--muse-pill)] hover:text-[var(--muse-text-primary)] cursor-pointer"
            >
              <Minimize2 className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-3">{children}</div>
    </div>
  );
}

export function KanbanBoardView({
  onOpenChat,
  newCardLabel = 'New Card',
  hideBoardSelector = false,
  toolbarSlot,
  renderCardBadges,
}: KanbanBoardViewProps) {
  const boards = useStore($kanbanBoards);
  const selectedBoardSlug = useStore($selectedBoardSlug);
  const allTasks = useStore($kanbanTasks);
  const companions = useStore($companions);

  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [columnFilter, setColumnFilter] = useState<string | null>(null);
  const [desktopSwimlanes, setDesktopSwimlanes] = useState<boolean>(true);
  // Explicit user overrides per column (`true` = collapsed, `false` = expanded); unset defaults empty lanes to collapsed
  const [colCollapseOverrides, setColCollapseOverrides] = useState<Readonly<Record<string, boolean>>>({});
  const [newCardOpen, setNewCardOpen] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const toggleColumnCollapsed = (col: string, currentlyCollapsed: boolean) => {
    setColCollapseOverrides((prev) => ({ ...prev, [col]: !currentlyCollapsed }));
  };

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const boardTasks = useMemo(
    () => allTasks.filter((t) => t.boardSlug === selectedBoardSlug),
    [allTasks, selectedBoardSlug],
  );

  const columns = useMemo(() => {
    const present = new Set<string>(DEFAULT_COLUMNS);
    for (const task of boardTasks) {
      if (task.status) present.add(task.status.toLowerCase());
    }
    return Array.from(present);
  }, [boardTasks]);

  const assigneeFilteredTasks = useMemo(
    () =>
      assigneeFilter === 'all'
        ? boardTasks
        : boardTasks.filter((t) => t.assignee === assigneeFilter),
    [boardTasks, assigneeFilter],
  );

  const activeCount = useMemo(
    () =>
      assigneeFilteredTasks.filter(
        (t) => t.status.toLowerCase() !== 'done' && t.status.toLowerCase() !== 'archived',
      ).length,
    [assigneeFilteredTasks],
  );

  // Default to 'active' when there are active cards; fall back to 'all' when only done cards exist.
  const effectiveColumnFilter =
    columnFilter ?? (activeCount === 0 && assigneeFilteredTasks.length > 0 ? 'all' : 'active');

  const visibleTasks = useMemo(() => {
    if (effectiveColumnFilter === 'all') return assigneeFilteredTasks;
    if (effectiveColumnFilter === 'active') {
      return assigneeFilteredTasks.filter(
        (t) => t.status.toLowerCase() !== 'done' && t.status.toLowerCase() !== 'archived',
      );
    }
    return assigneeFilteredTasks.filter((t) => t.status.toLowerCase() === effectiveColumnFilter);
  }, [assigneeFilteredTasks, effectiveColumnFilter]);

  const swimlaneColumns = useMemo(() => {
    if (effectiveColumnFilter === 'active') {
      return columns.filter((col) => col !== 'done' && col !== 'archived');
    }
    if (effectiveColumnFilter === 'all') {
      if (activeCount === 0 && assigneeFilteredTasks.length > 0) {
        const nonEmpty = columns.filter((col) =>
          assigneeFilteredTasks.some((t) => t.status.toLowerCase() === col),
        );
        return nonEmpty.length > 0 ? nonEmpty : columns;
      }
      return columns;
    }
    return columns.filter((col) => col === effectiveColumnFilter);
  }, [columns, effectiveColumnFilter, activeCount, assigneeFilteredTasks]);

  const selectedTask = useMemo(
    () => boardTasks.find((t) => t.taskId === selectedTaskId) ?? null,
    [boardTasks, selectedTaskId],
  );

  const companionByProfile = useMemo(
    () => new Map(companions.map((c) => [c.profileName, c])),
    [companions],
  );

  const handleMove = async (task: KanbanTaskRow, targetStatus: string) => {
    const allowed = KanbanWorkflow.moveTargets(task.status, columns);
    if (!allowed.includes(targetStatus)) {
      showToast({
        title: `Cannot move from ${task.status} to ${targetStatus}`,
        description: 'This column transition is managed by the server workflow.',
        variant: 'warning',
      });
      return;
    }
    try {
      await moveKanbanTask(task.taskId, targetStatus, task.boardSlug);
      showToast({ title: `Moved "${task.title}" to ${targetStatus}`, variant: 'success' });
    } catch (err: unknown) {
      showToast({
        title: 'Failed to move card',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const handleDelete = async (task: KanbanTaskRow) => {
    try {
      await deleteKanbanTask(task.taskId, task.boardSlug);
      showToast({ title: `Deleted "${task.title}"` });
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : 'Failed to delete card',
        variant: 'danger',
      });
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over) return;
    const targetColumn = String(over.id);
    const draggedTask = boardTasks.find((t) => t.taskId === String(active.id));
    if (!draggedTask || draggedTask.status.toLowerCase() === targetColumn.toLowerCase()) return;
    void handleMove(draggedTask, targetColumn);
  };

  const handleDiscuss = async (task: KanbanTaskRow) => {
    const profile = task.assignee ?? companions[0]?.profileName ?? 'default';
    try {
      const sessionKey = await createSideChat(profile, `Card: ${task.title}`);
      void sendMessage(
        profile,
        sessionKey,
        `Let's discuss "${task.title}" (${task.status}).\n\n${task.body ?? ''}`,
      );
      onOpenChat?.(profile, sessionKey);
    } catch (err: unknown) {
      showToast({
        title: 'Could not open chat',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const selectedBoardLabel = useMemo(() => {
    const match = boards.find((b) => (b.slug ?? b.name ?? 'default') === selectedBoardSlug);
    return match?.name ?? match?.title ?? match?.slug ?? selectedBoardSlug ?? 'Default Board';
  }, [boards, selectedBoardSlug]);

  const selectedAssigneeLabel = useMemo(() => {
    if (assigneeFilter === 'all') return 'All Assignees';
    return companionByProfile.get(assigneeFilter)?.displayName ?? assigneeFilter;
  }, [assigneeFilter, companionByProfile]);

  return (
    <div className="@container/board flex h-full flex-col gap-2.5 overflow-y-auto p-3 sm:p-4">
      {/* Row 1: Board & Assignee DropdownMenus + View Toggle + Primary Create Action */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {!hideBoardSelector && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Select Kanban board"
                  className="inline-flex h-11 sm:h-9 max-w-[220px] items-center justify-between gap-2 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-xs font-semibold text-[var(--muse-text-primary)] transition-colors hover:bg-[var(--muse-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)] cursor-pointer"
                >
                  <span className="truncate">{selectedBoardLabel}</span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--muse-text-muted)]" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuLabel>Boards</DropdownMenuLabel>
                {boards.length > 0 ? (
                  boards.map((b) => {
                    const slug = b.slug ?? b.name ?? 'default';
                    return (
                      <DropdownMenuItem key={slug} onSelect={() => void selectBoard(slug)}>
                        {b.name ?? b.title ?? slug}
                      </DropdownMenuItem>
                    );
                  })
                ) : (
                  <DropdownMenuItem onSelect={() => void selectBoard(selectedBoardSlug)}>
                    Default Board
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Filter by companion assignee"
                className="inline-flex h-11 sm:h-9 max-w-[180px] items-center justify-between gap-2 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-xs font-medium text-[var(--muse-text-primary)] transition-colors hover:bg-[var(--muse-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)] cursor-pointer"
              >
                <span className="truncate">{selectedAssigneeLabel}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--muse-text-muted)]" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuLabel>Assignee</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => setAssigneeFilter('all')}>
                All Assignees
              </DropdownMenuItem>
              {companions.map((c) => (
                <DropdownMenuItem
                  key={c.profileName}
                  onSelect={() => setAssigneeFilter(c.profileName)}
                >
                  {c.displayName}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {toolbarSlot}

          {/* Container >= 896px (@4xl/board) Swimlanes vs Card Grid toggle */}
          <div className="hidden @4xl/board:inline-flex rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-0.5">
            <button
              type="button"
              onClick={() => setDesktopSwimlanes(true)}
              aria-label="Multi-column swimlanes"
              className={cn(
                'inline-flex min-h-8 items-center gap-1.5 rounded-[var(--muse-radius-sm)] px-2.5 text-xs font-medium transition-colors cursor-pointer',
                desktopSwimlanes
                  ? 'bg-[var(--brand-violet-600)] text-[var(--glassreef-accent-fg,#ffffff)]'
                  : 'text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
              )}
            >
              <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Swimlanes</span>
            </button>
            <button
              type="button"
              onClick={() => setDesktopSwimlanes(false)}
              aria-label="Adaptive card grid"
              className={cn(
                'inline-flex min-h-8 items-center gap-1.5 rounded-[var(--muse-radius-sm)] px-2.5 text-xs font-medium transition-colors cursor-pointer',
                !desktopSwimlanes
                  ? 'bg-[var(--brand-violet-600)] text-[var(--glassreef-accent-fg,#ffffff)]'
                  : 'text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Grid</span>
            </button>
          </div>

          <Button
            variant="primary"
            size="sm"
            onClick={() => setNewCardOpen(true)}
            className="h-11 sm:h-9 px-3 text-xs"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{newCardLabel}</span>
          </Button>
        </div>
      </div>

      {/* Row 2: Clean Single-Row Status Filter Chips (shrink-0, hidden native scrollbar) */}
      <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          type="button"
          onClick={() => setColumnFilter('active')}
          className={cn(
            'min-h-11 shrink-0 rounded-full border px-3 text-xs font-medium tabular-nums transition-colors sm:min-h-8 cursor-pointer',
            effectiveColumnFilter === 'active'
              ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)] text-[var(--glassreef-accent-fg,#ffffff)]'
              : 'border-[var(--muse-border)] bg-[var(--muse-card)] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
          )}
        >
          Active ({activeCount})
        </button>
        <button
          type="button"
          onClick={() => setColumnFilter('all')}
          className={cn(
            'min-h-11 shrink-0 rounded-full border px-3 text-xs font-medium tabular-nums transition-colors sm:min-h-8 cursor-pointer',
            effectiveColumnFilter === 'all'
              ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)] text-[var(--glassreef-accent-fg,#ffffff)]'
              : 'border-[var(--muse-border)] bg-[var(--muse-card)] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
          )}
        >
          All ({assigneeFilteredTasks.length})
        </button>
        {columns.map((col) => {
          const count = assigneeFilteredTasks.filter((t) => t.status.toLowerCase() === col).length;
          return (
            <button
              key={col}
              type="button"
              onClick={() => setColumnFilter(col)}
              className={cn(
                'min-h-11 shrink-0 rounded-full border px-2.5 text-xs font-medium capitalize tabular-nums transition-colors sm:min-h-8 cursor-pointer',
                effectiveColumnFilter === col
                  ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)] text-[var(--glassreef-accent-fg,#ffffff)]'
                  : 'border-[var(--muse-border)] bg-[var(--muse-card)] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
              )}
            >
              {col} ({count})
            </button>
          );
        })}
      </div>

      {/* Container-Responsive Fluid Swimlanes (@4xl/board >= 896px when enabled) */}
      {desktopSwimlanes ? (
        <div className="hidden @4xl/board:block flex-1">
          <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
            <div className="flex min-h-full gap-2.5 overflow-x-auto pb-2 [scrollbar-width:thin]">
              {swimlaneColumns.map((col) => {
                const colTasks = assigneeFilteredTasks.filter(
                  (t) => t.status.toLowerCase() === col,
                );
                const defaultCollapsed = colTasks.length === 0 && swimlaneColumns.length > 2;
                const isCollapsed = colCollapseOverrides[col] ?? defaultCollapsed;
                return (
                  <SwimlaneColumn
                    key={col}
                    column={col}
                    count={colTasks.length}
                    collapsed={isCollapsed}
                    onToggleCollapse={
                      swimlaneColumns.length > 1
                        ? () => toggleColumnCollapsed(col, isCollapsed)
                        : undefined
                    }
                  >
                    {colTasks.map((task) => (
                      <KanbanCardItem
                        key={task.taskId}
                        task={task}
                        companion={task.assignee ? companionByProfile.get(task.assignee) : undefined}
                        columns={columns}
                        draggable
                        renderCardBadges={renderCardBadges}
                        onSelect={(t) => setSelectedTaskId(t.taskId)}
                        onMove={(t, target) => void handleMove(t, target)}
                        onDelete={(t) => void handleDelete(t)}
                        onDiscuss={(t) => void handleDiscuss(t)}
                      />
                    ))}
                    {colTasks.length === 0 ? (
                      <div className="rounded-[var(--muse-radius-md)] border border-dashed border-[var(--muse-border)] p-4 text-center text-xs text-[var(--muse-text-muted)]">
                        Empty
                      </div>
                    ) : null}
                  </SwimlaneColumn>
                );
              })}
            </div>
          </DndContext>
        </div>
      ) : null}

      {/* Adaptive Card Grid (automatically shown when container < 896px or Grid toggled) */}
      <div className={cn(desktopSwimlanes ? '@4xl/board:hidden' : 'block', 'flex-1')}>
        {visibleTasks.length === 0 ? (
          <div className="rounded-[var(--muse-radius-xl)] border border-dashed border-[var(--muse-border)] p-10 text-center text-sm text-[var(--muse-text-secondary)]">
            No Kanban cards match the current filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 @xl/board:grid-cols-2 @5xl/board:grid-cols-3">
            {visibleTasks.map((task) => (
              <KanbanCardItem
                key={task.taskId}
                task={task}
                companion={task.assignee ? companionByProfile.get(task.assignee) : undefined}
                columns={columns}
                renderCardBadges={renderCardBadges}
                onSelect={(t) => setSelectedTaskId(t.taskId)}
                onMove={(t, target) => void handleMove(t, target)}
                onDelete={(t) => void handleDelete(t)}
                onDiscuss={(t) => void handleDiscuss(t)}
              />
            ))}
          </div>
        )}
      </div>

      <NewKanbanCardModal
        open={newCardOpen}
        onOpenChange={setNewCardOpen}
        columns={columns}
        boardSlug={selectedBoardSlug}
      />

      <KanbanCardDetailDrawer
        task={selectedTask}
        columns={columns}
        onClose={() => setSelectedTaskId(null)}
        onDiscussInChat={onOpenChat}
      />
    </div>
  );
}
