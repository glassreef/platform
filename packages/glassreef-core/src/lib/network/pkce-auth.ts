/**
 * RFC 7636 S256 PKCE authentication helpers for Hermes Agent (`native_pkce`),
 * supporting both Local Relay Loopback (1-click) and Static Cloud PWA manual
 * callback URL paste (`completeFromCallbackUrl`).
 */

import type { NativeBearerResponse } from '../protocol/dtos';

export const STATIC_PKCE_REDIRECT_URI = 'http://127.0.0.1:49120/auth/callback';

export interface PkceSession {
  readonly codeVerifier: string;
  readonly codeChallenge: string;
  readonly state: string;
  readonly createdAt: number;
}

export interface PkceCallbackResult {
  readonly code: string;
  readonly state: string;
}

export interface RelayPkceStartResult {
  readonly flowId: string;
  readonly authorizeUrl: string;
  readonly redirectUri: string;
}

export interface RelayPkcePollResult {
  readonly status: 'pending' | 'complete' | 'expired';
  readonly code?: string;
  readonly state?: string;
  readonly error?: string;
}

export const PKCE_BROADCAST_CHANNEL = 'glassreef-pkce-callback';

/**
 * Normalizes Hermes `expires_at` (which `/auth/native/token` returns in Unix seconds)
 * or `expires_in` (relative seconds) into epoch milliseconds so `withValidBearerRetry`
 * does not mistake a Unix-seconds timestamp for an expired 1970 millisecond timestamp.
 */
export function computeBearerExpiresAtMs(resp: {
  readonly expires_at?: number;
  readonly expires_in?: number;
}): number | undefined {
  if (typeof resp.expires_at === 'number' && Number.isFinite(resp.expires_at) && resp.expires_at > 0) {
    return resp.expires_at < 1_000_000_000_000 ? resp.expires_at * 1000 : resp.expires_at;
  }
  if (typeof resp.expires_in === 'number' && Number.isFinite(resp.expires_in) && resp.expires_in > 0) {
    return Date.now() + resp.expires_in * 1000;
  }
  return undefined;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Generates an RFC 7636 S256 PKCE session:
 * - 32-byte random base64url `codeVerifier`
 * - SHA-256 base64url `codeChallenge`
 * - 16-byte random base64url `state`
 */
export async function createPkceSession(): Promise<PkceSession> {
  const verifierBytes = crypto.getRandomValues(new Uint8Array(32));
  const stateBytes = crypto.getRandomValues(new Uint8Array(16));
  const codeVerifier = bytesToBase64Url(verifierBytes);
  const state = bytesToBase64Url(stateBytes);

  const challengeBuffer = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(codeVerifier),
  );
  const codeChallenge = bytesToBase64Url(new Uint8Array(challengeBuffer));

  return {
    codeVerifier,
    codeChallenge,
    state,
    createdAt: Date.now(),
  };
}

/**
 * Builds the Hermes `/auth/native/authorize` URL for manual / static PWA PKCE.
 */
