import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getServerBoardOverrides,
  resolveBlueprintBoardMap,
  resolveBlueprintOrchestratorProfile,
  resolveBlueprintRoom,
  setServerBoardOverride,
  validateGlassReefBlueprint,
  type GlassReefBlueprint,
} from '@glassreef/core/lib/blueprint/blueprint';
import { hermesDb } from '@glassreef/core/lib/db/database';
import { tenantGuard } from '@glassreef/core/lib/db/tenant-guard';
import type { DemoServerId } from '@glassreef/core/lib/demo/demo-catalog';
import { gatewaySocketPool } from '@glassreef/core/lib/network/gateway-socket-pool';
import { hermesRestClient } from '@glassreef/core/lib/network/rest-client';
import {
  $activeServer,
  $inboxItems,
  $kanbanBoards,
  $kanbanTasks,
  $rooms,
  $usageTotals,
  loadWorkData,
  markInboxRead,
  provisionBlueprintRooms,
} from '@glassreef/core/store';

import { GLASSREEF_FACTORY_BLUEPRINT } from '../apps/glassreef-web/src/blueprint';
import { resolveFactoryReports } from '../apps/glassreef-web/src/components/FactoryArtifactsView';

describe('Executable GlassReefBlueprint, Multi-Board Hydration & Live/Demo Isolation', () => {
  beforeEach(async () => {
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
    await hermesDb.servers.clear();
    await hermesDb.kanbanTasks.clear();
    await hermesDb.cronJobs.clear();
    await hermesDb.inboxItems.clear();
    $activeServer.set(null);
    $kanbanBoards.set([]);
    $kanbanTasks.set([]);
    $usageTotals.set(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates GLASSREEF_FACTORY_BLUEPRINT cleanly with zero errors or warnings', () => {
    const res = validateGlassReefBlueprint(GLASSREEF_FACTORY_BLUEPRINT);
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
  });

  it('catches invalid loop stage board slugs, room members, and routine profiles', () => {
    const broken: GlassReefBlueprint = {
      ...GLASSREEF_FACTORY_BLUEPRINT,
      hermesBackend: {
        ...GLASSREEF_FACTORY_BLUEPRINT.hermesBackend,
        rooms: [
          {
            id: 'broken-room',
            title: 'Broken Room',
            members: ['default', 'ghost-profile'],
          },
        ],
        routines: [
          {
            name: 'Broken Routine',
            schedule: '0 * * * *',
            targetProfile: 'missing-worker',
          },
        ],
      },
      uiComposition: {
        ...GLASSREEF_FACTORY_BLUEPRINT.uiComposition,
        topStrip: {
          telemetryMetrics: ['activeRuns'],
          loopStages: [
            {
              id: 'bad-stage',
              step: '01',
              label: 'Bad Stage',
              sublabel: 'Missing Board',
              boardSlug: 'nonexistent-board',
            },
          ],
        },
      },
    };

    const res = validateGlassReefBlueprint(broken);
    expect(res.valid).toBe(false);
    expect(res.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('nonexistent-board'),
        expect.stringContaining('ghost-profile'),
        expect.stringContaining('missing-worker'),
      ]),
    );
  });

  it('returns validation errors instead of throwing on missing boards, columns, members, or backend', () => {
    const noBackend = validateGlassReefBlueprint({
      ...GLASSREEF_FACTORY_BLUEPRINT,
      hermesBackend: undefined,
    } as unknown as GlassReefBlueprint);
    expect(noBackend.valid).toBe(false);
    expect(noBackend.errors).toContain('hermesBackend section is required.');

    const noBoards = validateGlassReefBlueprint({
      ...GLASSREEF_FACTORY_BLUEPRINT,
      hermesBackend: {
        ...GLASSREEF_FACTORY_BLUEPRINT.hermesBackend,
        boards: undefined,
      },
      uiComposition: { entrySurface: 'kanban-command-center' },
    } as unknown as GlassReefBlueprint);
    expect(noBoards.valid).toBe(false);
    expect(noBoards.errors).toContain(
      'hermesBackend.boards must be a list (use [] when the vertical has no boards).',
    );

    const noColumns = validateGlassReefBlueprint({
      ...GLASSREEF_FACTORY_BLUEPRINT,
      hermesBackend: {
        ...GLASSREEF_FACTORY_BLUEPRINT.hermesBackend,
        boards: [{ slug: 'ops', name: 'Ops', primary: true }],
      },
      uiComposition: { entrySurface: 'kanban-command-center' },
    } as unknown as GlassReefBlueprint);
    expect(noColumns.valid).toBe(false);
    expect(noColumns.errors).toContain('Board "ops" must declare a columns list.');

    const noMembers = validateGlassReefBlueprint({
      ...GLASSREEF_FACTORY_BLUEPRINT,
      hermesBackend: {
        ...GLASSREEF_FACTORY_BLUEPRINT.hermesBackend,
        rooms: [{ id: 'standup', title: 'Standup' }],
      },
    } as unknown as GlassReefBlueprint);
    expect(noMembers.valid).toBe(false);
    expect(noMembers.errors).toContain('Room "standup" must declare a members list.');
  });

  it('resolves live server board slugs via aliases and wipes overrides on tenant purge', async () => {
    const liveBoards = [
      { slug: 'default', name: 'Main Factory Board', is_current: true },
      { slug: 'lab-candidates', name: 'Lab Candidates' },
      { slug: 'research-and-analysis', name: 'Research and Analysis' },
    ];

    const autoMap = resolveBlueprintBoardMap(GLASSREEF_FACTORY_BLUEPRINT, liveBoards);
    expect(autoMap).toEqual({
      'software-factory': 'default',
      'rd-lab': 'lab-candidates',
      'research-analysis': 'research-and-analysis',
    });

    const { server } = await tenantGuard.createServer({
      name: 'Mac Mini GlassReef',
      baseUrl: 'https://mac-mini.example.ts.net',
      isDemo: false,
      authRequired: true,
      authType: 'session_token',
      useRelay: false,
      activate: true,
    });

    const overrides = setServerBoardOverride(server.id, 'rd-lab', 'default');
    expect(getServerBoardOverrides(server.id)).toEqual({ 'rd-lab': 'default' });
    const overriddenMap = resolveBlueprintBoardMap(GLASSREEF_FACTORY_BLUEPRINT, liveBoards, overrides);
    expect(overriddenMap['rd-lab']).toBe('default');

    // Purging the tenant must wipe scoped blueprint overrides in localStorage
    await tenantGuard.purgeServerTenant(server.id);
    expect(getServerBoardOverrides(server.id)).toEqual({});
  });

  it('resolves orchestrator profile and distinct War Room / Retro rooms safely', () => {
    const profile = resolveBlueprintOrchestratorProfile(GLASSREEF_FACTORY_BLUEPRINT, [
      { profileName: 'worker-1', displayName: 'Worker 1' },
      { profileName: 'glassreef-main', displayName: 'GlassReef' },
    ]);
    expect(profile).toBe('glassreef-main');

    const singleUnrelatedRoom = [{ room_id: 'room-1', name: 'General Hangout' }];
    // Direct blueprint lookup returns null when no room matches daily-retro
    expect(resolveBlueprintRoom(GLASSREEF_FACTORY_BLUEPRINT, 'daily-retro', singleUnrelatedRoom)).toBeNull();

    const factoryRooms = [
      { room_id: 'r-war', name: 'Factory War Room' },
      { room_id: 'r-retro', name: 'Daily Retro Sync' },
    ];
    expect(resolveBlueprintRoom(GLASSREEF_FACTORY_BLUEPRINT, 'war-room', factoryRooms)?.room_id).toBe(
      'r-war',
    );
    expect(resolveBlueprintRoom(GLASSREEF_FACTORY_BLUEPRINT, 'daily-retro', factoryRooms)?.room_id).toBe(
      'r-retro',
    );
  });

  it('hydrates all Kanban boards in parallel on live servers, prunes deleted cards, and loads 7d usage', async () => {
    const { server, context } = await tenantGuard.createServer({
      name: 'Live Factory Server',
      baseUrl: 'https://factory.example.com',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
      activate: true,
    });
    expect(context).not.toBeNull();
    $activeServer.set(server);

    // Pre-seed a stale deleted card on lab-candidates to prove atomic board replacement prunes it
    await tenantGuard.putRow(context!, 'kanbanTasks', {
      serverId: server.id,
      boardSlug: 'lab-candidates',
      taskId: 'deleted-stale-card',
      title: 'Old Deleted Card',
      status: 'triage',
      commentCount: 0,
      updatedAt: 1,
    });

    vi.spyOn(hermesRestClient, 'listKanbanBoards').mockResolvedValue({
      current: 'software-factory',
      boards: [
        { slug: 'software-factory', name: 'Software Factory', is_current: true },
        { slug: 'lab-candidates', name: 'Lab Candidates' },
        { slug: 'research-and-analysis', name: 'Research and Analysis' },
      ],
    });

    vi.spyOn(hermesRestClient, 'getKanbanBoard').mockImplementation(async (_srv, slug) => {
      if (slug === 'software-factory') {
        return {
          board: 'software-factory',
          columns: {
            running: [{ id: 'sf-1', title: 'Build GlassReef SDK', status: 'running' }],
            done: [{ id: 'sf-2', title: 'Ship Relay', status: 'done' }],
          },
        };
      }
      if (slug === 'lab-candidates') {
        return {
          board: 'lab-candidates',
          columns: {
            triage: [
              { id: 'lab-1', title: 'Trajectory Compression', status: 'triage' },
              { id: 'lab-2', title: 'Tool Replay Cache', status: 'triage' },
            ],
          },
        };
      }
      return {
        board: slug ?? 'research-and-analysis',
        columns: {
          todo: [{ id: 'res-1', title: 'Daily Agent Brief', status: 'todo' }],
        },
      };
    });

    vi.spyOn(hermesRestClient, 'listCronJobs').mockResolvedValue([]);
    vi.spyOn(hermesRestClient, 'getUsageAnalytics').mockResolvedValue({
      period_days: 7,
      totals: {
        total_sessions: 14,
        total_estimated_cost: 9.4,
        total_actual_cost: 11.25,
      },
      daily: [],
      by_model: [],
      skills: {
        summary: {
          distinct_skills_used: 3,
          total_skill_actions: 10,
          total_skill_edits: 1,
          total_skill_loads: 9,
        },
        top_skills: [],
      },
    });

    await loadWorkData();

    const tasks = $kanbanTasks.get();
    expect(tasks.map((t) => t.taskId).toSorted()).toEqual([
      'lab-1',
      'lab-2',
      'res-1',
      'sf-1',
      'sf-2',
    ]);
    expect(tasks.find((t) => t.taskId === 'deleted-stale-card')).toBeUndefined();
    expect($usageTotals.get()?.total_actual_cost).toBe(11.25);
  });

  it('never leaks demo fallback reports onto live servers', () => {
    expect(resolveFactoryReports([], false)).toEqual([]);
    expect(resolveFactoryReports([], true).length).toBeGreaterThanOrEqual(3);

    const singleLiveInbox = [
      {
        itemId: 'item-1',
        jobName: 'Nightly QA Sweep',
        profileName: 'factory-qa',
        deliveredAt: Date.now(),
        preview: 'All 48 unit suites green.',
      },
    ];
    const liveReports = resolveFactoryReports(singleLiveInbox, false);
    expect(liveReports).toHaveLength(1);
    expect(liveReports[0]?.title).toBe('Nightly QA Sweep');
  });

  it('synthesizes live Routine Inbox items from completed cron runs and preserves read state', async () => {
    const demoId: DemoServerId = 'demo-paper-swan';
    expect(demoId).toBe('demo-paper-swan');

    const { server } = await tenantGuard.createServer({
      name: 'Live Cron Server',
      baseUrl: 'http://localhost:9120',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
      activate: true,
    });
    $activeServer.set(server);

    vi.spyOn(hermesRestClient, 'listKanbanBoards').mockResolvedValue({ current: 'default', boards: [] });
    vi.spyOn(hermesRestClient, 'getUsageAnalytics').mockRejectedValue(new Error('not enabled'));
    vi.spyOn(hermesRestClient, 'listCronJobs').mockResolvedValue([
      {
        id: 'cron-1',
        name: 'Morning Studio Brief',
        profile: 'studio-director',
        prompt: 'Summarize overnight orders',
        schedule: '0 8 * * *',
        enabled: true,
        last_status: 'ok',
        last_output: '12 Shopify orders, 3 Etsy orders, 1 Faire wholesale inquiry.',
        last_run_at: 1_760_000_000_000,
      },
      {
        id: 'cron-never-ran',
        name: 'Weekly Inventory Check',
        profile: 'ops-inventory',
        prompt: 'Check stock levels',
        schedule: '0 9 * * 1',
        enabled: true,
      },
    ]);

    await loadWorkData();
    expect($inboxItems.get()).toHaveLength(1);
    expect($inboxItems.get()[0]?.jobName).toBe('Morning Studio Brief');
    expect($inboxItems.get()[0]?.unread).toBe(true);

    // Mark read and reload — unread: false must be preserved
    await markInboxRead($inboxItems.get()[0]!.itemId, 'studio-director');
    expect($inboxItems.get()[0]?.unread).toBe(false);
    await loadWorkData();
    expect($inboxItems.get()[0]?.unread).toBe(false);
  });

  it('idempotently provisions missing Blueprint rooms via groups.create RPC', async () => {
    const { server } = await tenantGuard.createServer({
      name: 'Live Rooms Server',
      baseUrl: 'http://localhost:9120',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
      activate: true,
    });
    $activeServer.set(server);
    $rooms.set([]);

    const createdCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const serverRooms: Array<{ room_id: string; name: string; profile: string; members: [] }> = [
      { room_id: 'r-existing', name: 'Factory War Room', profile: 'glassreef', members: [] },
    ];

    vi.spyOn(gatewaySocketPool, 'listRooms').mockImplementation(async () => [...serverRooms]);
    vi.spyOn(gatewaySocketPool, 'ensureSocket').mockResolvedValue({
      call: async (method: string, params: Record<string, unknown>) => {
        createdCalls.push({ method, params });
        if (method === 'groups.create') {
          serverRooms.push({
            room_id: String(params['room_id']),
            name: String(params['name']),
            profile: String(params['profile']),
            members: [],
          });
        }
        return {};
      },
    } as never);

    const res = await provisionBlueprintRooms(GLASSREEF_FACTORY_BLUEPRINT);
    expect(res.skipped).toContain('War Room');
    expect(res.created.map((r) => r.name)).toEqual(['Daily Factory Retro']);
    expect(res.errors).toEqual([]);
    expect(createdCalls.filter((c) => c.method === 'groups.create')).toHaveLength(1);
  });
});
