/**
 * Work hub store: Kanban boards & workflow-enforced tasks, Cron routines
 * (Schedules), and Routine Inbox deliveries.
 */

import type { Table } from 'dexie';
import { atom } from 'nanostores';
import type { GlassReefBlueprint } from '../lib/blueprint/blueprint';
import { hermesDb } from '../lib/db/database';
import type { CronJobRow, InboxItemRow, KanbanTaskRow } from '../lib/db/schema';
import {
  tenantGuard,
  type DemoServerId,
  type ScopedTenantContext,
} from '../lib/db/tenant-guard';
import { demoTransport } from '../lib/demo/demo-transport';
import { gatewaySocketPool } from '../lib/network/gateway-socket-pool';
import { hermesRestClient } from '../lib/network/rest-client';
import {
  KanbanWorkflow,
  normalizeKanbanBoardColumns,
  parseTimestampMs,
  resolveCronScheduleLabel,
  resolveSessionKey,
  resolveSessionTitle,
  resolveSessionUpdatedAtMs,
  type KanbanBoardResponse,
  type KanbanBoardSummaryDto,
  type KanbanCommentDto,
  type KanbanTaskDetailResponse,
  type SessionSummaryDto,
  type UsageTotalsDto,
} from '../lib/protocol/dtos';
import { $activeServer, $connectionState, registerTenantLifecycle } from './servers-store';

export const $kanbanBoards = atom<KanbanBoardSummaryDto[]>([]);
export const $selectedBoardSlug = atom<string>('home-ops');
export const $kanbanTasks = atom<KanbanTaskRow[]>([]);
export const $cronJobs = atom<CronJobRow[]>([]);
export const $inboxItems = atom<InboxItemRow[]>([]);
export const $usageTotals = atom<UsageTotalsDto | null>(null);

const MAX_PARALLEL_BOARDS = 12;
const DEFAULT_LIVE_WORK_SYNC_MS = 10_000;
const WORK_SYNC_BROADCAST_CHANNEL = 'glassreef-work-sync';

let workSyncTimer: ReturnType<typeof setInterval> | null = null;
let workSyncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let workSyncInFlight = false;
let workVisibilityListener: (() => void) | null = null;
let workBroadcastChannel: BroadcastChannel | null = null;

function triggerLiveWorkRefresh(): void {
  const active = $activeServer.get();
  if (!active || active.isDemo) return;
  if ($connectionState.get() !== 'connected') return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  if (workSyncInFlight) return;
  workSyncInFlight = true;
  void loadWorkData().finally(() => {
    workSyncInFlight = false;
  });
}

function scheduleDebouncedWorkRefresh(delayMs = 350): void {
  if (workSyncDebounceTimer !== null) {
    clearTimeout(workSyncDebounceTimer);
  }
  workSyncDebounceTimer = setTimeout(() => {
    workSyncDebounceTimer = null;
    triggerLiveWorkRefresh();
  }, delayMs);
}

function notifyCrossTabWorkSync(serverId: string): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(WORK_SYNC_BROADCAST_CHANNEL);
    ch.postMessage({ type: 'work-updated', serverId });
    ch.close();
  } catch {
    // Ignore environments where BroadcastChannel is restricted
  }
}

export function stopLiveWorkSync(): void {
  if (workSyncTimer !== null) {
    clearInterval(workSyncTimer);
    workSyncTimer = null;
  }
  if (workSyncDebounceTimer !== null) {
    clearTimeout(workSyncDebounceTimer);
    workSyncDebounceTimer = null;
  }
  if (workVisibilityListener && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', workVisibilityListener);
    workVisibilityListener = null;
  }
  if (workBroadcastChannel) {
    try {
      workBroadcastChannel.close();
    } catch {
      // Ignore close error
    }
    workBroadcastChannel = null;
  }
}

