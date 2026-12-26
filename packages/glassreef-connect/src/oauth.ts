/**
 * OAuth 2.0/2.1 PKCE broker, Offline Sandbox provider, and token refresher for `glassreef-connect`.
 *
 * Supports small-business flagship providers (`google_gmail`, `google_calendar`, `etsy`)
 * plus generic OAuth2 providers, with zero external credentials required when
 * `sandboxMode` (`GLASSREEF_CONNECT_SANDBOX=1`) is enabled.
 */

import crypto from 'node:crypto';
import {
  decryptEnvelopeString,
  encryptEnvelopeString,
  type KeyWrappingProvider,
} from './crypto.js';
import type { ConnectionStore, ConnectorConnectionRecord } from './store.js';

export interface OAuthProviderSpec {
  readonly provider: string;
  readonly displayName: string;
  readonly authorizeEndpoint: string;
  readonly tokenEndpoint: string;
  readonly defaultScopes: readonly string[];
  readonly clientIdEnv: string;
  readonly clientSecretEnv: string;
}

export interface ApiKeyConnectorSpec {
  readonly provider: string;
  readonly displayName: string;
  readonly authType: 'api_key' | 'bearer';
  readonly tokenHint: string;
}

/**
 * Zero-OAuth-app-review connectors using user-supplied API keys or Bearer tokens
 * (AES-256-GCM encrypted in `glassreef-connect` and injected via `agentgateway` `extAuthz`).
 */
export const BUILTIN_API_KEY_CONNECTORS: Readonly<Record<string, ApiKeyConnectorSpec>> = {
  github: {
    provider: 'github',
    displayName: 'GitHub',
    authType: 'api_key',
    tokenHint: 'ghp_... or github_pat_...',
  },
  resend: {
    provider: 'resend',
    displayName: 'Resend Email',
    authType: 'api_key',
    tokenHint: 're_...',
  },
  stripe: {
    provider: 'stripe',
    displayName: 'Stripe',
    authType: 'api_key',
    tokenHint: 'rk_live_... or sk_test_...',
  },
};

export const BUILTIN_OAUTH_PROVIDERS: Readonly<Record<string, OAuthProviderSpec>> = {
  google_gmail: {
    provider: 'google_gmail',
    displayName: 'Business Gmail',
    authorizeEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    defaultScopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.compose',
    ],
    clientIdEnv: 'GLASSREEF_OAUTH_GOOGLE_CLIENT_ID',
    clientSecretEnv: 'GLASSREEF_OAUTH_GOOGLE_CLIENT_SECRET',
  },
  google_calendar: {
    provider: 'google_calendar',
    displayName: 'Google Calendar',
    authorizeEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    defaultScopes: [
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/calendar.events',
    ],
    clientIdEnv: 'GLASSREEF_OAUTH_GOOGLE_CLIENT_ID',
    clientSecretEnv: 'GLASSREEF_OAUTH_GOOGLE_CLIENT_SECRET',
  },
  etsy: {
    provider: 'etsy',
    displayName: 'Etsy Shop',
    authorizeEndpoint: 'https://www.etsy.com/oauth/connect',
    tokenEndpoint: 'https://api.etsy.com/v3/public/oauth/token',
    defaultScopes: ['shops_r', 'transactions_r', 'listings_r', 'listings_w'],
    clientIdEnv: 'GLASSREEF_OAUTH_ETSY_CLIENT_ID',
    clientSecretEnv: 'GLASSREEF_OAUTH_ETSY_CLIENT_SECRET',
  },
};

export interface PendingOAuthState {
  readonly state: string;
  readonly tenantId: string;
  readonly provider: string;
  readonly codeVerifier: string;
  readonly scopes: readonly string[];
  readonly returnUrl: string;
  readonly expiresAtMs: number;
}

export interface ResolvedAccessToken {
  readonly connectionId: string;
  readonly provider: string;
  readonly accessToken: string;
  readonly expiresAt: string;
  readonly externalAccountId: string | null;
}

