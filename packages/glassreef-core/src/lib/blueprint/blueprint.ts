/**
 * Executable GlassReef Blueprint runtime contract (`glassreef.dev/v1`).
 *
 * Bridges declarative `glassreef-blueprint.yaml` topology definitions (Hermes profiles,
 * Kanban boards, rooms, routines, and UI composition) with live Hermes servers
 * whose actual board slugs or room titles may use installation-specific names
 * (e.g. `lab-candidates` vs `rd-lab`).
 *
 * Scoped per-server board overrides are persisted under
 * `glassreef.blueprint.boards.<serverId>` so `TenantGuard.purgeServerTenant()`
 * automatically wipes them via `clearScopedLocalStorage(serverId)`.
 */

import type { DemoServerId } from '../db/tenant-guard';
import type { KanbanBoardSummaryDto } from '../protocol/dtos';

export interface GlassReefBlueprintMetadata {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly verticalApp?: string;
  readonly themePack?: string;
  readonly defaultDemoPresetId?: DemoServerId | string;
}

export interface GlassReefBlueprintProfile {
  readonly name: string;
  readonly displayName: string;
  readonly role: string;
  readonly primaryOrchestrator?: boolean;
  readonly aliases?: readonly string[];
  readonly soulPath?: string;
  /** Optional per-profile LLM provider override (e.g. `"anthropic"`, `"google"`, `"openai"`). */
  readonly modelProvider?: string;
  /** Optional per-profile default model override (e.g. `"claude-sonnet-5-5"`, `"claude-haiku-4-5"`). */
  readonly modelDefault?: string;
  /** Optional per-profile reasoning effort (e.g. `"low"`, `"medium"`, `"high"`). */
  readonly reasoningEffort?: string;
  /** Built-in Hermes toolsets explicitly assigned to this agent (e.g. `["memory", "kanban", "web"]`). */
  readonly toolsets?: readonly string[];
  /** Explicit least-privilege denylist of toolsets or MCP `server:tool` entries (e.g. `["terminal", "etsy:issue_refund"]`). */
  readonly disabledTools?: readonly string[];
  /** MCP server IDs assigned to this agent (e.g. `["etsy", "faire"]`). */
  readonly mcpServers?: readonly string[];
  /** Skill slugs backed by `hermes-backend/skills/<skill>/SKILL.md` runbooks. */
  readonly skills?: readonly string[];
}

export interface GlassReefBlueprintBoard {
  readonly slug: string;
  readonly name: string;
  readonly primary?: boolean;
  readonly aliases?: readonly string[];
  readonly columns: readonly string[];
}

export interface GlassReefBlueprintRoom {
  readonly id: string;
  readonly title: string;
  readonly aliases?: readonly string[];
  readonly members: readonly string[];
}

export interface GlassReefBlueprintRoutine {
  readonly name: string;
  readonly schedule: string;
  readonly stage?: string;
  readonly targetProfile: string;
  readonly pausedByDefault?: boolean;
}

export interface GlassReefBlueprintLoopStage {
  readonly id: string;
  readonly step?: string;
  readonly label: string;
  readonly sublabel?: string;
  readonly boardSlug?: string;
  readonly drawerTab?: string;
}

export interface GlassReefBlueprintUiComposition {
  readonly themePack?: string;
  readonly brandAccent?: string;
  readonly entrySurface: string;
  readonly topStrip?: {
    readonly telemetryMetrics?: readonly string[];
    readonly kpis?: readonly string[];
    readonly loopStages: readonly GlassReefBlueprintLoopStage[];
  };
  readonly inlineApprovalBar?: boolean;
  readonly rightDrawerTabs?: readonly string[];
  readonly operationsDrawer?: {
    readonly tabs: readonly string[];
  };
  readonly secondaryViews?: readonly string[];
}

export type GlassReefConnectorAuthType = 'oauth2_pkce' | 'api_key' | 'mtls' | 'none';
export type GlassReefToolRiskTier = 'read' | 'draft' | 'write' | 'destructive';

