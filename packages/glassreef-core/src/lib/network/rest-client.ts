/**
 * Hermes Agent REST API client with:
 * - Local relay capability detection and transparent routing
 * - Phase 1 anonymous `/api/status` probing (`credentials: 'omit'`, zero auth headers, no 401 retry)
 * - Phase 2 TOFU `install_id` pinning and duplicate-server / identity-change conflict detection
 * - Coalesced `withValidBearerRetry` (proactive 45s refresh + single-flight Promise + 1-shot 401 retry)
 * - Full REST endpoint coverage (sessions, fenced 409 mutations, audio/speak, cron, kanban, mind/skills/curator, usage, MCP, uploads, files)
 */

import {
  normalizeCronJobsResponse,
  type AudioSpeakResponse,
  type ChatUploadResponse,
  type CronJobDto,
  type CuratorStatusDto,
  type HermesFileItemDto,
  type KanbanBoardResponse,
  type KanbanBoardSummaryDto,
  type KanbanCommentDto,
  type KanbanTaskDetailResponse,
  type KanbanTaskDto,
  type LearningGraphResponse,
  type LoginResponse,
  type McpOAuthFlowSnapshot,
  type McpServerDto,
  type McpTestResult,
  type MutationSnapshotDto,
  type NativeBearerResponse,
  type ProfileSoulResponse,
  type ServerStatusResponse,
  type SessionMessageDto,
  type SessionSearchHitDto,
  type SessionSummaryDto,
  type SkillItemDto,
  type SocketTicketResponse,
  type UsageAnalyticsResponse,
  isJsonObject,
  readBoolean,
  readString,
} from '../protocol/dtos';
import { validateCustomHeaders } from '../protocol/address-parser';
import {
  credentialVault,
  redactSecrets,
  type ServerCredentials,
  type ServerTlsCredentials,
  type WebCredentialVault,
} from '../security/credential-vault';
import {
  getCustomAuthProvider,
  type GlassReefAuthContext,
  sanitizeAuthProviderHeaders,
  type GlassReefAuthProvider,
} from './auth-provider';
import { EdgeSignInRequiredError, edgeAuthProvider } from './edge-session';
import type { SavedServerRow } from '../db/schema';
import { createLocalServerId } from '../db/tenant-guard';

export const PINNED_HERMES_TAG = 'v1.0.7';

export interface HermesVersionCompatibility {
  readonly compatible: boolean;
  readonly pinnedTag: string;
  readonly warning?: string;
}

export function checkHermesVersionCompatibility(
  rawVersion?: string | null,
): HermesVersionCompatibility {
  if (!rawVersion || !rawVersion.trim()) {
    return { compatible: true, pinnedTag: PINNED_HERMES_TAG };
  }
  const match = rawVersion.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) {
    return { compatible: true, pinnedTag: PINNED_HERMES_TAG };
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (major !== 1 || (minor === 0 && patch < 5)) {
    return {
      compatible: false,
      pinnedTag: PINNED_HERMES_TAG,
      warning: `Server version ${rawVersion} is outside the verified GlassReef contract range (>=1.0.5 <2.0.0, pinned ${PINNED_HERMES_TAG}).`,
    };
  }
  return { compatible: true, pinnedTag: PINNED_HERMES_TAG };
}

export interface RelayCapabilities {
  readonly relay: boolean;
  readonly pkceLoopback: boolean;
  readonly defaultApiUrl?: string;
}

export class HttpStatusError extends Error {
  readonly status: number;
  readonly bodyText: string;

  constructor(status: number, message: string, bodyText = '') {
    super(redactSecrets(message));
    this.name = 'HttpStatusError';
    this.status = status;
    this.bodyText = redactSecrets(bodyText);
  }
}

export class TofuIdentityConflictError extends Error {
  readonly serverId: string;
  readonly expectedInstallId: string;
  readonly actualInstallId: string;

  constructor(serverId: string, expectedInstallId: string, actualInstallId: string) {
    super(
      `Server identity changed for ${serverId}: expected install_id=${expectedInstallId}, received ${actualInstallId}`,
    );
    this.name = 'TofuIdentityConflictError';
    this.serverId = serverId;
    this.expectedInstallId = expectedInstallId;
    this.actualInstallId = actualInstallId;
  }
}

export class DuplicateInstallIdError extends Error {
  readonly existingServerId: string;
  readonly existingServerName: string;
  readonly installId: string;

  constructor(existingServerId: string, existingServerName: string, installId: string) {
    super(
      `This server (install_id=${installId}) is already saved as "${existingServerName}".`,
    );
    this.name = 'DuplicateInstallIdError';
    this.existingServerId = existingServerId;
    this.existingServerName = existingServerName;
    this.installId = installId;
  }
}

export interface ServerConnectionTarget {
  readonly id: string;
  readonly baseUrl: string;
  readonly useRelay?: boolean;
  readonly authType?: SavedServerRow['authType'];
  readonly pinnedInstallId?: string;
  /** Workspace id for servers reached through the authenticating edge. */
  readonly edgeWorkspaceId?: string;
}

/** The relay path segment for a server: the edge's workspace id when there is one, else the local id. */
export function relayTargetIdFor(server: Pick<ServerConnectionTarget, 'id' | 'edgeWorkspaceId'>): string {
  return server.edgeWorkspaceId ?? server.id;
}

/** Edge-managed servers always go through the relay, and the relay target is owned by the edge. */
export function isEdgeManagedServer(server: Pick<ServerConnectionTarget, 'authType' | 'edgeWorkspaceId'>): boolean {
  return server.authType === 'cloud' && Boolean(server.edgeWorkspaceId);
}

export interface RelayTlsConfig {
  readonly pfxBase64?: string;
  readonly passphrase?: string;
  readonly certPem?: string;
  readonly keyPem?: string;
  readonly caPem?: string;
}

export function toRelayTlsPayload(
  tls: ServerTlsCredentials | RelayTlsConfig | undefined,
): RelayTlsConfig | undefined {
  if (!tls) {
    return undefined;
  }
  const pfxBase64 = tls.pfxBase64?.trim() || undefined;
  const passphrase = tls.passphrase || undefined;
  const certPem = tls.certPem?.trim() || undefined;
  const keyPem = tls.keyPem?.trim() || undefined;
  const caPem = tls.caPem?.trim() || undefined;
  if (!pfxBase64 && !certPem && !keyPem && !caPem) {
    return undefined;
  }
  return {
    ...(pfxBase64 ? { pfxBase64 } : {}),
    ...(passphrase ? { passphrase } : {}),
    ...(certPem ? { certPem } : {}),
    ...(keyPem ? { keyPem } : {}),
    ...(caPem ? { caPem } : {}),
  };
}

