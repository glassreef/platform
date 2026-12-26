/**
 * Proprietary `glassreef-connect` HTTP Server.
 *
 * Serves:
 *  - Public Setup Wizard API (`/api/connectors/*`)
 *  - 3-legged OAuth callbacks & Offline Sandbox consent (`/oauth/callback/*`, `/sandbox/authorize`)
 *  - Inbound SaaS webhooks (`/webhooks/*`)
 *  - Internal control-plane endpoints (`/.well-known/jwks.json`, `/internal/v1/ext-authz/*`,
 *    `/internal/v1/profile-jwt`)
 */

import crypto from 'node:crypto';
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApprovalTokenService } from './approval-tokens.js';
import { EdgeAssertionVerifier, type EdgeCaller } from './edge-assertions.js';
import {
  createLocalMasterKeyWrapper,
  encryptEnvelopeString,
  type KeyWrappingProvider,
} from './crypto.js';
import { writeGatewaySecretKeyAtomic } from './gateway-sync.js';
import { createJwksAuthority, type JwksAuthority } from './jwks.js';
import { BudgetMeteringService, type TenantBudgetStatus } from './metering.js';
import {
  BUILTIN_API_KEY_CONNECTORS,
  BUILTIN_OAUTH_PROVIDERS,
  OAuthBroker,
} from './oauth.js';
import { SqliteConnectionStore, type ConnectionStore } from './store.js';
import { processInboundWebhook } from './webhooks.js';

export interface GlassReefConnectServerConfig {
  readonly port?: number;
  readonly host?: string;
  readonly dbPath?: string;
  /**
   * Directory for the RS256 signing key, so issued JWTs survive a restart. Env: `GLASSREEF_CONNECT_KEY_DIR`.
   * When unset, a new in-memory key is generated on every start.
   */
  readonly keyDir?: string;
  readonly gatewayKeysDir?: string;
  readonly masterKey?: string;
  readonly internalSecret?: string;
  readonly publicBaseUrl?: string;
  readonly allowedReturnOrigins?: readonly string[];
  readonly sandboxMode?: boolean;
  readonly defaultTenantId?: string;
  /**
   * Bearer API tokens for the public `/api/connectors/*` surface, mapped to the tenant they
   * authenticate (`token -> tenantId`). Env: `GLASSREEF_CONNECT_API_TOKENS="tenantA:tokA,tenantB:tokB"`.
   * Required outside sandbox mode; the tenant is always derived server-side from the token.
   */
  readonly apiTokens?: Readonly<Record<string, string>>;
  /**
   * Edge mode: URL of the authenticating edge's JWKS (`<relay>/edge/v1/jwks.json`).
   * Env: `GLASSREEF_CONNECT_EDGE_JWKS_URL`. When set, the public API accepts only signed Edge Assertions
   * and takes the tenant, user and role from them; static `apiTokens` must not be configured.
   */
  readonly edgeJwksUrl?: string;
  /** Test seam for the edge JWKS fetch. */
  readonly edgeFetchImpl?: typeof fetch;
  /**
   * The single operator tenant whose LLM keys may be written to the shared agentgateway
   * `<gatewayKeysDir>/<provider>.key` files. Env: `GLASSREEF_CONNECT_GATEWAY_TENANT`.
   */
  readonly gatewayTenantId?: string;
  readonly webhookSecrets?: Readonly<Record<string, string>>;
  readonly refreshIntervalMs?: number;
  readonly onGatewayConfigChange?: () => void;
  readonly onBudgetExceeded?: (status: TenantBudgetStatus) => void;
}

export interface GlassReefConnectInstance {
  readonly server: http.Server;
  readonly store: ConnectionStore;
  readonly jwks: JwksAuthority;
  readonly oauth: OAuthBroker;
  readonly approvals: ApprovalTokenService;
  readonly metering: BudgetMeteringService;
  readonly keyWrapper: KeyWrappingProvider;
  start(): Promise<{ readonly port: number; readonly baseUrl: string }>;
  stop(): Promise<void>;
}

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_PROFILE_JWT_TTL_SECONDS = 24 * 60 * 60;

/** Well-known development master keys that must never protect live tokens. */
const KNOWN_DEV_MASTER_KEYS = new Set<string>([
  'glassreef-dev-ephemeral-master-key-change-in-prod',
  'glassreef-local-dev-master-key',
]);

export class GlassReefConnectConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GlassReefConnectConfigError';
  }
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
    this.name = 'HttpError';
  }
}

