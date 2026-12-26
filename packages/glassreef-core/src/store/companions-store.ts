/**
 * Companion profiles, Soul/Mind/Skills/Curator, Usage Analytics,
 * MCP Connectors, Hosted Connected Apps, and Model selection store.
 */

import { atom } from 'nanostores';
import { hermesDb } from '../lib/db/database';
import type { CompanionRow, CompanionSkillRow, LearningNodeRow } from '../lib/db/schema';
import { tenantGuard, type DemoServerId } from '../lib/db/tenant-guard';
import { demoTransport } from '../lib/demo/demo-transport';
import { gatewaySocketPool } from '../lib/network/gateway-socket-pool';
import { hermesRestClient } from '../lib/network/rest-client';
import {
  isJsonObject,
  readString,
  type ConnectedAppsState,
  type CuratorStatusDto,
  type LearningGraphResponse,
  type McpOAuthFlowSnapshot,
  type McpServerDto,
  type McpTestResult,
  type ProfileDto,
  type UsageAnalyticsResponse,
} from '../lib/protocol/dtos';
import { $activeServer, registerTenantLifecycle } from './servers-store';

export interface ModelProviderOption {
  readonly slug: string;
  readonly name: string;
  readonly models: readonly string[];
  readonly featured_models: readonly string[];
  readonly authenticated?: boolean;
  readonly is_current?: boolean;
}

export interface ModelOptionsState {
  readonly providers: readonly ModelProviderOption[];
  readonly model?: string;
  readonly provider?: string;
}

export const $companions = atom<CompanionRow[]>([]);
export const $selectedProfileName = atom<string>('default');
export const $activeSoulMarkdown = atom<string>('');
export const $learningGraph = atom<LearningGraphResponse | null>(null);
export const $companionSkills = atom<CompanionSkillRow[]>([]);
export const $curatorStatus = atom<CuratorStatusDto | null>(null);
export const $usageAnalytics = atom<UsageAnalyticsResponse | null>(null);
export const $mcpServers = atom<McpServerDto[]>([]);
export const $connectedApps = atom<ConnectedAppsState>({
  loaded: false,
  available: false,
  apps: [],
});
export const $modelOptions = atom<ModelOptionsState>({
  providers: [
    {
      slug: 'anthropic',
      name: 'Anthropic',
      models: ['anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5', 'anthropic/claude-haiku-4.5'],
      featured_models: ['anthropic/claude-sonnet-5-5'],
      authenticated: true,
    },
    {
      slug: 'openai',
      name: 'OpenAI',
      models: ['openai/gpt-5', 'openai/gpt-5-mini'],
      featured_models: ['openai/gpt-5'],
      authenticated: true,
    },
    {
      slug: 'google',
      name: 'Google',
      models: ['google/gemini-2.5-pro', 'google/gemma-4-31b'],
      featured_models: ['google/gemini-2.5-pro'],
      authenticated: true,
    },
  ],
});

function resetCompanionsStore(): void {
  $companions.set([]);
  $selectedProfileName.set('default');
  $activeSoulMarkdown.set('');
  $learningGraph.set(null);
  $companionSkills.set([]);
  $curatorStatus.set(null);
  $usageAnalytics.set(null);
  $mcpServers.set([]);
  $connectedApps.set({ loaded: false, available: false, apps: [] });
}