export function startLiveWorkSync(intervalMs: number = DEFAULT_LIVE_WORK_SYNC_MS): void {
  stopLiveWorkSync();
  const server = $activeServer.get();
  if (!server || server.isDemo) return;
  const clampedMs = Math.max(3_000, intervalMs);
  workSyncTimer = setInterval(() => {
    const active = $activeServer.get();
    if (!active || active.isDemo) {
      stopLiveWorkSync();
      return;
    }
    triggerLiveWorkRefresh();
  }, clampedMs);

  if (typeof document !== 'undefined') {
    workVisibilityListener = () => {
      if (document.visibilityState === 'visible') {
        scheduleDebouncedWorkRefresh(150);
      }
    };
    document.addEventListener('visibilitychange', workVisibilityListener);
  }

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      workBroadcastChannel = new BroadcastChannel(WORK_SYNC_BROADCAST_CHANNEL);
      workBroadcastChannel.addEventListener('message', (event: MessageEvent) => {
        const data = event.data as { type?: string; serverId?: string } | null;
        if (data?.type === 'work-updated' && data.serverId === $activeServer.get()?.id) {
          scheduleDebouncedWorkRefresh(150);
        }
      });
    } catch {
      workBroadcastChannel = null;
    }
  }
}

function resetWorkStore(): void {
  stopLiveWorkSync();
  workSyncInFlight = false;
  $kanbanBoards.set([]);
  $selectedBoardSlug.set('home-ops');
  $kanbanTasks.set([]);
  $cronJobs.set([]);
  $inboxItems.set([]);
  $usageTotals.set(null);
}

function mapBoardResponseToRows(
  serverId: string,
  boardSlug: string,
  boardResp: KanbanBoardResponse,
  now: number,
): KanbanTaskRow[] {
  const columns = normalizeKanbanBoardColumns(boardResp);
  return columns.flatMap((col) =>
    col.tasks.map((t) => ({
      serverId,
      boardSlug,
      taskId: t.id,
      title: t.title ?? 'Untitled card',
      body: t.body,
      status: t.status ?? col.name,
      priority: t.priority !== undefined ? String(t.priority) : undefined,
      assignee: t.assignee,
      tenant: t.tenant,
      latestSummary: t.latest_summary ?? undefined,
      currentRunId: t.current_run_id ?? undefined,
      currentRunStartedAt: parseTimestampMs(t.current_run_started_at),
      commentCount: t.comment_count ?? 0,
      progressDone: t.progress?.done,
      progressTotal: t.progress?.total,
      createdAt: parseTimestampMs(t.created_at),
      completedAt: parseTimestampMs(t.completed_at),
      updatedAt: now,
    })),
  );
}

async function replaceBoardTasksInTenant(
  ctx: ScopedTenantContext,
  batches: ReadonlyArray<{
    readonly boardSlug: string;
    readonly rows: readonly KanbanTaskRow[];
  }>,
  pruneOtherBoards = false,
): Promise<void> {
  if (batches.length === 0) return;
  await tenantGuard.withTenantWrite(ctx, 'kanbanTasks', async (rawTable) => {
    const table = rawTable as unknown as Table<KanbanTaskRow, [string, string, string]>;
    if (pruneOtherBoards) {
      await table.where('serverId').equals(ctx.serverId).delete();
      for (const batch of batches) {
        if (batch.rows.length > 0) {
          await table.bulkPut([...batch.rows]);
        }
      }
      return;
    }
    for (const batch of batches) {
      await table.where('[serverId+boardSlug]').equals([ctx.serverId, batch.boardSlug]).delete();
      if (batch.rows.length > 0) {
        await table.bulkPut([...batch.rows]);
      }
    }
  });
}