export interface OAuthBrokerOptions {
  readonly store: ConnectionStore;
  readonly keyWrapper: KeyWrappingProvider;
  readonly publicBaseUrl: string;
  readonly sandboxMode: boolean;
  readonly allowedReturnOrigins?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
}

const MAX_PENDING_STATES = 1000;

const RELATIVE_PROBE_ORIGIN = 'https://glassreef-return.invalid';

export function isSafeReturnUrl(
  candidate: string,
  allowedOrigins: readonly string[],
  options: { readonly allowLoopback?: boolean } = {},
): boolean {
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  // Backslashes are normalised to `/` by WHATWG URL parsers (`/\evil.com` -> `//evil.com`), and
  // control characters enable header/response splitting. Reject both anywhere in the candidate.
  // eslint-disable-next-line no-control-regex
  if (trimmed.includes('\\') || /[\u0000-\u001f\u007f]/.test(trimmed)) return false;
  // Relative path on current web origin: must stay on the same origin after full URL parsing
  // (rejects protocol-relative `//evil.com` and any other origin-escaping form).
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) return false;
    try {
      return new URL(trimmed, RELATIVE_PROBE_ORIGIN).origin === RELATIVE_PROBE_ORIGIN;
    } catch {
      return false;
    }
  }
  // Native mobile OAuth callback scheme
  if (trimmed === 'glassreef://oauth/callback' || trimmed.startsWith('glassreef://oauth/callback?')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      options.allowLoopback === true &&
      (host === 'localhost' || host === '127.0.0.1' || host === '[::1]')
    ) {
      return true;
    }
    return allowedOrigins.includes(parsed.origin.toLowerCase());
  } catch {
    return false;
  }
}

function isLoopbackBaseUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}

export class OAuthBroker {
  private readonly store: ConnectionStore;
  private readonly keyWrapper: KeyWrappingProvider;
  private readonly publicBaseUrl: string;
  private readonly allowedReturnOrigins: readonly string[];
  private readonly allowLoopbackReturn: boolean;
  readonly sandboxMode: boolean;
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly pendingStates = new Map<string, PendingOAuthState>();
  private readonly refreshInFlight = new Map<string, Promise<ResolvedAccessToken>>();

  constructor(options: OAuthBrokerOptions) {
    this.store = options.store;
    this.keyWrapper = options.keyWrapper;
    this.publicBaseUrl = options.publicBaseUrl.replace(/\/+$/, '');
    this.sandboxMode = options.sandboxMode;
    // Arbitrary loopback return URLs are a local-development convenience only.
    this.allowLoopbackReturn = this.sandboxMode || isLoopbackBaseUrl(this.publicBaseUrl);
    this.env = options.env ?? process.env;
    const origins = new Set<string>();
    try {
      origins.add(new URL(this.publicBaseUrl).origin.toLowerCase());
    } catch {
      // ignore invalid base url
    }
    for (const o of options.allowedReturnOrigins ?? []) {
      try {
        origins.add(new URL(o).origin.toLowerCase());
      } catch {
        // ignore invalid origin
      }
    }
    this.allowedReturnOrigins = Array.from(origins);
  }

  private prunePendingStates(): void {
    const now = Date.now();
    for (const [k, v] of this.pendingStates.entries()) {
      if (now > v.expiresAtMs) this.pendingStates.delete(k);
    }
    while (this.pendingStates.size >= MAX_PENDING_STATES) {
      const oldestKey = this.pendingStates.keys().next().value;
      if (!oldestKey) break;
      this.pendingStates.delete(oldestKey);
    }
  }