export async function loadCompanions(): Promise<CompanionRow[]> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return [];

  if (server.isDemo) {
    const rows = await tenantGuard.listRows<'companions', CompanionRow>(ctx, 'companions');
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];
    $companions.set(rows);
    const active = rows.find((c) => c.active) ?? rows[0];
    if (active) $selectedProfileName.set(active.profileName);
    return rows;
  }

  // Load cached first
  const cached = await tenantGuard.listRows<'companions', CompanionRow>(ctx, 'companions');
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];
  if (cached.length > 0) $companions.set(cached);

  try {
    const socket = await gatewaySocketPool.ensureSocket(server);
    const raw = await socket.call('profiles.list', {});
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];
    if (isJsonObject(raw) && Array.isArray(raw['profiles'])) {
      const profiles = raw['profiles'] as unknown as ProfileDto[];
      const activeName = readString(raw['active']);
      const now = Date.now();
      const cachedByName = new Map(cached.map((c) => [c.profileName, c]));
      const rows: CompanionRow[] = profiles.map((p) => {
        const prev = cachedByName.get(p.name);
        const canonical = isJsonObject(p.canonical_session)
          ? readString(p.canonical_session['resolved_id']) ?? readString(p.canonical_session['id'])
          : undefined;
        const hasAvatar = p.has_avatar === true;
        return {
          serverId: server.id,
          profileName: p.name,
          displayName: p.display_name || p.name,
          active: p.active === true || p.name === activeName,
          model: p.model || prev?.model,
          provider: p.provider || prev?.provider,
          reasoningEffort: p.reasoning_effort ?? prev?.reasoningEffort,
          description: p.description || prev?.description,
          hasAvatar,
          avatarDataUrl: hasAvatar ? prev?.avatarDataUrl : undefined,
          skillCount: p.skill_count ?? 0,
          canonicalSessionId: canonical ?? prev?.canonicalSessionId,
          updatedAt: now,
        };
      });
      await tenantGuard.bulkPutRows(ctx, 'companions', rows);
      if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];
      $companions.set(rows);
      if (activeName) $selectedProfileName.set(activeName);

      // Fetch companion avatar photos asynchronously via `profiles.get_asset` (tenant-fenced)
      const avatarProfiles = rows.filter((r) => r.hasAvatar);
      if (avatarProfiles.length > 0) {
        void Promise.allSettled(
          avatarProfiles.map(async (row) => {
            const assetRaw = await socket.call('profiles.get_asset', {
              name: row.profileName,
              asset: 'avatar',
            });
            if (!isJsonObject(assetRaw)) return;
            const found = assetRaw['found'] !== false;
            const dataUrl = found
              ? readString(assetRaw['data']) ?? readString(assetRaw['data_url'])
              : undefined;
            if (!dataUrl || tenantGuard.getCurrentContext()?.generation !== ctx.generation) {
              return;
            }
            const current = $companions.get();
            const existing = current.find((c) => c.profileName === row.profileName) ?? row;
            const updated: CompanionRow = {
              ...existing,
              hasAvatar: true,
              avatarDataUrl: dataUrl,
              updatedAt: Date.now(),
            };
            await tenantGuard.putRow(ctx, 'companions', updated);
            if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
            $companions.set(
              $companions.get().map((c) => (c.profileName === row.profileName ? updated : c)),
            );
          }),
        );
      }

      // Pre-warm up to 5 profile WebSockets in the background so specialist agents
      // can push live approval cards and events without waiting for manual chat open.
      const profilesToWarm = rows
        .map((r) => r.profileName)
        .filter((name) => name !== 'default')
        .slice(0, 4);
      if (profilesToWarm.length > 0) {
        void Promise.allSettled(
          profilesToWarm.map(async (name) => {
            if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
            await gatewaySocketPool.ensureSocket(server, name);
          }),
        );
      }

      return rows;
    }
  } catch {
    // Keep cached companions if offline
  }

  return $companions.get();
}

export async function loadCompanionSoul(profile: string): Promise<string> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return '';

  if (server.isDemo) {
    const md = await demoTransport.getSoulMarkdown(ctx, profile);
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return '';
    $activeSoulMarkdown.set(md);
    return md;
  }

  const resp = await hermesRestClient.getProfileSoul(server, profile);
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return '';
  $activeSoulMarkdown.set(resp.content);
  return resp.content;
}

export async function saveCompanionSoul(profile: string, md: string): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    await demoTransport.updateSoulMarkdown(ctx, profile, md);
  } else {
    await hermesRestClient.updateProfileSoul(server, profile, md);
  }
  $activeSoulMarkdown.set(md);
}

export async function saveCompanionDescription(
  profile: string,
  description: string,
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (!server.isDemo) {
    await hermesRestClient.updateProfileDescription(server, profile, description);
  }

  const existing = await hermesDb.companions.get([server.id, profile]);
  if (existing) {
    await tenantGuard.putRow(ctx, 'companions', {
      ...existing,
      description: description.trim(),
      updatedAt: Date.now(),
    });
    const rows = await tenantGuard.listRows<'companions', CompanionRow>(ctx, 'companions');
    $companions.set(rows);
  }
}

export async function uploadCompanionAvatar(profile: string, dataUrl: string): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (!server.isDemo) {
    const socket = await gatewaySocketPool.ensureSocket(server, profile);
    await socket.call('profiles.set_asset', {
      profile,
      asset: 'avatar',
      data_url: dataUrl,
    });
  }

  const existing = await hermesDb.companions.get([server.id, profile]);
  if (existing) {
    await tenantGuard.putRow(ctx, 'companions', {
      ...existing,
      hasAvatar: true,
      avatarDataUrl: dataUrl,
      updatedAt: Date.now(),
    });
    const rows = await tenantGuard.listRows<'companions', CompanionRow>(ctx, 'companions');
    $companions.set(rows);
  }
}

export async function removeCompanionAvatar(profile: string): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (!server.isDemo) {
    const socket = await gatewaySocketPool.ensureSocket(server, profile);
    await socket.call('profiles.set_asset', {
      profile,
      asset: 'avatar',
      remove: true,
    });
  }

  const existing = await hermesDb.companions.get([server.id, profile]);
  if (existing) {
    await tenantGuard.putRow(ctx, 'companions', {
      ...existing,
      hasAvatar: false,
      avatarDataUrl: undefined,
      updatedAt: Date.now(),
    });
    const rows = await tenantGuard.listRows<'companions', CompanionRow>(ctx, 'companions');
    $companions.set(rows);
  }
}