export async function loadWorkData(): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    const boards = demoTransport.listKanbanBoards(server.id as DemoServerId);
    $kanbanBoards.set(boards);
    const currentSlug = boards.find((b) => b.is_current)?.slug ?? boards[0]?.slug ?? 'default';
    $selectedBoardSlug.set(currentSlug);
    $usageTotals.set(null);

    const [tasks, jobs, inbox] = await Promise.all([
      tenantGuard.listRows<'kanbanTasks', KanbanTaskRow>(ctx, 'kanbanTasks'),
      tenantGuard.listRows<'cronJobs', CronJobRow>(ctx, 'cronJobs'),
      tenantGuard.listRows<'inboxItems', InboxItemRow>(ctx, 'inboxItems'),
    ]);
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
    $kanbanTasks.set(tasks);
    $cronJobs.set(jobs);
    $inboxItems.set(inbox.toSorted((a, b) => b.deliveredAt - a.deliveredAt));
    return;
  }

  // Hydrate cached rows first
  const [cachedTasks, cachedJobs, cachedInbox] = await Promise.all([
    tenantGuard.listRows<'kanbanTasks', KanbanTaskRow>(ctx, 'kanbanTasks'),
    tenantGuard.listRows<'cronJobs', CronJobRow>(ctx, 'cronJobs'),
    tenantGuard.listRows<'inboxItems', InboxItemRow>(ctx, 'inboxItems'),
  ]);
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
  $kanbanTasks.set(cachedTasks);
  $cronJobs.set(cachedJobs);
  $inboxItems.set(cachedInbox.toSorted((a, b) => b.deliveredAt - a.deliveredAt));

  // Refresh all Kanban boards in parallel so cross-board factory KPIs populate immediately
  try {
    const boardsResp = await hermesRestClient.listKanbanBoards(server);
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
    $kanbanBoards.set(boardsResp.boards);
    const primarySlug =
      boardsResp.current ??
      boardsResp.boards.find((b) => b.is_current || b.active)?.slug ??
      boardsResp.boards[0]?.slug ??
      'default';
    $selectedBoardSlug.set(primarySlug);

    const slugsToHydrate = Array.from(
      new Set([
        primarySlug,
        ...boardsResp.boards.map((b) => b.slug).filter((s): s is string => Boolean(s)),
      ]),
    ).slice(0, MAX_PARALLEL_BOARDS);

    const settledBoards = await Promise.allSettled(
      slugsToHydrate.map(async (boardSlug) => ({
        boardSlug,
        boardResp: await hermesRestClient.getKanbanBoard(server, boardSlug),
      })),
    );
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;

    const now = Date.now();
    const batches: Array<{ boardSlug: string; rows: KanbanTaskRow[] }> = [];
    for (const outcome of settledBoards) {
      if (outcome.status === 'fulfilled') {
        batches.push({
          boardSlug: outcome.value.boardSlug,
          rows: mapBoardResponseToRows(
            server.id,
            outcome.value.boardSlug,
            outcome.value.boardResp,
            now,
          ),
        });
      }
    }

    if (batches.length > 0) {
      await replaceBoardTasksInTenant(ctx, batches, true);
      const allTasks = await tenantGuard.listRows<'kanbanTasks', KanbanTaskRow>(
        ctx,
        'kanbanTasks',
      );
      if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
      $kanbanTasks.set(allTasks);
    }
  } catch {
    // Kanban plugin optional on some servers
  }

  try {
    const jobs = await hermesRestClient.listCronJobs(server);
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
    const now = Date.now();
    const jobRows: CronJobRow[] = jobs.map((j) => ({
      serverId: server.id,
      profileName: j.profile ?? 'default',
      jobId: j.id,
      name: j.name ?? j.id,
      prompt: j.prompt ?? '',
      scheduleDisplay: resolveCronScheduleLabel(j),
      scheduleJson: j.schedule ? JSON.stringify(j.schedule) : undefined,
      state: j.state,
      enabled: j.enabled !== false,
      paused: j.paused === true || j.state === 'paused',
      lastStatus: j.last_status,
      lastError: j.last_error,
      lastOutput: j.last_output,
      lastRunAt: parseTimestampMs(j.last_run_at),
      nextRunAt: parseTimestampMs(j.next_run_at),
      updatedAt: now,
    }));
    await tenantGuard.bulkPutRows(ctx, 'cronJobs', jobRows);
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
    $cronJobs.set(jobRows);

    // Populate live Routine Inbox from actual Hermes cron delivery sessions (source === 'cron')
    // so clicking any delivery opens its real conversation thread, falling back to cron-job
    // synthesis only if no cron sessions are returned.
    const existingInbox = await tenantGuard.listRows<'inboxItems', InboxItemRow>(ctx, 'inboxItems');
    const existingByItemId = new Map(existingInbox.map((i) => [i.itemId, i]));
    const liveInboxRows: InboxItemRow[] = [];

    let cronSessionsLoaded = false;
    try {
      const profileNames = Array.from(
        new Set<string>(['default', ...jobRows.map((j) => j.profileName).filter(Boolean)]),
      );
      const settled = await Promise.allSettled(
        profileNames.map(async (profile) => ({
          profile,
          sessions: await hermesRestClient.listSessions(server, profile, {
            includeArchived: true,
            limit: 50,
          }),
        })),
      );
      if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;

      const seenSessionKeys = new Set<string>();
      const cronEntries: Array<{ session: SessionSummaryDto; queriedProfile: string }> = [];
      for (const result of settled) {
        if (result.status !== 'fulfilled') continue;
        for (const s of result.value.sessions) {
          if (
            s.source !== 'cron' &&
            s.created_source !== 'cron' &&
            s.end_reason !== 'cron_complete'
          ) {
            continue;
          }
          const key = resolveSessionKey(s);
          if (!key || seenSessionKeys.has(key)) continue;
          seenSessionKeys.add(key);
          cronEntries.push({ session: s, queriedProfile: result.value.profile });
        }
      }

      if (cronEntries.length > 0) {
        cronSessionsLoaded = true;
        for (const { session: s, queriedProfile } of cronEntries) {
          const sessionKey = resolveSessionKey(s);
          if (!sessionKey) continue;
          const itemId = `cron-session:${sessionKey}`;
          const prev = existingByItemId.get(itemId);
          const profileName = s.profile_name || s.profile || queriedProfile || 'default';
          const title = resolveSessionTitle(s);
          const matchedJob = jobRows.find(
            (j) =>
              j.profileName === profileName &&
              title.toLowerCase().startsWith(j.name.toLowerCase()),
          );
          const rawPreview = s.preview?.trim() ?? '';
          const isSystemCronPrompt = rawPreview.startsWith('[IMPORTANT: You are running as a scheduled cron job');
          const preview =
            (!isSystemCronPrompt && rawPreview) ||
            matchedJob?.lastOutput?.trim() ||
            'Routine delivery ready — click to view output.';
          const deliveredAt =
            parseTimestampMs(s.ended_at) ?? resolveSessionUpdatedAtMs(s) ?? now;
          liveInboxRows.push({
            serverId: server.id,
            profileName,
            itemId,
            sessionId: sessionKey,
            jobId: matchedJob?.jobId ?? sessionKey,
            jobName: title,
            preview,
            unread: prev ? prev.unread : Boolean(s.unread ?? true),
            running: Boolean(s.running || s.is_active),
            deliveredAt,
          });
        }
      }
    } catch {
      // Fall back to job-based synthesis below
    }

    if (!cronSessionsLoaded) {
      for (const job of jobRows) {
        if (!job.lastRunAt && !job.lastStatus && !job.lastOutput && !job.lastError) continue;
        const itemId = `cron-run:${job.jobId}:${job.lastRunAt ?? 0}`;
        const prev = existingByItemId.get(itemId);
        const preview =
          job.lastOutput?.trim() ||
          (job.lastError
            ? `Error: ${job.lastError}`
            : `Last status: ${job.lastStatus ?? 'completed'}`);
        liveInboxRows.push({
          serverId: server.id,
          profileName: job.profileName,
          itemId,
          sessionId: prev?.sessionId ?? `cron:${job.jobId}`,
          jobId: job.jobId,
          jobName: job.name,
          preview,
          unread: prev ? prev.unread : true,
          running: job.lastStatus === 'running' || job.state === 'running',
          deliveredAt: job.lastRunAt ?? now,
        });
      }
    }

    if (liveInboxRows.length > 0) {
      if (cronSessionsLoaded) {
        // Clear stale synthetic `cron-run:*` entries once real cron sessions are present
        const staleSynthetic = existingInbox.filter((i) => i.itemId.startsWith('cron-run:'));
        if (staleSynthetic.length > 0) {
          await tenantGuard.withTenantWrite(ctx, 'inboxItems', async () => {
            for (const row of staleSynthetic) {
              await hermesDb.inboxItems.delete([row.serverId, row.profileName, row.itemId]);
            }
          });
        }
      }
      await tenantGuard.bulkPutRows(ctx, 'inboxItems', liveInboxRows);
      const mergedInbox = await tenantGuard.listRows<'inboxItems', InboxItemRow>(ctx, 'inboxItems');
      if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
      $inboxItems.set(mergedInbox.toSorted((a, b) => b.deliveredAt - a.deliveredAt));
    }
  } catch {
    // Keep cached cron jobs
  }

  try {
    const usageResp = await hermesRestClient.getUsageAnalytics(server, 7);
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
    $usageTotals.set(usageResp.totals);
  } catch {
    // Usage analytics endpoint optional or restricted on some servers
    if (tenantGuard.getCurrentContext()?.generation === ctx.generation) {
      $usageTotals.set(null);
    }
  }
}

