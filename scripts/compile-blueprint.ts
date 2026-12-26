/**
 * CLI: `npm run compile:blueprint -- <blueprint.yaml|--example smb> [--out ./gateway]`
 *      `[--connect-host glassreef-connect:3100] [--internal-secret-env GLASSREEF_CONNECT_INTERNAL_SECRET]`
 *      `[--topology multiplexed|per-connector] [--multiplexed-host glassreef-mcp-connectors:3200]`
 *      `[--mcp-host <connectorIdOrServer=url>]... [--skip-ext-authz <connectorId[,id2]>]...`
 *      `[--llm-provider anthropic|gemini|openai|custom] [--llm-providers anthropic,gemini,openai]`
 *      `[--llm-key-dir /work/gateway/keys] [--llm-key-file <path>] [--llm-host-override <host>]`
 *      `[--llm-upstream-host <host:port>] [--gateway-port 3000] [--jwt-issuer <url>]`
 *
 * Validates an `glassreef.dev/v1` Blueprint and emits:
 *  - `agentgateway.yaml`
 *  - `portable-policy.json` (for Mode 2 BYO gateways)
 *  - `glassreef-connect-manifest.json`
 *  - `hermes-profile.yaml` (static zero-secret Hermes profile config)
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';
import {
  compileGlassReefBlueprint,
  validateGlassReefBlueprint,
  type GlassReefBlueprint,
  type BlueprintCompileOptions,
  type CompiledConnectorTopology,
  type CompiledLlmProvider,
} from '../packages/glassreef-core/src/index';

const SMB_EXAMPLE_BLUEPRINT: GlassReefBlueprint = {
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
    boards: [{ slug: 'shop-ops', name: 'Shop Ops', primary: true, columns: ['triage', 'ready', 'done'] }],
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
          allow: { gmail: ['read'], calendar: ['read'], etsy: ['read'] },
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

const VALID_LLM_PROVIDERS = new Set<string>(['anthropic', 'gemini', 'openai', 'custom']);

function parseLlmProviderFlag(value: string, flagName: string): CompiledLlmProvider {
  const normalized = value.trim().toLowerCase() === 'google' ? 'gemini' : value.trim().toLowerCase();
  if (!VALID_LLM_PROVIDERS.has(normalized)) {
    throw new Error(`${flagName} must be one of: anthropic, gemini, openai, custom (got "${value}").`);
  }
  return normalized as CompiledLlmProvider;
}

export interface ParsedCompileBlueprintArgs {
  readonly inputPath: string | null;
  readonly useExample: boolean;
  readonly outDir: string;
  readonly internalSecretEnv: string | null;
  readonly compileOptions: BlueprintCompileOptions;
}

export function parseCompileBlueprintArgs(argv: readonly string[]): ParsedCompileBlueprintArgs {
  let inputPath: string | null = null;
  let useExample = false;
  let outDir = './gateway-out';
  let glassreefConnectHost = 'glassreef-connect:3100';
  let internalSecretEnv: string | null = null;
  let connectorTopology: CompiledConnectorTopology | undefined;
  let multiplexedConnectorsHost: string | undefined;
  const mcpHostOverrides: Record<string, string> = {};
  const skipExtAuthzConnectors: string[] = [];
  let llmProvider: CompiledLlmProvider | undefined;
  const llmProviders: CompiledLlmProvider[] = [];
  let llmKeyDir: string | undefined;
  let llmKeyFilePath: string | undefined;
  let llmHostOverride: string | undefined;
  let llmUpstreamHost: string | undefined;
  let gatewayPort: number | undefined;
  let jwtIssuer: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = argv[i + 1];
    if (arg === '--example') {
      useExample = true;
      if (next && !next.startsWith('-')) i += 1;
    } else if (arg === '--input' && next) {
      inputPath = next;
      i += 1;
    } else if (arg === '--out' && next) {
      outDir = next;
      i += 1;
    } else if (arg === '--internal-secret-env' && next) {
      internalSecretEnv = next;
      i += 1;
    } else if (arg === '--connect-host' && next) {
      glassreefConnectHost = next;
      i += 1;
    } else if (arg === '--topology' && next) {
      if (next !== 'multiplexed' && next !== 'per-connector') {
        throw new Error(`--topology must be "multiplexed" or "per-connector" (got "${next}").`);
      }
      connectorTopology = next;
      i += 1;
    } else if (arg === '--multiplexed-host' && next) {
      multiplexedConnectorsHost = next;
      i += 1;
    } else if (arg === '--mcp-host' && next) {
      const eqIdx = next.indexOf('=');
      if (eqIdx <= 0 || eqIdx === next.length - 1) {
        throw new Error(`--mcp-host expects <connectorIdOrServer>=<url> (got "${next}").`);
      }
      mcpHostOverrides[next.slice(0, eqIdx).trim()] = next.slice(eqIdx + 1).trim();
      i += 1;
    } else if (arg === '--skip-ext-authz' && next) {
      for (const id of next.split(',').map((s) => s.trim()).filter(Boolean)) {
        skipExtAuthzConnectors.push(id);
      }
      i += 1;
    } else if (arg === '--llm-provider' && next) {
      llmProvider = parseLlmProviderFlag(next, '--llm-provider');
      i += 1;
    } else if (arg === '--llm-providers' && next) {
      for (const item of next.split(',').map((s) => s.trim()).filter(Boolean)) {
        llmProviders.push(parseLlmProviderFlag(item, '--llm-providers'));
      }
      i += 1;
    } else if (arg === '--llm-key-dir' && next) {
      llmKeyDir = next;
      i += 1;
    } else if (arg === '--llm-key-file' && next) {
      llmKeyFilePath = next;
      i += 1;
    } else if (arg === '--llm-host-override' && next) {
      llmHostOverride = next;
      i += 1;
    } else if (arg === '--llm-upstream-host' && next) {
      llmUpstreamHost = next;
      i += 1;
    } else if (arg === '--gateway-port' && next) {
      const parsedPort = Number(next);
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        throw new Error(`--gateway-port must be an integer 1..65535 (got "${next}").`);
      }
      gatewayPort = parsedPort;
      i += 1;
    } else if (arg === '--jwt-issuer' && next) {
      jwtIssuer = next;
      i += 1;
    } else if (!arg.startsWith('-') && !inputPath) {
      inputPath = arg;
    }
  }

  const compileOptions: BlueprintCompileOptions = {
    glassreefConnectHost,
    ...(connectorTopology ? { connectorTopology } : {}),
    ...(multiplexedConnectorsHost ? { multiplexedConnectorsHost } : {}),
    ...(Object.keys(mcpHostOverrides).length > 0 ? { mcpHostOverrides } : {}),
    ...(skipExtAuthzConnectors.length > 0 ? { skipExtAuthzConnectors } : {}),
    ...(llmProvider ? { llmProvider } : {}),
    ...(llmProviders.length > 0 ? { llmProviders } : {}),
    ...(llmKeyDir ? { llmKeyDir } : {}),
    ...(llmKeyFilePath ? { llmKeyFilePath } : {}),
    ...(llmHostOverride ? { llmHostOverride } : {}),
    ...(llmUpstreamHost ? { llmUpstreamHost } : {}),
    ...(gatewayPort !== undefined ? { gatewayPort } : {}),
    ...(jwtIssuer ? { jwtIssuer } : {}),
  };

  return { inputPath, useExample, outDir, internalSecretEnv, compileOptions };
}

function loadBlueprintFile(filePath: string): GlassReefBlueprint {
  const raw = fs.readFileSync(path.resolve(filePath), 'utf8');
  if (filePath.endsWith('.json')) {
    return JSON.parse(raw) as GlassReefBlueprint;
  }
  return parseYaml(raw) as GlassReefBlueprint;
}

function runCli(): void {
  const args = parseCompileBlueprintArgs(process.argv.slice(2));
  const blueprint: GlassReefBlueprint =
    args.useExample || !args.inputPath
      ? SMB_EXAMPLE_BLUEPRINT
      : loadBlueprintFile(args.inputPath);

  const validation = validateGlassReefBlueprint(blueprint);
  if (!validation.valid) {
    console.error('[compile:blueprint] Blueprint validation failed:');
    for (const err of validation.errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  for (const warn of validation.warnings) {
    console.warn(`[compile:blueprint] WARN: ${warn}`);
  }

  const internalSecret = args.internalSecretEnv ? (process.env[args.internalSecretEnv] ?? '').trim() : '';
  if (args.internalSecretEnv && !internalSecret) {
    console.error(`[compile:blueprint] --internal-secret-env ${args.internalSecretEnv} is set but the variable is empty.`);
    process.exit(1);
  }
  if (!internalSecret) {
    console.warn(
      '[compile:blueprint] WARN: no --internal-secret-env; extAuthz calls carry no x-glassreef-internal-secret (sandbox-only).',
    );
  }
  const compiled = compileGlassReefBlueprint(blueprint, {
    ...args.compileOptions,
    ...(internalSecret ? { internalSecret } : {}),
  });
  const resolvedOut = path.resolve(args.outDir);
  fs.mkdirSync(resolvedOut, { recursive: true });
  fs.writeFileSync(path.join(resolvedOut, 'agentgateway.yaml'), compiled.agentgatewayYaml, 'utf8');
  fs.writeFileSync(
    path.join(resolvedOut, 'portable-policy.json'),
    `${JSON.stringify(compiled.portablePolicy, null, 2)}\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(resolvedOut, 'glassreef-connect-manifest.json'),
    `${JSON.stringify(compiled.glassreefConnectManifest, null, 2)}\n`,
    'utf8',
  );
  fs.writeFileSync(path.join(resolvedOut, 'hermes-profile.yaml'), compiled.hermesProfileConfigYaml, 'utf8');

  console.log(`[compile:blueprint] Wrote 4 artifacts for "${blueprint.metadata.id}" -> ${resolvedOut}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli();
}