export interface RestClientOptions {
  readonly fetchImpl?: typeof fetch;
  readonly vault?: WebCredentialVault;
  readonly refreshLeadTimeMs?: number;
  readonly authProvider?: GlassReefAuthProvider;
  readonly onUnauthorized?: (serverId: string) => void;
}

const DEFAULT_REFRESH_LEAD_MS = 45_000;

/**
 * Verifies Phase 2 TOFU `install_id` pinning:
 * - Rejects if the same `install_id` is already pinned to a different saved server URL
 * - Throws `TofuIdentityConflictError` if an already-pinned server presents a different `install_id`
 */
export function verifyTofuInstallId(
  targetServer: Pick<SavedServerRow, 'id' | 'pinnedInstallId'>,
  observedInstallId: string | undefined,
  allSavedServers: readonly Pick<SavedServerRow, 'id' | 'name' | 'pinnedInstallId'>[],
): string | undefined {
  const normalized = observedInstallId?.trim();
  if (!normalized) return targetServer.pinnedInstallId;

  if (targetServer.pinnedInstallId && targetServer.pinnedInstallId !== normalized) {
    throw new TofuIdentityConflictError(
      targetServer.id,
      targetServer.pinnedInstallId,
      normalized,
    );
  }

  const duplicate = allSavedServers.find(
    (other) => other.id !== targetServer.id && other.pinnedInstallId === normalized,
  );
  if (duplicate) {
    throw new DuplicateInstallIdError(duplicate.id, duplicate.name, normalized);
  }

  return normalized;
}

/**
 * Detects whether the optional Node local relay server is running alongside
 * this SPA (`GET /api/relay-capabilities`).
 */
export async function detectRelayCapabilities(
  fetchImpl: typeof fetch = fetch,
): Promise<RelayCapabilities> {
  try {
    const response = await fetchImpl('/api/relay-capabilities', {
      method: 'GET',
      cache: 'no-store',
    });
    if (!response.ok) {
      return { relay: false, pkceLoopback: false };
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      return { relay: false, pkceLoopback: false };
    }
    const data: unknown = await response.json();
    if (!isJsonObject(data)) {
      return { relay: false, pkceLoopback: false };
    }
    const browserHostname =
      typeof window !== 'undefined' && typeof window.location?.hostname === 'string'
        ? window.location.hostname.toLowerCase()
        : null;
    const browserIsLoopback =
      browserHostname === null ||
      browserHostname === '' ||
      browserHostname === 'localhost' ||
      browserHostname === '127.0.0.1' ||
      browserHostname === '::1' ||
      browserHostname === '[::1]';
    const browserProtocol =
      typeof window !== 'undefined' && typeof window.location?.protocol === 'string'
        ? window.location.protocol.toLowerCase()
        : null;
    const browserIsHttps = browserProtocol === 'https:';
    const defaultApiUrl = readString(data['defaultApiUrl'])?.trim() || undefined;
    return {
      relay: readBoolean(data['relay']) === true && readBoolean(data['ok']) === true,
      pkceLoopback:
        readBoolean(data['pkceLoopback']) === true && (browserIsLoopback || browserIsHttps),
      ...(defaultApiUrl ? { defaultApiUrl } : {}),
    };
  } catch {
    return { relay: false, pkceLoopback: false };
  }
}

/**
 * Phase 1 anonymous status probe:
 * MUST send `credentials: 'omit'`, ZERO `Authorization` or `X-Hermes-Session-Token`
 * headers, and NEVER retry on 401.
 */
export async function fetchStatusAnonymously(
  baseUrl: string,
  options: {
    readonly fetchImpl?: typeof fetch;
    readonly customHeaders?: Record<string, string>;
    readonly tls?: ServerTlsCredentials | RelayTlsConfig;
    readonly signal?: AbortSignal;
    readonly useRelay?: boolean;
  } = {},
): Promise<ServerStatusResponse> {
  const fetchFn = options.fetchImpl ?? fetch;
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const sanitizedCustom = options.customHeaders
    ? validateCustomHeaders(options.customHeaders).sanitized
    : {};
  const tlsPayload = toRelayTlsPayload(options.tls);

  let probeId: string | null = null;
  let statusUrl = `${cleanBase}/api/status`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  try {
    if (options.useRelay) {
      probeId = `probe-${createLocalServerId()}`;
      const regRes = await fetchFn('/api/relay/targets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverId: probeId,
          baseUrl: cleanBase,
          customHeaders: sanitizedCustom,
          ...(tlsPayload ? { tls: tlsPayload } : {}),
        }),
        signal: options.signal,
      });
      if (!regRes.ok) {
        const text = await regRes.text().catch(() => '');
        throw new HttpStatusError(
          regRes.status,
          `Relay target registration failed (HTTP ${regRes.status})`,
          text,
        );
      }
      statusUrl = `/api/relay/${encodeURIComponent(probeId)}/api/status`;
    } else {
      Object.assign(headers, sanitizedCustom);
    }

    const response = await fetchFn(statusUrl, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      headers,
      signal: options.signal,
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new HttpStatusError(
        response.status,
        `Anonymous status probe failed (HTTP ${response.status})`,
        text,
      );
    }

    return (await response.json()) as ServerStatusResponse;
  } finally {
    if (probeId) {
      void fetchFn(`/api/relay/targets/${encodeURIComponent(probeId)}`, {
        method: 'DELETE',
      }).catch(() => undefined);
    }
  }
}

export class HermesRestClient {
  private readonly fetchFn: typeof fetch;
  private readonly vault: WebCredentialVault;
  private readonly refreshLeadTimeMs: number;
  private readonly authProvider?: GlassReefAuthProvider;
  private onUnauthorized?: (serverId: string) => void;
  private readonly inFlightRefreshes = new Map<string, Promise<ServerCredentials>>();
  private readonly inFlightPasswordLogins = new Map<string, Promise<ServerCredentials>>();

  constructor(options: RestClientOptions = {}) {
    this.fetchFn = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.vault = options.vault ?? credentialVault;
    this.refreshLeadTimeMs = options.refreshLeadTimeMs ?? DEFAULT_REFRESH_LEAD_MS;
    this.authProvider = options.authProvider;
    this.onUnauthorized = options.onUnauthorized;
  }

  setOnUnauthorizedHandler(handler?: (serverId: string) => void): void {
    this.onUnauthorized = handler;
  }