export async function selectBoard(slug: string): Promise<void> {
  $selectedBoardSlug.set(slug);
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx || server.isDemo) return;

  try {
    const boardResp = await hermesRestClient.getKanbanBoard(server, slug);
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
    const now = Date.now();
    const taskRows = mapBoardResponseToRows(server.id, slug, boardResp, now);
    await replaceBoardTasksInTenant(ctx, [{ boardSlug: slug, rows: taskRows }]);
    const allTasks = await tenantGuard.listRows<'kanbanTasks', KanbanTaskRow>(ctx, 'kanbanTasks');
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
    $kanbanTasks.set(allTasks);
  } catch {
    // Keep cached
  }
}

export async function createKanbanTask(payload: {
  readonly title: string;
  readonly body?: string;
  readonly status?: string;
  readonly assignee?: string;
  readonly boardSlug?: string;
}): Promise<KanbanTaskRow | null> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return null;
  const boardSlug = payload.boardSlug ?? $selectedBoardSlug.get();

  if (server.isDemo) {
    const created = await demoTransport.createKanbanTask(ctx, boardSlug, payload);
    const all = await tenantGuard.listRows<'kanbanTasks', KanbanTaskRow>(ctx, 'kanbanTasks');
    $kanbanTasks.set(all);
    return created;
  }

  const dto = await hermesRestClient.createKanbanTask(server, {
    title: payload.title,
    body: payload.body,
    status: payload.status,
    triage: payload.status === 'triage',
    assignee: payload.assignee,
    boardSlug,
  });

  if (payload.status && payload.status !== 'ready' && payload.status !== 'triage') {
    await hermesRestClient.updateKanbanTask(server, dto.id, { status: payload.status }, boardSlug);
  }

  await selectBoard(boardSlug);
  notifyCrossTabWorkSync(server.id);
  return $kanbanTasks.get().find((t) => t.taskId === dto.id) ?? null;
}

