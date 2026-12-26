import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HermesDatabase } from '@glassreef/core/lib/db/database';
import type {
  CompanionRow,
  ConversationRow,
  CronJobRow,
  KanbanTaskRow,
  PendingDecisionRow,
} from '@glassreef/core/lib/db/schema';
import {
  DEMO_SERVER_IDS,
  StaleWorkspaceGenerationError,
  TenantGuard,
} from '@glassreef/core/lib/db/tenant-guard';
import { WebCredentialVault } from '@glassreef/core/lib/security/credential-vault';
import { DEMO_SERVER_PRESETS } from '@glassreef/core/lib/demo/demo-catalog';
import { resetDemoServer, seedDemoWorld } from '@glassreef/core/lib/demo/demo-seeder';
import { DemoTransport } from '@glassreef/core/lib/demo/demo-transport';

describe('5 Built-In Interactive Offline Demo Worlds', () => {
  let db: HermesDatabase;
  let vault: WebCredentialVault;
  let guard: TenantGuard;
  let transport: DemoTransport;

  beforeEach(() => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    db = new HermesDatabase(`test_demo_db_${suffix}`);
    vault = new WebCredentialVault(`test_demo_ks_${suffix}`, `test_demo_vt_${suffix}`);
    guard = new TenantGuard(db, vault);
    transport = new DemoTransport({ db, guard, wordDelayMs: 0 });
  });

  afterEach(async () => {
    await db.delete();
  });

  it('seeds all 5 demo worlds cleanly under TenantGuard with companions, rooms, Kanban tasks, routines, and analytics', async () => {
    expect(DEMO_SERVER_PRESETS).toHaveLength(5);

    for (const presetId of DEMO_SERVER_IDS) {
      const { server, context, preset } = await seedDemoWorld(presetId, { db, guard });
      expect(server.id).toBe(presetId);
      expect(server.isDemo).toBe(true);
      expect(context.serverId).toBe(presetId);

      const companions = await guard.listRows(context, 'companions');
      expect(companions).toHaveLength(preset.companions.length);

      const conversations = await guard.listRows(context, 'conversations');
      // Direct main chats + group rooms
      expect(conversations).toHaveLength(preset.companions.length + preset.rooms.length);

      const decisions = await guard.listRows(context, 'pendingDecisions');
      expect(decisions).toHaveLength(1);

      const expectedTaskCount = preset.boards.reduce((sum, board) => sum + board.tasks.length, 0);
      const tasks = await guard.listRows(context, 'kanbanTasks');
      expect(tasks).toHaveLength(expectedTaskCount);

      const jobs = await guard.listRows(context, 'cronJobs');
      expect(jobs.length).toBe(preset.routines.length);

      const usage = transport.getUsageAnalytics(presetId, 90);
      expect(usage.daily).toHaveLength(90);
      expect(usage.totals.total_sessions).toBeGreaterThan(0);
    }
  });

  it('seeds GlassReef Software Factory (demo-glassreef) with 6 companions, 3 Kanban boards (19 cards), 2 rooms, 6 routines, and strict tenant isolation', async () => {
    const { context: glassreefCtx, preset } = await seedDemoWorld('demo-glassreef', { db, guard });

    const companions = await guard.listRows<'companions', CompanionRow>(glassreefCtx, 'companions');
    expect(companions).toHaveLength(6);
    expect(companions.map((c) => c.profileName).toSorted()).toEqual([
      'default',
      'factory-architect',
      'factory-qa',
      'factory-runner',
      'rd-scout',
      'retro-panel',
    ]);

    const boards = transport.listKanbanBoards('demo-glassreef');
    expect(boards.map((b) => b.slug)).toEqual(['software-factory', 'rd-lab', 'research-analysis']);

    const tasks = await guard.listRows<'kanbanTasks', KanbanTaskRow>(glassreefCtx, 'kanbanTasks');
    expect(tasks).toHaveLength(19);
    const factoryTasks = tasks.filter((t) => t.boardSlug === 'software-factory');
    const rdTasks = tasks.filter((t) => t.boardSlug === 'rd-lab');
    const researchTasks = tasks.filter((t) => t.boardSlug === 'research-analysis');
    expect(factoryTasks).toHaveLength(8);
    expect(rdTasks).toHaveLength(8);
    expect(researchTasks).toHaveLength(3);
    expect(new Set(factoryTasks.map((t) => t.status))).toEqual(
      new Set(['triage', 'todo', 'ready', 'running', 'review', 'blocked', 'done']),
    );
    expect(new Set(rdTasks.map((t) => t.status))).toEqual(new Set(['triage', 'ready', 'done']));
    expect(new Set(researchTasks.map((t) => t.status))).toEqual(new Set(['running', 'done']));

    const activeRuns = tasks.filter((t) => t.currentRunId !== undefined);
    expect(activeRuns.map((t) => t.taskId).toSorted()).toEqual(['DUAL-REVIEW', 'RD-TRAJ-RUN']);
    const trajRun = activeRuns.find((t) => t.taskId === 'RD-TRAJ-RUN');
    expect(trajRun?.progressDone).toBe(3);
    expect(trajRun?.progressTotal).toBe(5);
    const dualReview = activeRuns.find((t) => t.taskId === 'DUAL-REVIEW');
    expect(dualReview?.progressDone).toBe(2);
    expect(dualReview?.progressTotal).toBe(4);

    const conversations = await guard.listRows<'conversations', ConversationRow>(
      glassreefCtx,
      'conversations',
    );
    const rooms = conversations.filter((c) => c.isRoom);
    expect(rooms).toHaveLength(2);
    expect(rooms.map((r) => r.title).toSorted()).toEqual(['Daily Factory Retro', 'War Room']);

    const jobs = await guard.listRows<'cronJobs', CronJobRow>(glassreefCtx, 'cronJobs');
    expect(jobs).toHaveLength(6);
    const doorbell = jobs.find((j) => j.name === 'Factory Doorbell');
    expect(doorbell?.paused).toBe(true);
    expect(doorbell?.state).toBe('paused');
    expect(jobs.filter((j) => !j.paused)).toHaveLength(5);

    const decisions = await guard.listRows<'pendingDecisions', PendingDecisionRow>(
      glassreefCtx,
      'pendingDecisions',
    );
    expect(decisions).toHaveLength(1);
    expect(decisions[0]?.title).toBe(
      'Approve Weekly R&D Pick: Stage Pre-LLM Rule Gate Prototype?',
    );

    expect(await transport.readDemoDocument(glassreefCtx, '/demo/files/factory-retro-report.md')).toContain(
      'RETRO-ROLES-FALLBACK',
    );
    expect(
      await transport.readDemoDocument(glassreefCtx, '/demo/files/rd-scout-daily-brief.md'),
    ).toContain('arXiv 2611.23275');
    expect(await transport.readDemoDocument(glassreefCtx, '/demo/files/rd-traj-findings.md')).toContain(
      'REJECT',
    );

    // Persona-authentic streaming reply & War Room turn
    const glassreefReply = await transport.streamDirectMessage(
      glassreefCtx,
      'default',
      preset.defaultMainSessionKey,
      'Give me the status on RD-TRAJ-RUN',
    );
    expect(glassreefReply.content).toContain('RD-TRAJ-RUN');

    const warRoomReplies = await transport.sendRoomMessage(
      glassreefCtx,
      'room-glassreef-war-room',
      '@factory-qa @factory-runner status check',
    );
    expect(warRoomReplies).toHaveLength(2);
    expect(warRoomReplies.map((m) => m.actorProfile)).toEqual(['factory-runner', 'factory-qa']);

    // Strict tenant isolation when switching away from demo-glassreef
    const { context: homeCtx } = await seedDemoWorld('demo', { db, guard });
    await expect(
      transport.streamDirectMessage(glassreefCtx, 'default', preset.defaultMainSessionKey, 'stale write'),
    ).rejects.toThrow(StaleWorkspaceGenerationError);
    const homeCompanions = await guard.listRows<'companions', CompanionRow>(homeCtx, 'companions');
    expect(homeCompanions.map((c) => c.displayName)).not.toContain('GlassReef');
  });

  it('enforces strict tenant isolation when switching between demo worlds', async () => {
    const { context: homeCtx } = await seedDemoWorld('demo', { db, guard });
    const { context: stratCtx } = await seedDemoWorld('demo-strategy', { db, guard });

    expect(stratCtx.generation).toBeGreaterThan(homeCtx.generation);

    // Stale context from Home Ops cannot read or write after switching to Strategy & Science
    await expect(
      transport.streamDirectMessage(homeCtx, 'default', 'demo-hermes-main', 'hello?'),
    ).rejects.toThrow(StaleWorkspaceGenerationError);

    // Active Strategy & Science context only sees Sophia/Elena/Samantha/Rachel
    const stratCompanions = await guard.listRows<'companions', CompanionRow>(stratCtx, 'companions');
    const names = stratCompanions.map((c) => c.displayName);
    expect(names).toContain('Sophia');
    expect(names).not.toContain('Hermes');
  });

  it('streams persona replies, resolves approvals, runs room turns, moves Kanban cards, executes routines, and resets cleanly', async () => {
    const { context, preset } = await seedDemoWorld('demo', { db, guard });

    // 1. Streaming direct message with tool calls + memory update
    let deltaCount = 0;
    let toolStarted = false;
    let memoryUpdated = false;
    const reply = await transport.streamDirectMessage(
      context,
      'default',
      preset.defaultMainSessionKey,
      'Check solar reserve and ZFS snapshot plan',
      {
        onDelta: () => {
          deltaCount += 1;
        },
        onToolStart: () => {
          toolStarted = true;
        },
        onMemoryUpdated: () => {
          memoryUpdated = true;
        },
      },
    );
    expect(deltaCount).toBeGreaterThan(3);
    expect(toolStarted).toBe(true);
    expect(memoryUpdated).toBe(true);
    expect(reply.content.length).toBeGreaterThan(20);

    // 2. Resolve pending approval
    await transport.resolvePendingDecision(
      context,
      preset.pendingApproval.requestId,
      'allow_once',
    );
    expect(await guard.listRows(context, 'pendingDecisions')).toHaveLength(0);

    // 3. Multi-agent room creation, rename, member edit, messaging, and disband
    const room = await transport.createRoom(context, 'Test Salon', ['default', 'atlas', 'lyra']);
    await transport.renameRoom(context, room.sessionKey, 'Renamed Salon');
    const roomReplies = await transport.sendRoomMessage(
      context,
      room.sessionKey,
      'What should we prioritize this weekend?',
    );
    expect(roomReplies.length).toBeGreaterThanOrEqual(2);
    await transport.updateRoomMembers(context, room.sessionKey, ['default', 'helios']);
    await transport.disbandRoom(context, room.sessionKey);

    // 4. Kanban create, move (workflow enforced), comment, and stop active run
    const newTask = await transport.createKanbanTask(context, 'home-ops', {
      title: 'Verify UPS battery test',
      status: 'ready',
      assignee: 'atlas',
    });
    const moved = await transport.moveKanbanTask(context, 'home-ops', newTask.taskId, 'done');
    expect(moved.status).toBe('done');
    await expect(
      transport.moveKanbanTask(context, 'home-ops', newTask.taskId, 'running'),
    ).rejects.toThrow(/cannot move task/i);
    await transport.addKanbanComment(context, 'home-ops', newTask.taskId, 'Looks solid');
    expect(transport.getKanbanComments('demo', 'home-ops', newTask.taskId)).toHaveLength(1);

    // 5. Cron Run Now delivers an unread inbox item
    const inboxDelivery = await transport.runCronJobNow(
      context,
      'default',
      'cron-morning-briefing',
    );
    expect(inboxDelivery.unread).toBe(true);

    // 6. Bundled markdown doc + Soul edit
    const doc = await transport.readDemoDocument(context, '/demo/files/homelab-audit.md');
    expect(doc).toContain('Olympus Homelab Audit');
    await transport.updateSoulMarkdown(context, 'default', '# Custom Soul');
    expect(await transport.getSoulMarkdown(context, 'default')).toBe('# Custom Soul');

    // 7. Reset Demo Server restores factory state
    const resetResult = await resetDemoServer('demo', { db, guard });
    expect(await guard.listRows(resetResult.context, 'pendingDecisions')).toHaveLength(1);
    expect(await guard.listRows(resetResult.context, 'kanbanTasks')).toHaveLength(8);
    expect(await transport.getSoulMarkdown(resetResult.context, 'default')).toContain(
      'Personal Chief of Staff',
    );
  });
});
