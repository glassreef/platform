/**
 * Cloud sign-in against the GlassReef edge (`docs/EDGE_AUTH_CONTRACT.md` §4).
 *
 * The app signs the user in at the workspace's OIDC provider with Authorization Code + PKCE, keeps
 * the resulting ID token (and refresh token) in the encrypted credential vault, and presents the
 * ID token to the edge in `@glassreef/relay`. The edge, not this module, is what verifies the token's
 * signature; the checks here (state, nonce, issuer, audience) bind the response to the request
 * this browser started so a stolen or replayed callback cannot sign someone in.
 *
 * Nothing in this file talks to Hermes or `glassreef-connect` directly, and the ID token is only ever
 * sent to the app's own origin.
 */

import { credentialVault, type WebCredentialVault } from '../security/credential-vault';
import type { GlassReefAuthContext, GlassReefAuthProvider } from './auth-provider';
import { createPkceSession } from './pkce-auth';

export interface EdgeStatus {
  readonly issuer: string;
  readonly audience: string;
  /** Scopes the deployment wants requested; absent means the default. */
  readonly scopes?: string;
}

export interface EdgeWorkspaceSummary {
  readonly id: string;
  readonly name: string;
  readonly role: 'owner' | 'member';
}

export interface EdgeIdentity {
  readonly user: { readonly id: string; readonly email: string | null };
  readonly workspaces: readonly EdgeWorkspaceSummary[];
}

export interface EdgeMember {
  readonly userId: string;
  readonly email: string | null;
  readonly role: 'owner' | 'member';
}

export interface EdgeCreatedInvitation {
  readonly id: string;
  /** Shown once. Whoever holds it and signs in with `email` joins the workspace. */
  readonly token: string;
  readonly email: string;
  readonly role: 'owner' | 'member';
  readonly expiresAt: string;
}

/** Thrown when there is no usable session and the user has to sign in again. */
export class EdgeSignInRequiredError extends Error {
  constructor(message = 'Sign-in required') {
    super(message);
    this.name = 'EdgeSignInRequiredError';
  }
}

export class EdgeRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`Edge request failed (${status} ${code})`);
    this.name = 'EdgeRequestError';
    this.status = status;
    this.code = code;
  }
}

interface PendingSignIn {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly issuer: string;
  readonly audience: string;
  readonly tokenEndpoint: string;
  readonly createdAt: number;
}

interface ProviderMetadata {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
}

export interface EdgeSessionOptions {
  readonly fetchImpl?: typeof fetch;
  readonly vault?: WebCredentialVault;
  readonly storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  readonly now?: () => number;
  /** Origin the edge is served from. Defaults to the page's own origin (relative URLs). */
  readonly edgeBaseUrl?: string;
}