export async function moveKanbanTask(
  taskId: string,
  targetStatus: string,
  boardSlug: string = $selectedBoardSlug.get(),
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    await demoTransport.moveKanbanTask(
      ctx,
      boardSlug,
      taskId,
      targetStatus,
      KanbanWorkflow.fallbackColumns,
    );
    const all = await tenantGuard.listRows<'kanbanTasks', KanbanTaskRow>(ctx, 'kanbanTasks');
    $kanbanTasks.set(all);
    return;
  }

  await hermesRestClient.updateKanbanTask(server, taskId, { status: targetStatus }, boardSlug);
  const existing = await hermesDb.kanbanTasks.get([server.id, boardSlug, taskId]);
  if (existing) {
    await tenantGuard.putRow(ctx, 'kanbanTasks', {
      ...existing,
      status: targetStatus,
      updatedAt: Date.now(),
    });
    const all = await tenantGuard.listRows<'kanbanTasks', KanbanTaskRow>(ctx, 'kanbanTasks');
    $kanbanTasks.set(all);
  }
  notifyCrossTabWorkSync(server.id);
}

export async function deleteKanbanTask(
  taskId: string,
  boardSlug: string = $selectedBoardSlug.get(),
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (!server.isDemo) {
    await hermesRestClient.deleteKanbanTask(server, taskId, boardSlug);
  }
  await hermesDb.kanbanTasks.delete([server.id, boardSlug, taskId]);
  const all = await tenantGuard.listRows<'kanbanTasks', KanbanTaskRow>(ctx, 'kanbanTasks');
  $kanbanTasks.set(all);
  notifyCrossTabWorkSync(server.id);
}

