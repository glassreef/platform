/**
 * Stateless Streamable HTTP MCP Connector Harness.
 *
 * Receives the user's fresh OAuth access token injected via `Authorization: Bearer <token>`
 * by `agentgateway.dev` (`extAuthz`), enforces per-tenant QPS rate limits, and dispatches
 * curated, risk-tiered tools with zero vault code inside the connector.
 */

import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

export type ConnectorRiskTier = 'read' | 'draft' | 'write' | 'destructive';

export interface CuratedMcpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly riskTier: ConnectorRiskTier;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly execute: (
    args: Readonly<Record<string, unknown>>,
    ctx: { readonly accessToken: string; readonly tenantId: string; readonly sandbox: boolean },
  ) => Promise<unknown>;
}

export interface ApprovalVerificationResult {
  readonly valid: boolean;
  readonly reason?: string;
}

export type ApprovalTokenVerifier = (params: {
  readonly token: string | null;
  readonly tenantId: string;
  readonly tool: string;
}) => Promise<ApprovalVerificationResult>;

export interface CuratedMcpServerOptions {
  readonly name: string;
  readonly version?: string;
  readonly tools: readonly CuratedMcpToolDefinition[];
  readonly maxRequestsPerSecondPerTenant?: number;
  /**
   * Verifies single-use Human-Approval Tokens for `write` and `destructive` tools. When absent,
   * those tools are refused (fail closed) unless `allowUnapprovedWrites` is explicitly set.
   */
  readonly approvalVerifier?: ApprovalTokenVerifier;
  /** Test/offline escape hatch: run write/destructive tools without an approval verifier. */
  readonly allowUnapprovedWrites?: boolean;
}

const MAX_MCP_BODY_BYTES = 1024 * 1024;

class McpBodyError extends Error {
  constructor(
    readonly status: number,
    readonly rpcCode: number,
    message: string,
  ) {
    super(message);
  }
}

async function readMcpMessage(req: IncomingMessage): Promise<{
  id?: string | number | null;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
}> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
    total += buf.length;
    if (total > MAX_MCP_BODY_BYTES) {
      throw new McpBodyError(413, -32600, 'Request body exceeds 1 MiB limit');
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text || '{}');
  } catch {
    throw new McpBodyError(400, -32700, 'Parse error');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new McpBodyError(400, -32600, 'Invalid Request');
  }
  return parsed as {
    id?: string | number | null;
    method?: string;
    params?: { name?: string; arguments?: Record<string, unknown> };
  };
}

/**
 * Builds an {@link ApprovalTokenVerifier} that consumes tokens via glassreef-connect's internal
 * `/internal/v1/approvals/verify` endpoint. Any transport or protocol failure denies the call.
 */
export function createHttpApprovalVerifier(options: {
  readonly glassreefConnectUrl: string;
  readonly internalSecret: string;
  readonly timeoutMs?: number;
}): ApprovalTokenVerifier {
  const base = options.glassreefConnectUrl.replace(/\/+$/, '');
  return async ({ token, tenantId, tool }) => {
    if (!token) return { valid: false, reason: 'missing_token' };
    try {
      const res = await fetch(`${base}/internal/v1/approvals/verify`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-glassreef-internal-secret': options.internalSecret,
          'x-glassreef-tenant-id': tenantId,
        },
        body: JSON.stringify({ token, tenantId, tool }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
      });
      const body = (await res.json().catch(() => null)) as { valid?: unknown; reason?: unknown } | null;
      if (res.ok && body?.valid === true) return { valid: true };
      return {
        valid: false,
        reason: typeof body?.reason === 'string' ? body.reason : `verifier_http_${res.status}`,
      };
    } catch {
      return { valid: false, reason: 'verifier_unreachable' };
    }
  };
}

export interface CuratedMcpServerInstance {
  readonly server: http.Server;
  readonly handleRequest: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  start(port?: number, host?: string): Promise<{ readonly port: number }>;
  stop(): Promise<void>;
}

