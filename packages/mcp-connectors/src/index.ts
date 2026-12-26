export * from './harness.js';
export * from './connectors.js';

import {
  createCalendarMcpServer,
  createEtsyMcpServer,
  createGitHubMcpServer,
  createGmailMcpServer,
  createResendMcpServer,
  createStripeMcpServer,
} from './connectors.js';
import {
  createHttpApprovalVerifier,
  createMultiplexedMcpServer,
  type ApprovalTokenVerifier,
  type CuratedMcpServerInstance,
} from './harness.js';

type BuiltinConnectorOptions = Parameters<typeof createGmailMcpServer>[0];

const BUILTIN_CONNECTOR_FACTORIES: Readonly<
  Record<string, (opts?: BuiltinConnectorOptions) => CuratedMcpServerInstance>
> = {
  gmail: createGmailMcpServer,
  calendar: createCalendarMcpServer,
  etsy: createEtsyMcpServer,
  github: createGitHubMcpServer,
  resend: createResendMcpServer,
  stripe: createStripeMcpServer,
};

const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('/mcp-connectors/src/index.ts') ||
    process.argv[1].endsWith('/dist/index.js') ||
    process.argv[1].endsWith('/mcp-connectors/index.js'));

if (isDirectRun) {
  const rawKind = (process.env['GLASSREEF_MCP_CONNECTOR'] ?? 'all').trim().toLowerCase();
  const port = Number(process.env['PORT'] ?? 3200);
  const host = process.env['HOST'] ?? '0.0.0.0';

  // Human-Approval enforcement: write/destructive tools are refused unless a verifier is wired.
  const glassreefConnectUrl = (process.env['GLASSREEF_CONNECT_URL'] ?? '').trim();
  const internalSecret = (process.env['GLASSREEF_CONNECT_INTERNAL_SECRET'] ?? '').trim();
  let approvalVerifier: ApprovalTokenVerifier | undefined;
  if (glassreefConnectUrl) {
    approvalVerifier = createHttpApprovalVerifier({ glassreefConnectUrl, internalSecret });
  } else {
    console.warn(
      `[glassreef-mcp-connectors:${rawKind}] GLASSREEF_CONNECT_URL is not set: write/destructive tools will be refused (fail closed).`,
    );
  }
  const serverOptions: BuiltinConnectorOptions = approvalVerifier ? { approvalVerifier } : {};

  let srv: CuratedMcpServerInstance;
  let routeHint: string;

  if (rawKind === 'all' || rawKind.includes(',')) {
    const slugs =
      rawKind === 'all'
        ? Object.keys(BUILTIN_CONNECTOR_FACTORIES)
        : rawKind
            .split(',')
            .map((s) => s.trim().replace(/^mcp-/, ''))
            .filter(Boolean);
    const routes: Record<string, CuratedMcpServerInstance> = {};
    for (const slug of slugs) {
      const factory = BUILTIN_CONNECTOR_FACTORIES[slug];
      if (!factory) {
        console.error(`[glassreef-mcp-connectors] Unknown connector "${slug}" in GLASSREEF_MCP_CONNECTOR.`);
        process.exit(1);
      }
      routes[slug] = factory(serverOptions);
    }
    srv = createMultiplexedMcpServer(routes);
    routeHint = Object.keys(routes)
      .map((s) => `/mcp/${s}`)
      .join(', ');
  } else {
    const clean = rawKind.replace(/^mcp-/, '');
    const factory = BUILTIN_CONNECTOR_FACTORIES[clean] ?? createGmailMcpServer;
    srv = factory(serverOptions);
    routeHint = '/mcp';
  }

  srv
    .start(port, host)
    .then(({ port: bound }) => {
      console.log(`[glassreef-mcp-connectors:${rawKind}] listening on ${host}:${bound} (${routeHint})`);
    })
    .catch((err) => {
      console.error(`[glassreef-mcp-connectors:${rawKind}] startup failed:`, err);
      process.exit(1);
    });
}