export async function reassignKanbanTask(
  taskId: string,
  assignee: string,
  boardSlug: string = $selectedBoardSlug.get(),
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    await demoTransport.reassignKanbanTask(ctx, boardSlug, taskId, assignee);
  } else {
    await hermesRestClient.updateKanbanTask(server, taskId, { assignee }, boardSlug);
    const existing = await hermesDb.kanbanTasks.get([server.id, boardSlug, taskId]);
    if (existing) {
      await tenantGuard.putRow(ctx, 'kanbanTasks', {
        ...existing,
        assignee,
        updatedAt: Date.now(),
      });
    }
  }
  const all = await tenantGuard.listRows<'kanbanTasks', KanbanTaskRow>(ctx, 'kanbanTasks');
  $kanbanTasks.set(all);
}

export async function updateKanbanTaskDetails(
  taskId: string,
  patch: { readonly title?: string; readonly body?: string },
  boardSlug: string = $selectedBoardSlug.get(),
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    await demoTransport.updateKanbanTaskDetails(ctx, boardSlug, taskId, patch);
  } else {
    const updated = await hermesRestClient.updateKanbanTask(server, taskId, patch, boardSlug);
    const existing = await hermesDb.kanbanTasks.get([server.id, boardSlug, taskId]);
    if (existing) {
      await tenantGuard.putRow(ctx, 'kanbanTasks', {
        ...existing,
        title: updated.title ?? patch.title ?? existing.title,
        body: updated.body ?? patch.body ?? existing.body,
        updatedAt: Date.now(),
      });
    }
    notifyCrossTabWorkSync(server.id);
  }
  const all = await tenantGuard.listRows<'kanbanTasks', KanbanTaskRow>(ctx, 'kanbanTasks');
  $kanbanTasks.set(all);
}

export async function fetchKanbanTaskDetail(
  taskId: string,
  boardSlug: string = $selectedBoardSlug.get(),
): Promise<KanbanTaskDetailResponse | null> {
  const server = $activeServer.get();
  if (!server) return null;

  if (server.isDemo) {
    return { comments: [], runs: [], events: [] };
  }

  return hermesRestClient.getKanbanTaskDetail(server, taskId, boardSlug);
}