function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extra?: Record<string, string>,
): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extra,
  });
  res.end(JSON.stringify(body));
}

export function createCuratedMcpServer(options: CuratedMcpServerOptions): CuratedMcpServerInstance {
  const toolMap = new Map(options.tools.map((t) => [t.name, t]));
  const maxRps = options.maxRequestsPerSecondPerTenant ?? 10;
  const tenantBuckets = new Map<string, { tokens: number; lastRefillMs: number }>();

  function allowTenantRequest(tenantId: string): boolean {
    const now = Date.now();
    const bucket = tenantBuckets.get(tenantId) ?? { tokens: maxRps, lastRefillMs: now };
    const elapsedSec = (now - bucket.lastRefillMs) / 1000;
    bucket.tokens = Math.min(maxRps, bucket.tokens + elapsedSec * maxRps);
    bucket.lastRefillMs = now;
    if (bucket.tokens < 1) {
      tenantBuckets.set(tenantId, bucket);
      return false;
    }
    bucket.tokens -= 1;
    tenantBuckets.set(tenantId, bucket);
    return true;
  }

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/healthz') {
      sendJson(res, 200, { ok: true, name: options.name, toolCount: options.tools.length });
      return;
    }

    if (req.method !== 'POST' || url.pathname !== '/mcp') {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }

    let msg: Awaited<ReturnType<typeof readMcpMessage>>;
    try {
      msg = await readMcpMessage(req);
    } catch (err) {
      const e = err instanceof McpBodyError ? err : new McpBodyError(400, -32700, 'Parse error');
      sendJson(res, e.status, { jsonrpc: '2.0', id: null, error: { code: e.rpcCode, message: e.message } });
      return;
    }
    const id = msg.id ?? null;

    if (msg.method === 'initialize') {
      sendJson(
        res,
        200,
        {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2025-03-26',
            capabilities: { tools: {} },
            serverInfo: { name: options.name, version: options.version ?? '0.1.0' },
          },
        },
        { 'mcp-session-id': `${options.name}-session-1` },
      );
      return;
    }

    if (msg.method === 'notifications/initialized') {
      res.writeHead(202);
      res.end();
      return;
    }

    if (msg.method === 'tools/list') {
      sendJson(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          tools: options.tools.map((t) => ({
            name: t.name,
            description: `${t.description} [tier: ${t.riskTier}]`,
            inputSchema: t.inputSchema,
          })),
        },
      });
      return;
    }

    if (msg.method === 'tools/call') {
      const toolName = msg.params?.name ?? '';
      const tool = toolMap.get(toolName);
      if (!tool) {
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        });
        return;
      }

      const accessToken = extractBearerToken(
        typeof req.headers['authorization'] === 'string' ? req.headers['authorization'] : undefined,
      );
      if (!accessToken) {
        const connectorStatus =
          typeof req.headers['x-glassreef-connector-status'] === 'string'
            ? req.headers['x-glassreef-connector-status']
            : '';
        if (connectorStatus === 'reauth_required') {
          const providerLabel =
            (typeof req.headers['x-glassreef-provider'] === 'string' && req.headers['x-glassreef-provider']) ||
            options.name;
          sendJson(res, 200, {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: `Connector "${providerLabel}" is not connected or needs reconnection (glassreef_connector_reauth_required). Please connect it in Go-Live Setup -> Connectors and try again.`,
                },
              ],
            },
          });
          return;
        }
        sendJson(res, 401, {
          jsonrpc: '2.0',
          id,
          error: { code: -32001, message: 'Missing injected OAuth access token' },
        });
        return;
      }

      const tenantId =
        (typeof req.headers['x-glassreef-tenant-id'] === 'string' && req.headers['x-glassreef-tenant-id']) ||
        'tenant_default';

      if (!allowTenantRequest(tenantId)) {
        sendJson(
          res,
          429,
          { jsonrpc: '2.0', id, error: { code: -32029, message: 'Upstream connector QPS limit exceeded' } },
          { 'retry-after': '1' },
        );
        return;
      }

      if (tool.riskTier === 'write' || tool.riskTier === 'destructive') {
        if (!options.approvalVerifier && !options.allowUnapprovedWrites) {
          sendJson(res, 403, {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32003,
              message: 'glassreef_human_approval_required:verifier_not_configured',
            },
          });
          return;
        }
      }

      if (
        options.approvalVerifier &&
        (tool.riskTier === 'write' || tool.riskTier === 'destructive')
      ) {
        const headerToken =
          typeof req.headers['x-glassreef-approval-token'] === 'string'
            ? req.headers['x-glassreef-approval-token'].trim()
            : null;
        const argToken =
          typeof msg.params?.arguments?.['_glassreef_approval_token'] === 'string'
            ? msg.params.arguments['_glassreef_approval_token'].trim()
            : null;
        const verdict = await options.approvalVerifier({
          token: headerToken || argToken,
          tenantId,
          tool: tool.name,
        });
        if (!verdict.valid) {
          sendJson(res, 403, {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32003,
              message: `glassreef_human_approval_required:${verdict.reason ?? 'invalid'}`,
            },
          });
          return;
        }
      }

      try {
        const sandbox = accessToken.startsWith('glassreef_sandbox_');
        const output = await tool.execute(msg.params?.arguments ?? {}, {
          accessToken,
          tenantId,
          sandbox,
        });
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: typeof output === 'string' ? output : JSON.stringify(output) }],
          },
        });
      } catch (err) {
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: err instanceof Error ? err.message : 'Tool execution failed' }],
          },
        });
      }
      return;
    }

    sendJson(res, 200, { jsonrpc: '2.0', id, result: {} });
  };

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    handleRequest(req, res).catch(() => {
      if (!res.headersSent) {
        sendJson(res, 500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } });
      } else {
        res.destroy();
      }
    });
  });

  return {
    server,
    handleRequest,
    async start(port = 0, host = '127.0.0.1') {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve());
      });
      const addr = server.address();
      return { port: typeof addr === 'object' && addr ? addr.port : port };
    },
    async stop() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * Mounts multiple stateless curated MCP connector servers onto a single HTTP server:
 *  - `GET /healthz` -> `{ ok: true, mode: "multiplexed", connectors: [...] }`
 *  - `POST /mcp/<slug>` -> dispatches to `routes[slug]` (also accepts `/mcp/mcp-<slug>`).
 */
