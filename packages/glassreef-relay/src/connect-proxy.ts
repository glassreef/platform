/**
 * Optional reverse-proxy middleware forwarding the public `glassreef-connect` Setup Wizard surface
 * (`/api/connectors/*`, `/oauth/callback/*`, `/sandbox/authorize`) from `@glassreef/relay`.
 *
 * Security invariants (mirrors `relay.ts`):
 *  - Routes are matched on an exact allowlist of the *normalised* path. Any request whose raw path
 *    differs from its WHATWG-normalised form (dot segments, `\`, encoded `.`/`/`/`\`) is rejected,
 *    so `/api/connectors/../../internal/...` can never reach glassreef-connect's internal control plane.
 *  - Client-supplied credentials and trust headers (`Cookie`, `Authorization`, `x-glassreef-internal-*`,
 *    `x-glassreef-tenant-id`, hop-by-hop, forwarding headers) are stripped. When `GLASSREEF_CONNECT_API_TOKEN`
 *    is configured the relay injects it server-side and glassreef-connect derives the tenant from it.
 *    The relay must therefore itself be access-controlled (loopback, VPN, or an authenticating
 *    ingress) — anyone who can reach it acts as that token's tenant.
 *  - Responses drop hop-by-hop, `Set-Cookie`, and `Authorization` headers and carry
 *    `Content-Security-Policy: sandbox`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`.
 */

import http from 'node:http';
import https from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RelayMiddleware } from './relay.js';

const CONNECT_PATH_PREFIXES = ['/api/connectors', '/oauth/callback/', '/sandbox/authorize'];

const SEGMENT = '[A-Za-z0-9_-]{1,96}';

/** Exact public routes glassreef-connect exposes to browsers. Everything else is refused. */
const ALLOWED_CONNECT_ROUTES: ReadonlyArray<{ readonly methods: ReadonlySet<string>; readonly pattern: RegExp }> = [
  { methods: new Set(['GET']), pattern: /^\/api\/connectors$/ },
  { methods: new Set(['GET']), pattern: /^\/api\/connectors\/usage$/ },
  { methods: new Set(['POST']), pattern: new RegExp(`^/api/connectors/${SEGMENT}/oauth/start$`) },
  { methods: new Set(['POST']), pattern: new RegExp(`^/api/connectors/${SEGMENT}/credentials$`) },
  { methods: new Set(['POST']), pattern: new RegExp(`^/api/connectors/${SEGMENT}/test$`) },
  { methods: new Set(['POST']), pattern: new RegExp(`^/api/connectors/${SEGMENT}/simulate-expire$`) },
  { methods: new Set(['DELETE']), pattern: new RegExp(`^/api/connectors/${SEGMENT}$`) },
  { methods: new Set(['GET']), pattern: new RegExp(`^/oauth/callback/${SEGMENT}$`) },
  { methods: new Set(['GET']), pattern: /^\/sandbox\/authorize$/ },
];

const HOP_BY_HOP_HEADERS = new Set<string>([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

const DROP_REQUEST_HEADERS = new Set<string>([
  ...HOP_BY_HOP_HEADERS,
  'host',
  'origin',
  'referer',
  'cookie',
  'authorization',
  'forwarded',
  'x-real-ip',
  'x-glassreef-tenant-id',
]);

const DROP_RESPONSE_HEADERS = new Set<string>([...HOP_BY_HOP_HEADERS, 'set-cookie', 'authorization']);

function shouldDropRequestHeader(lower: string): boolean {
  return (
    DROP_REQUEST_HEADERS.has(lower) ||
    lower.startsWith('x-forwarded-') ||
    lower.startsWith('x-glassreef-internal')
  );
}

function rejectRequest(res: ServerResponse, status: number, error: string): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify({ error }));
}

/**
 * Routes forwarded only when the authenticating edge is on, because they are safe solely for a
 * verified, signed-in caller. Approval minting is the one today: without the edge the public mint
 * route exists in glassreef-connect's sandbox mode only and is not reachable through the relay.
 */
const EDGE_ONLY_CONNECT_ROUTES: ReadonlyArray<{ readonly methods: ReadonlySet<string>; readonly pattern: RegExp }> = [
  { methods: new Set(['POST']), pattern: /^\/api\/connectors\/approvals\/mint$/ },
];

/** Connector routes a workspace `member` may call; every other non-GET route needs an `owner`. */
export function isMemberConnectRoute(method: string, rawUrl: string): boolean {
  const queryIdx = rawUrl.indexOf('?');
  const rawPath = queryIdx >= 0 ? rawUrl.slice(0, queryIdx) : rawUrl;
  const upper = method.toUpperCase();
  return upper === 'GET' || EDGE_ONLY_CONNECT_ROUTES.some((r) => r.methods.has(upper) && r.pattern.test(rawPath));
}

export type ConnectRouteDecision = 'pass' | 'allow' | 'reject';

/**
 * Classifies a raw request target: `pass` (not an glassreef-connect path, hand to next middleware),
 * `allow` (exact allowlisted route, safe to forward), or `reject` (looks like glassreef-connect but is
 * malformed, traversing, or not allowlisted).
 */