  /**
   * Cloud servers always use the built-in edge provider, whatever is registered globally, so the
   * ID token goes to edge-managed servers only and a custom provider cannot replace it there.
   */
  private resolveCustomAuthProvider(server?: ServerConnectionTarget): GlassReefAuthProvider | null {
    if (server && isEdgeManagedServer(server)) {
      return this.authProvider ?? edgeAuthProvider;
    }
    return this.authProvider ?? getCustomAuthProvider();
  }

  private authContextFor(server: ServerConnectionTarget, profile?: string): GlassReefAuthContext {
    return {
      serverId: server.id,
      baseUrl: server.baseUrl,
      ...(profile ? { profile } : {}),
      ...(server.authType ? { authType: server.authType } : {}),
      ...(server.edgeWorkspaceId ? { edgeWorkspaceId: server.edgeWorkspaceId } : {}),
    };
  }

  /** Extra WebSocket subprotocols the active auth provider wants on the gateway handshake. */
  async resolveSocketProtocols(server: ServerConnectionTarget, profile?: string): Promise<string[]> {
    const provider = this.resolveCustomAuthProvider(server);
    if (!provider?.resolveSocketProtocols) return [];
    const protocols = await provider.resolveSocketProtocols(server.id, this.authContextFor(server, profile));
    // RFC 6455 subprotocol names are HTTP tokens; anything else would break the handshake.
    return protocols.filter((p) => /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(p));
  }

  buildEndpointUrl(server: ServerConnectionTarget, path: string): string {
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    if (server.useRelay || isEdgeManagedServer(server)) {
      return `/api/relay/${encodeURIComponent(relayTargetIdFor(server))}${cleanPath}`;
    }
    return `${server.baseUrl.replace(/\/+$/, '')}${cleanPath}`;
  }