export function buildNativeAuthorizeUrl(
  baseUrl: string,
  session: PkceSession,
  redirectUri: string = STATIC_PKCE_REDIRECT_URI,
): string {
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const url = new URL(`${normalizedBase}/auth/native/authorize`);
  url.searchParams.set('code_challenge', session.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', session.state);
  url.searchParams.set('redirect_uri', redirectUri);
  return url.toString();
}

/**
 * Parses and validates a pasted callback URL (e.g. from static PWA mode where
 * `http://127.0.0.1:49120/auth/callback?code=...&state=...` fails to load in
 * the popup and the user pastes the address bar URL).
 */
export function completeFromCallbackUrl(
  callbackUrl: string,
  expectedState: string,
): PkceCallbackResult {
  const trimmed = callbackUrl.trim();
  if (!trimmed) {
    throw new Error('Paste the full callback URL from your browser address bar.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid callback URL format.');
  }

  const errorParam = parsed.searchParams.get('error');
  if (errorParam) {
    const desc = parsed.searchParams.get('error_description');
    throw new Error(desc ? `${errorParam}: ${desc}` : `Authentication error: ${errorParam}`);
  }

  const code = parsed.searchParams.get('code')?.trim();
  const state = parsed.searchParams.get('state')?.trim();

  if (!code) {
    throw new Error('Callback URL is missing the authorization code.');
  }
  if (!state || state !== expectedState) {
    throw new Error('PKCE state mismatch. Start sign-in again to prevent CSRF.');
  }

  return { code, state };
}

/**
 * Starts a local relay loopback PKCE listener (`POST /api/relay/pkce/start`).
 */
export async function startRelayPkceFlow(
  baseUrl: string,
  session: PkceSession,
  fetchImpl: typeof fetch = fetch,
): Promise<RelayPkceStartResult> {
  const response = await fetchImpl('/api/relay/pkce/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl,
      codeChallenge: session.codeChallenge,
      state: session.state,
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to start local PKCE relay (HTTP ${response.status})`);
  }

  const data = (await response.json()) as Partial<RelayPkceStartResult>;
  if (!data.flowId || !data.authorizeUrl || !data.redirectUri) {
    throw new Error('Invalid response from local PKCE relay.');
  }
  return {
    flowId: data.flowId,
    authorizeUrl: data.authorizeUrl,
    redirectUri: data.redirectUri,
  };
}

/**
 * Polls `GET /api/relay/pkce/poll/:flowId` until the loopback listener receives
 * the callback, times out, or is aborted. Also wakes immediately on cross-tab
 * `BroadcastChannel('glassreef-pkce-callback')`, `storage` pokes, or window focus/visibility
 * changes so background tab timer throttling never stalls sign-in completion.
 */
export async function pollRelayPkceFlow(
  flowId: string,
  expectedState: string,
  options: {
    readonly fetchImpl?: typeof fetch;
    readonly pollIntervalMs?: number;
    readonly timeoutMs?: number;
    readonly signal?: AbortSignal;
  } = {},
): Promise<PkceCallbackResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const pollIntervalMs = options.pollIntervalMs ?? 750;
  const timeoutMs = options.timeoutMs ?? 5 * 60_000;
  const deadline = Date.now() + timeoutMs;

  let wakeEarly: (() => void) | null = null;
  const triggerWake = (): void => {
    wakeEarly?.();
  };

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel(PKCE_BROADCAST_CHANNEL);
      channel.onmessage = () => triggerWake();
    } catch {
      channel = null;
    }
  }

  const onVisibility = (): void => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      triggerWake();
    }
  };
  const onStorage = (ev: StorageEvent): void => {
    if (ev.key === 'glassreef.pkce.poke') {
      triggerWake();
    }
  };

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('focus', triggerWake);
    window.addEventListener('storage', onStorage);
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibility);
  }

  try {
    while (Date.now() < deadline) {
      if (options.signal?.aborted) {
        await cancelRelayPkceFlow(flowId, fetchFn).catch(() => undefined);
        throw new Error('PKCE sign-in cancelled.');
      }

      const reqController = new AbortController();
      const reqTimer = setTimeout(() => reqController.abort(), 8_000);
      const onParentAbort = (): void => reqController.abort();
      options.signal?.addEventListener('abort', onParentAbort, { once: true });

      let response: Response;
      try {
        response = await fetchFn(`/api/relay/pkce/poll/${encodeURIComponent(flowId)}`, {
          method: 'GET',
          cache: 'no-store',
          signal: reqController.signal,
        });
      } catch (err) {
        if (options.signal?.aborted) {
          await cancelRelayPkceFlow(flowId, fetchFn).catch(() => undefined);
          throw new Error('PKCE sign-in cancelled.');
        }
        throw err instanceof Error ? err : new Error('PKCE relay poll failed.');
      } finally {
        clearTimeout(reqTimer);
        options.signal?.removeEventListener('abort', onParentAbort);
      }

      if (!response.ok) {
        throw new Error(`PKCE relay poll failed (HTTP ${response.status})`);
      }

      const data = (await response.json()) as RelayPkcePollResult;
      if (data.status === 'complete') {
        if (data.error) {
          throw new Error(`SSO error: ${data.error}`);
        }
        if (!data.code) {
          throw new Error('PKCE callback completed without an authorization code.');
        }
        if (!data.state || data.state !== expectedState) {
          throw new Error('PKCE state mismatch.');
        }
        return { code: data.code, state: data.state };
      }

      if (data.status === 'expired') {
        throw new Error('PKCE sign-in session expired. Please try again.');
      }

      await new Promise<void>((resolve, reject) => {
        const cleanup = (): void => {
          clearTimeout(timer);
          wakeEarly = null;
          options.signal?.removeEventListener('abort', onAbort);
        };
        const onAbort = (): void => {
          cleanup();
          reject(new Error('PKCE sign-in cancelled.'));
        };
        const timer = setTimeout(() => {
          cleanup();
          resolve();
        }, pollIntervalMs);
        wakeEarly = () => {
          cleanup();
          resolve();
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  } finally {
    channel?.close();
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('focus', triggerWake);
      window.removeEventListener('storage', onStorage);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
  }

  await cancelRelayPkceFlow(flowId, fetchFn).catch(() => undefined);
  throw new Error('PKCE sign-in timed out.');
}

export async function cancelRelayPkceFlow(
  flowId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await fetchImpl(`/api/relay/pkce/${encodeURIComponent(flowId)}`, {
    method: 'DELETE',
  });
}

/**
 * Exchanges an authorization code + PKCE `code_verifier` at `POST /auth/native/token`.
 */
export async function exchangePkceToken(
  tokenEndpointUrl: string,
  code: string,
  codeVerifier: string,
  options: {
    readonly fetchImpl?: typeof fetch;
    readonly customHeaders?: Record<string, string>;
    readonly timeoutMs?: number;
    readonly signal?: AbortSignal;
  } = {},
): Promise<NativeBearerResponse> {
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...options.customHeaders,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = (): void => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });

  let response: Response;
  try {
    response = await fetchFn(tokenEndpointUrl, {
      method: 'POST',
      credentials: 'omit',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        code,
        code_verifier: codeVerifier,
      }),
    });
  } catch (err) {
    if (options.signal?.aborted) {
      throw new Error('PKCE sign-in cancelled.');
    }
    if (controller.signal.aborted) {
      throw new Error(`Token exchange timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      detail
        ? `Token exchange failed (HTTP ${response.status}): ${detail.slice(0, 160)}`
        : `Token exchange failed (HTTP ${response.status})`,
    );
  }

  return (await response.json()) as NativeBearerResponse;
}
