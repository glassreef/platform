/**
 * Interactive offline Demo Transport for Eidolon for Hermes.
 * Intercepts chat streaming, pending approvals, multi-agent rooms, Kanban
 * boards, Cron routines, Mind/Soul/Skills/Curator, Usage analytics, and
 * Connected Apps / MCP when `activeServer.isDemo === true`.
 */

import { hermesDb, type HermesDatabase } from '../db/database';
import {
  tenantGuard,
  type DemoServerId,
  type ScopedTenantContext,
  type TenantGuard,
} from '../db/tenant-guard';
import type {
  ConversationRow,
  CronJobRow,
  InboxItemRow,
  KanbanTaskRow,
  LearningNodeRow,
  MessageRow,
  PendingDecisionRow,
} from '../db/schema';
import {
  KanbanWorkflow,
  type ConnectedAppsState,
  type CuratorStatusDto,
  type KanbanBoardSummaryDto,
  type KanbanCommentDto,
  type McpServerDto,
  type McpTestResult,
  type RoomMemberDto,
  type UsageAnalyticsResponse,
} from '../protocol/dtos';
import {
  buildDemoUsageAnalytics,
  getDemoPreset,
} from './demo-catalog';
import {
  DemoDialogEngine,
  type DemoRoomMemberInput,
  type DemoWorldSnapshot,
} from './demo-dialog-engine';

export interface DemoStreamCallbacks {
  readonly onDelta?: (delta: string, accumulated: string) => void;
  readonly onToolStart?: (toolName: string, context: string) => void;
  readonly onToolComplete?: (toolName: string, resultText: string) => void;
  readonly onMemoryUpdated?: (summary: string) => void;
  readonly onComplete?: (message: MessageRow) => void;
}

export interface DemoTransportOptions {
  readonly db?: HermesDatabase;
  readonly guard?: TenantGuard;
  readonly wordDelayMs?: number;
}

export class DemoTransport {
  private readonly db: HermesDatabase;
  private readonly guard: TenantGuard;
  private readonly wordDelayMs: number;
  private readonly commentsByTask = new Map<string, KanbanCommentDto[]>();
  private readonly dialogEngine = new DemoDialogEngine();
  private readonly resolvedApprovalByServer = new Map<string, string>();
  private readonly latestDoneTaskByServer = new Map<string, string>();
  private readonly lastTriggeredRoutineByServer = new Map<string, string>();

  constructor(options: DemoTransportOptions = {}) {
    this.db = options.db ?? hermesDb;
    this.guard = options.guard ?? tenantGuard;
    this.wordDelayMs = options.wordDelayMs ?? 12;
  }

  getDialogEngine(): DemoDialogEngine {
    return this.dialogEngine;
  }

  private async buildWorldSnapshot(ctx: ScopedTenantContext): Promise<DemoWorldSnapshot> {
    const [decisions, tasks] = await Promise.all([
      this.guard.listRows<'pendingDecisions', PendingDecisionRow>(ctx, 'pendingDecisions'),
      this.guard.listRows<'kanbanTasks', KanbanTaskRow>(ctx, 'kanbanTasks'),
    ]);
    const doneTasks = tasks.filter((t) => t.status === 'done');
    return {
      pendingApprovalCount: decisions.length,
      pendingApprovalTitle: decisions[0]?.title,
      resolvedApprovalTitle: this.resolvedApprovalByServer.get(ctx.serverId),
      doneCount: doneTasks.length,
      latestDoneTaskTitle: this.latestDoneTaskByServer.get(ctx.serverId),
      lastTriggeredRoutineName: this.lastTriggeredRoutineByServer.get(ctx.serverId),
    };
  }

