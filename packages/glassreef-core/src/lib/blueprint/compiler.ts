/**
 * Deterministic GlassReef Blueprint Compiler (`glassreef.dev/v1` -> runtime artifacts).
 *
 * Compiles a validated `GlassReefBlueprint` into:
 *  1. `agentgatewayYaml` — Ready-to-run `agentgateway.dev` (`v1.8.1`) standalone config
 *     with RS256 JWKS `jwtAuth`, HTTP `extAuthz` OAuth token swap, and per-profile
 *     `mcpAuthorization` CEL rules.
 *  2. `portablePolicy` — Gateway-agnostic Governance Manifest (`--export-policy`)
 *     for Mode 2 BYO gateways (Kong, Azure APIM, LiteLLM, Envoy AI).
 *  3. `glassreefConnectManifest` — Provider/scope inventory driving `glassreef-connect` & Setup Wizard.
 *  4. `hermesProfileConfig` — Static zero-secret Hermes boilerplate pointing at
 *     `http://glassreef-gateway:3000/v1` and `http://glassreef-gateway:3000/mcp/<connector>`.
 */

import type { GlassReefBlueprint, GlassReefBlueprintConnector, GlassReefToolRiskTier } from './blueprint';

export type CompiledLlmProvider = 'anthropic' | 'gemini' | 'openai' | 'custom';
export type CompiledConnectorTopology = 'multiplexed' | 'per-connector';

export interface BlueprintCompileOptions {
  /** Base URL of `glassreef-connect` reachable from `agentgateway` (default: `http://glassreef-connect:3100`). */
  readonly glassreefConnectHost?: string;
  /** JWT issuer string matching `glassreef-connect` JWKS (default: `https://glassreef-control-plane.local`). */
  readonly jwtIssuer?: string;
  /** Native `agentgateway` AI provider for `/v1` (default: `'anthropic'`). Use `'custom'` for raw host proxy. */
  readonly llmProvider?: CompiledLlmProvider;
  /**
   * Additional or explicit LLM providers to expose as provider-scoped routes (`/v1/<provider>`).
   * Any native `profile.modelProvider` (`anthropic`, `gemini`/`google`, `openai`) declared on
   * `blueprint.hermesBackend.profiles` is also automatically included when it differs from `llmProvider`.
   */
  readonly llmProviders?: readonly CompiledLlmProvider[];
  /** Directory containing watched `<provider>.key` files (default: `/work/gateway/keys`). */
  readonly llmKeyDir?: string;
  /** Path to the watched API key file inside `agentgateway` (default: `<llmKeyDir>/<provider>.key`). */
  readonly llmKeyFilePath?: string;
  /** Optional host override for local vLLM/Ollama or custom OpenAI-compatible mock/BYO endpoints. */
  readonly llmHostOverride?: string;
  /** Upstream LLM proxy host when `llmProvider === 'custom'` (default: `glassreef-connect:3100`). */
  readonly llmUpstreamHost?: string;
  /**
   * Connector deployment topology:
   *  - `'multiplexed'` (default): 1 shared `glassreef-mcp-connectors` container serving `/mcp/<slug>` on `:3200`.
   *  - `'per-connector'`: 1 dedicated container per connector (`http://mcp-<slug>:3200/mcp`) for strict K8s per-domain egress `NetworkPolicy`.
   */
  readonly connectorTopology?: CompiledConnectorTopology;
  /** Host:port of the shared multiplexed connector server (default: `glassreef-mcp-connectors:3200`). */
  readonly multiplexedConnectorsHost?: string;
  /** Map of curated MCP server slug or connector ID -> upstream URL. */
  readonly mcpHostOverrides?: Readonly<Record<string, string>>;
  /**
   * Connector IDs whose upstream MCP servers manage their own credentials and should skip
   * `extAuthz` token swap (while keeping `jwtAuth` + `mcpAuthorization` CEL rules).
   * Connectors declared with `authType: 'none'` skip `extAuthz` automatically.
   */
  readonly skipExtAuthzConnectors?: readonly string[];
  /** Port `agentgateway` listens on (default: `3000`). */
  readonly gatewayPort?: number;
  /**
   * Shared `GLASSREEF_CONNECT_INTERNAL_SECRET` sent by `agentgateway` on every `extAuthz` call
   * (`x-glassreef-internal-secret`). Required for non-sandbox glassreef-connect, which fails closed without it.
   * The generated `agentgateway.yaml` then contains this secret and must be stored as a secret.
   */
  readonly internalSecret?: string;
}