  startOAuth(params: {
    readonly tenantId: string;
    readonly provider: string;
    readonly scopes?: readonly string[];
    readonly returnUrl?: string;
  }): { readonly authorizeUrl: string; readonly state: string; readonly sandbox: boolean } {
    const spec = BUILTIN_OAUTH_PROVIDERS[params.provider];
    if (!spec) {
      throw new Error(`Unsupported OAuth provider "${params.provider}".`);
    }

    const returnUrl = params.returnUrl ?? '/';
    if (
      !isSafeReturnUrl(returnUrl, this.allowedReturnOrigins, {
        allowLoopback: this.allowLoopbackReturn,
      })
    ) {
      throw new Error('invalid_return_url');
    }

    this.prunePendingStates();

    const state = crypto.randomBytes(24).toString('base64url');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto
      .createHash('sha256')
      .update(codeVerifier)
      .digest()
      .toString('base64url');
    const scopes = params.scopes && params.scopes.length > 0 ? params.scopes : spec.defaultScopes;

    this.pendingStates.set(state, {
      state,
      tenantId: params.tenantId,
      provider: params.provider,
      codeVerifier,
      scopes,
      returnUrl,
      expiresAtMs: Date.now() + 10 * 60 * 1000,
    });

    const redirectUri = `${this.publicBaseUrl}/oauth/callback/${encodeURIComponent(params.provider)}`;

    if (!this.sandboxMode && !this.env[spec.clientIdEnv]) {
      // Never silently downgrade a live deployment to the sandbox consent flow.
      this.pendingStates.delete(state);
      throw new Error('oauth_provider_not_configured');
    }

    if (this.sandboxMode) {
      const url = new URL(`${this.publicBaseUrl}/sandbox/authorize`);
      url.searchParams.set('provider', params.provider);
      url.searchParams.set('state', state);
      url.searchParams.set('scope', scopes.join(' '));
      return { authorizeUrl: url.toString(), state, sandbox: true };
    }

    const url = new URL(spec.authorizeEndpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', this.env[spec.clientIdEnv]!);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('scope', scopes.join(' '));
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    if (params.provider.startsWith('google_')) {
      url.searchParams.set('access_type', 'offline');
      url.searchParams.set('prompt', 'consent');
    }
    return { authorizeUrl: url.toString(), state, sandbox: false };
  }

  async completeCallback(params: {
    readonly provider: string;
    readonly code: string;
    readonly state: string;
  }): Promise<{ readonly connection: ConnectorConnectionRecord; readonly returnUrl: string }> {
    const pending = this.pendingStates.get(params.state);
    this.pendingStates.delete(params.state);
    if (!pending || pending.provider !== params.provider || Date.now() > pending.expiresAtMs) {
      throw new Error('Invalid or expired OAuth state.');
    }

    const spec = BUILTIN_OAUTH_PROVIDERS[params.provider];
    if (!spec) {
      throw new Error(`Unsupported OAuth provider "${params.provider}".`);
    }

    let accessToken: string;
    let refreshToken: string | null;
    let expiresInSec = 3600;
    let externalAccountId: string;
    let accountLabel: string;

    // Sandbox token issuance is gated strictly on the server mode, never on the attacker-controlled
    // shape of the authorization code.
    if (this.sandboxMode) {
      accessToken = `glassreef_sandbox_${params.provider}_${crypto.randomBytes(12).toString('hex')}`;
      refreshToken = `glassreef_sandbox_rt_${crypto.randomBytes(12).toString('hex')}`;
      externalAccountId = `sandbox_${params.provider}_acct`;
      accountLabel =
        params.provider === 'etsy'
          ? 'Sandbox Craft Studio (Etsy)'
          : params.provider === 'google_calendar'
            ? 'owner@sandbox-studio.example (Calendar)'
            : 'owner@sandbox-studio.example (Gmail)';
    } else {
      const clientId = this.env[spec.clientIdEnv];
      const clientSecret = this.env[spec.clientSecretEnv];
      if (!clientId) {
        throw new Error(`Missing ${spec.clientIdEnv} for live OAuth exchange.`);
      }
      const redirectUri = `${this.publicBaseUrl}/oauth/callback/${encodeURIComponent(params.provider)}`;
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code: params.code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: pending.codeVerifier,
      });
      if (clientSecret) form.set('client_secret', clientSecret);

      const res = await fetch(spec.tokenEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: form.toString(),
      });
      if (!res.ok) {
        throw new Error(`OAuth token exchange failed (${res.status}).`);
      }
      const data = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };
      if (!data.access_token) {
        throw new Error('OAuth token response missing access_token.');
      }
      accessToken = data.access_token;
      refreshToken = data.refresh_token ?? null;
      expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
      externalAccountId = `${params.provider}_${crypto.randomBytes(6).toString('hex')}`;
      accountLabel = `${spec.displayName} (Connected)`;
    }

    const existing = this.store.getConnectionByProvider(pending.tenantId, params.provider);
    const connectionId = existing?.id ?? `conn_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const accessAad = `${pending.tenantId}:${connectionId}:access`;
    const refreshAad = `${pending.tenantId}:${connectionId}:refresh`;
    const accessEnv = encryptEnvelopeString(accessToken, this.keyWrapper, accessAad);
    const refreshEnv = refreshToken
      ? encryptEnvelopeString(refreshToken, this.keyWrapper, refreshAad)
      : null;
    // Use the access token's DEK wrapper for simplicity; store refresh encrypted with its own envelope if desired
    // Here we pack both under separate envelopes by storing refresh with its own prefixed DEK or single shared DEK:
    const combinedRefresh = refreshEnv
      ? Buffer.concat([
          Buffer.from([refreshEnv.dekEncrypted.length >> 8, refreshEnv.dekEncrypted.length & 0xff]),
          refreshEnv.dekEncrypted,
          refreshEnv.ciphertext,
        ])
      : null;

    const expiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();
    const connection = this.store.upsertConnection(
      {
        id: connectionId,
        tenantId: pending.tenantId,
        provider: params.provider,
        externalAccountId,
        accountLabel,
        grantedScopes: pending.scopes,
        status: 'connected',
        lastRefreshedAt: new Date().toISOString(),
        lastErrorCode: null,
      },
      {
        connectionId,
        tenantId: pending.tenantId,
        dekEncrypted: accessEnv.dekEncrypted,
        accessTokenEnc: accessEnv.ciphertext,
        refreshTokenEnc: combinedRefresh,
        expiresAt,
      },
    );

    return { connection, returnUrl: pending.returnUrl };
  }

  async resolveFreshToken(tenantId: string, provider: string): Promise<ResolvedAccessToken | null> {
    const conn = this.store.getConnectionByProvider(tenantId, provider);
    if (!conn || conn.status !== 'connected') {
      return null;
    }
    const tokenRow = this.store.getTokens(tenantId, conn.id);
    if (!tokenRow) {
      return null;
    }

    const msLeft = Date.parse(tokenRow.expiresAt) - Date.now();
    if (msLeft > 60_000) {
      const accessToken = decryptEnvelopeString(
        tokenRow.dekEncrypted,
        tokenRow.accessTokenEnc,
        this.keyWrapper,
        `${tenantId}:${conn.id}:access`,
      );
      return {
        connectionId: conn.id,
        provider: conn.provider,
        accessToken,
        expiresAt: tokenRow.expiresAt,
        externalAccountId: conn.externalAccountId,
      };
    }

    return this.refreshSingleFlight(conn, tokenRow.refreshTokenEnc);
  }

  /**
   * Serializes token refreshes per `(tenantId, connectionId)` across both on-demand
   * `resolveFreshToken()` and background `refreshExpiringConnections()` (critical for
   * single-use rotating refresh tokens like Etsy v3).
   */
  private refreshSingleFlight(
    conn: ConnectorConnectionRecord,
    packedRefresh: Buffer | null,
  ): Promise<ResolvedAccessToken> {
    const lockKey = `${conn.tenantId}:${conn.id}`;
    const existing = this.refreshInFlight.get(lockKey);
    if (existing) return existing;

    const promise = this.performRefresh(conn, packedRefresh).finally(() => {
      this.refreshInFlight.delete(lockKey);
    });
    this.refreshInFlight.set(lockKey, promise);
    return promise;
  }

  /** Proactively refreshes all connected tokens expiring within `withinMs` (default 10m). */
  async refreshExpiringConnections(withinMs = 10 * 60 * 1000): Promise<number> {
    const cutoffIso = new Date(Date.now() + withinMs).toISOString();
    const expiring = this.store.listExpiringTokens(cutoffIso);
    let refreshed = 0;
    for (const row of expiring) {
      const conn = this.store.getConnectionById(row.tenantId, row.connectionId);
      if (!conn || conn.status !== 'connected') continue;
      try {
        await this.refreshSingleFlight(conn, row.refreshTokenEnc);
        refreshed += 1;
      } catch {
        // performRefresh already marks connection `needs_reauth` on failure
      }
    }
    return refreshed;
  }

  private async performRefresh(
    conn: ConnectorConnectionRecord,
    packedRefresh: Buffer | null,
  ): Promise<ResolvedAccessToken> {
    if (!packedRefresh || packedRefresh.length < 3) {
      this.store.updateConnectionStatus(conn.tenantId, conn.id, 'needs_reauth', 'missing_refresh_token');
      throw new Error('glassreef_connector_reauth_required');
    }

    const dekLen = ((packedRefresh[0] ?? 0) << 8) | (packedRefresh[1] ?? 0);
    const dekEnc = packedRefresh.subarray(2, 2 + dekLen);
    const rtCipher = packedRefresh.subarray(2 + dekLen);
    const refreshToken = decryptEnvelopeString(
      dekEnc,
      rtCipher,
      this.keyWrapper,
      `${conn.tenantId}:${conn.id}:refresh`,
    );

    let newAccessToken: string;
    let newRefreshToken: string = refreshToken;
    let expiresInSec = 3600;

    if (this.sandboxMode) {
      newAccessToken = `glassreef_sandbox_${conn.provider}_${crypto.randomBytes(12).toString('hex')}`;
      newRefreshToken = `glassreef_sandbox_rt_${crypto.randomBytes(12).toString('hex')}`;
    } else {
      const spec = BUILTIN_OAUTH_PROVIDERS[conn.provider];
      if (!spec) {
        this.store.updateConnectionStatus(conn.tenantId, conn.id, 'needs_reauth', 'unknown_provider');
        throw new Error('glassreef_connector_reauth_required');
      }
      const clientId = this.env[spec.clientIdEnv];
      const clientSecret = this.env[spec.clientSecretEnv];
      const form = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        ...(clientId ? { client_id: clientId } : {}),
        ...(clientSecret ? { client_secret: clientSecret } : {}),
      });
      const res = await fetch(spec.tokenEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: form.toString(),
      });
      if (!res.ok) {
        this.store.updateConnectionStatus(conn.tenantId, conn.id, 'needs_reauth', `refresh_http_${res.status}`);
        throw new Error('glassreef_connector_reauth_required');
      }
      const data = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };
      if (!data.access_token) {
        this.store.updateConnectionStatus(conn.tenantId, conn.id, 'needs_reauth', 'invalid_grant');
        throw new Error('glassreef_connector_reauth_required');
      }
      newAccessToken = data.access_token;
      if (data.refresh_token) newRefreshToken = data.refresh_token;
      if (typeof data.expires_in === 'number') expiresInSec = data.expires_in;
    }

    const accessEnv = encryptEnvelopeString(
      newAccessToken,
      this.keyWrapper,
      `${conn.tenantId}:${conn.id}:access`,
    );
    const refreshEnv = encryptEnvelopeString(
      newRefreshToken,
      this.keyWrapper,
      `${conn.tenantId}:${conn.id}:refresh`,
    );
    const combinedRefresh = Buffer.concat([
      Buffer.from([refreshEnv.dekEncrypted.length >> 8, refreshEnv.dekEncrypted.length & 0xff]),
      refreshEnv.dekEncrypted,
      refreshEnv.ciphertext,
    ]);
    const expiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();

    this.store.updateTokens(conn.tenantId, conn.id, {
      dekEncrypted: accessEnv.dekEncrypted,
      accessTokenEnc: accessEnv.ciphertext,
      refreshTokenEnc: combinedRefresh,
      expiresAt,
    });

    return {
      connectionId: conn.id,
      provider: conn.provider,
      accessToken: newAccessToken,
      expiresAt,
      externalAccountId: conn.externalAccountId,
    };
  }
}