export interface GlassReefBlueprintConnector {
  readonly id: string;
  readonly provider: string;
  readonly displayName: string;
  readonly authType: GlassReefConnectorAuthType;
  readonly required?: boolean;
  readonly scopes?: readonly string[];
  /** Curated GlassReef MCP server slug (e.g. `"mcp-gmail"`, `"mcp-calendar"`, `"mcp-etsy"`). */
  readonly mcpServer?: string;
  /** Direct upstream remote MCP URL (e.g. `"https://api.githubcopilot.com/mcp/"`). */
  readonly remoteMcpUrl?: string;
}

export interface GlassReefBlueprintProfileToolPolicy {
  /** Connector -> allowed risk tiers (or specific tool names). */
  readonly allow?: Readonly<Record<string, readonly string[]>>;
  /** Connector -> risk tiers (or specific tool names) requiring a Human Approval Card. */
  readonly requireApproval?: Readonly<Record<string, readonly string[]>>;
  /** Connector -> explicitly denied risk tiers (or specific tool names). */
  readonly deny?: Readonly<Record<string, readonly string[]>>;
}

export interface GlassReefBlueprintProfileGovernance {
  readonly allowedModels?: readonly string[];
  readonly dailyCapUsd?: number;
  readonly tools?: GlassReefBlueprintProfileToolPolicy;
}

export interface GlassReefBlueprintGovernance {
  readonly gatewayMode?: 'optional' | 'recommended' | 'required';
  readonly budgets?: {
    readonly tenantMonthlyUsd?: number;
    readonly onExceed?: 'hard_stop' | 'degrade_model' | 'pause_crons_and_notify';
  };
  readonly profiles?: Readonly<Record<string, GlassReefBlueprintProfileGovernance>>;
}

export interface GlassReefBlueprint {
  readonly apiVersion: 'glassreef.dev/v1';
  readonly kind: 'Blueprint';
  readonly metadata: GlassReefBlueprintMetadata;
  readonly hermesBackend: {
    readonly profiles: readonly GlassReefBlueprintProfile[];
    readonly boards: readonly GlassReefBlueprintBoard[];
    readonly rooms?: readonly GlassReefBlueprintRoom[];
    readonly routines?: readonly GlassReefBlueprintRoutine[];
  };
  readonly connectors?: readonly GlassReefBlueprintConnector[];
  readonly governance?: GlassReefBlueprintGovernance;
  readonly uiComposition: GlassReefBlueprintUiComposition;
}

export interface GlassReefBlueprintValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

/**
 * Normalizes a slug or human title into lowercase hyphenated alphanumeric tokens
 * (e.g. `"R&D Lab Candidates"` -> `"r-d-lab-candidates"`, `"lab_candidates"` -> `"lab-candidates"`).
 */