const INTERNAL_SECRET_PATTERN = /^[A-Za-z0-9._~+/=-]{16,256}$/;

export interface PortableGovernanceManifest {
  readonly schemaVersion: 'glassreef.governance/v1';
  readonly blueprintId: string;
  readonly gatewayMode: 'optional' | 'recommended' | 'required';
  readonly budgets: {
    readonly tenantMonthlyUsd: number | null;
    readonly onExceed: string;
  };
  readonly connectors: readonly {
    readonly id: string;
    readonly provider: string;
    readonly authType: string;
    readonly scopes: readonly string[];
    readonly targetUrl: string;
  }[];
  readonly profiles: Readonly<
    Record<
      string,
      {
        readonly allowedModels: readonly string[];
        readonly dailyCapUsd: number | null;
        readonly allowedTools: readonly string[];
        readonly approvalRequiredTools: readonly string[];
        readonly deniedTools: readonly string[];
      }
    >
  >;
}

export interface GlassReefConnectManifest {
  readonly blueprintId: string;
  readonly connectors: readonly {
    readonly id: string;
    readonly provider: string;
    readonly displayName: string;
    readonly authType: string;
    readonly required: boolean;
    readonly scopes: readonly string[];
  }[];
}

export interface CompiledBlueprintArtifacts {
  readonly agentgatewayYaml: string;
  readonly portablePolicy: PortableGovernanceManifest;
  readonly glassreefConnectManifest: GlassReefConnectManifest;
  readonly hermesProfileConfigYaml: string;
}

/** Canonical risk-tier -> tool-name catalog for GlassReef curated small-business connectors. */
export const CURATED_CONNECTOR_TOOLS: Readonly<
  Record<string, Readonly<Record<GlassReefToolRiskTier, readonly string[]>>>
> = {
  'mcp-gmail': {
    read: ['gmail_search_threads', 'gmail_get_thread'],
    draft: ['gmail_create_draft', 'gmail_apply_label'],
    write: ['gmail_send_message'],
    destructive: [],
  },
  'mcp-calendar': {
    read: ['calendar_list_events', 'calendar_get_freebusy'],
    draft: ['calendar_propose_event'],
    write: ['calendar_create_event', 'calendar_update_event'],
    destructive: ['calendar_delete_event'],
  },
  'mcp-etsy': {
    read: ['etsy_list_open_orders', 'etsy_get_listing', 'etsy_list_messages'],
    draft: ['etsy_draft_listing_update', 'etsy_draft_buyer_reply'],
    write: ['etsy_publish_listing', 'etsy_update_inventory'],
    destructive: ['etsy_issue_refund', 'etsy_cancel_order'],
  },
  'mcp-github': {
    read: ['github_list_repos', 'github_list_issues'],
    draft: [],
    write: ['github_create_issue'],
    destructive: [],
  },
  'mcp-resend': {
    read: ['resend_list_domains'],
    draft: [],
    write: ['resend_send_email'],
    destructive: [],
  },
  'mcp-stripe': {
    read: ['stripe_get_balance', 'stripe_list_charges'],
    draft: [],
    write: [],
    destructive: ['stripe_create_refund'],
  },
};

const RISK_TIERS = new Set<string>(['read', 'draft', 'write', 'destructive']);

function escapeLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/'/g, "\\'").replace(/[\r\n]/g, '');
}

/**
 * Gateway API SectionName / agentgateway MCP target names allow only
 * lowercase letters, digits, '-' and '.' ('_' and '+' are reserved MCP delimiters).
 */
function sanitizeGatewayName(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9.-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'connector'
  );
}

function expandTierOrTools(connector: GlassReefBlueprintConnector, entries: readonly string[]): string[] {
  const catalog = connector.mcpServer ? CURATED_CONNECTOR_TOOLS[connector.mcpServer] : undefined;
  const expanded: string[] = [];
  for (const item of entries) {
    if (catalog && RISK_TIERS.has(item)) {
      expanded.push(...catalog[item as GlassReefToolRiskTier]);
    } else {
      expanded.push(item);
    }
  }
  return Array.from(new Set(expanded));
}