/** Reserved vault slot for the edge session. Not a server id; never shown in the server list. */
export const EDGE_SESSION_VAULT_ID = '__glassreef_edge_session__';
const PENDING_STORAGE_KEY = 'glassreef.edge.pendingSignIn';
const PENDING_TTL_MS = 10 * 60 * 1000;
const REFRESH_LEAD_MS = 60 * 1000;
// `offline_access` is deliberately not requested by default: providers differ on who may have it
// (Keycloak refuses the whole sign-in for users without the role). Most providers, Keycloak
// included, still issue a refresh token without it. Deployments that need it set
// `GLASSREEF_EDGE_OIDC_SCOPES`.
const DEFAULT_SCOPES = 'openid email profile';

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/** Provider endpoints must be HTTPS. Plain HTTP is tolerated on loopback for local development. */
function requireSecureUrl(raw: unknown, label: string): string {
  if (typeof raw !== 'string') {
    throw new Error(`Identity provider metadata has no ${label}`);
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Identity provider ${label} is not a valid URL`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackHost(url.hostname))) {
    throw new Error(`Identity provider ${label} must use https`);
  }
  return url.toString();
}

function randomToken(bytes = 16): string {
  const buf = globalThis.crypto.getRandomValues(new Uint8Array(bytes));
  let binary = '';
  for (const b of buf) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/** Reads a JWT payload without verifying it. Verification is the edge's job (see file header). */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function audienceMatches(aud: unknown, expected: string): boolean {
  return Array.isArray(aud) ? aud.includes(expected) : aud === expected;
}

export class EdgeSession {
  private readonly fetchImpl: typeof fetch;
  private readonly vault: WebCredentialVault;
  private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  private readonly now: () => number;
  private readonly edgeBaseUrl: string;
  private inFlightRefresh: Promise<string> | null = null;

  constructor(options: EdgeSessionOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.vault = options.vault ?? credentialVault;
    this.storage =
      options.storage ?? (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
    this.now = options.now ?? Date.now;
    this.edgeBaseUrl = (options.edgeBaseUrl ?? '').replace(/\/+$/, '');
  }

  // ── Discovery ────────────────────────────────────────────────────────────────────────────

  /** Asks the app's own origin whether an edge is running. `null` means cloud sign-in is not offered. */
  async fetchStatus(): Promise<EdgeStatus | null> {
    try {
      const res = await this.fetchImpl(`${this.edgeBaseUrl}/edge/v1/status`, {
        credentials: 'omit',
        headers: { accept: 'application/json' },
      });
      if (!res.ok) return null;
      const body = (await res.json()) as {
        edge?: unknown;
        issuer?: unknown;
        audience?: unknown;
        scopes?: unknown;
      };
      if (body.edge !== true || typeof body.issuer !== 'string' || typeof body.audience !== 'string') {
        return null;
      }
      return {
        issuer: body.issuer,
        audience: body.audience,
        ...(typeof body.scopes === 'string' && body.scopes.split(' ').includes('openid')
          ? { scopes: body.scopes }
          : {}),
      };
    } catch {
      return null;
    }
  }

  private async fetchProviderMetadata(issuer: string): Promise<ProviderMetadata> {
    requireSecureUrl(issuer, 'issuer');
    const res = await this.fetchImpl(`${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`, {
      credentials: 'omit',
      headers: { accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Could not load identity provider metadata (${res.status})`);
    }
    const metadata = (await res.json()) as Record<string, unknown>;
    if (metadata['issuer'] !== issuer) {
      throw new Error('Identity provider metadata does not match the configured issuer');
    }
    return {
      authorizationEndpoint: requireSecureUrl(metadata['authorization_endpoint'], 'authorization_endpoint'),
      tokenEndpoint: requireSecureUrl(metadata['token_endpoint'], 'token_endpoint'),
    };
  }

  // ── Sign-in ──────────────────────────────────────────────────────────────────────────────

  /**
   * Prepares a sign-in and returns the provider URL to navigate to. The PKCE verifier, state and
   * nonce stay in `sessionStorage`, so only the tab that started the flow can finish it.
   */
  async beginSignIn(options: { readonly redirectUri: string; readonly scopes?: string }): Promise<string> {
    if (!this.storage) throw new Error('Sign-in needs session storage');
    const status = await this.fetchStatus();
    if (!status) throw new Error('This server does not offer cloud sign-in');
    const metadata = await this.fetchProviderMetadata(status.issuer);
    const pkce = await createPkceSession();
    const pending: PendingSignIn = {
      state: pkce.state,
      nonce: randomToken(),
      codeVerifier: pkce.codeVerifier,
      redirectUri: options.redirectUri,
      issuer: status.issuer,
      audience: status.audience,
      tokenEndpoint: metadata.tokenEndpoint,
      createdAt: this.now(),
    };
    this.storage.setItem(PENDING_STORAGE_KEY, JSON.stringify(pending));

    const url = new URL(metadata.authorizationEndpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', status.audience);
    url.searchParams.set('redirect_uri', options.redirectUri);
    url.searchParams.set('scope', options.scopes ?? status.scopes ?? DEFAULT_SCOPES);
    url.searchParams.set('state', pending.state);
    url.searchParams.set('nonce', pending.nonce);
    url.searchParams.set('code_challenge', pkce.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
  }

  private readPending(): PendingSignIn | null {
    const raw = this.storage?.getItem(PENDING_STORAGE_KEY);
    if (!raw) return null;
    try {
      const pending = JSON.parse(raw) as PendingSignIn;
      if (typeof pending.state !== 'string' || this.now() - pending.createdAt > PENDING_TTL_MS) {
        return null;
      }
      return pending;
    } catch {
      return null;
    }
  }

  /** True when `url` is the provider's answer to a sign-in this tab started. */
  isSignInCallback(url: string): boolean {
    const pending = this.readPending();
    if (!pending) return false;
    try {
      const params = new URL(url).searchParams;
      return params.get('state') === pending.state && (params.has('code') || params.has('error'));
    } catch {
      return false;
    }
  }

  /**
   * Finishes a sign-in from the callback URL: checks `state`, exchanges the code with the PKCE
   * verifier, checks the ID token's issuer, audience and nonce, and stores the session. The pending
   * record is cleared first, so a callback URL cannot be used twice.
   */
  async completeSignIn(callbackUrl: string): Promise<void> {
    const pending = this.readPending();
    this.storage?.removeItem(PENDING_STORAGE_KEY);
    if (!pending) throw new EdgeSignInRequiredError('No sign-in is in progress');

    const params = new URL(callbackUrl).searchParams;
    if (params.get('state') !== pending.state) {
      throw new EdgeSignInRequiredError('Sign-in response does not match this browser');
    }
    const providerError = params.get('error');
    if (providerError) {
      throw new EdgeSignInRequiredError(`Sign-in was not completed (${providerError.slice(0, 80)})`);
    }
    const code = params.get('code');
    if (!code) throw new EdgeSignInRequiredError('Sign-in response has no code');

    const tokens = await this.requestTokens(pending.tokenEndpoint, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: pending.redirectUri,
      client_id: pending.audience,
      code_verifier: pending.codeVerifier,
    });
    const claims = this.validateIdToken(tokens.idToken, pending.issuer, pending.audience);
    if (claims['nonce'] !== pending.nonce) {
      throw new EdgeSignInRequiredError('Sign-in response does not match this browser');
    }
    await this.saveSession(tokens.idToken, tokens.refreshToken, claims, pending);
  }

  private async requestTokens(
    tokenEndpoint: string,
    form: Record<string, string>,
  ): Promise<{ idToken: string; refreshToken: string | undefined }> {
    const res = await this.fetchImpl(tokenEndpoint, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
    });
    if (!res.ok) {
      throw new EdgeSignInRequiredError(`The identity provider refused the request (${res.status})`);
    }
    const body = (await res.json()) as { id_token?: unknown; refresh_token?: unknown };
    if (typeof body.id_token !== 'string') {
      throw new EdgeSignInRequiredError('The identity provider returned no ID token');
    }
    return {
      idToken: body.id_token,
      refreshToken: typeof body.refresh_token === 'string' ? body.refresh_token : undefined,
    };
  }

  private validateIdToken(idToken: string, issuer: string, audience: string): Record<string, unknown> {
    const claims = decodeJwtPayload(idToken);
    if (
      !claims ||
      claims['iss'] !== issuer ||
      !audienceMatches(claims['aud'], audience) ||
      typeof claims['exp'] !== 'number'
    ) {
      throw new EdgeSignInRequiredError('The identity provider returned an unexpected ID token');
    }
    return claims;
  }

  private async saveSession(
    idToken: string,
    refreshToken: string | undefined,
    claims: Record<string, unknown>,
    origin: { readonly issuer: string; readonly audience: string; readonly tokenEndpoint: string },
  ): Promise<void> {
    await this.vault.saveCredentials(EDGE_SESSION_VAULT_ID, {
      accessToken: idToken,
      ...(refreshToken ? { refreshToken } : {}),
      expiresAtMs: (claims['exp'] as number) * 1000,
      // The provider triple is needed again for refresh, long after the pending record is gone.
      provider: JSON.stringify(origin),
      ...(typeof claims['sub'] === 'string' ? { userId: claims['sub'] } : {}),
    });
  }

  // ── Session use ──────────────────────────────────────────────────────────────────────────

  async isSignedIn(): Promise<boolean> {
    const creds = await this.vault.loadCredentials(EDGE_SESSION_VAULT_ID);
    if (!creds?.accessToken) return false;
    return Boolean(creds.refreshToken) || (creds.expiresAtMs ?? 0) > this.now();
  }

  /** Returns a current ID token, refreshing it first when it is about to expire. */
  async getIdToken(options: { readonly forceRefresh?: boolean } = {}): Promise<string> {
    const creds = await this.vault.loadCredentials(EDGE_SESSION_VAULT_ID);
    if (!creds?.accessToken) throw new EdgeSignInRequiredError();
    const fresh = (creds.expiresAtMs ?? 0) - REFRESH_LEAD_MS > this.now();
    if (fresh && !options.forceRefresh) return creds.accessToken;
    if (!creds.refreshToken) {
      // No way to renew: usable until it actually expires, then the user signs in again.
      if (!options.forceRefresh && (creds.expiresAtMs ?? 0) > this.now()) return creds.accessToken;
      throw new EdgeSignInRequiredError('Your session has expired');
    }
    if (!this.inFlightRefresh) {
      this.inFlightRefresh = this.refresh().finally(() => {
        this.inFlightRefresh = null;
      });
    }
    return this.inFlightRefresh;
  }

  private async refresh(): Promise<string> {
    const creds = await this.vault.loadCredentials(EDGE_SESSION_VAULT_ID);
    if (!creds?.refreshToken || !creds.provider) throw new EdgeSignInRequiredError();
    let origin: { issuer: string; audience: string; tokenEndpoint: string };
    try {
      origin = JSON.parse(creds.provider) as typeof origin;
      requireSecureUrl(origin.tokenEndpoint, 'token_endpoint');
    } catch {
      throw new EdgeSignInRequiredError();
    }
    let tokens: { idToken: string; refreshToken: string | undefined };
    try {
      tokens = await this.requestTokens(origin.tokenEndpoint, {
        grant_type: 'refresh_token',
        refresh_token: creds.refreshToken,
        client_id: origin.audience,
      });
    } catch (err) {
      if (err instanceof EdgeSignInRequiredError) {
        // The refresh token was rejected: it is dead, so do not keep presenting it.
        await this.vault.deleteCredentials(EDGE_SESSION_VAULT_ID);
      }
      throw err;
    }
    const claims = this.validateIdToken(tokens.idToken, origin.issuer, origin.audience);
    // Providers that rotate refresh tokens return a new one; others expect the old one to be kept.
    await this.saveSession(tokens.idToken, tokens.refreshToken ?? creds.refreshToken, claims, origin);
    return tokens.idToken;
  }

  async signOut(): Promise<void> {
    this.storage?.removeItem(PENDING_STORAGE_KEY);
    await this.vault.deleteCredentials(EDGE_SESSION_VAULT_ID);
  }

  // ── Edge API ─────────────────────────────────────────────────────────────────────────────

  private async edgeRequest<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const send = async (idToken: string): Promise<Response> =>
      this.fetchImpl(`${this.edgeBaseUrl}${path}`, {
        method: init.method ?? 'GET',
        credentials: 'omit',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${idToken}`,
          ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
    let res = await send(await this.getIdToken());
    if (res.status === 401) {
      res = await send(await this.getIdToken({ forceRefresh: true }));
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: unknown };
      const code = typeof body.error === 'string' ? body.error : 'request_failed';
      if (res.status === 401) throw new EdgeSignInRequiredError();
      throw new EdgeRequestError(res.status, code);
    }
    return (await res.json()) as T;
  }

  fetchIdentity(): Promise<EdgeIdentity> {
    return this.edgeRequest<EdgeIdentity>('/edge/v1/me');
  }

  acceptInvitation(token: string): Promise<{ readonly workspace: EdgeWorkspaceSummary }> {
    return this.edgeRequest('/edge/v1/invitations/accept', { method: 'POST', body: { token } });
  }

  async listMembers(workspaceId: string): Promise<EdgeMember[]> {
    const res = await this.edgeRequest<{ members?: EdgeMember[] }>(
      `/edge/v1/workspaces/${encodeURIComponent(workspaceId)}/members`,
    );
    return Array.isArray(res.members) ? res.members : [];
  }

  /** Owner only. */
  createInvitation(
    workspaceId: string,
    email: string,
    role: 'owner' | 'member',
  ): Promise<EdgeCreatedInvitation> {
    return this.edgeRequest(`/edge/v1/workspaces/${encodeURIComponent(workspaceId)}/invitations`, {
      method: 'POST',
      body: { email, role },
    });
  }

  /** Owner only. The edge refuses to demote the last owner (`409 last_owner`). */
  async setMemberRole(workspaceId: string, userId: string, role: 'owner' | 'member'): Promise<void> {
    await this.edgeRequest(
      `/edge/v1/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
      { method: 'PATCH', body: { role } },
    );
  }

  /** Owners remove anyone; a member may remove only themselves (leave). */
  async removeMember(workspaceId: string, userId: string): Promise<void> {
    await this.edgeRequest(
      `/edge/v1/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    );
  }

  /** Trades the session for a single-use WebSocket ticket, as a `Sec-WebSocket-Protocol` entry. */
  async mintSocketProtocol(workspaceId: string): Promise<string> {
    const res = await this.edgeRequest<{ protocol?: unknown }>('/edge/v1/socket-ticket', {
      method: 'POST',
      body: { workspaceId },
    });
    if (typeof res.protocol !== 'string' || !res.protocol) {
      throw new EdgeRequestError(502, 'invalid_ticket_response');
    }
    return res.protocol;
  }
}

export const edgeSession = new EdgeSession();

/**
 * Tier-1 auth provider for servers reached through the edge. It answers only for servers whose
 * context says `authType: 'cloud'`; for any other server it returns nothing, so the ID token can
 * never be sent to a self-hosted Hermes the user added by URL.
 */
export class EdgeGlassReefAuthProvider implements GlassReefAuthProvider {
  private readonly session: EdgeSession;

  constructor(session: EdgeSession = edgeSession) {
    this.session = session;
  }

  async resolveHeaders(_serverId: string, context?: GlassReefAuthContext): Promise<Record<string, string>> {
    if (context?.authType !== 'cloud') return {};
    return { Authorization: `Bearer ${await this.session.getIdToken()}` };
  }

  async renewCredentials(_serverId: string, context?: GlassReefAuthContext): Promise<void> {
    if (context?.authType !== 'cloud') return;
    await this.session.getIdToken({ forceRefresh: true });
  }

  async resolveSocketProtocols(_serverId: string, context?: GlassReefAuthContext): Promise<string[]> {
    if (context?.authType !== 'cloud' || !context.edgeWorkspaceId) return [];
    return [await this.session.mintSocketProtocol(context.edgeWorkspaceId)];
  }
}

export const edgeAuthProvider = new EdgeGlassReefAuthProvider();