/** Parses `GLASSREEF_CONNECT_API_TOKENS="tenantA:tokenA,tenantB:tokenB"` into `token -> tenantId`. */
export function parseApiTokensEnv(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of (raw ?? '').split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(':');
    if (idx <= 0 || idx === trimmed.length - 1) {
      throw new GlassReefConnectConfigError(
        'GLASSREEF_CONNECT_API_TOKENS entries must be formatted as "tenantId:token".',
      );
    }
    const tenantId = trimmed.slice(0, idx).trim();
    const token = trimmed.slice(idx + 1).trim();
    if (token.length < 24) {
      throw new GlassReefConnectConfigError('GLASSREEF_CONNECT_API_TOKENS tokens must be at least 24 characters.');
    }
    out[token] = tenantId;
  }
  return out;
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

async function readJson<T>(req: IncomingMessage): Promise<T> {
  const raw = await readBody(req);
  const text = raw.toString('utf8');
  if (!text.trim()) return {} as T;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError(400, 'invalid_json');
    }
    return parsed as T;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'invalid_json');
  }
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new HttpError(413, 'request_body_too_large');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createGlassReefConnectServer(config: GlassReefConnectServerConfig = {}): GlassReefConnectInstance {
  const port = config.port ?? Number(process.env['GLASSREEF_CONNECT_PORT'] ?? 3100);
  const host = config.host ?? process.env['GLASSREEF_CONNECT_HOST'] ?? '0.0.0.0';
  const dbPath = config.dbPath ?? process.env['GLASSREEF_CONNECT_DB_PATH'] ?? ':memory:';
  const keyDir = (config.keyDir ?? process.env['GLASSREEF_CONNECT_KEY_DIR'] ?? '').trim() || undefined;
  const gatewayKeysDir = config.gatewayKeysDir ?? process.env['GLASSREEF_CONNECT_GATEWAY_KEYS_DIR'] ?? '';
  const sandboxMode =
    config.sandboxMode ?? process.env['GLASSREEF_CONNECT_SANDBOX'] === '1';
  const configuredMasterKey = (config.masterKey ?? process.env['GLASSREEF_CONNECT_MASTER_KEY'] ?? '').trim();
  const internalSecret = (
    config.internalSecret ?? process.env['GLASSREEF_CONNECT_INTERNAL_SECRET'] ?? ''
  ).trim();
  const defaultTenantId = config.defaultTenantId ?? 'tenant_default';
  const explicitGatewayTenantId = (
    config.gatewayTenantId ?? process.env['GLASSREEF_CONNECT_GATEWAY_TENANT'] ?? ''
  ).trim();
  const gatewayTenantId = explicitGatewayTenantId || defaultTenantId;
  const edgeJwksUrl = (config.edgeJwksUrl ?? process.env['GLASSREEF_CONNECT_EDGE_JWKS_URL'] ?? '').trim();
  const apiTokens = new Map<string, string>(
    Object.entries(config.apiTokens ?? parseApiTokensEnv(process.env['GLASSREEF_CONNECT_API_TOKENS'])),
  );

  // Fail closed outside sandbox mode: never protect live tokens with a known/absent key, and never
  // expose internal or public control-plane routes without credentials.
  if (!sandboxMode) {
    if (!configuredMasterKey) {
      throw new GlassReefConnectConfigError('GLASSREEF_CONNECT_MASTER_KEY is required when sandbox mode is off.');
    }
    if (KNOWN_DEV_MASTER_KEYS.has(configuredMasterKey) || configuredMasterKey.length < 32) {
      throw new GlassReefConnectConfigError(
        'GLASSREEF_CONNECT_MASTER_KEY must be a unique secret of at least 32 characters (64-hex recommended).',
      );
    }
    if (!internalSecret) {
      throw new GlassReefConnectConfigError(
        'GLASSREEF_CONNECT_INTERNAL_SECRET is required when sandbox mode is off.',
      );
    }
    if (apiTokens.size === 0 && !edgeJwksUrl) {
      throw new GlassReefConnectConfigError(
        'GLASSREEF_CONNECT_API_TOKENS or GLASSREEF_CONNECT_EDGE_JWKS_URL is required when sandbox mode is off.',
      );
    }
  }
  // One source of tenant identity at a time: a leftover static token must not stay valid next to
  // the edge, where it would bypass per-user sign-in and role checks.
  if (edgeJwksUrl && apiTokens.size > 0) {
    throw new GlassReefConnectConfigError(
      'GLASSREEF_CONNECT_EDGE_JWKS_URL and GLASSREEF_CONNECT_API_TOKENS cannot both be set. Remove the static tokens to use the edge.',
    );
  }
  let edgeVerifier: EdgeAssertionVerifier | null = null;
  if (edgeJwksUrl) {
    try {
      edgeVerifier = new EdgeAssertionVerifier({
        jwksUrl: edgeJwksUrl,
        ...(config.edgeFetchImpl ? { fetchImpl: config.edgeFetchImpl } : {}),
      });
    } catch {
      throw new GlassReefConnectConfigError('GLASSREEF_CONNECT_EDGE_JWKS_URL must be an http(s) URL.');
    }
  }
  // Sandbox without an explicit key uses a random per-process key (never a published constant).
  const masterKey = configuredMasterKey || crypto.randomBytes(32).toString('hex');

  function isInternalAuthorized(req: IncomingMessage): boolean {
    if (!internalSecret) return sandboxMode;
    const provided =
      typeof req.headers['x-glassreef-internal-secret'] === 'string'
        ? req.headers['x-glassreef-internal-secret']
        : '';
    return timingSafeStringEqual(provided, internalSecret);
  }

  /**
   * Resolves the tenant for public `/api/connectors/*` calls. With API tokens configured the tenant
   * comes exclusively from the bearer token; a conflicting `x-glassreef-tenant-id` header is rejected.
   * Header-selected tenants are only honoured in sandbox mode with no tokens configured.
   */
  /**
   * Edge mode: the tenant, user and role come from a signed, single-use Edge Assertion. In a
   * one-stack-per-workspace deployment (`GLASSREEF_CONNECT_GATEWAY_TENANT` set) the assertion must name
   * exactly that tenant, so an edge serving many workspaces cannot be steered into this one's vault.
   */
  async function resolveEdgeCaller(verifier: EdgeAssertionVerifier, req: IncomingMessage): Promise<EdgeCaller> {
    const authHeader = typeof req.headers['authorization'] === 'string' ? req.headers['authorization'] : '';
    const presented = /^Bearer\s+(\S+)$/i.exec(authHeader.trim())?.[1];
    const result = await verifier.verify(presented);
    if (!result.ok) {
      // The specific reason stays server-side; a caller only learns that it was not accepted.
      if (result.reason === 'keys_unavailable') throw new HttpError(503, 'edge_keys_unavailable');
      throw new HttpError(401, 'unauthorized');
    }
    const headerTenant =
      typeof req.headers['x-glassreef-tenant-id'] === 'string' ? req.headers['x-glassreef-tenant-id'].trim() : '';
    if (headerTenant && headerTenant !== result.caller.tenantId) throw new HttpError(403, 'tenant_mismatch');
    if (explicitGatewayTenantId && result.caller.tenantId !== explicitGatewayTenantId) {
      throw new HttpError(403, 'tenant_mismatch');
    }
    return result.caller;
  }

  function resolvePublicTenant(req: IncomingMessage): string {
    const headerTenant =
      typeof req.headers['x-glassreef-tenant-id'] === 'string' ? req.headers['x-glassreef-tenant-id'].trim() : '';
    if (apiTokens.size === 0) {
      if (!sandboxMode) throw new HttpError(401, 'unauthorized');
      return headerTenant || defaultTenantId;
    }
    const authHeader = typeof req.headers['authorization'] === 'string' ? req.headers['authorization'] : '';
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    const presented = match?.[1] ?? '';
    let tenant: string | null = null;
    for (const [token, tid] of apiTokens) {
      if (timingSafeStringEqual(presented, token)) tenant = tid;
    }
    if (!tenant) throw new HttpError(401, 'unauthorized');
    if (headerTenant && headerTenant !== tenant) throw new HttpError(403, 'tenant_mismatch');
    return tenant;
  }

  /** Tenant for internal routes: supplied by trusted callers (gateway / harness) behind the internal secret. */
  function resolveInternalTenant(req: IncomingMessage): string {
    return (
      (typeof req.headers['x-glassreef-tenant-id'] === 'string' && req.headers['x-glassreef-tenant-id'].trim()) ||
      defaultTenantId
    );
  }

  const store = new SqliteConnectionStore(dbPath);
  const keyWrapper = createLocalMasterKeyWrapper(masterKey);
  const jwks = createJwksAuthority({ keyDir });
  const approvals = new ApprovalTokenService(jwks);
  const metering = new BudgetMeteringService({
    onBudgetExceeded: config.onBudgetExceeded,
    persistence: store,
  });
  let resolvedPublicBaseUrl =
    config.publicBaseUrl ??
    process.env['GLASSREEF_CONNECT_PUBLIC_URL'] ??
    `http://127.0.0.1:${port}`;

  let oauth = new OAuthBroker({
    store,
    keyWrapper,
    publicBaseUrl: resolvedPublicBaseUrl,
    allowedReturnOrigins: config.allowedReturnOrigins,
    sandboxMode,
  });
  let refreshTimer: ReturnType<typeof setInterval> | null = null;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const method = (req.method ?? 'GET').toUpperCase();
      const isPublicApi = url.pathname === '/api/connectors' || url.pathname.startsWith('/api/connectors/');
      const isInternalApi = url.pathname.startsWith('/internal/');
      if (isInternalApi && !isInternalAuthorized(req)) {
        sendJson(res, 403, { error: 'forbidden_internal_endpoint' });
        return;
      }
      const edgeCaller = isPublicApi && edgeVerifier ? await resolveEdgeCaller(edgeVerifier, req) : null;
      const tenantId = edgeCaller
        ? edgeCaller.tenantId
        : isPublicApi
          ? resolvePublicTenant(req)
          : isInternalApi
            ? resolveInternalTenant(req)
            : defaultTenantId;
      const isEdgeApprovalMint =
        edgeCaller !== null && method === 'POST' && url.pathname === '/api/connectors/approvals/mint';
      // Defence in depth: the edge already enforces roles, and glassreef-connect enforces them again
      // from the signed claim. Members may read and approve; only owners change connectors.
      if (edgeCaller && edgeCaller.role !== 'owner' && method !== 'GET' && !isEdgeApprovalMint) {
        sendJson(res, 403, { error: 'glassreef_role_required', role: 'owner' });
        return;
      }

      if (method === 'GET' && url.pathname === '/healthz') {
        sendJson(res, 200, { ok: true, status: 'healthy' });
        return;
      }

      if (method === 'GET' && url.pathname === '/.well-known/jwks.json') {
        sendJson(res, 200, jwks.getJwks());
        return;
      }

      // Mint Profile JWT for Hermes profiles (internal endpoint)
      if (method === 'POST' && url.pathname === '/internal/v1/profile-jwt') {
        if (!isInternalAuthorized(req)) {
          sendJson(res, 403, { error: 'forbidden_internal_endpoint' });
          return;
        }
        const body = await readJson<{
          profile?: string;
          tenantId?: string;
          blueprintId?: string;
          ttlSeconds?: number;
        }>(req);
        const profileName = (body.profile ?? 'default').trim();
        const requestedTtl = typeof body.ttlSeconds === 'number' ? body.ttlSeconds : 3600;
        const ttlSeconds = Math.max(60, Math.min(MAX_PROFILE_JWT_TTL_SECONDS, Math.floor(requestedTtl)));
        const token = jwks.mintProfileJwt(
          {
            sub: `profile:${profileName}`,
            tid: body.tenantId ?? tenantId,
            ...(body.blueprintId ? { bp: body.blueprintId } : {}),
          },
          ttlSeconds,
        );
        sendJson(res, 200, { token, issuer: jwks.issuer });
        return;
      }

      // HTTP extAuthz endpoint called by agentgateway.dev to swap Profile JWT -> User OAuth token
      if (url.pathname.startsWith('/internal/v1/ext-authz/')) {
        if (!isInternalAuthorized(req)) {
          sendJson(res, 403, { error: 'forbidden_internal_endpoint' });
          return;
        }
        const budget = metering.getStatus(tenantId);
        if (budget.budgetExceeded) {
          sendJson(res, 429, {
            error: 'glassreef_budget_exceeded',
            spentUsd: budget.spentUsd,
            monthlyCapUsd: budget.monthlyCapUsd,
          });
          return;
        }
        const provider = decodeURIComponent(
          url.pathname.slice('/internal/v1/ext-authz/'.length),
        );
        const allowDiscovery = url.searchParams.get('discovery') === '1';
        try {
          const resolved = await oauth.resolveFreshToken(tenantId, provider);
          if (!resolved) {
            if (allowDiscovery) {
              // Curated MCP servers allow initialize/tools/list before OAuth connect so Hermes
              // never parks the server on boot; strip the Profile JWT and enforce OAuth on tools/call.
              res.writeHead(200, {
                authorization: '',
                'x-glassreef-connector-status': 'reauth_required',
                'x-glassreef-provider': provider,
              });
              res.end();
              return;
            }
            res.writeHead(401, {
              'content-type': 'application/json',
              'x-glassreef-error': 'glassreef_connector_reauth_required',
            });
            res.end(
              JSON.stringify({
                error: 'glassreef_connector_reauth_required',
                provider,
              }),
            );
            return;
          }
          res.writeHead(200, {
            authorization: `Bearer ${resolved.accessToken}`,
            'x-glassreef-connector-status': 'connected',
            'x-glassreef-provider': provider,
            'x-glassreef-connection-id': resolved.connectionId,
          });
          res.end();
        } catch {
          if (allowDiscovery) {
            res.writeHead(200, {
              authorization: '',
              'x-glassreef-connector-status': 'reauth_required',
              'x-glassreef-provider': provider,
            });
            res.end();
            return;
          }
          res.writeHead(401, {
            'content-type': 'application/json',
            'x-glassreef-error': 'glassreef_connector_reauth_required',
          });
          res.end(JSON.stringify({ error: 'glassreef_connector_reauth_required', provider }));
        }
        return;
      }

      // Mint single-use Human Approval Token for write/destructive MCP tools.
      // Production: internal-only (called by the trusted Kanban decision service after a verified
      // human approval). The public alias exists only in sandbox mode for local development.
      const isInternalMint = method === 'POST' && url.pathname === '/internal/v1/approvals/mint';
      const isSandboxPublicMint =
        method === 'POST' && url.pathname === '/api/connectors/approvals/mint' && sandboxMode;
      if (isEdgeApprovalMint && edgeCaller) {
        // A signed-in user approved a card. The approver is whoever the edge verified, never a
        // name from the request body, and the token is always bound to the exact tool arguments.
        const body = await readJson<{ tool?: string; cardId?: string; argsHash?: string; ttlSeconds?: number }>(req);
        const tool = body.tool?.trim() ?? '';
        const cardId = body.cardId?.trim() ?? '';
        const argsHash = body.argsHash?.trim() ?? '';
        if (!tool || !cardId) {
          sendJson(res, 400, { error: 'tool and cardId are required' });
          return;
        }
        if (!/^[0-9a-f]{64}$/.test(argsHash)) {
          sendJson(res, 400, { error: 'argsHash is required' });
          return;
        }
        const minted = approvals.mintApprovalToken({
          tenantId: edgeCaller.tenantId,
          tool,
          cardId,
          approvedBy: edgeCaller.userId,
          argsHash,
          ttlSeconds: body.ttlSeconds,
        });
        sendJson(res, 200, minted);
        return;
      }
      if (isInternalMint || isSandboxPublicMint) {
        const body = await readJson<{
          tool?: string;
          cardId?: string;
          approvedBy?: string;
          argsHash?: string;
          ttlSeconds?: number;
          tenantId?: string;
        }>(req);
        if (!body.tool?.trim() || !body.cardId?.trim()) {
          sendJson(res, 400, { error: 'tool and cardId are required' });
          return;
        }
        const minted = approvals.mintApprovalToken({
          tenantId: isInternalMint ? body.tenantId?.trim() || tenantId : tenantId,
          tool: body.tool.trim(),
          cardId: body.cardId.trim(),
          approvedBy: body.approvedBy?.trim() || 'operator',
          ...(body.argsHash?.trim() ? { argsHash: body.argsHash.trim() } : {}),
          ttlSeconds: body.ttlSeconds,
        });
        sendJson(res, 200, minted);
        return;
      }

      // Verify & consume single-use Human Approval Token (internal endpoint called by MCP harness)
      if (method === 'POST' && url.pathname === '/internal/v1/approvals/verify') {
        const body = await readJson<{
          token?: string;
          tenantId?: string;
          tool?: string;
          argsHash?: string;
        }>(req);
        const verified = approvals.verifyAndConsume({
          token: body.token,
          expectedTenantId: body.tenantId ?? tenantId,
          expectedTool: body.tool ?? '',
          ...(body.argsHash?.trim() ? { expectedArgsHash: body.argsHash.trim() } : {}),
        });
        sendJson(res, verified.valid ? 200 : 403, verified);
        return;
      }

      // Record LLM/tool token & USD usage (internal metering endpoint)
      if (method === 'POST' && url.pathname === '/internal/v1/usage/record') {
        const body = await readJson<{
          tenantId?: string;
          profile?: string;
          model?: string;
          tokensIn?: number;
          tokensOut?: number;
          estimatedUsd?: number;
        }>(req);
        const status = metering.recordUsage({
          tenantId: body.tenantId ?? tenantId,
          profile: body.profile ?? 'default',
          model: body.model ?? 'unknown',
          tokensIn: body.tokensIn ?? 0,
          tokensOut: body.tokensOut ?? 0,
          estimatedUsd: body.estimatedUsd ?? 0,
        });
        sendJson(res, status.budgetExceeded ? 429 : 200, status);
        return;
      }

      // OpenAI-compatible dynamic model catalog (/v1/models) synced with configured providers
      if (method === 'GET' && url.pathname === '/v1/models') {
        const configured = store.listLlmCredentials(tenantId).map((l) => l.provider);
        const providerModels: Record<string, string[]> = {
          anthropic: ['claude-sonnet-5-5', 'claude-haiku-4-5'],
          google: ['gemini-2.5-pro', 'gemini-2.5-flash'],
          gemini: ['gemini-2.5-pro', 'gemini-2.5-flash'],
          openai: ['gpt-5', 'gpt-4o-mini'],
        };
        const activeProviders = configured.length > 0 ? configured : ['anthropic', 'gemini', 'openai'];
        const ids = Array.from(
          new Set(activeProviders.flatMap((p) => providerModels[p] ?? [`${p}/default`])),
        );
        sendJson(res, 200, {
          object: 'list',
          data: ids.map((id) => ({ id, object: 'model', owned_by: 'glassreef-gateway' })),
        });
        return;
      }

      // Query tenant monthly USD usage & budget status
      if (method === 'GET' && url.pathname === '/api/connectors/usage') {
        sendJson(res, 200, metering.getStatus(tenantId));
        return;
      }

      // List connectors + live connection status for Setup Wizard
      if (method === 'GET' && url.pathname === '/api/connectors') {
        const connections = store.listConnections(tenantId);
        const byProvider = new Map(connections.map((c) => [c.provider, c]));
        const apiKeyCatalog = Object.values(BUILTIN_API_KEY_CONNECTORS).map((spec) => {
          const live = byProvider.get(spec.provider);
          return {
            provider: spec.provider,
            displayName: spec.displayName,
            authType: spec.authType,
            status: live?.status ?? 'missing',
            connectionId: live?.id ?? null,
            accountLabel: live?.accountLabel ?? null,
            grantedScopes: live?.grantedScopes ?? [],
            lastRefreshedAt: live?.lastRefreshedAt ?? null,
            lastErrorCode: live?.lastErrorCode ?? null,
          };
        });
        const oauthCatalog = Object.values(BUILTIN_OAUTH_PROVIDERS).map((spec) => {
          const live = byProvider.get(spec.provider);
          return {
            provider: spec.provider,
            displayName: spec.displayName,
            authType: 'oauth2_pkce',
            status: live?.status ?? 'missing',
            connectionId: live?.id ?? null,
            accountLabel: live?.accountLabel ?? null,
            grantedScopes: live?.grantedScopes ?? [],
            lastRefreshedAt: live?.lastRefreshedAt ?? null,
            lastErrorCode: live?.lastErrorCode ?? null,
          };
        });
        const catalog = [...apiKeyCatalog, ...oauthCatalog];
        const llmProviders = store.listLlmCredentials(tenantId).map((l) => ({
          provider: l.provider,
          baseUrl: l.baseUrl,
          configured: true,
          updatedAt: l.updatedAt,
        }));
        sendJson(res, 200, {
          tenantId,
          sandboxMode,
          connectors: catalog,
          llmProviders,
        });
        return;
      }

      // Start 3-legged OAuth flow
      const oauthStartMatch = /^\/api\/connectors\/([^/]+)\/oauth\/start$/.exec(url.pathname);
      if (method === 'POST' && oauthStartMatch) {
        const provider = decodeURIComponent(oauthStartMatch[1]!);
        const body = await readJson<{
          scopes?: string[];
          returnUrl?: string;
        }>(req);
        const started = oauth.startOAuth({
          tenantId,
          provider,
          scopes: body.scopes,
          returnUrl: body.returnUrl,
        });
        sendJson(res, 200, started);
        return;
      }

      // Offline Sandbox consent UI (never trusts redirect_uri query param)
      if (method === 'GET' && url.pathname === '/sandbox/authorize' && sandboxMode) {
        const provider = url.searchParams.get('provider') ?? 'google_gmail';
        const state = url.searchParams.get('state') ?? '';
        const scope = url.searchParams.get('scope') ?? '';
        const code = `sandbox_code_${crypto.randomBytes(8).toString('hex')}`;
        const approveHref = `/oauth/callback/${encodeURIComponent(provider)}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`;
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html>
<html><head><title>GlassReef Sandbox OAuth — ${escapeHtml(provider)}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:440px;margin:48px auto;padding:24px;border:1px solid #ddd;border-radius:12px;">
  <h2>GlassReef Dev Sandbox OAuth</h2>
  <p>Authorize <strong>${escapeHtml(provider)}</strong>?</p>
  <p style="font-size:12px;color:#555;">Scopes: <code>${escapeHtml(scope)}</code></p>
  <a href="${escapeHtml(approveHref)}" style="display:inline-block;padding:10px 16px;background:#111;color:#fff;text-decoration:none;border-radius:8px;">Approve &amp; Connect</a>
</body></html>`);
        return;
      }

      // OAuth callback
      const callbackMatch = /^\/oauth\/callback\/([^/]+)$/.exec(url.pathname);
      if (method === 'GET' && callbackMatch) {
        const provider = decodeURIComponent(callbackMatch[1]!);
        const code = url.searchParams.get('code') ?? '';
        const state = url.searchParams.get('state') ?? '';
        const result = await oauth.completeCallback({ provider, code, state });
        config.onGatewayConfigChange?.();

        if (req.headers['accept']?.includes('application/json')) {
          sendJson(res, 200, { ok: true, connection: result.connection });
          return;
        }
        const sep = result.returnUrl.includes('?') ? '&' : '?';
        const dest = `${result.returnUrl}${sep}connector=${encodeURIComponent(provider)}&status=connected&connectionId=${encodeURIComponent(result.connection.id)}`;
        res.writeHead(302, { location: dest });
        res.end();
        return;
      }

      // Store LLM provider API key or manual connector secret (hot-reloads gateway)
      const credMatch = /^\/api\/connectors\/([^/]+)\/credentials$/.exec(url.pathname);
      if (method === 'POST' && credMatch) {
        const provider = decodeURIComponent(credMatch[1]!);
        if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(provider)) {
          sendJson(res, 400, { error: 'invalid_provider' });
          return;
        }
        const body = await readJson<{
          apiKey?: string;
          baseUrl?: string;
          accountLabel?: string;
        }>(req);
        if (!body.apiKey?.trim()) {
          sendJson(res, 400, { error: 'apiKey is required' });
          return;
        }
        const trimmedKey = body.apiKey.trim();

        // If this provider is a Bearer/API-key connector (e.g. GitHub, Resend, Stripe),
        // store it in `connections` + `connection_tokens` so `extAuthz` injects it identically to OAuth.
        const apiKeySpec = BUILTIN_API_KEY_CONNECTORS[provider];
        if (apiKeySpec) {
          const existing = store.getConnectionByProvider(tenantId, provider);
          const connectionId = existing?.id ?? `conn_${crypto.randomBytes(8).toString('hex')}`;
          const enc = encryptEnvelopeString(
            trimmedKey,
            keyWrapper,
            `${tenantId}:${connectionId}:access`,
          );
          const nowIso = new Date().toISOString();
          const tenYearsIso = new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000).toISOString();
          const maskedLabel =
            body.accountLabel?.trim() ||
            `API Token (${trimmedKey.slice(0, 4)}…${trimmedKey.slice(-4)})`;
          store.upsertConnection(
            {
              id: connectionId,
              tenantId,
              provider,
              status: 'connected',
              externalAccountId: `${provider}_api_key`,
              accountLabel: maskedLabel,
              grantedScopes: ['api_key'],
              lastRefreshedAt: nowIso,
              lastErrorCode: null,
            },
            {
              connectionId,
              tenantId,
              dekEncrypted: enc.dekEncrypted,
              accessTokenEnc: enc.ciphertext,
              refreshTokenEnc: null,
              expiresAt: tenYearsIso,
            },
          );
          config.onGatewayConfigChange?.();
          sendJson(res, 200, {
            ok: true,
            provider,
            connectionId,
            status: 'connected',
            hotReloaded: true,
          });
          return;
        }

        const enc = encryptEnvelopeString(trimmedKey, keyWrapper, `${tenantId}:${provider}:llm`);
        store.upsertLlmCredential({
          id: `llm_${tenantId}_${provider}`,
          tenantId,
          provider,
          baseUrl: body.baseUrl?.trim() || null,
          dekEncrypted: enc.dekEncrypted,
          apiKeyEnc: enc.ciphertext,
        });
        // The agentgateway key files are shared by every `/v1` request, so only the configured
        // operator tenant may hot-reload them. Other tenants' keys stay in the encrypted vault.
        let keyFileWritten = false;
        if (gatewayKeysDir && tenantId === gatewayTenantId) {
          writeGatewaySecretKeyAtomic(gatewayKeysDir, provider, trimmedKey);
          keyFileWritten = true;
        }
        config.onGatewayConfigChange?.();
        sendJson(res, 200, { ok: true, provider, hotReloaded: true, keyFileWritten });
        return;
      }

      // Test connection health
      const testMatch = /^\/api\/connectors\/([^/]+)\/test$/.exec(url.pathname);
      if (method === 'POST' && testMatch) {
        const id = decodeURIComponent(testMatch[1]!);
        const conn = store.getConnectionById(tenantId, id);
        if (!conn) {
          sendJson(res, 404, { ok: false, error: 'connection_not_found' });
          return;
        }
        const token = await oauth.resolveFreshToken(tenantId, conn.provider);
        sendJson(res, token ? 200 : 401, {
          ok: Boolean(token),
          status: token ? 'connected' : 'needs_reauth',
          provider: conn.provider,
        });
        return;
      }

      // Sandbox-only helper to simulate token expiry / revocation
      const expireMatch = /^\/api\/connectors\/([^/]+)\/simulate-expire$/.exec(url.pathname);
      if (method === 'POST' && expireMatch && sandboxMode) {
        const id = decodeURIComponent(expireMatch[1]!);
        store.updateConnectionStatus(tenantId, id, 'needs_reauth', 'simulated_revocation');
        sendJson(res, 200, { ok: true, status: 'needs_reauth' });
        return;
      }

      // Disconnect / revoke connection
      const deleteMatch = /^\/api\/connectors\/([^/]+)$/.exec(url.pathname);
      if (method === 'DELETE' && deleteMatch) {
        const id = decodeURIComponent(deleteMatch[1]!);
        const deleted = store.deleteConnection(tenantId, id);
        sendJson(res, deleted ? 200 : 404, { ok: deleted, deleted });
        return;
      }

      // Inbound SaaS webhooks
      const webhookMatch = /^\/webhooks\/([^/]+)$/.exec(url.pathname);
      if (method === 'POST' && webhookMatch) {
        const provider = decodeURIComponent(webhookMatch[1]!);
        const raw = await readBody(req);
        const sig =
          (typeof req.headers['x-hub-signature-256'] === 'string' &&
            req.headers['x-hub-signature-256']) ||
          (typeof req.headers['x-glassreef-signature-256'] === 'string' &&
            req.headers['x-glassreef-signature-256']) ||
          undefined;
        const deliveryId =
          (typeof req.headers['x-glassreef-delivery-id'] === 'string' &&
            req.headers['x-glassreef-delivery-id']) ||
          undefined;
        const externalAccountId =
          (typeof req.headers['x-glassreef-account-id'] === 'string' &&
            req.headers['x-glassreef-account-id']) ||
          undefined;

        const webhookSecret = config.webhookSecrets?.[provider];
        if (!sandboxMode && !webhookSecret) {
          sendJson(res, 401, { ok: false, error: 'webhook_secret_not_configured' });
          return;
        }
        const result = processInboundWebhook({
          store,
          provider,
          rawBody: raw,
          signatureHeader: sig,
          deliveryId,
          webhookSecret,
          externalAccountId,
        });
        sendJson(res, result.status, result);
        return;
      }

      sendJson(res, 404, { error: 'not_found' });
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.code });
        return;
      }
      const message = err instanceof Error ? err.message : '';
      if (
        message === 'invalid_return_url' ||
        message === 'oauth_provider_not_configured' ||
        message.startsWith('Unsupported OAuth provider') ||
        message === 'Invalid or expired OAuth state.'
      ) {
        sendJson(res, 400, { error: message });
        return;
      }
      console.error('[glassreef-connect] request failed:', err);
      sendJson(res, 500, { error: 'internal_error' });
    }
  });

  return {
    server,
    store,
    jwks,
    get oauth() {
      return oauth;
    },
    approvals,
    metering,
    keyWrapper,
    async start() {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve());
      });
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      if (!config.publicBaseUrl && !process.env['GLASSREEF_CONNECT_PUBLIC_URL']) {
        resolvedPublicBaseUrl = `http://127.0.0.1:${boundPort}`;
        oauth = new OAuthBroker({
          store,
          keyWrapper,
          publicBaseUrl: resolvedPublicBaseUrl,
          allowedReturnOrigins: config.allowedReturnOrigins,
          sandboxMode,
        });
      }
      const intervalMs = config.refreshIntervalMs ?? 60_000;
      if (intervalMs > 0) {
        refreshTimer = setInterval(() => {
          void oauth.refreshExpiringConnections();
        }, intervalMs);
        refreshTimer.unref();
      }
      return { port: boundPort, baseUrl: resolvedPublicBaseUrl };
    },
    async stop() {
      if (refreshTimer) {
        clearInterval(refreshTimer);
        refreshTimer = null;
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
    },
  };
}
