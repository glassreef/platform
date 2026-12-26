/**
 * Seeds any of the 4 Built-In Interactive Offline Demo Worlds through
 * `TenantGuard` into all 12 IndexedDB tables, and supports 1-click reset.
 */

import { hermesDb, type HermesDatabase } from '../db/database';
import {
  tenantGuard,
  type DemoServerId,
  type ScopedTenantContext,
  type TenantGuard,
} from '../db/tenant-guard';
import type {
  CompanionBlobRow,
  CompanionRow,
  CompanionSkillRow,
  ConversationRow,
  CronJobRow,
  InboxItemRow,
  KanbanTaskRow,
  LearningNodeRow,
  MessageRow,
  PendingDecisionRow,
  SavedServerRow,
} from '../db/schema';
import {
  buildDemoUsageAnalytics,
  getDefaultDemoPresetId,
  getDemoPreset,
  type DemoServerPreset,
} from './demo-catalog';

export interface SeedDemoOptions {
  readonly db?: HermesDatabase;
  readonly guard?: TenantGuard;
  readonly forceReseed?: boolean;
}

export interface SeedDemoResult {
  readonly server: SavedServerRow;
  readonly context: ScopedTenantContext;
  readonly preset: DemoServerPreset;
}

function parseBulletMemories(markdown: string): string[] {
  return markdown
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).trim())
    .filter((line) => line.length > 0);
}

/**
 * Ensures a Demo World preset exists, is activated under `TenantGuard`, and
 * has all 12 tables seeded cleanly.
 */