  private async delay(ms: number): Promise<void> {
    if (ms <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  // --- 1:1 Streaming Chat ---

  async streamDirectMessage(
    ctx: ScopedTenantContext,
    profileName: string,
    conversationKey: string,
    userText: string,
    callbacks: DemoStreamCallbacks = {},
  ): Promise<MessageRow> {
    const preset = getDemoPreset(ctx.serverId);
    const companion =
      preset.companions.find((c) => c.profileName === profileName) ?? preset.companions[0]!;
    const now = Date.now();

    const userRow: MessageRow = {
      serverId: ctx.serverId,
      profileName,
      conversationKey,
      rowId: `msg-user-${now}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      content: userText,
      createdAt: now,
    };
    await this.guard.putRow(ctx, 'messages', userRow);

    const worldState = await this.buildWorldSnapshot(ctx);
    const plan = this.dialogEngine.planReply({
      serverId: ctx.serverId,
      profileName,
      personaSlug: companion.personaSlug,
      displayName: companion.displayName,
      conversationKey,
      userText,
      worldState,
    });

    // Simulated contextual tool call (from dialog node or lightweight fallback)
    const toolName =
      plan.toolCall?.toolName ??
      (companion.personaSlug === 'atlas' ||
      companion.personaSlug === 'factory-runner' ||
      companion.personaSlug === 'factory-qa'
        ? 'terminal'
        : companion.personaSlug === 'lyra' || companion.personaSlug === 'factory-architect'
          ? 'read_notes'
          : 'memory_lookup');
    const toolContext =
      plan.toolCall?.context ?? `Checking ${companion.displayName}'s recent notes`;
    callbacks.onToolStart?.(toolName, toolContext);
    await this.delay(this.wordDelayMs * 2);
    callbacks.onToolComplete?.(
      toolName,
      plan.toolCall?.outputJson ?? `Loaded context for ${companion.displayName}`,
    );

    const replyText = plan.text;
    const tokens = replyText.split(/(\s+)/u);
    let accumulated = '';
    for (const token of tokens) {
      accumulated += token;
      callbacks.onDelta?.(token, accumulated);
      await this.delay(this.wordDelayMs);
    }

    if (plan.approval) {
      const requestId = `demo-dialog-approval-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      await this.guard.putRow(ctx, 'pendingDecisions', {
        serverId: ctx.serverId,
        requestId,
        profileName,
        sessionId: conversationKey,
        kind: 'approval',
        method: 'approval.request',
        title: plan.approval.title,
        summary: plan.approval.summary,
        payloadJson: JSON.stringify({
          command: plan.approval.command,
          tool_name: plan.approval.toolName,
          risk: plan.approval.risk,
        }),
        createdAt: Date.now(),
      });
    }

    const assistantRow: MessageRow = {
      serverId: ctx.serverId,
      profileName,
      conversationKey,
      rowId: `msg-asst-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'assistant',
      content: replyText,
      actorProfile: companion.profileName,
      actorDisplayName: companion.displayName,
      createdAt: Date.now(),
    };
    await this.guard.putRow(ctx, 'messages', assistantRow);

    // Update conversation preview & timestamp
    const existingConv = await this.db.conversations.get([
      ctx.serverId,
      profileName,
      conversationKey,
    ]);
    const updatedConv: ConversationRow = existingConv
      ? {
          ...existingConv,
          preview: replyText.slice(0, 110),
          unread: false,
          updatedAt: Date.now(),
        }
      : {
          serverId: ctx.serverId,
          profileName,
          sessionKey: conversationKey,
          title: userText.slice(0, 48) || 'Conversation',
          preview: replyText.slice(0, 110),
          source: 'gui',
          isRoom: false,
          pinned: false,
          archived: false,
          running: false,
          unread: false,
          updatedAt: Date.now(),
        };
    await this.guard.putRow(ctx, 'conversations', updatedConv);

    callbacks.onMemoryUpdated?.(
      plan.memoryNote ?? `${companion.displayName} updated memory & skills`,
    );
    callbacks.onComplete?.(assistantRow);
    return assistantRow;
  }

  // --- Pending Approval Resolution ---

  async resolvePendingDecision(
    ctx: ScopedTenantContext,
    requestId: string,
    decision: 'allow_once' | 'allow_always' | 'deny',
    reason?: string,
  ): Promise<void> {
    const row = await this.db.pendingDecisions.get([ctx.serverId, requestId]);
    if (!row) return;

    await this.guard.withTenantWrite(ctx, 'pendingDecisions', async () => {
      await this.db.pendingDecisions.delete([ctx.serverId, requestId]);
    });
    this.resolvedApprovalByServer.set(ctx.serverId, row.title ?? requestId);

    if (row.sessionId) {
      const outcomeText =
        decision === 'deny'
          ? `Decision declined for **${row.title ?? requestId}**${reason ? `: ${reason}` : '.'}`
          : `Approved **${row.title ?? requestId}** (${decision.replace('_', ' ')}). Completed cleanly in Demo Mode.`;

      await this.guard.putRow(ctx, 'messages', {
        serverId: ctx.serverId,
        profileName: row.profileName,
        conversationKey: row.sessionId,
        rowId: `msg-decision-${Date.now()}`,
        role: 'assistant',
        content: outcomeText,
        createdAt: Date.now(),
      });
    }
  }

  // --- Multi-Agent Group Rooms ---

  async createRoom(
    ctx: ScopedTenantContext,
    name: string,
    memberProfiles: readonly string[],
  ): Promise<ConversationRow> {
    const uniqueProfiles = Array.from(new Set(memberProfiles));
    if (uniqueProfiles.length < 2 || uniqueProfiles.length > 6) {
      throw new Error('A room requires between 2 and 6 companions.');
    }
    const preset = getDemoPreset(ctx.serverId);
    const ownerProfile = uniqueProfiles[0] ?? 'default';
    const roomId = `room-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const members: RoomMemberDto[] = uniqueProfiles.map((p) => {
      const comp = preset.companions.find((c) => c.profileName === p);
      return {
        member_id: `m-${p}`,
        profile: p,
        handle: comp?.personaSlug ?? p,
        display_name: comp?.displayName ?? p,
      };
    });

    const roomRow: ConversationRow = {
      serverId: ctx.serverId,
      profileName: ownerProfile,
      sessionKey: roomId,
      title: name.trim() || 'New Room',
      preview: `${members.length} companions joined`,
      source: 'room',
      isRoom: true,
      roomId,
      roomMembersJson: JSON.stringify(members),
      roomRevision: 1,
      pinned: false,
      archived: false,
      running: false,
      unread: false,
      revision: 1,
      updatedAt: Date.now(),
    };
    await this.guard.putRow(ctx, 'conversations', roomRow);
    return roomRow;
  }

  async renameRoom(ctx: ScopedTenantContext, roomId: string, newName: string): Promise<void> {
    const rooms = await this.guard.listRows< 'conversations', ConversationRow>(ctx, 'conversations');
    const target = rooms.find((r) => r.isRoom && (r.roomId === roomId || r.sessionKey === roomId));
    if (!target) throw new Error(`Room ${roomId} not found`);
    await this.guard.putRow(ctx, 'conversations', {
      ...target,
      title: newName.trim(),
      roomRevision: (target.roomRevision ?? 1) + 1,
      updatedAt: Date.now(),
    });
  }

  async updateRoomMembers(
    ctx: ScopedTenantContext,
    roomId: string,
    memberProfiles: readonly string[],
  ): Promise<void> {
    const uniqueProfiles = Array.from(new Set(memberProfiles));
    if (uniqueProfiles.length < 2 || uniqueProfiles.length > 6) {
      throw new Error('A room requires between 2 and 6 companions.');
    }
    const preset = getDemoPreset(ctx.serverId);
    const rooms = await this.guard.listRows<'conversations', ConversationRow>(ctx, 'conversations');
    const target = rooms.find((r) => r.isRoom && (r.roomId === roomId || r.sessionKey === roomId));
    if (!target) throw new Error(`Room ${roomId} not found`);

    const members: RoomMemberDto[] = uniqueProfiles.map((p) => {
      const comp = preset.companions.find((c) => c.profileName === p);
      return {
        member_id: `m-${p}`,
        profile: p,
        handle: comp?.personaSlug ?? p,
        display_name: comp?.displayName ?? p,
      };
    });

    await this.guard.putRow(ctx, 'conversations', {
      ...target,
      roomMembersJson: JSON.stringify(members),
      roomRevision: (target.roomRevision ?? 1) + 1,
      updatedAt: Date.now(),
    });
  }

  async disbandRoom(ctx: ScopedTenantContext, roomId: string): Promise<void> {
    const rooms = await this.guard.listRows<'conversations', ConversationRow>(ctx, 'conversations');
    const target = rooms.find((r) => r.isRoom && (r.roomId === roomId || r.sessionKey === roomId));
    if (!target) return;

    await this.guard.withTenantWrite(ctx, 'conversations', async () => {
      await this.db.conversations.delete([ctx.serverId, target.profileName, target.sessionKey]);
    });
  }

  /**
   * Sends a user message into a Group Room and generates sequential replies
   * from 2-3 member companions matching @mentions (or all members).
   */
  async sendRoomMessage(
    ctx: ScopedTenantContext,
    roomId: string,
    userText: string,
    onCompanionReply?: (msg: MessageRow) => void,
  ): Promise<MessageRow[]> {
    const preset = getDemoPreset(ctx.serverId);
    const rooms = await this.guard.listRows<'conversations', ConversationRow>(ctx, 'conversations');
    const room = rooms.find((r) => r.isRoom && (r.roomId === roomId || r.sessionKey === roomId));
    if (!room) throw new Error(`Room ${roomId} not found`);

    const members = room.roomMembersJson
      ? (JSON.parse(room.roomMembersJson) as RoomMemberDto[])
      : [];

    const now = Date.now();
    await this.guard.putRow(ctx, 'messages', {
      serverId: ctx.serverId,
      profileName: room.profileName,
      conversationKey: room.sessionKey,
      rowId: `${room.sessionKey}-u-${now}`,
      role: 'user',
      content: userText,
      createdAt: now,
    });

    const lowerText = userText.toLowerCase();
    const mentioned = members.filter((m) => {
      const handle = (m.handle ?? m.profile ?? '').toLowerCase();
      return handle && lowerText.includes(`@${handle}`);
    });

    const responders = (mentioned.length > 0 ? mentioned : members).slice(0, 3);
    const roomInputs: DemoRoomMemberInput[] = responders.map((member) => {
      const comp =
        preset.companions.find((c) => c.profileName === member.profile) ?? preset.companions[0]!;
      return {
        profileName: comp.profileName,
        personaSlug: comp.personaSlug,
        displayName: comp.displayName,
      };
    });
    const worldState = await this.buildWorldSnapshot(ctx);
    const plannedTurns = this.dialogEngine.planRoomReplies({
      serverId: ctx.serverId,
      roomId: room.sessionKey,
      userText,
      responders: roomInputs,
      worldState,
    });
    const createdReplies: MessageRow[] = [];

    for (let i = 0; i < plannedTurns.length; i += 1) {
      const turn = plannedTurns[i]!;
      await this.delay(this.wordDelayMs * 3);
      const msg: MessageRow = {
        serverId: ctx.serverId,
        profileName: room.profileName,
        conversationKey: room.sessionKey,
        rowId: `${room.sessionKey}-r-${Date.now()}-${i}`,
        role: 'assistant',
        content: turn.text,
        actorProfile: turn.profileName,
        actorDisplayName: turn.displayName,
        createdAt: Date.now() + i,
      };
      await this.guard.putRow(ctx, 'messages', msg);
      createdReplies.push(msg);
      onCompanionReply?.(msg);
    }

    const lastReply = createdReplies[createdReplies.length - 1];
    if (lastReply) {
      await this.guard.putRow(ctx, 'conversations', {
        ...room,
        preview: `${lastReply.actorDisplayName ?? 'Companion'}: ${lastReply.content.slice(0, 90)}`,
        updatedAt: Date.now(),
      });
    }

    return createdReplies;
  }

  // --- Kanban Boards ---

  listKanbanBoards(serverId: DemoServerId): KanbanBoardSummaryDto[] {
    const preset = getDemoPreset(serverId);
    return preset.boards.map((b, idx) => ({
      slug: b.slug,
      name: b.name,
      active: idx === 0,
      is_current: idx === 0,
      total: b.tasks.length,
    }));
  }

  async createKanbanTask(
    ctx: ScopedTenantContext,
    boardSlug: string,
    payload: {
      readonly title: string;
      readonly body?: string;
      readonly status?: string;
      readonly assignee?: string;
    },
  ): Promise<KanbanTaskRow> {
    const now = Date.now();
    const row: KanbanTaskRow = {
      serverId: ctx.serverId,
      boardSlug,
      taskId: `task-${now}-${Math.random().toString(36).slice(2, 5)}`,
      title: payload.title.trim(),
      body: payload.body,
      status: payload.status ?? 'ready',
      assignee: payload.assignee ?? 'default',
      commentCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await this.guard.putRow(ctx, 'kanbanTasks', row);
    return row;
  }

  async moveKanbanTask(
    ctx: ScopedTenantContext,
    boardSlug: string,
    taskId: string,
    targetStatus: string,
    availableColumns: readonly string[] = KanbanWorkflow.fallbackColumns,
  ): Promise<KanbanTaskRow> {
    const existing = await this.db.kanbanTasks.get([ctx.serverId, boardSlug, taskId]);
    if (!existing) throw new Error(`Kanban task ${taskId} not found`);

    const allowedTargets = KanbanWorkflow.moveTargets(existing.status, availableColumns);
    if (!allowedTargets.includes(targetStatus)) {
      throw new Error(
        `Cannot move task from "${existing.status}" to "${targetStatus}" (allowed: ${allowedTargets.join(', ')})`,
      );
    }

    const updated: KanbanTaskRow = {
      ...existing,
      status: targetStatus,
      currentRunStartedAt: undefined,
      completedAt: targetStatus === 'done' ? Date.now() : existing.completedAt,
      updatedAt: Date.now(),
    };
    await this.guard.putRow(ctx, 'kanbanTasks', updated);
    if (updated.status === 'done') {
      this.latestDoneTaskByServer.set(ctx.serverId, updated.title);
    }
    return updated;
  }

  async reassignKanbanTask(
    ctx: ScopedTenantContext,
    boardSlug: string,
    taskId: string,
    assignee: string,
  ): Promise<KanbanTaskRow> {
    const existing = await this.db.kanbanTasks.get([ctx.serverId, boardSlug, taskId]);
    if (!existing) throw new Error(`Kanban task ${taskId} not found`);
    const updated: KanbanTaskRow = { ...existing, assignee, updatedAt: Date.now() };
    await this.guard.putRow(ctx, 'kanbanTasks', updated);
    if (updated.status === 'done') {
      this.latestDoneTaskByServer.set(ctx.serverId, updated.title);
    }
    return updated;
  }

  async updateKanbanTaskDetails(
    ctx: ScopedTenantContext,
    boardSlug: string,
    taskId: string,
    patch: { readonly title?: string; readonly body?: string },
  ): Promise<KanbanTaskRow> {
    const existing = await this.db.kanbanTasks.get([ctx.serverId, boardSlug, taskId]);
    if (!existing) throw new Error(`Kanban task ${taskId} not found`);
    const updated: KanbanTaskRow = {
      ...existing,
      title: patch.title !== undefined ? patch.title : existing.title,
      body: patch.body !== undefined ? patch.body : existing.body,
      updatedAt: Date.now(),
    };
    await this.guard.putRow(ctx, 'kanbanTasks', updated);
    if (updated.status === 'done') {
      this.latestDoneTaskByServer.set(ctx.serverId, updated.title);
    }
    return updated;
  }

  async stopKanbanTaskRun(
    ctx: ScopedTenantContext,
    boardSlug: string,
    taskId: string,
  ): Promise<KanbanTaskRow> {
    const existing = await this.db.kanbanTasks.get([ctx.serverId, boardSlug, taskId]);
    if (!existing) throw new Error(`Kanban task ${taskId} not found`);
    const updated: KanbanTaskRow = {
      ...existing,
      status: 'ready',
      currentRunId: undefined,
      currentRunStartedAt: undefined,
      latestSummary: 'Active run stopped by user.',
      updatedAt: Date.now(),
    };
    await this.guard.putRow(ctx, 'kanbanTasks', updated);
    if (updated.status === 'done') {
      this.latestDoneTaskByServer.set(ctx.serverId, updated.title);
    }
    return updated;
  }

  async addKanbanComment(
    ctx: ScopedTenantContext,
    boardSlug: string,
    taskId: string,
    body: string,
    author = 'You',
  ): Promise<KanbanCommentDto> {
    const existing = await this.db.kanbanTasks.get([ctx.serverId, boardSlug, taskId]);
    if (!existing) throw new Error(`Kanban task ${taskId} not found`);

    const comment: KanbanCommentDto = {
      id: `cmt-${Date.now()}`,
      author,
      body: body.trim(),
      created_at: Date.now(),
    };
    const key = `${ctx.serverId}::${boardSlug}::${taskId}`;
    const list = this.commentsByTask.get(key) ?? [];
    list.push(comment);
    this.commentsByTask.set(key, list);

    await this.guard.putRow(ctx, 'kanbanTasks', {
      ...existing,
      commentCount: existing.commentCount + 1,
      updatedAt: Date.now(),
    });
    return comment;
  }

  getKanbanComments(serverId: string, boardSlug: string, taskId: string): KanbanCommentDto[] {
    return this.commentsByTask.get(`${serverId}::${boardSlug}::${taskId}`) ?? [];
  }

  // --- Cron Routines & Inbox Delivery ---

  async createCronJob(
    ctx: ScopedTenantContext,
    payload: {
      readonly profileName: string;
      readonly name: string;
      readonly prompt: string;
      readonly scheduleDisplay: string;
      readonly scheduleExpr: string;
    },
  ): Promise<CronJobRow> {
    const now = Date.now();
    const row: CronJobRow = {
      serverId: ctx.serverId,
      profileName: payload.profileName,
      jobId: `cron-${now}-${Math.random().toString(36).slice(2, 5)}`,
      name: payload.name.trim(),
      prompt: payload.prompt.trim(),
      scheduleDisplay: payload.scheduleDisplay,
      scheduleJson: JSON.stringify({
        kind: 'cron',
        expr: payload.scheduleExpr,
        display: payload.scheduleDisplay,
      }),
      state: 'active',
      enabled: true,
      paused: false,
      nextRunAt: now + 3_600_000,
      updatedAt: now,
    };
    await this.guard.putRow(ctx, 'cronJobs', row);
    return row;
  }

  async setCronJobPaused(
    ctx: ScopedTenantContext,
    profileName: string,
    jobId: string,
    paused: boolean,
  ): Promise<void> {
    const existing = await this.db.cronJobs.get([ctx.serverId, profileName, jobId]);
    if (!existing) throw new Error(`Routine ${jobId} not found`);
    await this.guard.putRow(ctx, 'cronJobs', {
      ...existing,
      paused,
      state: paused ? 'paused' : 'active',
      updatedAt: Date.now(),
    });
  }

  async deleteCronJob(
    ctx: ScopedTenantContext,
    profileName: string,
    jobId: string,
  ): Promise<void> {
    await this.guard.withTenantWrite(ctx, 'cronJobs', async () => {
      await this.db.cronJobs.delete([ctx.serverId, profileName, jobId]);
    });
  }

  async runCronJobNow(
    ctx: ScopedTenantContext,
    profileName: string,
    jobId: string,
  ): Promise<InboxItemRow> {
    const existing = await this.db.cronJobs.get([ctx.serverId, profileName, jobId]);
    if (!existing) throw new Error(`Routine ${jobId} not found`);

    const preset = getDemoPreset(ctx.serverId);
    const comp =
      preset.companions.find((c) => c.profileName === profileName) ?? preset.companions[0]!;
    const now = Date.now();
    const worldState = await this.buildWorldSnapshot(ctx);
    const plan = this.dialogEngine.planReply({
      serverId: ctx.serverId,
      profileName,
      personaSlug: comp.personaSlug,
      displayName: comp.displayName,
      conversationKey: `cron-run-${jobId}`,
      userText: existing.prompt,
      worldState,
    });
    const output = plan.text;
    const sessionId = `cron-run-${jobId}-${now}`;
    this.lastTriggeredRoutineByServer.set(ctx.serverId, existing.name);

    await this.guard.putRow(ctx, 'cronJobs', {
      ...existing,
      lastStatus: 'ok',
      lastOutput: output,
      lastRunAt: now,
      updatedAt: now,
    });

    const inboxItem: InboxItemRow = {
      serverId: ctx.serverId,
      profileName,
      itemId: `inbox-${jobId}-${now}`,
      sessionId,
      jobId,
      jobName: existing.name,
      preview: output.slice(0, 140),
      unread: true,
      running: false,
      deliveredAt: now,
    };
    await this.guard.putRow(ctx, 'inboxItems', inboxItem);

    await this.guard.putRow(ctx, 'messages', {
      serverId: ctx.serverId,
      profileName,
      conversationKey: sessionId,
      rowId: `${sessionId}-m1`,
      role: 'assistant',
      content: output,
      actorProfile: comp.profileName,
      actorDisplayName: comp.displayName,
      createdAt: now,
    });

    return inboxItem;
  }

  // --- Mind: Soul, Memories, Skills & Curator ---

  async getSoulMarkdown(ctx: ScopedTenantContext, profileName: string): Promise<string> {
    await this.guard.verifyContext(ctx, 'companionBlobs');
    const blob = await this.db.companionBlobs.get([ctx.serverId, profileName, 'soul.md']);
    return blob?.jsonPayload ?? '';
  }

  async updateSoulMarkdown(
    ctx: ScopedTenantContext,
    profileName: string,
    content: string,
  ): Promise<void> {
    await this.guard.putRow(ctx, 'companionBlobs', {
      serverId: ctx.serverId,
      profileName,
      blobKey: 'soul.md',
      mimeType: 'text/markdown',
      jsonPayload: content,
      updatedAt: Date.now(),
    });
  }

  async upsertMemoryNode(
    ctx: ScopedTenantContext,
    profileName: string,
    nodeId: string,
    content: string,
    category: 'about-you' | 'companion-notes' = 'companion-notes',
  ): Promise<LearningNodeRow> {
    const row: LearningNodeRow = {
      serverId: ctx.serverId,
      profileName,
      nodeId,
      label: content.trim().slice(0, 64),
      kind: 'memory',
      memorySource: category === 'about-you' ? 'user' : 'memory',
      category,
      content: content.trim(),
      useCount: 1,
      state: 'active',
      pinned: false,
      timestamp: Date.now(),
      updatedAt: Date.now(),
    };
    await this.guard.putRow(ctx, 'learningNodes', row);
    return row;
  }

  async deleteMemoryNode(
    ctx: ScopedTenantContext,
    profileName: string,
    nodeId: string,
  ): Promise<void> {
    await this.guard.withTenantWrite(ctx, 'learningNodes', async () => {
      await this.db.learningNodes.delete([ctx.serverId, profileName, nodeId]);
    });
  }

  async toggleSkill(
    ctx: ScopedTenantContext,
    profileName: string,
    skillName: string,
    enabled: boolean,
  ): Promise<void> {
    const existing = await this.db.companionSkills.get([ctx.serverId, profileName, skillName]);
    if (!existing) throw new Error(`Skill ${skillName} not found`);
    await this.guard.putRow(ctx, 'companionSkills', {
      ...existing,
      enabled,
      updatedAt: Date.now(),
    });
  }

  async getCuratorStatus(ctx: ScopedTenantContext): Promise<CuratorStatusDto> {
    await this.guard.verifyContext(ctx, 'companionBlobs');
    const blob = await this.db.companionBlobs.get([ctx.serverId, 'default', 'curator-status']);
    if (blob?.jsonPayload) {
      return JSON.parse(blob.jsonPayload) as CuratorStatusDto;
    }
    return { enabled: true, paused: false, interval_hours: 12 };
  }

  async triggerCuratorRun(ctx: ScopedTenantContext): Promise<CuratorStatusDto> {
    const current = await this.getCuratorStatus(ctx);
    const next: CuratorStatusDto = { ...current, last_run_at: Date.now() };
    await this.guard.putRow(ctx, 'companionBlobs', {
      serverId: ctx.serverId,
      profileName: 'default',
      blobKey: 'curator-status',
      mimeType: 'application/json',
      jsonPayload: JSON.stringify(next),
      updatedAt: Date.now(),
    });
    return next;
  }

  // --- Bundled Markdown Documents ---

  async readDemoDocument(ctx: ScopedTenantContext, docPath: string): Promise<string | null> {
    await this.guard.verifyContext(ctx, 'companionBlobs');
    const blob = await this.db.companionBlobs.get([ctx.serverId, 'default', `doc:${docPath}`]);
    return blob?.jsonPayload ?? null;
  }

  // --- Usage Analytics ---

  getUsageAnalytics(
    serverId: DemoServerId,
    periodDays: 7 | 30 | 90 = 30,
    profileFilter?: string,
  ): UsageAnalyticsResponse {
    return buildDemoUsageAnalytics(serverId, periodDays, profileFilter);
  }

  // --- Connected Apps & MCP Connectors (Demo) ---

  getDemoConnectedApps(): ConnectedAppsState {
    return {
      loaded: true,
      available: true,
      apps: [
        {
          slug: 'github',
          name: 'GitHub',
          description: 'Repositories, pull requests, and issue tracking',
          connected: true,
          status: 'active',
          connectionId: 'demo-conn-github',
        },
        {
          slug: 'google-calendar',
          name: 'Google Calendar',
          description: 'Events, focus blocks, and daily briefings',
          connected: true,
          status: 'active',
          connectionId: 'demo-conn-gcal',
        },
        {
          slug: 'linear',
          name: 'Linear',
          description: 'Product roadmap cycles and team issues',
          connected: false,
        },
      ],
    };
  }

  getDemoMcpServers(): McpServerDto[] {
    return [
      {
        name: 'filesystem-local',
        transport: 'stdio',
        command: 'npx -y @modelcontextprotocol/server-filesystem',
        enabled: true,
        description: 'Read/write access to sandboxed workspace notes',
        source: 'config',
      },
      {
        name: 'notion-workspace',
        transport: 'http',
        url: 'https://mcp.notion.example/sse',
        enabled: true,
        description: 'Project docs and research databases',
        source: 'plugin',
        auth: 'oauth',
      },
    ];
  }

  testDemoMcpServer(name: string): McpTestResult {
    return {
      ok: true,
      toolCount: name === 'filesystem-local' ? 7 : 12,
    };
  }
}

export const demoTransport = new DemoTransport();