export function normalizeBlueprintToken(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Deterministically validates an `GlassReefBlueprint` against `BLUEPRINT_SPEC.md` rules.
 */
export function validateGlassReefBlueprint(blueprint: GlassReefBlueprint): GlassReefBlueprintValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!blueprint || typeof blueprint !== 'object' || Array.isArray(blueprint)) {
    return {
      valid: false,
      errors: ['Blueprint root must be a YAML/JSON object.'],
      warnings: [],
    };
  }

  if (blueprint.apiVersion !== 'glassreef.dev/v1') {
    errors.push(`Unsupported apiVersion "${String(blueprint.apiVersion)}" (expected "glassreef.dev/v1").`);
  }
  if (blueprint.kind !== 'Blueprint') {
    errors.push(`Unsupported kind "${String(blueprint.kind)}" (expected "Blueprint").`);
  }
  const metadata = blueprint.metadata && typeof blueprint.metadata === 'object' ? blueprint.metadata : null;
  if (!metadata || typeof metadata.id !== 'string' || !metadata.id.trim()) {
    errors.push('metadata.id must not be empty.');
  }

  const backend =
    blueprint.hermesBackend && typeof blueprint.hermesBackend === 'object'
      ? blueprint.hermesBackend
      : null;
  if (!backend) {
    errors.push('hermesBackend section is required.');
    return { valid: false, errors, warnings };
  }

  const profileNames = new Set<string>();
  const profiles = Array.isArray(backend.profiles) ? backend.profiles : [];
  for (const profile of profiles) {
    const name = typeof profile?.name === 'string' ? profile.name.trim() : '';
    if (!name) {
      errors.push('hermesBackend.profiles contains an empty profile name.');
      continue;
    }
    if (profileNames.has(name)) {
      errors.push(`Duplicate profile "${name}" in hermesBackend.profiles.`);
    }
    profileNames.add(name);
  }
  if (profileNames.size === 0) {
    errors.push('hermesBackend.profiles must declare at least one profile.');
  }

  const boardSlugs = new Set<string>();
  let primaryBoardCount = 0;
  if (!Array.isArray(backend.boards)) {
    errors.push('hermesBackend.boards must be a list (use [] when the vertical has no boards).');
  }
  for (const board of Array.isArray(backend.boards) ? backend.boards : []) {
    const slug = typeof board?.slug === 'string' ? board.slug.trim() : '';
    if (!slug) {
      errors.push('hermesBackend.boards contains an empty board slug.');
      continue;
    }
    if (boardSlugs.has(slug)) {
      errors.push(`Duplicate board slug "${slug}" in hermesBackend.boards.`);
    }
    boardSlugs.add(slug);
    if (board.primary) {
      primaryBoardCount += 1;
    }
    if (!Array.isArray(board.columns)) {
      errors.push(`Board "${slug}" must declare a columns list.`);
    } else if (board.columns.length === 0) {
      warnings.push(`Board "${slug}" declares zero columns.`);
    }
  }
  if (primaryBoardCount > 1) {
    errors.push(`hermesBackend.boards declares ${primaryBoardCount} primary boards (at most 1 allowed).`);
  }

  // Rule 1: Every loopStages[].boardSlug must exist in hermesBackend.boards
  const stages = Array.isArray(blueprint.uiComposition?.topStrip?.loopStages)
    ? blueprint.uiComposition.topStrip.loopStages
    : [];
  for (const stage of stages) {
    if (stage.boardSlug && !boardSlugs.has(stage.boardSlug)) {
      errors.push(
        `Loop stage "${stage.id}" references unknown boardSlug "${stage.boardSlug}" not in hermesBackend.boards.`,
      );
    }
    if (!stage.boardSlug && !stage.drawerTab) {
      warnings.push(`Loop stage "${stage.id}" defines neither boardSlug nor drawerTab.`);
    }
  }

  // Rule 2: Every rooms[].members profile must exist in hermesBackend.profiles
  for (const room of Array.isArray(backend.rooms) ? backend.rooms : []) {
    const roomId = typeof room?.id === 'string' && room.id ? room.id : 'unnamed';
    if (!Array.isArray(room?.members)) {
      errors.push(`Room "${roomId}" must declare a members list.`);
      continue;
    }
    for (const member of room.members) {
      if (typeof member !== 'string' || !profileNames.has(member)) {
        errors.push(`Room "${roomId}" references unknown member profile "${String(member)}".`);
      }
    }
  }

  // Rule 3: Every routines[].targetProfile must exist in hermesBackend.profiles
  for (const routine of Array.isArray(backend.routines) ? backend.routines : []) {
    const routineName = typeof routine?.name === 'string' && routine.name ? routine.name : 'unnamed';
    if (typeof routine?.targetProfile !== 'string' || !profileNames.has(routine.targetProfile)) {
      errors.push(
        `Routine "${routineName}" references unknown targetProfile "${String(routine?.targetProfile)}".`,
      );
    }
  }

  // Rule 4: Validate connectors[] uniqueness, authType, and transport declaration
  const validAuthTypes = new Set<string>(['oauth2_pkce', 'api_key', 'mtls', 'none']);
  const curatedMcpServers = new Set<string>([
    'mcp-gmail',
    'mcp-calendar',
    'mcp-etsy',
    'mcp-github',
    'mcp-resend',
    'mcp-stripe',
  ]);
  const riskTiers = new Set<string>(['read', 'draft', 'write', 'destructive']);
  const connectorIds = new Set<string>();
  const connectorById = new Map<string, GlassReefBlueprintConnector>();
  for (const connector of Array.isArray(blueprint.connectors) ? blueprint.connectors : []) {
    const id = typeof connector?.id === 'string' ? connector.id.trim() : '';
    if (!id) {
      errors.push('connectors contains an entry with an empty id.');
      continue;
    }
    if (connectorIds.has(id)) {
      errors.push(`Duplicate connector id "${id}" in connectors.`);
    }
    connectorIds.add(id);
    connectorById.set(id, connector);
    if (typeof connector.provider !== 'string' || !connector.provider.trim()) {
      errors.push(`Connector "${id}" must declare a non-empty provider.`);
    }
    if (!validAuthTypes.has(String(connector.authType))) {
      errors.push(
        `Connector "${id}" has unsupported authType "${String(connector.authType)}"; use one of: oauth2_pkce, api_key, mtls, none.`,
      );
    }
    if (!connector.mcpServer && !connector.remoteMcpUrl) {
      warnings.push(
        `Connector "${id}" declares neither mcpServer nor remoteMcpUrl; it cannot be routed via agentgateway.`,
      );
    }
  }

  // Rule 5: Validate governance.profiles cross-references & approval guardrails
  if (blueprint.governance?.profiles && typeof blueprint.governance.profiles === 'object') {
    for (const [govProfile, policy] of Object.entries(blueprint.governance.profiles)) {
      if (!profileNames.has(govProfile)) {
        errors.push(
          `governance.profiles["${govProfile}"] references unknown profile not in hermesBackend.profiles.`,
        );
      }
      if (!policy || typeof policy !== 'object') continue;
      if (policy.dailyCapUsd !== undefined && policy.dailyCapUsd <= 0) {
        errors.push(`governance.profiles["${govProfile}"].dailyCapUsd must be positive.`);
      }
      const toolBuckets: Array<readonly [string, Readonly<Record<string, readonly string[]>> | undefined]> = [
        ['allow', policy.tools?.allow],
        ['requireApproval', policy.tools?.requireApproval],
        ['deny', policy.tools?.deny],
      ];
      for (const [bucketName, bucket] of toolBuckets) {
        if (!bucket) continue;
        if (Array.isArray(bucket) || typeof bucket !== 'object') {
          errors.push(
            `governance.profiles["${govProfile}"].tools.${bucketName} must be a map of connectorId -> tool/tier array.`,
          );
          continue;
        }
        for (const [connId, tiers] of Object.entries(bucket)) {
          if (!Array.isArray(tiers)) {
            errors.push(
              `governance.profiles["${govProfile}"].tools.${bucketName}["${connId}"] must be an array.`,
            );
            continue;
          }
          if (connId !== '*' && connectorIds.size > 0 && !connectorIds.has(connId)) {
            errors.push(
              `governance.profiles["${govProfile}"].tools.${bucketName} references unknown connector "${connId}".`,
            );
          }
          const connObj = connectorById.get(connId);
          if (connObj && (!connObj.mcpServer || !curatedMcpServers.has(connObj.mcpServer))) {
            const tierWords = tiers.filter((t) => riskTiers.has(t));
            if (tierWords.length > 0) {
              warnings.push(
                `governance.profiles["${govProfile}"].tools.${bucketName}["${connId}"] uses tier words (${tierWords.join(', ')}) on custom connector "${connId}"; list concrete MCP tool names instead.`,
              );
            }
          }
          if (
            bucketName === 'allow' &&
            tiers.some((t) => t === 'destructive') &&
            !(Array.isArray(policy.tools?.requireApproval?.[connId]) &&
              policy.tools.requireApproval[connId].includes('destructive'))
          ) {
            warnings.push(
              `governance.profiles["${govProfile}"] allows "destructive" tools on "${connId}" without requireApproval.`,
            );
          }
        }
      }
    }
  }

  if (
    blueprint.governance?.budgets?.tenantMonthlyUsd !== undefined &&
    blueprint.governance.budgets.tenantMonthlyUsd <= 0
  ) {
    errors.push('governance.budgets.tenantMonthlyUsd must be positive.');
  }

  if (!metadata?.defaultDemoPresetId) {
    warnings.push(
      'metadata.defaultDemoPresetId is omitted; shipping a matching offline Demo World is recommended.',
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

function boardOverrideStorageKey(serverId: string): string {
  return `glassreef.blueprint.boards.${serverId}`;
}

export function getServerBoardOverrides(serverId: string | null | undefined): Record<string, string> {
  if (
    !serverId ||
    typeof localStorage === 'undefined' ||
    typeof localStorage.getItem !== 'function'
  ) {
    return {};
  }
  try {
    const raw = localStorage.getItem(boardOverrideStorageKey(serverId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, string> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof val === 'string' && val.trim().length > 0) {
        clean[key] = val.trim();
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function setServerBoardOverride(
  serverId: string,
  blueprintSlug: string,
  liveSlug: string | null,
): Record<string, string> {
  const next = { ...getServerBoardOverrides(serverId) };
  if (!liveSlug || !liveSlug.trim()) {
    delete next[blueprintSlug];
  } else {
    next[blueprintSlug] = liveSlug.trim();
  }
  if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
    if (Object.keys(next).length === 0) {
      localStorage.removeItem(boardOverrideStorageKey(serverId));
    } else {
      localStorage.setItem(boardOverrideStorageKey(serverId), JSON.stringify(next));
    }
  }
  return next;
}

function scoreBoardMatch(spec: GlassReefBlueprintBoard, candidate: KanbanBoardSummaryDto): number {
  const rawSlug = candidate.slug ?? '';
  if (!rawSlug) return 0;
  if (rawSlug === spec.slug) return 100;

  const candSlug = normalizeBlueprintToken(rawSlug);
  const candName = normalizeBlueprintToken(candidate.name ?? rawSlug);
  const specTokens = [
    spec.slug,
    spec.name,
    ...(spec.aliases ?? []),
  ].map(normalizeBlueprintToken);

  for (const tok of specTokens) {
    if (!tok) continue;
    if (candSlug === tok || candName === tok) return 90;
  }

  for (const tok of specTokens) {
    if (tok.length < 3) continue;
    if (candSlug.includes(tok) || candName.includes(tok) || tok.includes(candSlug)) {
      return 70;
    }
  }

  return 0;
}

/**
 * Resolves every logical board declared in `blueprint.hermesBackend.boards` to
 * its best matching live board slug on the connected Hermes server, respecting
 * user overrides first, then exact/alias matches, then primary fallback.
 */
export function resolveBlueprintBoardMap(
  blueprint: GlassReefBlueprint,
  liveBoards: readonly KanbanBoardSummaryDto[],
  overrides: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const result: Record<string, string> = {};
  if (liveBoards.length === 0) {
    for (const board of blueprint.hermesBackend.boards) {
      result[board.slug] = overrides[board.slug] ?? board.slug;
    }
    return result;
  }

  const validLiveBoards = liveBoards.filter(
    (b): b is KanbanBoardSummaryDto & { readonly slug: string } =>
      typeof b.slug === 'string' && b.slug.length > 0,
  );
  const liveSlugs = new Set(validLiveBoards.map((b) => b.slug));
  const claimedLiveSlugs = new Set<string>();

  // Pass 1: explicit per-server overrides that exist on the server
  for (const board of blueprint.hermesBackend.boards) {
    const override = overrides[board.slug];
    if (override && liveSlugs.has(override)) {
      result[board.slug] = override;
      claimedLiveSlugs.add(override);
    }
  }

  // Pass 2: best exact or alias match per unclaimed blueprint board
  for (const board of blueprint.hermesBackend.boards) {
    if (result[board.slug]) continue;
    let bestSlug: string | null = null;
    let bestScore = 0;

    for (const candidate of validLiveBoards) {
      const score = scoreBoardMatch(board, candidate);
      const effectiveScore = claimedLiveSlugs.has(candidate.slug) ? score - 15 : score;
      if (effectiveScore > bestScore) {
        bestScore = effectiveScore;
        bestSlug = candidate.slug;
      }
    }

    if (bestSlug && bestScore >= 55) {
      result[board.slug] = bestSlug;
      claimedLiveSlugs.add(bestSlug);
    }
  }

  // Pass 3: fallback for primary board (active/current server board) and remaining boards
  const fallbackPrimary =
    validLiveBoards.find((b) => b.is_current || b.active)?.slug ?? validLiveBoards[0]?.slug;

  for (const board of blueprint.hermesBackend.boards) {
    if (result[board.slug]) continue;
    if (board.primary && fallbackPrimary) {
      result[board.slug] = fallbackPrimary;
    } else {
      result[board.slug] = overrides[board.slug] ?? board.slug;
    }
  }

  return result;
}

export function resolveBlueprintBoardSlug(
  blueprint: GlassReefBlueprint,
  blueprintBoardSlug: string,
  liveBoards: readonly KanbanBoardSummaryDto[],
  overrides: Readonly<Record<string, string>> = {},
): string {
  const map = resolveBlueprintBoardMap(blueprint, liveBoards, overrides);
  return map[blueprintBoardSlug] ?? overrides[blueprintBoardSlug] ?? blueprintBoardSlug;
}

export function resolveBlueprintRoom<
  TRoom extends { readonly room_id?: string; readonly id?: string; readonly name: string },
>(
  blueprint: GlassReefBlueprint,
  blueprintRoomId: string,
  liveRooms: readonly TRoom[],
): TRoom | null {
  if (liveRooms.length === 0) return null;
  const spec = blueprint.hermesBackend.rooms?.find((r) => r.id === blueprintRoomId);
  const searchTokens = spec
    ? [spec.id, spec.title, ...(spec.aliases ?? [])].map(normalizeBlueprintToken)
    : [normalizeBlueprintToken(blueprintRoomId)];

  for (const room of liveRooms) {
    const rId = normalizeBlueprintToken(room.room_id ?? room.id ?? '');
    const rName = normalizeBlueprintToken(room.name);
    for (const tok of searchTokens) {
      if (!tok) continue;
      if (rId === tok || rName === tok || rName.includes(tok)) {
        return room;
      }
    }
  }
  return null;
}

export function resolveBlueprintOrchestratorProfile(
  blueprint: GlassReefBlueprint,
  liveProfiles: readonly { readonly profileName: string; readonly displayName: string }[],
): string {
  const orchestrator =
    blueprint.hermesBackend.profiles.find((p) => p.primaryOrchestrator) ??
    blueprint.hermesBackend.profiles[0];

  if (!orchestrator) {
    return liveProfiles[0]?.profileName ?? 'default';
  }
  if (liveProfiles.length === 0) {
    return orchestrator.name;
  }

  const tokens = [
    orchestrator.name,
    orchestrator.displayName,
    ...(orchestrator.aliases ?? []),
  ].map(normalizeBlueprintToken);

  for (const candidate of liveProfiles) {
    const pName = normalizeBlueprintToken(candidate.profileName);
    const dName = normalizeBlueprintToken(candidate.displayName);
    if (tokens.includes(pName) || tokens.includes(dName)) {
      return candidate.profileName;
    }
  }

  return liveProfiles[0]?.profileName ?? orchestrator.name;
}