export async function loadCompanionMind(profile: string): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    const allNodes = await tenantGuard.listRows<'learningNodes', LearningNodeRow>(
      ctx,
      'learningNodes',
    );
    const profileNodes = allNodes.filter((n) => n.profileName === profile);
    const allSkills = await tenantGuard.listRows<'companionSkills', CompanionSkillRow>(
      ctx,
      'companionSkills',
    );
    const profileSkills = allSkills.filter((s) => s.profileName === profile);
    const curator = await demoTransport.getCuratorStatus(ctx);
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;

    $companionSkills.set(profileSkills);
    $curatorStatus.set(curator);
    $learningGraph.set({
      nodes: profileNodes.map((n) => ({
        id: n.nodeId,
        label: n.label,
        kind: n.kind,
        memorySource: n.memorySource,
        timestamp: n.timestamp,
        category: n.category,
        useCount: n.useCount,
        state: n.state,
        createdBy: n.createdBy,
        pinned: n.pinned,
      })),
      edges: [],
      clusters: [],
      memory: profileNodes.map((n) => ({
        source: n.memorySource ?? 'memory',
        title: n.label,
        body: n.content ?? n.label,
        fingerprint: n.nodeId,
        timestamp: n.timestamp,
      })),
      stats: {
        nodes: profileNodes.length,
        learned_skills: profileSkills.length,
        memory_nodes: profileNodes.length,
        memory_skill_edges: 0,
        used: profileNodes.reduce((sum, n) => sum + n.useCount, 0),
        agent_created: 0,
      },
    });
    return;
  }

  const [graph, skills, curator] = await Promise.all([
    hermesRestClient.getLearningGraph(server, profile),
    hermesRestClient.listSkills(server, profile),
    hermesRestClient.getCuratorStatus(server, profile),
  ]);
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;

  $learningGraph.set(graph);
  $curatorStatus.set(curator);

  const now = Date.now();
  const skillRows: CompanionSkillRow[] = skills.map((s) => ({
    serverId: server.id,
    profileName: profile,
    skillName: s.name,
    description: s.description,
    category: s.category,
    enabled: s.enabled,
    locked: s.locked,
    usage: s.usage,
    provenance: s.provenance,
    updatedAt: now,
  }));
  await tenantGuard.bulkPutRows(ctx, 'companionSkills', skillRows);
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
  $companionSkills.set(skillRows);
}

export async function editLearningNode(
  profile: string,
  id: string,
  content: string,
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    await demoTransport.upsertMemoryNode(ctx, profile, id, content);
  } else {
    await hermesRestClient.editLearningNode(server, id, content, profile);
  }
  await loadCompanionMind(profile);
}

export async function deleteLearningNode(profile: string, id: string): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    await demoTransport.deleteMemoryNode(ctx, profile, id);
  } else {
    await hermesRestClient.deleteLearningNode(server, id, profile);
  }
  await loadCompanionMind(profile);
}

export async function toggleSkill(
  profile: string,
  name: string,
  enabled: boolean,
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    await demoTransport.toggleSkill(ctx, profile, name, enabled);
  } else {
    await hermesRestClient.toggleSkill(server, name, enabled, profile);
  }
  await loadCompanionMind(profile);
}

export async function toggleCuratorPaused(profile: string, paused: boolean): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    const current = await demoTransport.getCuratorStatus(ctx);
    const updated: CuratorStatusDto = { ...current, paused };
    await tenantGuard.putRow(ctx, 'companionBlobs', {
      serverId: server.id,
      profileName: 'default',
      blobKey: 'curator-status',
      mimeType: 'application/json',
      jsonPayload: JSON.stringify(updated),
      updatedAt: Date.now(),
    });
    $curatorStatus.set(updated);
    return;
  }

  await hermesRestClient.setCuratorPaused(server, paused, profile);
  await loadCompanionMind(profile);
}

export async function runCuratorNow(profile: string): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (server.isDemo) {
    const next = await demoTransport.triggerCuratorRun(ctx);
    $curatorStatus.set(next);
    return;
  }

  await hermesRestClient.triggerCuratorRun(server, profile);
  await loadCompanionMind(profile);
}

export async function loadUsageAnalytics(
  days: 7 | 30 | 90 = 30,
  profile?: string,
): Promise<UsageAnalyticsResponse | null> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return null;

  if (server.isDemo) {
    const usage = demoTransport.getUsageAnalytics(server.id as DemoServerId, days, profile);
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return null;
    $usageAnalytics.set(usage);
    return usage;
  }

  const usage = await hermesRestClient.getUsageAnalytics(server, days, profile);
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return null;
  $usageAnalytics.set(usage);
  return usage;
}