export async function addKanbanComment(
  taskId: string,
  body: string,
  boardSlug: string = $selectedBoardSlug.get(),
): Promise<KanbanCommentDto | null> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx || !body.trim()) return null;

  if (server.isDemo) {
    const comment = await demoTransport.addKanbanComment(ctx, boardSlug, taskId, body);
    const all = await tenantGuard.listRows<'kanbanTasks', KanbanTaskRow>(ctx, 'kanbanTasks');
    $kanbanTasks.set(all);
    return comment;
  }

  const comment = await hermesRestClient.createKanbanComment(server, taskId, body, boardSlug);
  await selectBoard(boardSlug);
  return comment;
}

export async function stopKanbanRun(
  taskId: string,
  boardSlug: string = $selectedBoardSlug.get(),
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    await demoTransport.stopKanbanTaskRun(ctx, boardSlug, taskId);
  } else {
    const existing = await hermesDb.kanbanTasks.get([server.id, boardSlug, taskId]);
    await hermesRestClient.stopKanbanTaskRun(server, taskId, boardSlug, existing?.currentRunId);
    await selectBoard(boardSlug);
    return;
  }
  const all = await tenantGuard.listRows<'kanbanTasks', KanbanTaskRow>(ctx, 'kanbanTasks');
  $kanbanTasks.set(all);
}

// --- Cron Routines & Inbox ---

export async function createCronJob(payload: {
  readonly profileName: string;
  readonly name: string;
  readonly prompt: string;
  readonly scheduleDisplay: string;
  readonly scheduleExpr: string;
}): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    await demoTransport.createCronJob(ctx, payload);
  } else {
    await hermesRestClient.createCronJob(server, {
      name: payload.name,
      prompt: payload.prompt,
      schedule: { kind: 'cron', expr: payload.scheduleExpr, display: payload.scheduleDisplay },
      profile: payload.profileName,
    });
  }
  await loadWorkData();
}

export async function updateCronJob(
  jobId: string,
  profileName: string,
  patch: Partial<Pick<CronJobRow, 'name' | 'prompt' | 'scheduleDisplay' | 'scheduleJson'>>,
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (!server.isDemo) {
    await hermesRestClient.updateCronJob(server, jobId, patch, profileName);
  }

  const existing = await hermesDb.cronJobs.get([server.id, profileName, jobId]);
  if (existing) {
    await tenantGuard.putRow(ctx, 'cronJobs', {
      ...existing,
      ...patch,
      updatedAt: Date.now(),
    });
  }
  const jobs = await tenantGuard.listRows<'cronJobs', CronJobRow>(ctx, 'cronJobs');
  $cronJobs.set(jobs);
  if (!server.isDemo) {
    notifyCrossTabWorkSync(server.id);
  }
}

export async function deleteCronJob(jobId: string, profileName = 'default'): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    await demoTransport.deleteCronJob(ctx, profileName, jobId);
  } else {
    await hermesRestClient.deleteCronJob(server, jobId, profileName);
    await tenantGuard.withTenantWrite(ctx, 'cronJobs', async () => {
      await hermesDb.cronJobs.delete([server.id, profileName, jobId]);
    });
  }
  const jobs = await tenantGuard.listRows<'cronJobs', CronJobRow>(ctx, 'cronJobs');
  $cronJobs.set(jobs);
  if (!server.isDemo) {
    notifyCrossTabWorkSync(server.id);
  }
}

export async function triggerCronJob(jobId: string, profileName = 'default'): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    await demoTransport.runCronJobNow(ctx, profileName, jobId);
    const [jobs, inbox] = await Promise.all([
      tenantGuard.listRows<'cronJobs', CronJobRow>(ctx, 'cronJobs'),
      tenantGuard.listRows<'inboxItems', InboxItemRow>(ctx, 'inboxItems'),
    ]);
    $cronJobs.set(jobs);
    $inboxItems.set(inbox.toSorted((a, b) => b.deliveredAt - a.deliveredAt));
    return;
  }

  await hermesRestClient.runCronJobNow(server, jobId, profileName);
  await loadWorkData();
}