export async function seedDemoWorld(
  presetId: DemoServerId = getDefaultDemoPresetId(),
  options: SeedDemoOptions = {},
): Promise<SeedDemoResult> {
  const db = options.db ?? hermesDb;
  const guard = options.guard ?? tenantGuard;
  const preset = getDemoPreset(presetId);

  const existingServer = await db.servers.get(preset.id);
  const existingCompanionCount = existingServer
    ? await db.companions.where('serverId').equals(preset.id).count()
    : 0;

  if (existingServer && existingCompanionCount > 0 && !options.forceReseed) {
    const context = await guard.activateServer(preset.id);
    return {
      server: { ...existingServer, isActive: true },
      context,
      preset,
    };
  }

  if (existingServer) {
    await guard.purgeServerTenant(preset.id);
  }

  const created = await guard.createServer({
    demoId: preset.id,
    name: preset.name,
    baseUrl: preset.baseUrl,
    isDemo: true,
    authRequired: false,
    authType: 'none',
    useRelay: false,
    pinnedInstallId: preset.installId,
    lastSeenVersion: 'demo-1.0.0',
    lastConnectedAt: Date.now(),
    activate: true,
  });

  if (!created.context) {
    throw new Error(`Failed to activate demo server context for ${preset.id}`);
  }
  const ctx = created.context;
  const now = Date.now();

  // 1. Companions
  const companionRows: CompanionRow[] = preset.companions.map((comp, idx) => ({
    serverId: preset.id,
    profileName: comp.profileName,
    displayName: comp.displayName,
    active: idx === 0,
    model: comp.model,
    provider: comp.provider,
    reasoningEffort: comp.reasoningEffort,
    description: comp.description,
    hasAvatar: true,
    avatarDataUrl: comp.avatarUrl,
    skillCount: comp.skills.length,
    canonicalSessionId:
      idx === 0 ? preset.defaultMainSessionKey : `${preset.id}-${comp.personaSlug}-main`,
    updatedAt: now - idx * 1_000,
  }));
  await guard.bulkPutRows(ctx, 'companions', companionRows);

  // 2. Direct Conversations + Initial Messages
  const conversationRows: ConversationRow[] = [];
  const messageRows: MessageRow[] = [];

  preset.companions.forEach((comp, idx) => {
    const mainSessionKey =
      idx === 0 ? preset.defaultMainSessionKey : `${preset.id}-${comp.personaSlug}-main`;
    conversationRows.push({
      serverId: preset.id,
      profileName: comp.profileName,
      sessionKey: mainSessionKey,
      title: 'Bot Chat',
      preview: comp.greeting.split('\n')[0]?.slice(0, 100) ?? comp.description,
      source: 'gui',
      isRoom: false,
      pinned: idx === 0,
      archived: false,
      running: false,
      unread: idx === 1,
      revision: 1,
      executionGeneration: 1,
      updatedAt: now - idx * 60_000,
    });

    messageRows.push({
      serverId: preset.id,
      profileName: comp.profileName,
      conversationKey: mainSessionKey,
      rowId: `${mainSessionKey}-m1`,
      serverRowId: 1,
      role: 'assistant',
      content: comp.greeting,
      actorProfile: comp.profileName,
      actorDisplayName: comp.displayName,
      createdAt: now - (idx + 1) * 120_000,
    });
  });

  // 3. Group Rooms + Opening Room Messages
  preset.rooms.forEach((room, rIdx) => {
    const membersPayload = room.memberProfiles.map((profileName) => {
      const comp = preset.companions.find((c) => c.profileName === profileName);
      return {
        member_id: `m-${profileName}`,
        profile: profileName,
        handle: comp?.personaSlug ?? profileName,
        display_name: comp?.displayName ?? profileName,
      };
    });

    const lastOpening = room.openingMessages[room.openingMessages.length - 1];
    conversationRows.push({
      serverId: preset.id,
      profileName: room.ownerProfile,
      sessionKey: room.roomId,
      title: room.name,
      preview: lastOpening?.content.slice(0, 100) ?? '',
      source: 'room',
      isRoom: true,
      roomId: room.roomId,
      roomMembersJson: JSON.stringify(membersPayload),
      roomRevision: 1,
      pinned: rIdx === 0,
      archived: false,
      running: false,
      unread: false,
      revision: 1,
      updatedAt: now - (rIdx + 2) * 45_000,
    });

    room.openingMessages.forEach((msg, mIdx) => {
      messageRows.push({
        serverId: preset.id,
        profileName: room.ownerProfile,
        conversationKey: room.roomId,
        rowId: `${room.roomId}-ev-${mIdx + 1}`,
        serverRowId: mIdx + 1,
        role: 'assistant',
        content: msg.content,
        actorProfile: msg.profile,
        actorDisplayName: msg.displayName,
        createdAt: now - (rIdx + 2) * 60_000 + mIdx * 10_000,
      });
    });
  });

  await guard.bulkPutRows(ctx, 'conversations', conversationRows);
  await guard.bulkPutRows(ctx, 'messages', messageRows);

  // 4. Pending Decision (Approval Card)
  const approval = preset.pendingApproval;
  const pendingDecisionRow: PendingDecisionRow = {
    serverId: preset.id,
    requestId: approval.requestId,
    rpcId: approval.requestId,
    profileName: approval.profileName,
    sessionId: approval.sessionKey,
    kind: 'approval',
    method: 'tool.approval',
    title: approval.title,
    summary: approval.summary,
    payloadJson: JSON.stringify({
      request_id: approval.requestId,
      session_id: approval.sessionKey,
      title: approval.title,
      summary: approval.summary,
      command: approval.command,
      tool_name: approval.toolName,
      risk: approval.risk,
      choices: ['allow_once', 'allow_always', 'deny'],
    }),
    createdAt: now - 30_000,
  };
  await guard.putRow(ctx, 'pendingDecisions', pendingDecisionRow);

  // 5. Learning Nodes & Skills
  const learningRows: LearningNodeRow[] = [];
  const skillRows: CompanionSkillRow[] = [];
  const blobRows: CompanionBlobRow[] = [];

  for (const comp of preset.companions) {
    const memoryBullets = parseBulletMemories(comp.memoryMd);
    memoryBullets.forEach((bullet, idx) => {
      learningRows.push({
        serverId: preset.id,
        profileName: comp.profileName,
        nodeId: `mem-${comp.profileName}-${idx + 1}`,
        label: bullet.slice(0, 64),
        kind: 'memory',
        memorySource: 'memory',
        category: 'companion-notes',
        content: bullet,
        useCount: 5 + idx * 3,
        state: 'active',
        pinned: idx === 0,
        timestamp: now - idx * 86_400_000,
        updatedAt: now,
      });
    });

    const userBullets = parseBulletMemories(comp.userMd);
    userBullets.forEach((bullet, idx) => {
      learningRows.push({
        serverId: preset.id,
        profileName: comp.profileName,
        nodeId: `user-${comp.profileName}-${idx + 1}`,
        label: bullet.slice(0, 64),
        kind: 'memory',
        memorySource: 'user',
        category: 'about-you',
        content: bullet,
        useCount: 8 + idx * 2,
        state: 'active',
        pinned: idx === 0,
        timestamp: now - idx * 86_400_000,
        updatedAt: now,
      });
    });

    for (const skill of comp.skills) {
      skillRows.push({
        serverId: preset.id,
        profileName: comp.profileName,
        skillName: skill.name,
        description: skill.description,
        category: skill.category,
        enabled: true,
        locked: false,
        usage: skill.usage,
        provenance: 'bundled',
        updatedAt: now,
      });
    }

    blobRows.push(
      {
        serverId: preset.id,
        profileName: comp.profileName,
        blobKey: 'soul.md',
        mimeType: 'text/markdown',
        jsonPayload: comp.soulMd,
        updatedAt: now,
      },
      {
        serverId: preset.id,
        profileName: comp.profileName,
        blobKey: 'memory.md',
        mimeType: 'text/markdown',
        jsonPayload: comp.memoryMd,
        updatedAt: now,
      },
      {
        serverId: preset.id,
        profileName: comp.profileName,
        blobKey: 'user.md',
        mimeType: 'text/markdown',
        jsonPayload: comp.userMd,
        updatedAt: now,
      },
    );
  }

  // 90-day usage analytics blob + curator status + bundled markdown docs
  const usage90d = buildDemoUsageAnalytics(preset.id, 90);
  blobRows.push(
    {
      serverId: preset.id,
      profileName: 'default',
      blobKey: 'usage-90d',
      mimeType: 'application/json',
      jsonPayload: JSON.stringify(usage90d),
      updatedAt: now,
    },
    {
      serverId: preset.id,
      profileName: 'default',
      blobKey: 'curator-status',
      mimeType: 'application/json',
      jsonPayload: JSON.stringify({
        enabled: true,
        paused: false,
        interval_hours: 12,
        last_run_at: now - 3_600_000,
        min_idle_hours: 2,
        stale_after_days: 30,
        archive_after_days: 90,
      }),
      updatedAt: now,
    },
  );

  for (const [docPath, docContent] of Object.entries(preset.documents)) {
    blobRows.push({
      serverId: preset.id,
      profileName: 'default',
      blobKey: `doc:${docPath}`,
      mimeType: 'text/markdown',
      jsonPayload: docContent,
      updatedAt: now,
    });
  }

  await guard.bulkPutRows(ctx, 'learningNodes', learningRows);
  await guard.bulkPutRows(ctx, 'companionSkills', skillRows);
  await guard.bulkPutRows(ctx, 'companionBlobs', blobRows);

  // 6. Cron Routines & Inbox Deliveries
  const cronRows: CronJobRow[] = [];
  const inboxRows: InboxItemRow[] = [];

  preset.routines.forEach((routine, idx) => {
    cronRows.push({
      serverId: preset.id,
      profileName: routine.profileName,
      jobId: routine.jobId,
      name: routine.name,
      prompt: routine.prompt,
      scheduleDisplay: routine.scheduleDisplay,
      scheduleJson: JSON.stringify({
        kind: 'cron',
        expr: routine.scheduleExpr,
        display: routine.scheduleDisplay,
      }),
      state: routine.paused ? 'paused' : 'active',
      enabled: true,
      paused: routine.paused ?? false,
      lastStatus: 'ok',
      lastOutput: routine.lastOutput,
      lastRunAt: now - (idx + 1) * 7_200_000,
      nextRunAt: now + (idx + 2) * 14_400_000,
      updatedAt: now,
    });

    inboxRows.push({
      serverId: preset.id,
      profileName: routine.profileName,
      itemId: `inbox-${routine.jobId}`,
      sessionId: `cron-session-${routine.jobId}`,
      jobId: routine.jobId,
      jobName: routine.name,
      preview: routine.lastOutput,
      unread: idx === 0,
      running: false,
      deliveredAt: now - (idx + 1) * 7_200_000,
    });
  });

  await guard.bulkPutRows(ctx, 'cronJobs', cronRows);
  await guard.bulkPutRows(ctx, 'inboxItems', inboxRows);

  // 7. Kanban Boards & Tasks
  const kanbanRows: KanbanTaskRow[] = [];
  for (const board of preset.boards) {
    board.tasks.forEach((task, idx) => {
      const progressTotal = task.progressTotal ?? 3;
      const progressDone =
        task.progressDone ?? (task.status === 'done' ? progressTotal : task.running ? 1 : 0);
      kanbanRows.push({
        serverId: preset.id,
        boardSlug: board.slug,
        taskId: task.id,
        title: task.title,
        body: task.body,
        status: task.status,
        priority: task.priority,
        assignee: task.assignee,
        latestSummary: task.latestSummary,
        currentRunId: task.running ? 100 + idx : undefined,
        currentRunStartedAt: task.running ? now - 90_000 : undefined,
        commentCount: 1,
        progressDone,
        progressTotal,
        createdAt: now - (idx + 1) * 86_400_000,
        completedAt: task.status === 'done' ? now - 3_600_000 : undefined,
        updatedAt: now - idx * 60_000,
      });
    });
  }
  await guard.bulkPutRows(ctx, 'kanbanTasks', kanbanRows);

  return {
    server: created.server,
    context: ctx,
    preset,
  };
}

/**
 * Purges and cleanly re-seeds a demo server back to its factory initial state.
 */
export async function resetDemoServer(
  serverId: DemoServerId,
  options: Omit<SeedDemoOptions, 'forceReseed'> = {},
): Promise<SeedDemoResult> {
  return seedDemoWorld(serverId, { ...options, forceReseed: true });
}