export async function loadMcpServers(profile?: string): Promise<McpServerDto[]> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return [];

  if (server.isDemo) {
    const list = demoTransport.getDemoMcpServers();
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];
    $mcpServers.set(list);
    return list;
  }

  const list = await hermesRestClient.listMcpServers(server, profile);
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];
  $mcpServers.set(list);
  return list;
}

export async function testMcpServer(profile: string, name: string): Promise<McpTestResult> {
  const server = $activeServer.get();
  if (!server) return { ok: false, toolCount: 0, error: 'No active server' };
  if (server.isDemo) return demoTransport.testDemoMcpServer(name);
  return hermesRestClient.testMcpServer(server, name, profile);
}

export async function startMcpOAuth(
  profile: string,
  name: string,
): Promise<McpOAuthFlowSnapshot> {
  const server = $activeServer.get();
  if (!server) return { status: 'error', error: 'No active server' };
  if (server.isDemo) {
    return { flow_id: `demo-oauth-${name}`, status: 'complete' };
  }
  return hermesRestClient.startMcpOAuth(server, name, profile);
}

export async function loadConnectedApps(profile = 'default'): Promise<ConnectedAppsState> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return { loaded: true, available: false, apps: [] };

  if (server.isDemo) {
    const state = demoTransport.getDemoConnectedApps();
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) {
      return { loaded: false, available: false, apps: [] };
    }
    $connectedApps.set(state);
    return state;
  }

  try {
    const state = await gatewaySocketPool.fetchConnectedApps(server, profile);
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) {
      return { loaded: false, available: false, apps: [] };
    }
    $connectedApps.set(state);
    return state;
  } catch (err) {
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) {
      return { loaded: false, available: false, apps: [] };
    }
    const fallback: ConnectedAppsState = {
      loaded: true,
      available: false,
      apps: [],
      error: err instanceof Error ? err.message : String(err),
    };
    $connectedApps.set(fallback);
    return fallback;
  }
}

export async function connectApp(profile: string, slug: string): Promise<string> {
  const server = $activeServer.get();
  if (!server) return 'failed';
  if (server.isDemo) {
    const current = $connectedApps.get();
    $connectedApps.set({
      ...current,
      apps: current.apps.map((app) =>
        app.slug === slug
          ? { ...app, connected: true, status: 'active', connectionId: `demo-conn-${slug}` }
          : app,
      ),
    });
    return 'connected';
  }

  const started = await gatewaySocketPool.startConnectorOperation(server, profile, [slug]);
  const opId = readString(started['op_id']);
  if (!opId) return 'pending';
  const status = await gatewaySocketPool.getConnectorOperationStatus(server, profile, opId);
  await loadConnectedApps(profile);
  return readString(status['status']) ?? 'pending';
}

export async function disconnectApp(profile: string, connectionId: string): Promise<void> {
  const server = $activeServer.get();
  if (!server) return;
  if (server.isDemo) {
    const current = $connectedApps.get();
    $connectedApps.set({
      ...current,
      apps: current.apps.map((app) =>
        app.connectionId === connectionId
          ? { ...app, connected: false, status: undefined, connectionId: undefined }
          : app,
      ),
    });
    return;
  }

  await gatewaySocketPool.removeConnectedAccount(server, profile, connectionId);
  await loadConnectedApps(profile);
}

export async function setCompanionModel(
  profile: string,
  model: string,
  provider: string,
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (!server.isDemo) {
    const socket = await gatewaySocketPool.ensureSocket(server, profile);
    await socket.call('profiles.configure', { profile, name: profile, model, provider });
  }

  const existing = await hermesDb.companions.get([server.id, profile]);
  if (existing) {
    await tenantGuard.putRow(ctx, 'companions', {
      ...existing,
      model,
      provider,
      updatedAt: Date.now(),
    });
    const rows = await tenantGuard.listRows<'companions', CompanionRow>(ctx, 'companions');
    $companions.set(rows);
  }
}

export async function setReasoningEffort(profile: string, effort: string | null): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  if (!server.isDemo) {
    const socket = await gatewaySocketPool.ensureSocket(server, profile);
    await socket.call('config.set', { profile, key: 'reasoning', value: effort ?? 'none' });
  }

  const existing = await hermesDb.companions.get([server.id, profile]);
  if (existing) {
    await tenantGuard.putRow(ctx, 'companions', {
      ...existing,
      reasoningEffort: effort ?? undefined,
      updatedAt: Date.now(),
    });
    const rows = await tenantGuard.listRows<'companions', CompanionRow>(ctx, 'companions');
    $companions.set(rows);
  }
}

registerTenantLifecycle({
  hydrate: async () => {
    await loadCompanions();
  },
  reset: resetCompanionsStore,
});