export async function toggleCronJobPaused(
  jobId: string,
  paused: boolean,
  profileName = 'default',
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    await demoTransport.setCronJobPaused(ctx, profileName, jobId, paused);
  } else {
    await hermesRestClient.setCronJobPaused(server, jobId, paused, profileName);
    const existing = await hermesDb.cronJobs.get([server.id, profileName, jobId]);
    if (existing) {
      await tenantGuard.putRow(ctx, 'cronJobs', {
        ...existing,
        paused,
        state: paused ? 'paused' : 'active',
        updatedAt: Date.now(),
      });
    }
  }
  const jobs = await tenantGuard.listRows<'cronJobs', CronJobRow>(ctx, 'cronJobs');
  $cronJobs.set(jobs);
  if (!server.isDemo) {
    notifyCrossTabWorkSync(server.id);
  }
}

export async function markInboxRead(itemId: string, profileName?: string): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  const target = $inboxItems
    .get()
    .find((i) => i.itemId === itemId && (!profileName || i.profileName === profileName));
  if (!target) return;

  await tenantGuard.putRow(ctx, 'inboxItems', { ...target, unread: false });
  const inbox = await tenantGuard.listRows<'inboxItems', InboxItemRow>(ctx, 'inboxItems');
  $inboxItems.set(inbox.toSorted((a, b) => b.deliveredAt - a.deliveredAt));
}

export async function markAllInboxRead(): Promise<void> {
  const ctx = tenantGuard.getCurrentContext();
  if (!ctx) return;

  const unread = $inboxItems.get().filter((i) => i.unread);
  if (unread.length === 0) return;

  await tenantGuard.bulkPutRows(
    ctx,
    'inboxItems',
    unread.map((i) => ({ ...i, unread: false })),
  );
  const inbox = await tenantGuard.listRows<'inboxItems', InboxItemRow>(ctx, 'inboxItems');
  $inboxItems.set(inbox.toSorted((a, b) => b.deliveredAt - a.deliveredAt));
}

// Immediately refresh Kanban & Cron state when an agent completes a live turn
gatewaySocketPool.onEvent((event) => {
  if (event.name === 'message.complete') {
    scheduleDebouncedWorkRefresh(350);
  }
});

export interface ProvisionBlueprintBoardsResult {
  readonly created: readonly string[];
  readonly skipped: readonly string[];
  readonly errors: readonly string[];
}

/**
 * Idempotently creates any Kanban boards declared in `blueprint.hermesBackend.boards`
 * that do not already exist on the active Hermes server (`POST /api/plugins/kanban/boards`).
 */
export async function provisionBlueprintBoards(
  blueprint: GlassReefBlueprint,
): Promise<ProvisionBlueprintBoardsResult> {
  const server = $activeServer.get();
  if (!server || server.isDemo) {
    return { created: [], skipped: [], errors: [] };
  }

  const specs = blueprint.hermesBackend.boards ?? [];
  if (specs.length === 0) {
    return { created: [], skipped: [], errors: [] };
  }

  await loadWorkData();
  const existingSlugs = new Set(
    $kanbanBoards
      .get()
      .map((b) => (b.slug ?? '').toLowerCase())
      .filter(Boolean),
  );

  const created: string[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];

  for (const board of specs) {
    const slug = board.slug.trim();
    if (!slug) continue;
    if (existingSlugs.has(slug.toLowerCase())) {
      skipped.push(slug);
      continue;
    }
    try {
      await hermesRestClient.createKanbanBoard(server, {
        slug,
        name: board.name,
        switch: Boolean(board.primary),
      });
      created.push(slug);
      existingSlugs.add(slug.toLowerCase());
    } catch (err) {
      errors.push(`${slug}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (created.length > 0) {
    await loadWorkData();
  }

  return { created, skipped, errors };
}

registerTenantLifecycle({
  hydrate: async (server) => {
    await loadWorkData();
    if (!server.isDemo) {
      startLiveWorkSync();
    }
  },
  reset: resetWorkStore,
});