function resolveMcpTargetUrl(
  connector: GlassReefBlueprintConnector,
  overrides: Readonly<Record<string, string>> | undefined,
  topology: CompiledConnectorTopology,
  multiplexedHost: string,
): string {
  if (overrides?.[connector.id]) return overrides[connector.id]!;
  if (connector.mcpServer && overrides?.[connector.mcpServer]) {
    return overrides[connector.mcpServer]!;
  }
  if (connector.remoteMcpUrl) return connector.remoteMcpUrl;
  const serverName = connector.mcpServer ?? `mcp-${connector.id}`;
  if (topology === 'per-connector') {
    return `http://${serverName}:3200/mcp`;
  }
  const routeSlug = serverName.replace(/^mcp-/, '');
  return `http://${multiplexedHost}/mcp/${routeSlug}`;
}

function buildConnectorCelRules(
  blueprint: GlassReefBlueprint,
  connector: GlassReefBlueprintConnector,
): string[] {
  const rules: string[] = [];
  const govProfiles = blueprint.governance?.profiles ?? {};

  for (const profile of blueprint.hermesBackend.profiles) {
    const policy = govProfiles[profile.name];
    const allowEntries = [
      ...(policy?.tools?.allow?.[connector.id] ?? []),
      ...(policy?.tools?.allow?.['*'] ?? []),
      ...(policy?.tools?.requireApproval?.[connector.id] ?? []),
      ...(policy?.tools?.requireApproval?.['*'] ?? []),
    ];
    const denyEntries = new Set<string>([
      ...expandTierOrTools(connector, policy?.tools?.deny?.[connector.id] ?? []),
      ...expandTierOrTools(connector, policy?.tools?.deny?.['*'] ?? []),
    ]);

    const allowedTools = expandTierOrTools(connector, allowEntries).filter(
      (tool) => !denyEntries.has(tool),
    );
    if (allowedTools.length === 0) continue;

    const safeProfile = escapeLiteral(profile.name);
    if (allowedTools.length === 1) {
      rules.push(`jwt.sub == "profile:${safeProfile}" && mcp.tool.name == "${escapeLiteral(allowedTools[0]!)}"`);
    } else {
      const checks = allowedTools.map((t) => `mcp.tool.name == "${escapeLiteral(t)}"`).join(' || ');
      rules.push(`jwt.sub == "profile:${safeProfile}" && (${checks})`);
    }
  }

  return rules;
}

type NativeLlmProvider = 'anthropic' | 'gemini' | 'openai';

function normalizeNativeLlmProvider(raw: string | undefined): NativeLlmProvider | null {
  const value = raw?.trim().toLowerCase();
  if (value === 'anthropic') return 'anthropic';
  if (value === 'gemini' || value === 'google') return 'gemini';
  if (value === 'openai') return 'openai';
  return null;
}

function resolveMultiLlmProviders(
  blueprint: GlassReefBlueprint,
  primary: CompiledLlmProvider,
  explicit: readonly CompiledLlmProvider[] | undefined,
): NativeLlmProvider[] {
  const collected = new Set<NativeLlmProvider>();
  for (const p of explicit ?? []) {
    const norm = normalizeNativeLlmProvider(p);
    if (norm) collected.add(norm);
  }
  for (const profile of blueprint.hermesBackend.profiles) {
    const norm = normalizeNativeLlmProvider(profile.modelProvider);
    if (norm && norm !== primary) {
      collected.add(norm);
    }
  }
  // When any multi-provider route is needed, also expose the primary native provider
  // at `/v1/<primary>` so profiles can uniformly target `/v1/<provider>`.
  if (collected.size > 0) {
    const primaryNative = normalizeNativeLlmProvider(primary);
    if (primaryNative) collected.add(primaryNative);
  }
  return Array.from(collected);
}