  async registerRelayTarget(
    serverId: string,
    baseUrl: string,
    customHeaders: Record<string, string> = {},
    inheritCookiesFrom?: string,
    tls?: ServerTlsCredentials | RelayTlsConfig,
  ): Promise<void> {
    const validated = validateCustomHeaders(customHeaders);
    if (!validated.valid) {
      throw new Error(validated.errors.join(' '));
    }
    const tlsPayload = toRelayTlsPayload(tls);
    const response = await this.fetchFn('/api/relay/targets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serverId,
        baseUrl,
        customHeaders: validated.sanitized,
        ...(inheritCookiesFrom ? { inheritCookiesFrom } : {}),
        ...(tlsPayload ? { tls: tlsPayload } : {}),
      }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new HttpStatusError(
        response.status,
        `Failed to register relay target (HTTP ${response.status})`,
        text,
      );
    }
  }

  async unregisterRelayTarget(serverId: string): Promise<void> {
    await this.fetchFn(`/api/relay/targets/${encodeURIComponent(serverId)}`, {
      method: 'DELETE',
    }).catch(() => undefined);
  }

  /**
   * Computes `expiresAtMs` from a `NativeBearerResponse`.
   */
  private computeExpiresAtMs(resp: NativeBearerResponse): number | undefined {
    if (typeof resp.expires_at === 'number' && Number.isFinite(resp.expires_at)) {
      return resp.expires_at < 1_000_000_000_000
        ? resp.expires_at * 1000
        : resp.expires_at;
    }
    if (typeof resp.expires_in === 'number' && Number.isFinite(resp.expires_in)) {
      return Date.now() + resp.expires_in * 1000;
    }
    return undefined;
  }

  /**
   * Single-flight coalesced refresh per `server.id`. Concurrent callers share
   * the same in-flight refresh Promise.
   */
  async refreshBearerToken(server: ServerConnectionTarget): Promise<ServerCredentials> {
    const existingPromise = this.inFlightRefreshes.get(server.id);
    if (existingPromise) {
      return existingPromise;
    }

    const refreshPromise = (async (): Promise<ServerCredentials> => {
      const creds = await this.vault.loadCredentials(server.id);
      if (!creds?.refreshToken) {
        throw new HttpStatusError(401, 'Session expired and no refresh token is available.');
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...creds.customHeaders,
      };

      const url = this.buildEndpointUrl(server, '/auth/native/refresh');
      const response = await this.fetchFn(url, {
        method: 'POST',
        credentials: 'omit',
        headers,
        body: JSON.stringify({
          refresh_token: creds.refreshToken,
          provider: creds.provider ?? '',
        }),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new HttpStatusError(
          response.status,
          `Token refresh failed (HTTP ${response.status})`,
          text,
        );
      }

      const payload = (await response.json()) as NativeBearerResponse;
      if (!payload.access_token) {
        throw new HttpStatusError(401, 'Token refresh did not return an access_token.');
      }

      const updated: ServerCredentials = {
        ...creds,
        accessToken: payload.access_token,
        refreshToken: payload.refresh_token ?? creds.refreshToken,
        provider: payload.provider ?? creds.provider,
        userId: payload.user_id ?? creds.userId,
        expiresAtMs: this.computeExpiresAtMs(payload),
      };

      await this.vault.saveCredentials(server.id, updated);
      return updated;
    })();

    this.inFlightRefreshes.set(server.id, refreshPromise);
    try {
      return await refreshPromise;
    } finally {
      this.inFlightRefreshes.delete(server.id);
    }
  }

  private buildAuthHeaders(
    creds: ServerCredentials | null,
    extraHeaders?: Record<string, string>,
    providerHeaders?: Record<string, string>,
  ): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (creds?.customHeaders) {
      const validated = validateCustomHeaders(creds.customHeaders);
      Object.assign(headers, validated.sanitized);
    }
    if (extraHeaders) {
      Object.assign(headers, extraHeaders);
    }
    if (creds?.accessToken) {
      headers['Authorization'] = `Bearer ${creds.accessToken}`;
    } else if (creds?.sessionToken) {
      headers['X-Hermes-Session-Token'] = creds.sessionToken;
    }
    if (providerHeaders) {
      Object.assign(headers, sanitizeAuthProviderHeaders(providerHeaders));
    }
    return headers;
  }

  /**
   * Single-flight coalesced password session re-login per `server.id`.
   * Re-registers the local relay target (recovering across Vite dev-server restarts)
   * and re-populates the relay's upstream `HttpOnly` session cookie jar.
   */
  private async recoverPasswordSession(
    server: ServerConnectionTarget,
  ): Promise<ServerCredentials | null> {
    const existing = this.inFlightPasswordLogins.get(server.id);
    if (existing) {
      return existing;
    }

    const creds = await this.vault.loadCredentials(server.id);
    if (!creds?.password) {
      return null;
    }

    const loginPromise = (async (): Promise<ServerCredentials> => {
      if (server.useRelay && !isEdgeManagedServer(server)) {
        await this.registerRelayTarget(
          server.id,
          server.baseUrl,
          creds.customHeaders ?? {},
          undefined,
          creds.tls,
        );
      }
      const loginResp = await this.passwordLogin(
        server,
        creds.username?.trim() || 'admin',
        creds.password!,
        creds.provider || 'basic',
      );
      const updated: ServerCredentials = {
        ...creds,
        ...(loginResp.access_token ? { accessToken: loginResp.access_token } : {}),
        ...(loginResp.refresh_token ? { refreshToken: loginResp.refresh_token } : {}),
        ...(loginResp.session_token ? { sessionToken: loginResp.session_token } : {}),
        ...(this.computeExpiresAtMs(loginResp) !== undefined
          ? { expiresAtMs: this.computeExpiresAtMs(loginResp) }
          : {}),
      };
      await this.vault.saveCredentials(server.id, updated);
      return updated;
    })();

    this.inFlightPasswordLogins.set(server.id, loginPromise);
    try {
      return await loginPromise;
    } finally {
      this.inFlightPasswordLogins.delete(server.id);
    }
  }

  /**
   * Executes an authenticated HTTP request with:
   * - Optional Tier-1 `GlassReefAuthProvider` header resolution
   * - Proactive bearer refresh 45s before `expiresAtMs`
   * - Coalesced single-flight refresh or password-cookie recovery per server
   * - Automatic relay target re-registration on Vite dev-server restart (`404 unknown_target`)
   * - `onUnauthorized` notification when an unrecoverable `401` occurs
   */
  async withValidBearerRetry(
    server: ServerConnectionTarget,
    path: string,
    init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> } = {},
  ): Promise<Response> {
    let creds = await this.vault.loadCredentials(server.id);

    // Proactive refresh if access token expires within lead time
    if (
      creds?.accessToken &&
      creds.refreshToken &&
      creds.expiresAtMs !== undefined &&
      Date.now() + this.refreshLeadTimeMs >= creds.expiresAtMs
    ) {
      try {
        creds = await this.refreshBearerToken(server);
      } catch (err) {
        if (err instanceof HttpStatusError && err.status === 401) {
          this.onUnauthorized?.(server.id);
        }
        throw err;
      }
    }

    const customProvider = this.resolveCustomAuthProvider(server);
    let providerHeaders: Record<string, string> | undefined;
    try {
      providerHeaders = customProvider
        ? await customProvider.resolveHeaders(server.id, this.authContextFor(server))
        : undefined;
    } catch (err) {
      // No cloud session at all: same outcome as the server answering 401.
      if (err instanceof EdgeSignInRequiredError) {
        this.onUnauthorized?.(server.id);
        throw new HttpStatusError(401, 'Sign in again to continue', '');
      }
      throw err;
    }

    const url = this.buildEndpointUrl(server, path);
    let firstResponse = await this.fetchFn(url, {
      ...init,
      credentials: 'omit',
      headers: this.buildAuthHeaders(creds, init.headers, providerHeaders),
    });

    // If Vite / relay restarted in dev mode, `/api/relay/<id>/...` returns 404 `{ error: "unknown_target" }`.
    // Transparently re-register the target (and re-login if password-authed) and retry once!
    if (server.useRelay && !isEdgeManagedServer(server) && firstResponse.status === 404) {
      const cloneText = await firstResponse.clone().text().catch(() => '');
      if (cloneText.includes('"unknown_target"')) {
        await this.registerRelayTarget(
          server.id,
          server.baseUrl,
          creds?.customHeaders ?? {},
          undefined,
          creds?.tls,
        );
        if (creds?.password) {
          const recovered = await this.recoverPasswordSession(server).catch(() => null);
          if (recovered) creds = recovered;
        }
        firstResponse = await this.fetchFn(url, {
          ...init,
          credentials: 'omit',
          headers: this.buildAuthHeaders(creds, init.headers, providerHeaders),
        });
      }
    }

    if (firstResponse.status !== 401) {
      return firstResponse;
    }

    // Edge-managed server: the edge rejected the ID token. Renew it once and retry; if the session
    // cannot be renewed the user has to sign in again.
    if (isEdgeManagedServer(server) && customProvider?.renewCredentials) {
      try {
        await customProvider.renewCredentials(server.id, this.authContextFor(server));
        const renewedHeaders = await customProvider.resolveHeaders(server.id, this.authContextFor(server));
        const renewedResponse = await this.fetchFn(url, {
          ...init,
          credentials: 'omit',
          headers: this.buildAuthHeaders(creds, init.headers, renewedHeaders),
        });
        if (renewedResponse.status === 401) this.onUnauthorized?.(server.id);
        return renewedResponse;
      } catch {
        this.onUnauthorized?.(server.id);
        return firstResponse;
      }
    }

    // 1-shot reactive recovery on 401: try PKCE refresh token first, then saved password re-login
    let recoveredCreds: ServerCredentials | null = null;
    if (creds?.refreshToken) {
      try {
        recoveredCreds = await this.refreshBearerToken(server);
      } catch (err) {
        if (err instanceof HttpStatusError && err.status === 401) {
          this.onUnauthorized?.(server.id);
        }
        throw err;
      }
    } else if (creds?.password) {
      recoveredCreds = await this.recoverPasswordSession(server).catch(() => null);
    }

    if (!recoveredCreds) {
      this.onUnauthorized?.(server.id);
      return firstResponse;
    }

    const retryProviderHeaders = customProvider
      ? await customProvider.resolveHeaders(server.id, this.authContextFor(server))
      : undefined;
    const retryResponse = await this.fetchFn(url, {
      ...init,
      credentials: 'omit',
      headers: this.buildAuthHeaders(recoveredCreds, init.headers, retryProviderHeaders),
    });
    if (retryResponse.status === 401) {
      this.onUnauthorized?.(server.id);
    }
    return retryResponse;
  }

  private async requestJson<T>(
    server: ServerConnectionTarget,
    path: string,
    init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> } = {},
  ): Promise<T> {
    const response = await this.withValidBearerRetry(server, path, init);
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      const fallback = `Request to ${path} failed (HTTP ${response.status})`;
      let readable = fallback;
      if (text) {
        try {
          const parsed = JSON.parse(text) as Record<string, unknown>;
          const detail = parsed.detail;
          if (typeof detail === 'string' && detail.trim()) {
            readable = detail.trim();
          } else if (detail && typeof detail === 'object') {
            const dObj = detail as Record<string, unknown>;
            if (Array.isArray(dObj.violations) && dObj.violations.length > 0) {
              readable = dObj.violations.map((v) => String(v)).join(' ');
            } else if (typeof dObj.message === 'string' && dObj.message.trim()) {
              readable = dObj.message.trim();
            }
          } else if (typeof parsed.error === 'string' && parsed.error.trim()) {
            readable = parsed.error.trim();
          } else if (typeof parsed.message === 'string' && parsed.message.trim()) {
            readable = parsed.message.trim();
          }
        } catch {
          // Non-JSON error body; keep fallback
        }
      }
      throw new HttpStatusError(response.status, readable, text);
    }
    return (await response.json()) as T;
  }

  // --- Auth & Status ---

  async fetchAuthenticatedStatus(server: ServerConnectionTarget): Promise<ServerStatusResponse> {
    return this.requestJson<ServerStatusResponse>(server, '/api/status', {
      method: 'GET',
      cache: 'no-store',
    });
  }

  async passwordLogin(
    server: ServerConnectionTarget,
    username: string,
    password: string,
    provider = 'basic',
  ): Promise<LoginResponse> {
    const creds = await this.vault.loadCredentials(server.id);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...creds?.customHeaders,
    };
    const url = this.buildEndpointUrl(server, '/auth/password-login');
    const response = await this.fetchFn(url, {
      method: 'POST',
      credentials: 'omit',
      headers,
      body: JSON.stringify({ provider, username, password, next: '' }),
    });
    const data = (await response.json().catch(() => ({ ok: false }))) as LoginResponse;
    if (!response.ok || !data.ok) {
      throw new HttpStatusError(
        response.status,
        data.error ?? `Password login failed (HTTP ${response.status})`,
      );
    }
    return data;
  }

  /**
   * Signs out of a self-hosted server by calling `POST /auth/logout` (clearing any
   * `reef_session` HttpOnly cookie) and returning Keycloak's `end_session_url` if available.
   */
  async logoutServer(
    server: ServerConnectionTarget,
    postLogoutRedirectUri?: string,
  ): Promise<{ readonly ok: boolean; readonly end_session_url?: string | null }> {
    const creds = await this.vault.loadCredentials(server.id);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...creds?.customHeaders,
    };
    const url = this.buildEndpointUrl(server, '/auth/logout');
    try {
      const response = await this.fetchFn(url, {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify(
          postLogoutRedirectUri ? { post_logout_redirect_uri: postLogoutRedirectUri } : {},
        ),
      });
      if (!response.ok) return { ok: false };
      const data = (await response.json().catch(() => ({ ok: true }))) as {
        ok?: boolean;
        end_session_url?: string | null;
      };
      return { ok: Boolean(data.ok ?? true), end_session_url: data.end_session_url ?? null };
    } catch {
      return { ok: false };
    }
  }

  /**
   * Mints a single-use WebSocket ticket via `/api/webapp/socket-ticket`,
   * falling back to `/api/auth/ws-ticket` on older Hermes servers.
   */
  async mintSocketTicket(server: ServerConnectionTarget, profile?: string): Promise<string> {
    const customProvider = this.resolveCustomAuthProvider(server);
    if (customProvider?.mintSocketTicket) {
      const customTicket = await customProvider.mintSocketTicket(server.id, 'gateway', profile);
      if (typeof customTicket === 'string' && customTicket.trim().length > 0) {
        return customTicket.trim();
      }
    }

    const params = new URLSearchParams({ socket: 'gateway' });
    if (profile && profile.trim().length > 0) {
      params.set('profile', profile.trim());
    }

    const primaryPath = `/api/webapp/socket-ticket?${params.toString()}`;
    const primaryResp = await this.withValidBearerRetry(server, primaryPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });

    if (primaryResp.ok) {
      const data = (await primaryResp.json()) as SocketTicketResponse;
      if (data.ticket) return data.ticket;
    }

    if (primaryResp.status !== 404 && primaryResp.status !== 405) {
      const text = await primaryResp.text().catch(() => '');
      throw new HttpStatusError(
        primaryResp.status,
        `Socket ticket request failed (HTTP ${primaryResp.status})`,
        text,
      );
    }

    const fallbackParams = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    const fallbackResp = await this.withValidBearerRetry(
      server,
      `/api/auth/ws-ticket${fallbackParams}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' } },
    );

    if (!fallbackResp.ok) {
      const text = await fallbackResp.text().catch(() => '');
      throw new HttpStatusError(
        fallbackResp.status,
        `Fallback socket ticket request failed (HTTP ${fallbackResp.status})`,
        text,
      );
    }

    const fallbackData = (await fallbackResp.json()) as SocketTicketResponse;
    if (!fallbackData.ticket) {
      throw new Error('Server returned an empty WebSocket ticket.');
    }
    return fallbackData.ticket;
  }

  // --- Server-Voice Read-Aloud ---

  async speakText(
    server: ServerConnectionTarget,
    text: string,
    profile?: string,
  ): Promise<AudioSpeakResponse> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    return this.requestJson<AudioSpeakResponse>(server, `/api/audio/speak${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
  }

  // --- Sessions & Fenced Mutations ---

  async listSessions(
    server: ServerConnectionTarget,
    profile?: string,
    options: { readonly includeArchived?: boolean; readonly limit?: number } = {},
  ): Promise<SessionSummaryDto[]> {
    const params = new URLSearchParams();
    if (profile) params.set('profile', profile);
    params.set('archived', options.includeArchived ? 'include' : 'exclude');
    if (options.limit) params.set('limit', String(options.limit));
    const qs = params.toString();
    const raw = await this.requestJson<unknown>(server, `/api/sessions${qs ? `?${qs}` : ''}`, {
      method: 'GET',
    });
    if (Array.isArray(raw)) return raw as SessionSummaryDto[];
    if (isJsonObject(raw) && Array.isArray(raw['sessions'])) {
      return raw['sessions'] as SessionSummaryDto[];
    }
    return [];
  }

  async getSessionMessages(
    server: ServerConnectionTarget,
    sessionId: string,
    profile?: string,
    limit = 150,
  ): Promise<SessionMessageDto[]> {
    const params = new URLSearchParams({
      limit: String(limit),
      order: 'latest',
      include_compacted: 'true',
      inline_images: 'false',
    });
    if (profile) params.set('profile', profile);
    const raw = await this.requestJson<unknown>(
      server,
      `/api/sessions/${encodeURIComponent(sessionId)}/messages?${params.toString()}`,
      { method: 'GET' },
    );
    if (Array.isArray(raw)) return raw as SessionMessageDto[];
    if (isJsonObject(raw) && Array.isArray(raw['messages'])) {
      return raw['messages'] as SessionMessageDto[];
    }
    return [];
  }

  async searchSessions(
    server: ServerConnectionTarget,
    query: string,
    profile?: string,
    limit = 30,
  ): Promise<SessionSearchHitDto[]> {
    const params = new URLSearchParams({ q: query, limit: String(limit) });
    if (profile) params.set('profile', profile);
    const data = await this.requestJson<{ results?: SessionSearchHitDto[] }>(
      server,
      `/api/sessions/search?${params.toString()}`,
      { method: 'GET' },
    );
    return data.results ?? [];
  }

  /**
   * Fenced `PATCH /api/sessions/:id` with automatic 409 snapshot retry.
   */
  async patchSession(
    server: ServerConnectionTarget,
    sessionId: string,
    patch: {
      readonly title?: string;
      readonly pinned?: boolean;
      readonly archived?: boolean;
      readonly expected_revision?: number;
    },
    profile?: string,
  ): Promise<MutationSnapshotDto> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    const path = `/api/sessions/${encodeURIComponent(sessionId)}${query}`;

    const sendPatch = async (body: Record<string, unknown>): Promise<Response> =>
      this.withValidBearerRetry(server, path, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    let response = await sendPatch({ ...patch });
    if (response.status === 409) {
      const conflictBody = (await response.json().catch(() => ({}))) as MutationSnapshotDto;
      const latestRevision = conflictBody.revision;
      if (latestRevision !== undefined) {
        response = await sendPatch({
          ...patch,
          expected_revision: latestRevision,
        });
      }
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new HttpStatusError(
        response.status,
        `Failed to update session ${sessionId} (HTTP ${response.status})`,
        text,
      );
    }

    return (await response.json().catch(() => ({ session_id: sessionId }))) as MutationSnapshotDto;
  }

  /**
   * Fenced `DELETE /api/sessions/:id` with automatic 409 snapshot retry.
   */
  async deleteSession(
    server: ServerConnectionTarget,
    sessionId: string,
    options: { readonly profile?: string; readonly expectedRevision?: number } = {},
  ): Promise<MutationSnapshotDto> {
    const buildPath = (revision?: number): string => {
      const params = new URLSearchParams();
      if (options.profile) params.set('profile', options.profile);
      if (revision !== undefined) params.set('expected_revision', String(revision));
      const qs = params.toString();
      return `/api/sessions/${encodeURIComponent(sessionId)}${qs ? `?${qs}` : ''}`;
    };

    let response = await this.withValidBearerRetry(
      server,
      buildPath(options.expectedRevision),
      { method: 'DELETE' },
    );

    if (response.status === 409) {
      const conflictBody = (await response.json().catch(() => ({}))) as MutationSnapshotDto;
      if (conflictBody.revision !== undefined) {
        response = await this.withValidBearerRetry(
          server,
          buildPath(conflictBody.revision),
          { method: 'DELETE' },
        );
      }
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new HttpStatusError(
        response.status,
        `Failed to delete session ${sessionId} (HTTP ${response.status})`,
        text,
      );
    }

    return (await response.json().catch(() => ({ session_id: sessionId }))) as MutationSnapshotDto;
  }

  // --- Cron Jobs (Schedules) ---

  async listCronJobs(server: ServerConnectionTarget, profile?: string): Promise<CronJobDto[]> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    const raw = await this.requestJson<unknown>(server, `/api/cron/jobs${query}`, {
      method: 'GET',
    });
    return normalizeCronJobsResponse(raw);
  }

  async createCronJob(
    server: ServerConnectionTarget,
    payload: {
      readonly name: string;
      readonly prompt: string;
      readonly schedule: string | Record<string, unknown>;
      readonly profile?: string;
    },
  ): Promise<CronJobDto> {
    const query = payload.profile ? `?profile=${encodeURIComponent(payload.profile)}` : '';
    return this.requestJson<CronJobDto>(server, `/api/cron/jobs${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  async updateCronJob(
    server: ServerConnectionTarget,
    jobId: string,
    payload: Record<string, unknown>,
    profile?: string,
  ): Promise<CronJobDto> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    return this.requestJson<CronJobDto>(
      server,
      `/api/cron/jobs/${encodeURIComponent(jobId)}${query}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );
  }

  async deleteCronJob(
    server: ServerConnectionTarget,
    jobId: string,
    profile?: string,
  ): Promise<void> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    await this.requestJson<unknown>(
      server,
      `/api/cron/jobs/${encodeURIComponent(jobId)}${query}`,
      { method: 'DELETE' },
    );
  }

  async runCronJobNow(
    server: ServerConnectionTarget,
    jobId: string,
    profile?: string,
  ): Promise<void> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    try {
      await this.requestJson<unknown>(
        server,
        `/api/cron/jobs/${encodeURIComponent(jobId)}/trigger${query}`,
        { method: 'POST' },
      );
    } catch (err) {
      if (err instanceof HttpStatusError && err.status === 404) {
        await this.requestJson<unknown>(
          server,
          `/api/cron/jobs/${encodeURIComponent(jobId)}/run${query}`,
          { method: 'POST' },
        );
        return;
      }
      throw err;
    }
  }

  async setCronJobPaused(
    server: ServerConnectionTarget,
    jobId: string,
    paused: boolean,
    profile?: string,
  ): Promise<void> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    const action = paused ? 'pause' : 'resume';
    await this.requestJson<unknown>(
      server,
      `/api/cron/jobs/${encodeURIComponent(jobId)}/${action}${query}`,
      { method: 'POST' },
    );
  }

  // --- Kanban Plugin ---

  async listKanbanBoards(
    server: ServerConnectionTarget,
  ): Promise<{ boards: KanbanBoardSummaryDto[]; current?: string }> {
    return this.requestJson<{ boards: KanbanBoardSummaryDto[]; current?: string }>(
      server,
      '/api/plugins/kanban/boards',
      { method: 'GET' },
    );
  }

  async createKanbanBoard(
    server: ServerConnectionTarget,
    payload: {
      readonly slug: string;
      readonly name?: string;
      readonly description?: string;
      readonly switch?: boolean;
    },
  ): Promise<{ board: KanbanBoardSummaryDto; current?: string }> {
    return this.requestJson<{ board: KanbanBoardSummaryDto; current?: string }>(
      server,
      '/api/plugins/kanban/boards',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: payload.slug,
          ...(payload.name ? { name: payload.name } : {}),
          ...(payload.description ? { description: payload.description } : {}),
          ...(payload.switch !== undefined ? { switch: payload.switch } : {}),
        }),
      },
    );
  }

  async getKanbanBoard(
    server: ServerConnectionTarget,
    boardSlug?: string,
  ): Promise<KanbanBoardResponse> {
    const query = boardSlug ? `?board=${encodeURIComponent(boardSlug)}` : '';
    return this.requestJson<KanbanBoardResponse>(
      server,
      `/api/plugins/kanban/board${query}`,
      { method: 'GET' },
    );
  }

  async createKanbanTask(
    server: ServerConnectionTarget,
    payload: {
      readonly title: string;
      readonly body?: string;
      readonly status?: string;
      readonly triage?: boolean;
      readonly assignee?: string;
      readonly boardSlug?: string;
    },
  ): Promise<KanbanTaskDto> {
    const query = payload.boardSlug ? `?board=${encodeURIComponent(payload.boardSlug)}` : '';
    const raw = await this.requestJson<KanbanTaskDto | { readonly task?: KanbanTaskDto }>(
      server,
      `/api/plugins/kanban/tasks${query}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: payload.title,
          body: payload.body,
          status: payload.status,
          triage: payload.triage ?? false,
          assignee: payload.assignee,
        }),
      },
    );
    if (raw && typeof raw === 'object' && 'task' in raw && raw.task) {
      return raw.task;
    }
    return raw as KanbanTaskDto;
  }

  async updateKanbanTask(
    server: ServerConnectionTarget,
    taskId: string,
    patch: {
      readonly status?: string;
      readonly assignee?: string;
      readonly title?: string;
      readonly body?: string;
    },
    boardSlug?: string,
  ): Promise<KanbanTaskDto> {
    const query = boardSlug ? `?board=${encodeURIComponent(boardSlug)}` : '';
    const raw = await this.requestJson<KanbanTaskDto | { readonly task?: KanbanTaskDto }>(
      server,
      `/api/plugins/kanban/tasks/${encodeURIComponent(taskId)}${query}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
    );
    if (raw && typeof raw === 'object' && 'task' in raw && raw.task) {
      return raw.task;
    }
    return raw as KanbanTaskDto;
  }

  async getKanbanTaskDetail(
    server: ServerConnectionTarget,
    taskId: string,
    boardSlug?: string,
  ): Promise<KanbanTaskDetailResponse> {
    const query = boardSlug ? `?board=${encodeURIComponent(boardSlug)}` : '';
    return this.requestJson<KanbanTaskDetailResponse>(
      server,
      `/api/plugins/kanban/tasks/${encodeURIComponent(taskId)}${query}`,
      { method: 'GET' },
    );
  }

  async createKanbanComment(
    server: ServerConnectionTarget,
    taskId: string,
    body: string,
    boardSlug?: string,
  ): Promise<KanbanCommentDto> {
    const query = boardSlug ? `?board=${encodeURIComponent(boardSlug)}` : '';
    return this.requestJson<KanbanCommentDto>(
      server,
      `/api/plugins/kanban/tasks/${encodeURIComponent(taskId)}/comments${query}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      },
    );
  }

  async deleteKanbanTask(
    server: ServerConnectionTarget,
    taskId: string,
    boardSlug?: string,
  ): Promise<{ ok?: boolean; deleted?: string }> {
    const query = boardSlug ? `?board=${encodeURIComponent(boardSlug)}` : '';
    return this.requestJson<{ ok?: boolean; deleted?: string }>(
      server,
      `/api/plugins/kanban/tasks/${encodeURIComponent(taskId)}${query}`,
      { method: 'DELETE' },
    );
  }

  async stopKanbanTaskRun(
    server: ServerConnectionTarget,
    taskId: string,
    boardSlug?: string,
    runId?: string | number,
  ): Promise<void> {
    const query = boardSlug ? `?board=${encodeURIComponent(boardSlug)}` : '';
    const body = JSON.stringify({ reason: 'Stopped by operator' });
    if (runId !== undefined && runId !== null && String(runId).trim().length > 0) {
      await this.requestJson<unknown>(
        server,
        `/api/plugins/kanban/runs/${encodeURIComponent(String(runId))}/terminate${query}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        },
      );
      return;
    }
    await this.requestJson<unknown>(
      server,
      `/api/plugins/kanban/tasks/${encodeURIComponent(taskId)}/reclaim${query}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      },
    );
  }

  // --- Mind: Soul, Learning Graph, Skills & Curator ---

  async getProfileSoul(
    server: ServerConnectionTarget,
    profile: string,
  ): Promise<ProfileSoulResponse> {
    return this.requestJson<ProfileSoulResponse>(
      server,
      `/api/profiles/${encodeURIComponent(profile)}/soul`,
      { method: 'GET' },
    );
  }

  async updateProfileSoul(
    server: ServerConnectionTarget,
    profile: string,
    content: string,
  ): Promise<void> {
    await this.requestJson<unknown>(
      server,
      `/api/profiles/${encodeURIComponent(profile)}/soul`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      },
    );
  }

  async updateProfileDescription(
    server: ServerConnectionTarget,
    profile: string,
    description: string,
  ): Promise<void> {
    await this.requestJson<unknown>(
      server,
      `/api/profiles/${encodeURIComponent(profile)}/description`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description }),
      },
    );
  }

  async getLearningGraph(
    server: ServerConnectionTarget,
    profile?: string,
  ): Promise<LearningGraphResponse> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    return this.requestJson<LearningGraphResponse>(server, `/api/learning/graph${query}`, {
      method: 'GET',
    });
  }

  async editLearningNode(
    server: ServerConnectionTarget,
    id: string,
    content: string,
    profile?: string,
  ): Promise<{ ok: boolean; message?: string }> {
    return this.requestJson<{ ok: boolean; message?: string }>(server, '/api/learning/node', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, content, profile }),
    });
  }

  async deleteLearningNode(
    server: ServerConnectionTarget,
    id: string,
    profile?: string,
  ): Promise<{ ok: boolean; message?: string }> {
    return this.requestJson<{ ok: boolean; message?: string }>(server, '/api/learning/node', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, profile }),
    });
  }

  async listSkills(server: ServerConnectionTarget, profile?: string): Promise<SkillItemDto[]> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    const raw = await this.requestJson<unknown>(server, `/api/skills${query}`, { method: 'GET' });
    if (Array.isArray(raw)) return raw as SkillItemDto[];
    if (isJsonObject(raw) && Array.isArray(raw['skills'])) {
      return raw['skills'] as unknown as SkillItemDto[];
    }
    return [];
  }

  async toggleSkill(
    server: ServerConnectionTarget,
    name: string,
    enabled: boolean,
    profile?: string,
  ): Promise<void> {
    await this.requestJson<unknown>(server, '/api/skills/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, enabled, profile }),
    });
  }

  async getCuratorStatus(
    server: ServerConnectionTarget,
    profile?: string,
  ): Promise<CuratorStatusDto> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    return this.requestJson<CuratorStatusDto>(server, `/api/curator/status${query}`, {
      method: 'GET',
    });
  }

  async setCuratorPaused(
    server: ServerConnectionTarget,
    paused: boolean,
    profile?: string,
  ): Promise<void> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    await this.requestJson<unknown>(server, `/api/curator/pause${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paused }),
    });
  }

  async triggerCuratorRun(server: ServerConnectionTarget, profile?: string): Promise<void> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    await this.requestJson<unknown>(server, `/api/curator/run${query}`, { method: 'POST' });
  }

  // --- Usage Analytics ---

  async getUsageAnalytics(
    server: ServerConnectionTarget,
    days = 30,
    profile?: string,
  ): Promise<UsageAnalyticsResponse> {
    const params = new URLSearchParams({ days: String(days) });
    if (profile) params.set('profile', profile);
    try {
      return await this.requestJson<UsageAnalyticsResponse>(
        server,
        `/api/analytics/usage?${params.toString()}`,
        { method: 'GET' },
      );
    } catch (err) {
      if (err instanceof HttpStatusError && err.status === 404) {
        return this.requestJson<UsageAnalyticsResponse>(
          server,
          `/api/usage?${params.toString()}`,
          { method: 'GET' },
        );
      }
      throw err;
    }
  }

  // --- MCP Connectors ---

  async listMcpServers(
    server: ServerConnectionTarget,
    profile?: string,
  ): Promise<McpServerDto[]> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    const data = await this.requestJson<{ servers?: McpServerDto[] }>(
      server,
      `/api/mcp/servers${query}`,
      { method: 'GET' },
    );
    return data.servers ?? [];
  }

  async testMcpServer(
    server: ServerConnectionTarget,
    name: string,
    profile?: string,
  ): Promise<McpTestResult> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    const raw = await this.requestJson<unknown>(
      server,
      `/api/mcp/servers/${encodeURIComponent(name)}/test${query}`,
      { method: 'POST' },
    );
    if (!isJsonObject(raw)) {
      return { ok: false, toolCount: 0, error: 'Unreadable reply from server' };
    }
    const ok = readBoolean(raw['ok']) === true;
    const tools = Array.isArray(raw['tools']) ? raw['tools'].length : 0;
    const error = readString(raw['error']);
    return ok
      ? { ok: true, toolCount: tools }
      : { ok: false, toolCount: 0, error: error ?? 'Connection failed' };
  }

  async startMcpOAuth(
    server: ServerConnectionTarget,
    name: string,
    profile?: string,
  ): Promise<McpOAuthFlowSnapshot> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    return this.requestJson<McpOAuthFlowSnapshot>(
      server,
      `/api/mcp/servers/${encodeURIComponent(name)}/oauth/start${query}`,
      { method: 'POST' },
    );
  }

  async pollMcpOAuth(
    server: ServerConnectionTarget,
    flowId: string,
    profile?: string,
  ): Promise<McpOAuthFlowSnapshot> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    return this.requestJson<McpOAuthFlowSnapshot>(
      server,
      `/api/mcp/oauth/${encodeURIComponent(flowId)}${query}`,
      { method: 'GET' },
    );
  }

  // --- Uploads & Files ---

  async uploadChatFile(
    server: ServerConnectionTarget,
    dataUrl: string,
    filename?: string,
    profile?: string,
  ): Promise<ChatUploadResponse> {
    const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
    return this.requestJson<ChatUploadResponse>(server, `/api/chat/upload${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data_url: dataUrl, filename }),
    });
  }

  async listFiles(
    server: ServerConnectionTarget,
    dirPath = '',
    profile?: string,
  ): Promise<HermesFileItemDto[]> {
    const params = new URLSearchParams();
    if (dirPath) params.set('path', dirPath);
    if (profile) params.set('profile', profile);
    const qs = params.toString();
    const data = await this.requestJson<{
      files?: HermesFileItemDto[];
      entries?: HermesFileItemDto[];
      items?: HermesFileItemDto[];
    }>(server, `/api/fs/list${qs ? `?${qs}` : ''}`, { method: 'GET' });
    return data.files ?? data.entries ?? data.items ?? [];
  }

  async readFileText(
    server: ServerConnectionTarget,
    filePath: string,
    profile?: string,
  ): Promise<string> {
    const params = new URLSearchParams({ path: filePath });
    if (profile) params.set('profile', profile);
    const data = await this.requestJson<{ content?: string; text?: string }>(
      server,
      `/api/fs/read?${params.toString()}`,
      { method: 'GET' },
    );
    return data.content ?? data.text ?? '';
  }

  async downloadFileBlob(
    server: ServerConnectionTarget,
    filePath: string,
    profile?: string,
  ): Promise<{ blob: Blob; mimeType: string }> {
    const params = new URLSearchParams({ path: filePath });
    if (profile) params.set('profile', profile);
    const response = await this.withValidBearerRetry(
      server,
      `/api/fs/download?${params.toString()}`,
      { method: 'GET' },
    );
    if (!response.ok) {
      throw new HttpStatusError(
        response.status,
        `Failed to download file ${filePath} (HTTP ${response.status})`,
      );
    }
    const blob = await response.blob();
    const mimeType =
      response.headers.get('content-type')?.split(';')[0]?.trim() ||
      blob.type ||
      'application/octet-stream';
    return { blob, mimeType };
  }

  async fetchFileDataUrl(
    server: ServerConnectionTarget,
    filePath: string,
    profile?: string,
  ): Promise<string> {
    const { blob, mimeType } = await this.downloadFileBlob(server, filePath, profile);
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }
    return `data:${mimeType};base64,${btoa(binary)}`;
  }

  /**
   * Layer-1 authenticated JSON transport for GlassReef Control Plane extensions
   * (Blueprint Studio, Skills Registry, Factory Governance, Memory, Sandbox, Remote MCP).
   */
  async requestCloudJson<T>(
    server: ServerConnectionTarget,
    path: string,
    init: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown } = {},
  ): Promise<T> {
    return this.requestJson<T>(server, path, {
      method: init.method ?? 'GET',
      ...(init.body !== undefined
        ? {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(init.body),
          }
        : {}),
    });
  }
}

export const hermesRestClient = new HermesRestClient();
