import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import {
  compileGlassReefBlueprint,
  validateGlassReefBlueprint,
  type GlassReefBlueprint,
} from '../packages/glassreef-core/src/index';
import { parseCompileBlueprintArgs } from '../scripts/compile-blueprint';

const SMB_BLUEPRINT: GlassReefBlueprint = {
  apiVersion: 'glassreef.dev/v1',
  kind: 'Blueprint',
  metadata: {
    id: 'smb-shop-ops',
    name: 'Small Business Shop Ops',
    description: 'Gmail, Google Calendar, and Etsy shop assistant.',
    defaultDemoPresetId: 'demo-smb-shop',
  },
  hermesBackend: {
    profiles: [
      { name: 'default', displayName: 'Shop Lead', role: 'Orchestrator', primaryOrchestrator: true },
      { name: 'order-scout', displayName: 'Order Scout', role: 'Read-Only Triage' },
    ],
    boards: [{ slug: 'shop-ops', name: 'Shop Ops', primary: true, columns: ['triage', 'done'] }],
  },
  connectors: [
    {
      id: 'gmail',
      provider: 'google_gmail',
      displayName: 'Business Gmail',
      authType: 'oauth2_pkce',
      required: true,
      scopes: ['gmail.readonly', 'gmail.compose'],
      mcpServer: 'mcp-gmail',
    },
    {
      id: 'calendar',
      provider: 'google_calendar',
      displayName: 'Google Calendar',
      authType: 'oauth2_pkce',
      required: false,
      scopes: ['calendar.readonly', 'calendar.events'],
      mcpServer: 'mcp-calendar',
    },
    {
      id: 'etsy',
      provider: 'etsy',
      displayName: 'Etsy Shop',
      authType: 'oauth2_pkce',
      required: true,
      scopes: ['shops_r', 'transactions_r', 'listings_r'],
      mcpServer: 'mcp-etsy',
    },
  ],
  governance: {
    gatewayMode: 'required',
    budgets: { tenantMonthlyUsd: 75, onExceed: 'pause_crons_and_notify' },
    profiles: {
      default: {
        allowedModels: ['claude-sonnet-5-5', 'gemini-2.5-pro'],
        dailyCapUsd: 10,
        tools: {
          allow: { gmail: ['read', 'draft'], calendar: ['read'], etsy: ['read', 'draft'] },
          requireApproval: { gmail: ['write'], calendar: ['write', 'destructive'], etsy: ['write', 'destructive'] },
        },
      },
      'order-scout': {
        allowedModels: ['gemini-2.5-flash'],
        dailyCapUsd: 2,
        tools: {
          allow: { gmail: ['read'], etsy: ['read'] },
          deny: { '*': ['write', 'destructive'] },
        },
      },
    },
  },
  uiComposition: {
    entrySurface: 'kanban-command-center',
    inlineApprovalBar: true,
  },
};