export function createMultiplexedMcpServer(
  routes: Readonly<Record<string, CuratedMcpServerInstance>>,
): CuratedMcpServerInstance {
  const normalized = new Map<string, CuratedMcpServerInstance>();
  for (const [slug, instance] of Object.entries(routes)) {
    const clean = slug.trim().toLowerCase().replace(/^mcp-/, '');
    if (clean) {
      normalized.set(clean, instance);
    }
  }

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/healthz') {
      sendJson(res, 200, {
        ok: true,
        mode: 'multiplexed',
        connectors: Array.from(normalized.keys()),
      });
      return;
    }

    const match = /^\/mcp\/([a-z0-9_-]+)\/?$/i.exec(url.pathname);
    if (req.method === 'POST' && match) {
      const slug = match[1]!.toLowerCase().replace(/^mcp-/, '');
      const target = normalized.get(slug);
      if (target) {
        const origUrl = req.url;
        req.url = '/mcp';
        try {
          await target.handleRequest(req, res);
        } finally {
          req.url = origUrl;
        }
        return;
      }
    }

    sendJson(res, 404, { error: 'not_found' });
  };

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    handleRequest(req, res).catch(() => {
      if (!res.headersSent) {
        sendJson(res, 500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } });
      } else {
        res.destroy();
      }
    });
  });

  return {
    server,
    handleRequest,
    async start(port = 0, host = '127.0.0.1') {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve());
      });
      const addr = server.address();
      return { port: typeof addr === 'object' && addr ? addr.port : port };
    },
    async stop() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
