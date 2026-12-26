/**
 * Authenticating edge for `@glassreef/relay` (see `docs/EDGE_AUTH_CONTRACT.md`).
 *
 * When the edge is on, this middleware runs before every other relay middleware and is
 * default-deny: any `/api/*` or `/edge/*` request must carry a valid OIDC ID token unless its exact
 * route is on the short anonymous list below. For an authenticated request it:
 *
 *  - resolves the user and their workspace membership from the directory (never from a claim or
 *    header the client controls; a client may only *pick among* workspaces it belongs to);
 *  - for `/api/relay/<workspaceId>/...`, swaps the client's credentials for that workspace's
 *    Hermes service token;
 *  - for `/api/connectors/*`, enforces the role table and attaches a signed Edge Assertion for
 *    `glassreef-connect` in place of the static tenant token;
 *  - serves the `/edge/v1/*` directory routes.
 *
 * Client-driven relay target registration is refused: in edge mode the upstream for a workspace
 * comes only from the directory.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { classifyConnectRequest, isMemberConnectRoute } from '../connect-proxy.js';
import {
  RelayValidationError,
  readJsonBody,
  sendJson,
  validateTargetUrl,
  type RelayMiddleware,
  type RelayTargetRegistry,
} from '../relay.js';
import { isEdgeRole, type EdgeMembership, type EdgeRole, type EdgeUser, type EdgeWorkspace } from './directory.js';
import { EdgeError } from './errors.js';
import type { VerifiedIdentity } from './oidc.js';
import type { EdgeRuntime } from './runtime.js';
import { SOCKET_TICKET_PROTOCOL_PREFIX } from './socket-tickets.js';

const RELAY_PREFIX = '/api/relay/';
const WORKSPACE_HEADER = 'x-glassreef-workspace';
const ID_SEGMENT = '[A-Za-z0-9_-]{1,96}';

const MEMBERS_ROUTE = new RegExp(`^/edge/v1/workspaces/(${ID_SEGMENT})/members$`);
const MEMBER_ROUTE = new RegExp(`^/edge/v1/workspaces/(${ID_SEGMENT})/members/(${ID_SEGMENT})$`);
const INVITATIONS_ROUTE = new RegExp(`^/edge/v1/workspaces/(${ID_SEGMENT})/invitations$`);
const OAUTH_CALLBACK_ROUTE = new RegExp(`^/oauth/callback/${ID_SEGMENT}$`);

/** Per-request upstream override the connector proxy reads instead of its static configuration. */
export interface EdgeConnectUpstream {
  readonly authorization: string;
  readonly targetBaseUrl: string | null;
}

const connectUpstreamByRequest = new WeakMap<IncomingMessage, EdgeConnectUpstream>();

export function getEdgeConnectUpstream(req: IncomingMessage): EdgeConnectUpstream | undefined {
  return connectUpstreamByRequest.get(req);
}

interface AuthenticatedCaller {
  readonly identity: VerifiedIdentity;
  readonly user: EdgeUser;
}

function splitPath(rawUrl: string): string {
  const queryIdx = rawUrl.indexOf('?');
  return queryIdx >= 0 ? rawUrl.slice(0, queryIdx) : rawUrl;
}

function sendEdgeError(res: ServerResponse, err: EdgeError): void {
  const headers: Record<string, string> = {};
  if (err.status === 401) {
    headers['WWW-Authenticate'] = 'Bearer';
  }
  // `reason` explains a rejected token to the server log reader, not to the caller.
  const publicExtra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(err.extra)) {
    if (key !== 'reason' && key !== 'detail') publicExtra[key] = value;
  }
  sendJson(res, err.status, { error: err.code, ...publicExtra }, headers);
}

function readBearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