describe('GlassReefBlueprint connectors & governance validation + compilation', () => {
  it('validates a well-formed small-business blueprint with zero errors', () => {
    const res = validateGlassReefBlueprint(SMB_BLUEPRINT);
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it('catches unknown governance profile and unknown connector references', () => {
    const bad: GlassReefBlueprint = {
      ...SMB_BLUEPRINT,
      governance: {
        budgets: { tenantMonthlyUsd: -5 },
        profiles: {
          ghost: {
            dailyCapUsd: 0,
            tools: { allow: { unknown_saas: ['read'] } },
          },
        },
      },
    };
    const res = validateGlassReefBlueprint(bad);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('ghost'))).toBe(true);
    expect(res.errors.some((e) => e.includes('unknown_saas'))).toBe(true);
    expect(res.errors.some((e) => e.includes('tenantMonthlyUsd'))).toBe(true);
  });

  it('compiles agentgateway.yaml, portable BYO policy, glassreef-connect manifest, and static Hermes config', () => {
    const out = compileGlassReefBlueprint(SMB_BLUEPRINT, {
      glassreefConnectHost: 'glassreef-connect:3100',
    });

    expect(out.agentgatewayYaml).toContain('pathPrefix: /mcp/gmail');
    expect(out.agentgatewayYaml).toContain('pathPrefix: /mcp/calendar');
    expect(out.agentgatewayYaml).toContain('pathPrefix: /mcp/etsy');
    expect(out.agentgatewayYaml).toContain('/internal/v1/ext-authz/google_gmail');
    expect(out.agentgatewayYaml).toContain('/internal/v1/ext-authz/google_calendar');
    expect(out.agentgatewayYaml).toContain('/internal/v1/ext-authz/etsy');
    expect(out.agentgatewayYaml).toContain('includeResponseHeaders:');
    expect(out.agentgatewayYaml).toContain('gmail_search_threads');
    // Tools listed under requireApproval must reach the MCP server so it can enforce
    // Human-Approval Tokens, while profiles that deny or omit them remain blocked.
    expect(out.agentgatewayYaml).toContain('etsy_issue_refund');
    expect(out.agentgatewayYaml).not.toMatch(/profile:order-scout[^\n]*etsy_issue_refund/);
    expect(out.agentgatewayYaml).toContain('exact: /v1/models');
    expect(out.agentgatewayYaml).toContain('backendAuth:');
    expect(out.agentgatewayYaml).toContain('file: "/work/gateway/keys/anthropic.key"');
    expect(out.agentgatewayYaml).toContain('anthropic: {}');

    expect(out.portablePolicy.schemaVersion).toBe('glassreef.governance/v1');
    expect(out.portablePolicy.profiles['order-scout']?.allowedTools).toEqual([
      'gmail_search_threads',
      'gmail_get_thread',
      'etsy_list_open_orders',
      'etsy_get_listing',
      'etsy_list_messages',
    ]);
    expect(out.portablePolicy.profiles['default']?.approvalRequiredTools).toContain('etsy_issue_refund');

    expect(out.glassreefConnectManifest.connectors.map((c) => c.provider)).toEqual([
      'google_gmail',
      'google_calendar',
      'etsy',
    ]);
    expect(out.hermesProfileConfigYaml).toContain('base_url: "http://glassreef-gateway:3000/v1"');
    expect(out.hermesProfileConfigYaml).toContain('http://glassreef-gateway:3000/mcp/etsy');
  });

  it('skips extAuthz for authType=none or skipExtAuthzConnectors, supports per-connector topology + host overrides, and emits multi-provider LLM routes', () => {
    const customBlueprint: GlassReefBlueprint = {
      ...SMB_BLUEPRINT,
      hermesBackend: {
        ...SMB_BLUEPRINT.hermesBackend,
        profiles: [
          {
            name: 'default',
            displayName: 'Shop Lead',
            role: 'Orchestrator',
            primaryOrchestrator: true,
            modelProvider: 'anthropic',
          },
          {
            name: 'order-scout',
            displayName: 'Order Scout',
            role: 'Read-Only Triage',
            modelProvider: 'google',
          },
        ],
      },
      connectors: [
        {
          id: 'inventory',
          provider: 'internal_inventory',
          displayName: 'Inventory Collector',
          authType: 'none',
          mcpServer: 'mcp-inventory',
        },
        {
          id: 'evidence',
          provider: 'postgres',
          displayName: 'Evidence Store',
          authType: 'api_key',
          mcpServer: 'mcp-evidence',
        },
      ],
      governance: {
        gatewayMode: 'required',
        profiles: {
          default: {
            tools: {
              allow: {
                inventory: ['inventory_list'],
                evidence: ['evidence_read'],
              },
              requireApproval: {
                evidence: ['evidence_write'],
              },
            },
          },
        },
      },
    };

    const out = compileGlassReefBlueprint(customBlueprint, {
      connectorTopology: 'per-connector',
      mcpHostOverrides: {
        inventory: 'http://inventory-svc:4100/mcp',
      },
      skipExtAuthzConnectors: ['evidence'],
      llmProvider: 'anthropic',
      llmProviders: ['openai'],
      llmKeyDir: '/etc/glassreef/keys',
    });

    // Both connectors skip extAuthz (inventory via authType=none, evidence via skipExtAuthzConnectors)
    expect(out.agentgatewayYaml).not.toContain('extAuthz:');
    // Both still enforce jwtAuth and mcpAuthorization CEL rules
    expect(out.agentgatewayYaml).toContain('host: "http://inventory-svc:4100/mcp"');
    expect(out.agentgatewayYaml).toContain('host: "http://mcp-evidence:3200/mcp"');
    expect(out.agentgatewayYaml).toContain('evidence_write');

    // Multi-provider routes: anthropic (primary), gemini (from profile.modelProvider: 'google'), openai (from llmProviders)
    expect(out.agentgatewayYaml).toContain('pathPrefix: /v1/anthropic');
    expect(out.agentgatewayYaml).toContain('pathPrefix: /v1/gemini');
    expect(out.agentgatewayYaml).toContain('pathPrefix: /v1/openai');
    expect(out.agentgatewayYaml).toContain('file: "/etc/glassreef/keys/gemini.key"');
    expect(out.agentgatewayYaml).toContain('file: "/etc/glassreef/keys/openai.key"');
    expect(out.agentgatewayYaml).toContain('openAI: {}');
    expect(out.agentgatewayYaml).toContain('gemini: {}');

    // Generated YAML must remain syntactically valid
    const parsed = parseYaml(out.agentgatewayYaml) as { binds?: unknown[] };
    expect(Array.isArray(parsed.binds)).toBe(true);
  });

  it('parses compile:blueprint CLI flags for custom connectors and multi-provider routing', () => {
    const parsed = parseCompileBlueprintArgs([
      '--input',
      './glassreef-blueprint.yaml',
      '--out',
      './out',
      '--topology',
      'per-connector',
      '--mcp-host',
      'inventory=http://inventory:4100/mcp',
      '--mcp-host',
      'mcp-evidence=http://evidence:4200/mcp',
      '--skip-ext-authz',
      'inventory,evidence',
      '--llm-provider',
      'anthropic',
      '--llm-providers',
      'google,openai',
      '--llm-key-dir',
      '/run/keys',
      '--gateway-port',
      '3050',
    ]);

    expect(parsed.inputPath).toBe('./glassreef-blueprint.yaml');
    expect(parsed.outDir).toBe('./out');
    expect(parsed.compileOptions.connectorTopology).toBe('per-connector');
    expect(parsed.compileOptions.mcpHostOverrides).toEqual({
      inventory: 'http://inventory:4100/mcp',
      'mcp-evidence': 'http://evidence:4200/mcp',
    });
    expect(parsed.compileOptions.skipExtAuthzConnectors).toEqual(['inventory', 'evidence']);
    expect(parsed.compileOptions.llmProvider).toBe('anthropic');
    expect(parsed.compileOptions.llmProviders).toEqual(['gemini', 'openai']);
    expect(parsed.compileOptions.llmKeyDir).toBe('/run/keys');
    expect(parsed.compileOptions.gatewayPort).toBe(3050);
  });
});