export function compileGlassReefBlueprint(
  blueprint: GlassReefBlueprint,
  options: BlueprintCompileOptions = {},
): CompiledBlueprintArtifacts {
  const glassreefConnectHost = (options.glassreefConnectHost ?? 'glassreef-connect:3100').replace(/^https?:\/\//, '');
  const safeConnectHost = escapeLiteral(glassreefConnectHost);
  const jwtIssuer = options.jwtIssuer ?? 'https://glassreef-control-plane.local';
  const safeJwtIssuer = escapeLiteral(jwtIssuer);
  const llmProvider: CompiledLlmProvider = options.llmProvider ?? 'anthropic';
  const llmUpstreamHost = (options.llmUpstreamHost ?? glassreefConnectHost).replace(/^https?:\/\//, '');
  const safeLlmUpstreamHost = escapeLiteral(llmUpstreamHost);
  const llmKeyDir = (options.llmKeyDir ?? '/work/gateway/keys').replace(/\/+$/, '');
  const llmKeyFilePath = options.llmKeyFilePath ?? `${llmKeyDir}/${llmProvider}.key`;
  const gatewayPort = options.gatewayPort ?? 3000;
  const connectorTopology: CompiledConnectorTopology = options.connectorTopology ?? 'multiplexed';
  const multiplexedConnectorsHost = (
    options.multiplexedConnectorsHost ?? 'glassreef-mcp-connectors:3200'
  ).replace(/^https?:\/\//, '');
  const connectors = blueprint.connectors ?? [];
  const skipExtAuthzSet = new Set(options.skipExtAuthzConnectors ?? []);
  const multiProviders = resolveMultiLlmProviders(blueprint, llmProvider, options.llmProviders);

  const internalSecret = options.internalSecret?.trim() ?? '';
  if (internalSecret && !INTERNAL_SECRET_PATTERN.test(internalSecret)) {
    throw new Error(
      'internalSecret must be 16-256 characters of [A-Za-z0-9._~+/=-] to be embedded in agentgateway CEL.',
    );
  }
  const internalSecretHeaderLines = internalSecret
    ? [`                      x-glassreef-internal-secret: '"${internalSecret}"'`]
    : [];

  const routeLines: string[] = [];

  for (const connector of connectors) {
    const targetUrl = resolveMcpTargetUrl(
      connector,
      options.mcpHostOverrides,
      connectorTopology,
      multiplexedConnectorsHost,
    );
    const celRules = buildConnectorCelRules(blueprint, connector);
    const rulesYaml =
      celRules.length > 0
        ? celRules.map((r) => `                  - '${r}'`).join('\n')
        : `                  - 'false'`;

    const safeTargetName = sanitizeGatewayName(connector.id);
    const safeConnectorPath = escapeLiteral(connector.id);
    const isCuratedConnector = Boolean(connector.mcpServer) && !connector.remoteMcpUrl;
    const skipExtAuthz = connector.authType === 'none' || skipExtAuthzSet.has(connector.id);
    const safeProvider = escapeLiteral(connector.provider);
    const extAuthzPath = isCuratedConnector
      ? `/internal/v1/ext-authz/${safeProvider}?discovery=1`
      : `/internal/v1/ext-authz/${safeProvider}`;
    const extAuthzLines = skipExtAuthz
      ? []
      : [
          `              extAuthz:`,
          `                host: "${safeConnectHost}"`,
          `                failureMode: deny`,
          `                protocol:`,
          `                  http:`,
          `                    path: '"${extAuthzPath}"'`,
          `                    addRequestHeaders:`,
          `                      x-glassreef-tenant-id: 'jwt.tid'`,
          `                      x-glassreef-profile: 'jwt.sub'`,
          ...internalSecretHeaderLines,
          `                    includeResponseHeaders:`,
          `                      - authorization`,
          `                      - x-glassreef-connector-status`,
          `                      - x-glassreef-provider`,
        ];
    routeLines.push(
      [
        `          - name: glassreef-mcp-${safeTargetName}`,
        `            matches:`,
        `              - path:`,
        `                  pathPrefix: /mcp/${safeConnectorPath}`,
        `            policies:`,
        `              jwtAuth:`,
        `                mode: strict`,
        `                issuer: "${safeJwtIssuer}"`,
        `                jwks:`,
        `                  url: "http://${safeConnectHost}/.well-known/jwks.json"`,
        ...extAuthzLines,
        `              mcpAuthorization:`,
        `                rules:`,
        rulesYaml,
        `            backends:`,
        `              - mcp:`,
        `                  targets:`,
        `                    - name: ${safeTargetName}`,
        `                      mcp:`,
        `                        host: "${escapeLiteral(targetUrl)}"`,
      ].join('\n'),
    );
  }

  // Dynamic model catalog route (/v1/models -> glassreef-connect)
  routeLines.push(
    [
      `          - name: glassreef-llm-models`,
      `            matches:`,
      `              - path:`,
      `                  exact: /v1/models`,
      `            policies:`,
      `              jwtAuth:`,
      `                mode: strict`,
      `                issuer: "${safeJwtIssuer}"`,
      `                jwks:`,
      `                  url: "http://${safeConnectHost}/.well-known/jwks.json"`,
      `            backends:`,
      `              - host: "${safeConnectHost}"`,
    ].join('\n'),
  );

  // Provider-scoped LLM routes (/v1/<provider>) for mixed-vendor rosters
  for (const provider of multiProviders) {
    const providerKey =
      provider === 'openai' ? 'openAI' : provider === 'gemini' ? 'gemini' : 'anthropic';
    const providerKeyFile =
      provider === llmProvider && options.llmKeyFilePath
        ? options.llmKeyFilePath
        : `${llmKeyDir}/${provider}.key`;
    routeLines.push(
      [
        `          - name: glassreef-llm-${provider}`,
        `            matches:`,
        `              - path:`,
        `                  pathPrefix: /v1/${provider}`,
        `            policies:`,
        `              jwtAuth:`,
        `                mode: strict`,
        `                issuer: "${safeJwtIssuer}"`,
        `                jwks:`,
        `                  url: "http://${safeConnectHost}/.well-known/jwks.json"`,
        `              urlRewrite:`,
        `                path:`,
        `                  prefix: /v1`,
        `              backendAuth:`,
        `                key:`,
        `                  file: "${escapeLiteral(providerKeyFile)}"`,
        `            backends:`,
        `              - ai:`,
        `                  name: glassreef-${provider}`,
        `                  provider:`,
        `                    ${providerKey}: {}`,
      ].join('\n'),
    );
  }

  // Unified OpenAI-compatible LLM egress route (/v1)
  if (llmProvider === 'custom') {
    routeLines.push(
      [
        `          - name: glassreef-llm-v1`,
        `            matches:`,
        `              - path:`,
        `                  pathPrefix: /v1`,
        `            policies:`,
        `              jwtAuth:`,
        `                mode: strict`,
        `                issuer: "${safeJwtIssuer}"`,
        `                jwks:`,
        `                  url: "http://${safeConnectHost}/.well-known/jwks.json"`,
        `            backends:`,
        `              - host: "${safeLlmUpstreamHost}"`,
      ].join('\n'),
    );
  } else {
    const providerKey =
      llmProvider === 'openai' ? 'openAI' : llmProvider === 'gemini' ? 'gemini' : 'anthropic';
    const hostOverrideLine = options.llmHostOverride
      ? [`                  hostOverride: "${escapeLiteral(options.llmHostOverride)}"`]
      : [];
    routeLines.push(
      [
        `          - name: glassreef-llm-v1`,
        `            matches:`,
        `              - path:`,
        `                  pathPrefix: /v1`,
        `            policies:`,
        `              jwtAuth:`,
        `                mode: strict`,
        `                issuer: "${safeJwtIssuer}"`,
        `                jwks:`,
        `                  url: "http://${safeConnectHost}/.well-known/jwks.json"`,
        `              backendAuth:`,
        `                key:`,
        `                  file: "${escapeLiteral(llmKeyFilePath)}"`,
        `            backends:`,
        `              - ai:`,
        `                  name: glassreef-${llmProvider}`,
        ...hostOverrideLine,
        `                  provider:`,
        `                    ${providerKey}: {}`,
      ].join('\n'),
    );
  }

  const agentgatewayYaml = [
    `# Generated by GlassReef Blueprint Compiler (${blueprint.metadata.id})`,
    `# yaml-language-server: $schema=https://agentgateway.dev/schema/config`,
    `binds:`,
    `  - port: ${gatewayPort}`,
    `    listeners:`,
    `      - name: glassreef-unified`,
    `        protocol: HTTP`,
    `        routes:`,
    ...routeLines,
    '',
  ].join('\n');

  // Portable Governance Manifest for BYO Gateways (--export-policy)
  const portableProfiles: Record<
    string,
    {
      readonly allowedModels: readonly string[];
      readonly dailyCapUsd: number | null;
      readonly allowedTools: readonly string[];
      readonly approvalRequiredTools: readonly string[];
      readonly deniedTools: readonly string[];
    }
  > = {};

  for (const profile of blueprint.hermesBackend.profiles) {
    const gov = blueprint.governance?.profiles?.[profile.name];
    const allowedTools: string[] = [];
    const approvalRequiredTools: string[] = [];
    const deniedTools: string[] = [];

    for (const connector of connectors) {
      allowedTools.push(
        ...expandTierOrTools(connector, gov?.tools?.allow?.[connector.id] ?? []),
      );
      approvalRequiredTools.push(
        ...expandTierOrTools(connector, gov?.tools?.requireApproval?.[connector.id] ?? []),
      );
      deniedTools.push(
        ...expandTierOrTools(connector, gov?.tools?.deny?.[connector.id] ?? []),
      );
    }

    portableProfiles[profile.name] = {
      allowedModels: gov?.allowedModels ?? (profile.modelDefault ? [profile.modelDefault] : []),
      dailyCapUsd: gov?.dailyCapUsd ?? null,
      allowedTools: Array.from(new Set(allowedTools)),
      approvalRequiredTools: Array.from(new Set(approvalRequiredTools)),
      deniedTools: Array.from(new Set(deniedTools)),
    };
  }

  const portablePolicy: PortableGovernanceManifest = {
    schemaVersion: 'glassreef.governance/v1',
    blueprintId: blueprint.metadata.id,
    gatewayMode: blueprint.governance?.gatewayMode ?? 'recommended',
    budgets: {
      tenantMonthlyUsd: blueprint.governance?.budgets?.tenantMonthlyUsd ?? null,
      onExceed: blueprint.governance?.budgets?.onExceed ?? 'pause_crons_and_notify',
    },
    connectors: connectors.map((c) => ({
      id: c.id,
      provider: c.provider,
      authType: c.authType,
      scopes: c.scopes ?? [],
      targetUrl: resolveMcpTargetUrl(
        c,
        options.mcpHostOverrides,
        connectorTopology,
        multiplexedConnectorsHost,
      ),
    })),
    profiles: portableProfiles,
  };

  const glassreefConnectManifest: GlassReefConnectManifest = {
    blueprintId: blueprint.metadata.id,
    connectors: connectors.map((c) => ({
      id: c.id,
      provider: c.provider,
      displayName: c.displayName,
      authType: c.authType,
      required: c.required ?? false,
      scopes: c.scopes ?? [],
    })),
  };

  // Static zero-secret Hermes profile boilerplate (disables built-in Hermes connectors in governed mode)
  const primaryProfile =
    blueprint.hermesBackend.profiles.find((p) => p.primaryOrchestrator) ??
    blueprint.hermesBackend.profiles[0];
  const disabledToolsets = Array.from(
    new Set(['connectors', ...(primaryProfile?.disabledTools ?? [])]),
  );

  const mcpServerLines = connectors.map((c) =>
    [
      `  glassreef_${c.id}:`,
      `    url: "http://glassreef-gateway:${gatewayPort}/mcp/${c.id}"`,
      `    transport: "streamable-http"`,
      `    headers:`,
      `      Authorization: "Bearer \${GLASSREEF_PROFILE_JWT}"`,
    ].join('\n'),
  );

  const hermesProfileConfigYaml = [
    `# Generated static zero-secret Hermes profile config (${blueprint.metadata.id})`,
    `model:`,
    `  provider: "custom"`,
    `  default: "\${HERMES_MODEL_DEFAULT}"`,
    `  base_url: "http://glassreef-gateway:${gatewayPort}/v1"`,
    `agent:`,
    `  disabled_toolsets:`,
    ...disabledToolsets.map((t) => `    - ${escapeLiteral(t)}`),
    `plugins:`,
    `  enabled:`,
    `    - kanban`,
    `kanban:`,
    `  review_dispatch: true`,
    `  dispatch_in_gateway: true`,
    ...(mcpServerLines.length > 0 ? [`mcp_servers:`, ...mcpServerLines] : []),
    '',
  ].join('\n');

  return {
    agentgatewayYaml,
    portablePolicy,
    glassreefConnectManifest,
    hermesProfileConfigYaml,
  };
}