function singleHeader(req: IncomingMessage, name: string): string | null {
  const value = req.headers[name];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function requireRole(membership: EdgeMembership, role: EdgeRole): void {
  if (role === 'owner' && membership.role !== 'owner') {
    throw new EdgeError(403, 'glassreef_role_required', { role: 'owner' });
  }
}

function normalizedBaseUrl(raw: string): string {
  const parsed = validateTargetUrl(raw, { allowPrivateTargets: true });
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

/** Splits the offered subprotocols into the edge ticket and the ones meant for the upstream. */
function extractTicketProtocol(offered: readonly string[]): {
  readonly ticket: string | null;
  readonly upstreamProtocols: string[];
} {
  let ticket: string | null = null;
  const upstreamProtocols: string[] = [];
  for (const protocol of offered) {
    if (protocol.startsWith(SOCKET_TICKET_PROTOCOL_PREFIX)) {
      if (ticket === null) ticket = protocol.slice(SOCKET_TICKET_PROTOCOL_PREFIX.length);
      continue;
    }
    upstreamProtocols.push(protocol);
  }
  return { ticket, upstreamProtocols };
}

export interface EdgeUpgradeDecision {
  readonly upstreamPathAndQuery: string;
  readonly headers: Readonly<Record<string, string>>;
  /** Subprotocols to offer upstream: the client's, minus the edge ticket entry. */
  readonly protocols: readonly string[];
}

export interface EdgeHandle {
  readonly middleware: RelayMiddleware;
  /**
   * Authorizes a WebSocket handshake for `/api/relay/<workspaceId>/...`. Returns the upstream
   * headers to use, or `null` to refuse. Client `Authorization` headers are never forwarded.
   */
  authorizeUpgrade(route: {
    readonly serverId: string;
    readonly upstreamPathAndQuery: string;
    readonly offeredProtocols: readonly string[];
  }): EdgeUpgradeDecision | null;
}

export function createEdge(runtime: EdgeRuntime, registry: RelayTargetRegistry): EdgeHandle {
  const { verifier, directory, signer, tickets } = runtime;

  /** Registers (or refreshes) the relay target for a workspace from the directory record. */
  function ensureTarget(workspace: EdgeWorkspace): void {
    let baseUrl: string;
    try {
      baseUrl = normalizedBaseUrl(workspace.hermesBaseUrl);
    } catch {
      throw new EdgeError(502, 'edge_workspace_unavailable');
    }
    const hostHeader = workspace.hermesHostHeader ?? undefined;
    const current = registry.get(workspace.id);
    if (current?.baseUrl !== baseUrl || current.hostHeader !== hostHeader) {
      try {
        registry.register(
          { serverId: workspace.id, baseUrl, ...(hostHeader ? { hostHeader } : {}) },
          { allowPrivateTargets: true },
        );
      } catch {
        throw new EdgeError(502, 'edge_workspace_unavailable');
      }
    }
  }

  function serviceTokenFor(workspace: EdgeWorkspace): string {
    const token = runtime.resolveServiceToken(workspace.hermesServiceTokenRef);
    if (!token || /[\r\n]/.test(token)) {
      throw new EdgeError(502, 'edge_workspace_unavailable');
    }
    return token;
  }

  async function authenticate(req: IncomingMessage): Promise<AuthenticatedCaller> {
    const token = readBearerToken(req);
    if (!token) throw new EdgeError(401, 'edge_sign_in_required');
    const identity = await verifier.verify(token);
    const user = directory.upsertUser(identity.issuer, identity.subject, identity.email);
    return { identity, user };
  }

  /** A caller who is not a member gets the same answer as for a workspace that does not exist. */
  function requireMembership(user: EdgeUser, workspaceId: string): EdgeMembership {
    const membership = directory.getMembership(user.id, workspaceId);
    if (!membership) throw new EdgeError(404, 'workspace_not_found');
    return membership;
  }

  /** The client names a workspace; the directory decides whether it may act there. */
  function resolveActiveMembership(req: IncomingMessage, user: EdgeUser, explicit?: string | null): EdgeMembership {
    const requested = explicit ?? singleHeader(req, WORKSPACE_HEADER);
    if (requested) return requireMembership(user, requested);
    const memberships = directory.listMemberships(user.id);
    if (memberships.length === 1 && memberships[0]) return memberships[0];
    if (memberships.length === 0) throw new EdgeError(403, 'glassreef_no_workspace');
    throw new EdgeError(409, 'glassreef_workspace_required');
  }

  async function readObjectBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      if (err instanceof RelayValidationError) throw new EdgeError(400, 'invalid_request');
      throw err;
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new EdgeError(400, 'invalid_request');
    }
    return body as Record<string, unknown>;
  }

  async function handleEdgeRoute(
    req: IncomingMessage,
    res: ServerResponse,
    method: string,
    pathname: string,
  ): Promise<void> {
    const caller = await authenticate(req);
    const { user } = caller;

    if (pathname === '/edge/v1/me' && method === 'GET') {
      sendJson(res, 200, {
        user: { id: user.id, email: user.email },
        workspaces: directory.listMemberships(user.id).map((m) => ({
          id: m.workspace.id,
          name: m.workspace.name,
          role: m.role,
        })),
      });
      return;
    }

    if (pathname === '/edge/v1/socket-ticket' && method === 'POST') {
      const body = await readObjectBody(req);
      const requested = typeof body['workspaceId'] === 'string' ? body['workspaceId'] : null;
      const membership = resolveActiveMembership(req, user, requested);
      const issued = tickets.issue({
        userId: user.id,
        workspaceId: membership.workspace.id,
        role: membership.role,
      });
      sendJson(res, 200, {
        ticket: issued.ticket,
        expiresAt: new Date(issued.expiresAt).toISOString(),
        workspaceId: membership.workspace.id,
        protocol: `${SOCKET_TICKET_PROTOCOL_PREFIX}${issued.ticket}`,
      });
      return;
    }

    if (pathname === '/edge/v1/invitations/accept' && method === 'POST') {
      const body = await readObjectBody(req);
      const token = typeof body['token'] === 'string' ? body['token'] : '';
      const verifiedEmail = caller.identity.emailVerified ? caller.identity.email : null;
      const membership = directory.acceptInvitation(token, user, verifiedEmail);
      sendJson(res, 200, {
        workspace: { id: membership.workspace.id, name: membership.workspace.name, role: membership.role },
      });
      return;
    }

    const membersMatch = MEMBERS_ROUTE.exec(pathname);
    if (membersMatch?.[1] && method === 'GET') {
      requireMembership(user, membersMatch[1]);
      sendJson(res, 200, {
        members: directory.listMembers(membersMatch[1]).map((m) => ({
          userId: m.user.id,
          email: m.user.email,
          role: m.role,
        })),
      });
      return;
    }

    const invitationsMatch = INVITATIONS_ROUTE.exec(pathname);
    if (invitationsMatch?.[1] && method === 'POST') {
      requireRole(requireMembership(user, invitationsMatch[1]), 'owner');
      const body = await readObjectBody(req);
      const role = body['role'] ?? 'member';
      if (!isEdgeRole(role)) throw new EdgeError(400, 'invalid_role');
      const invitation = directory.createInvitation(
        invitationsMatch[1],
        typeof body['email'] === 'string' ? body['email'] : '',
        role,
      );
      sendJson(res, 201, {
        id: invitation.id,
        token: invitation.token,
        email: invitation.email,
        role: invitation.role,
        expiresAt: invitation.expiresAt,
      });
      return;
    }

    const memberMatch = MEMBER_ROUTE.exec(pathname);
    if (memberMatch?.[1] && memberMatch[2] && (method === 'PATCH' || method === 'DELETE')) {
      const [, workspaceId, targetUserId] = memberMatch;
      const membership = requireMembership(user, workspaceId);
      if (method === 'PATCH') {
        requireRole(membership, 'owner');
        const body = await readObjectBody(req);
        if (!isEdgeRole(body['role'])) throw new EdgeError(400, 'invalid_role');
        directory.setMemberRole(workspaceId, targetUserId, body['role']);
      } else {
        // A member may leave a workspace; removing anyone else takes an owner.
        if (targetUserId !== user.id) requireRole(membership, 'owner');
        directory.removeMember(workspaceId, targetUserId);
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    throw new EdgeError(404, 'not_found');
  }

  async function handleRelayRoute(req: IncomingMessage, pathname: string): Promise<void> {
    const caller = await authenticate(req);
    const rest = pathname.slice(RELAY_PREFIX.length);
    const slashIdx = rest.indexOf('/');
    let workspaceId: string;
    try {
      workspaceId = decodeURIComponent(slashIdx >= 0 ? rest.slice(0, slashIdx) : rest);
    } catch {
      throw new EdgeError(404, 'workspace_not_found');
    }
    if (workspaceId === 'targets' || workspaceId === 'pkce') {
      // Target registration and the loopback PKCE broker are local-relay features.
      throw new EdgeError(403, 'glassreef_edge_managed_targets');
    }
    const membership = requireMembership(caller.user, workspaceId);
    ensureTarget(membership.workspace);
    const serviceToken = serviceTokenFor(membership.workspace);

    delete req.headers.authorization;
    delete req.headers[WORKSPACE_HEADER];
    req.headers['x-hermes-session-token'] = serviceToken;
  }

  async function handleConnectorRoute(req: IncomingMessage, method: string, rawUrl: string): Promise<void> {
    const caller = await authenticate(req);
    const membership = resolveActiveMembership(req, caller.user);
    requireRole(membership, isMemberConnectRoute(method, rawUrl) ? 'member' : 'owner');

    let targetBaseUrl: string | null = null;
    if (membership.workspace.connectBaseUrl) {
      try {
        targetBaseUrl = normalizedBaseUrl(membership.workspace.connectBaseUrl);
      } catch {
        throw new EdgeError(502, 'edge_workspace_unavailable');
      }
    }
    const assertion = signer.mint({
      tenantId: membership.workspace.id,
      userId: caller.user.id,
      role: membership.role,
    });
    connectUpstreamByRequest.set(req, { authorization: `Bearer ${assertion}`, targetBaseUrl });
    delete req.headers[WORKSPACE_HEADER];
  }

  const middleware: RelayMiddleware = (req, res, next) => {
    const rawUrl = req.url ?? '/';
    const pathname = splitPath(rawUrl);
    const lowerPath = pathname.toLowerCase();
    const method = (req.method ?? 'GET').toUpperCase();

    // Anonymous routes: enough for a client to identify the edge and for providers to call back.
    if (method === 'GET' && pathname === '/edge/v1/status') {
      sendJson(res, 200, {
        ok: true,
        edge: true,
        issuer: runtime.config.issuer,
        audience: runtime.config.audience,
        ...(runtime.config.scopes ? { scopes: runtime.config.scopes } : {}),
      });
      return;
    }
    if (method === 'GET' && pathname === '/edge/v1/jwks.json') {
      sendJson(res, 200, signer.getJwks(), { 'Cache-Control': 'public, max-age=300' });
      return;
    }
    if (method === 'GET' && pathname === '/api/relay-capabilities') {
      next();
      return;
    }
    if (method === 'GET' && (OAUTH_CALLBACK_ROUTE.test(pathname) || pathname === '/sandbox/authorize')) {
      next();
      return;
    }

    const guarded = lowerPath.startsWith('/api/') || lowerPath === '/api' || lowerPath.startsWith('/edge/');
    if (!guarded) {
      next();
      return;
    }

    void (async () => {
      try {
        if (pathname.startsWith('/edge/')) {
          await handleEdgeRoute(req, res, method, pathname);
          return;
        }
        if (pathname.startsWith(RELAY_PREFIX)) {
          await handleRelayRoute(req, pathname);
          next();
          return;
        }
        if (classifyConnectRequest(method, rawUrl, { edge: true }) === 'allow') {
          await handleConnectorRoute(req, method, rawUrl);
          next();
          return;
        }
        // Everything else under /api/ still needs a signed-in caller before it can 404.
        await authenticate(req);
        throw new EdgeError(404, 'not_found');
      } catch (err) {
        if (res.headersSent) {
          res.destroy();
          return;
        }
        if (err instanceof EdgeError) {
          sendEdgeError(res, err);
          return;
        }
        sendJson(res, 500, { error: 'edge_internal_error' });
      }
    })();
  };

  function authorizeUpgrade(route: {
    readonly serverId: string;
    readonly upstreamPathAndQuery: string;
    readonly offeredProtocols: readonly string[];
  }): EdgeUpgradeDecision | null {
    const { ticket, upstreamProtocols } = extractTicketProtocol(route.offeredProtocols);
    if (!ticket) return null;
    const grant = tickets.consume(ticket);
    if (!grant || grant.workspaceId !== route.serverId) return null;
    // Membership may have been revoked in the seconds since the ticket was issued.
    const membership = directory.getMembership(grant.userId, grant.workspaceId);
    if (!membership) return null;
    try {
      ensureTarget(membership.workspace);
      return {
        upstreamPathAndQuery: route.upstreamPathAndQuery,
        headers: { 'X-Hermes-Session-Token': serviceTokenFor(membership.workspace) },
        protocols: upstreamProtocols,
      };
    } catch {
      return null;
    }
  }

  return { middleware, authorizeUpgrade };
}