export function classifyConnectRequest(
  method: string,
  rawUrl: string,
  options?: { readonly edge?: boolean },
): ConnectRouteDecision {
  const queryIdx = rawUrl.indexOf('?');
  const rawPath = queryIdx >= 0 ? rawUrl.slice(0, queryIdx) : rawUrl;
  const lowerRaw = rawPath.toLowerCase();

  const looksLikeConnect = CONNECT_PATH_PREFIXES.some(
    (prefix) => lowerRaw === prefix || lowerRaw.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`),
  );
  if (!looksLikeConnect) return 'pass';

  if (
    rawPath.includes('\\') ||
    /%2e|%2f|%5c|%00/i.test(rawPath) ||
    rawPath.split('/').some((seg) => seg === '.' || seg === '..')
  ) {
    return 'reject';
  }

  let normalised: string;
  try {
    normalised = new URL(rawPath, 'http://relay.invalid').pathname;
  } catch {
    return 'reject';
  }
  if (normalised !== rawPath) return 'reject';

  const upper = method.toUpperCase();
  const routes = options?.edge ? [...ALLOWED_CONNECT_ROUTES, ...EDGE_ONLY_CONNECT_ROUTES] : ALLOWED_CONNECT_ROUTES;
  const allowed = routes.some((route) => route.methods.has(upper) && route.pattern.test(normalised));
  return allowed ? 'allow' : 'reject';
}

export interface GlassReefConnectProxyOptions {
  readonly targetBaseUrl?: string;
  /** Bearer token injected toward glassreef-connect (env `GLASSREEF_CONNECT_API_TOKEN`). */
  readonly apiToken?: string;
  /**
   * Edge mode: per-request upstream chosen by the authenticating edge. When this option is set the
   * static `apiToken` is never sent; a request the edge did not authorize (the anonymous OAuth
   * callback routes) is forwarded without credentials.
   */
  readonly resolveUpstream?: (
    req: IncomingMessage,
  ) => { readonly authorization: string; readonly targetBaseUrl: string | null } | undefined;
}

export function createGlassReefConnectProxyMiddleware(
  options: GlassReefConnectProxyOptions | string = {},
): RelayMiddleware {
  const opts: GlassReefConnectProxyOptions = typeof options === 'string' ? { targetBaseUrl: options } : options;
  const configured = (opts.targetBaseUrl ?? process.env['GLASSREEF_CONNECT_URL'] ?? '').trim();
  const apiToken = opts.resolveUpstream
    ? ''
    : (opts.apiToken ?? process.env['GLASSREEF_CONNECT_API_TOKEN'] ?? '').trim();

  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const rawUrl = req.url ?? '/';
    const method = (req.method ?? 'GET').toUpperCase();
    const decision = classifyConnectRequest(method, rawUrl, { edge: Boolean(opts.resolveUpstream) });
    const edgeUpstream = decision === 'allow' ? opts.resolveUpstream?.(req) : undefined;
    const targetBase = edgeUpstream?.targetBaseUrl ?? configured;
    // Belt and braces: an edge-only route never leaves the relay without the edge's assertion.
    if (decision === 'allow' && !edgeUpstream && classifyConnectRequest(method, rawUrl) !== 'allow') {
      rejectRequest(res, 404, 'not_found');
      return;
    }
    if (decision === 'pass' || !targetBase) {
      next();
      return;
    }
    if (decision === 'reject') {
      rejectRequest(res, 404, 'not_found');
      return;
    }

    let upstream: URL;
    try {
      const base = new URL(targetBase.endsWith('/') ? targetBase : `${targetBase}/`);
      upstream = new URL(rawUrl, base);
      if (upstream.origin !== base.origin) throw new Error('origin_escape');
    } catch {
      rejectRequest(res, 400, 'invalid_request_target');
      return;
    }

    const transport = upstream.protocol === 'https:' ? https : http;
    const headers: Record<string, string> = {};
    for (const [key, val] of Object.entries(req.headers)) {
      const lower = key.toLowerCase();
      if (shouldDropRequestHeader(lower)) continue;
      if (typeof val === 'string') headers[lower] = val;
      else if (Array.isArray(val)) headers[lower] = val.join(', ');
    }
    if (edgeUpstream) headers['authorization'] = edgeUpstream.authorization;
    else if (apiToken) headers['authorization'] = `Bearer ${apiToken}`;

    const proxyReq = transport.request(
      upstream,
      {
        method,
        headers,
        timeout: 15_000,
      },
      (proxyRes) => {
        const resHeaders: Record<string, string | string[]> = {};
        for (const [k, v] of Object.entries(proxyRes.headers)) {
          if (v !== undefined && !DROP_RESPONSE_HEADERS.has(k.toLowerCase())) {
            resHeaders[k] = v;
          }
        }
        resHeaders['x-content-type-options'] = 'nosniff';
        resHeaders['cache-control'] = 'no-store';
        resHeaders['content-security-policy'] =
          "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'";
        resHeaders['referrer-policy'] = 'no-referrer';
        res.writeHead(proxyRes.statusCode ?? 502, resHeaders);
        proxyRes.pipe(res);
      },
    );

    proxyReq.on('timeout', () => {
      proxyReq.destroy(new Error('glassreef_connect_timeout'));
    });
    proxyReq.on('error', () => {
      if (!res.headersSent) {
        rejectRequest(res, 502, 'glassreef_connect_unreachable');
      } else {
        res.destroy();
      }
    });

    req.pipe(proxyReq);
  };
}
