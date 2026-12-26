import { normalizeServerUrl } from './address-parser';

export type SuggestedAuthMode = 'sso' | 'password' | 'token' | 'none';

/**
 * Non-secret endpoint hint used to pre-populate Onboarding for a co-located
 * local Docker Compose Hermes stack or a QR-scanned cloud/LAN endpoint.
 *
 * Security invariant: never carries passwords, tokens, or secrets.
 */
export interface GlassReefSuggestedServer {
  readonly name: string;
  readonly url: string;
  readonly username?: string;
  readonly authMode?: SuggestedAuthMode;
  readonly note?: string;
}

const VALID_AUTH_MODES = new Set<SuggestedAuthMode>(['sso', 'password', 'token', 'none']);
const SUPPORTED_CONNECT_SCHEMES = new Set(['glassreef:', 'hermes:']);

/**
 * Returns true when `rawUrl` points to a loopback address (`localhost`, `127.0.0.1`, `[::1]`)
 * or a single-label container hostname (e.g. `hermes-gateway`) that a physical phone on LAN
 * cannot reach directly.
 */
export function isLoopbackOrContainerUrl(rawUrl: string): boolean {
  const parsed = normalizeServerUrl(rawUrl);
  if (!parsed.ok) return false;
  try {
    const u = new URL(parsed.url);
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
      return true;
    }
    // Single-label Docker service hostnames (e.g. "hermes-gateway") have no dot and are not IPv6
    if (!host.includes('.') && !host.includes(':')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Builds a zero-secret `glassreef://connect?...` (or `hermes://connect?...`) deep link
 * suitable for QR codes and copy/paste mobile pairing.
 *
 * Never embeds passwords, tokens, or URL userinfo.
 */
export function buildGlassReefConnectUrl(input: {
  readonly url: string;
  readonly name?: string;
  readonly username?: string;
  readonly scheme?: 'glassreef' | 'hermes';
}): string | null {
  const normalized = normalizeServerUrl(input.url);
  if (!normalized.ok) return null;

  let cleanUrl: string;
  try {
    const parsed = new URL(normalized.url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    // Strip any embedded credentials defensively
    parsed.username = '';
    parsed.password = '';
    cleanUrl = parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }

  const params = new URLSearchParams();
  params.set('url', cleanUrl);

  const trimmedName = input.name?.trim();
  if (trimmedName) {
    params.set('name', trimmedName.slice(0, 80));
  }

  const trimmedUser = input.username?.trim();
  if (trimmedUser) {
    params.set('user', trimmedUser.slice(0, 80));
  }

  const scheme = input.scheme === 'hermes' ? 'hermes' : 'glassreef';
  return `${scheme}://connect?${params.toString()}`;
}

/**
 * Parses an `glassreef://connect?...` or `hermes://connect?...` deep link into a
 * non-secret `GlassReefSuggestedServer`. Explicitly ignores any credential query params.
 */
export function parseGlassReefConnectUrl(rawLink: string): GlassReefSuggestedServer | null {
  const trimmed = rawLink.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (!SUPPORTED_CONNECT_SCHEMES.has(parsed.protocol.toLowerCase())) {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.replace(/^\/+/, '').toLowerCase();
  if (host !== 'connect' && path !== 'connect') {
    return null;
  }

  const targetUrl = parsed.searchParams.get('url')?.trim();
  if (!targetUrl) return null;

  const normalized = normalizeServerUrl(targetUrl);
  if (!normalized.ok) return null;

  let safeUrl: string;
  let defaultName = 'Hermes Server';
  try {
    const u = new URL(normalized.url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.username = '';
    u.password = '';
    safeUrl = u.toString().replace(/\/+$/, '');
    defaultName = u.hostname || defaultName;
  } catch {
    return null;
  }

  const name = parsed.searchParams.get('name')?.trim().slice(0, 80) || defaultName;
  const username = parsed.searchParams.get('user')?.trim().slice(0, 80) || undefined;

  return {
    name,
    url: safeUrl,
    username,
    authMode: username ? 'password' : undefined,
    note: 'Loaded from connect link',
  };
}

/**
 * Resolves a local development `GlassReefSuggestedServer` from Vite/Node env vars
 * (`VITE_GLASSREEF_LOCAL_HERMES_URL`, `VITE_GLASSREEF_LOCAL_HERMES_NAME`, `VITE_GLASSREEF_LOCAL_USERNAME`,
 * `VITE_GLASSREEF_LOCAL_AUTH_MODE`). Returns `null` when unset or invalid.
 */
export function resolveLocalSuggestedServer(
  env?: Readonly<Record<string, string | boolean | undefined>>,
): GlassReefSuggestedServer | null {
  if (!env) return null;

  const rawUrl = typeof env.VITE_GLASSREEF_LOCAL_HERMES_URL === 'string'
    ? env.VITE_GLASSREEF_LOCAL_HERMES_URL.trim()
    : '';
  if (!rawUrl) return null;

  const normalized = normalizeServerUrl(rawUrl);
  if (!normalized.ok) return null;

  const name =
    typeof env.VITE_GLASSREEF_LOCAL_HERMES_NAME === 'string' && env.VITE_GLASSREEF_LOCAL_HERMES_NAME.trim()
      ? env.VITE_GLASSREEF_LOCAL_HERMES_NAME.trim()
      : 'Local Hermes Stack';

  const username =
    typeof env.VITE_GLASSREEF_LOCAL_USERNAME === 'string' && env.VITE_GLASSREEF_LOCAL_USERNAME.trim()
      ? env.VITE_GLASSREEF_LOCAL_USERNAME.trim()
      : undefined;

  const rawAuthMode =
    typeof env.VITE_GLASSREEF_LOCAL_AUTH_MODE === 'string'
      ? (env.VITE_GLASSREEF_LOCAL_AUTH_MODE.trim().toLowerCase() as SuggestedAuthMode)
      : undefined;
  const authMode =
    rawAuthMode && VALID_AUTH_MODES.has(rawAuthMode)
      ? rawAuthMode
      : username
        ? 'password'
        : undefined;

  let defaultNote = 'Local Docker Compose Hermes backend';
  try {
    const parsedUrl = new URL(normalized.url);
    const host = parsedUrl.hostname.toLowerCase();
    const isLocalHost =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === 'hermes-gateway' ||
      host.endsWith('.local');
    if (!isLocalHost) {
      defaultNote =
        parsedUrl.protocol === 'https:' ? 'Cloud HTTPS Hermes backend' : 'Remote Hermes backend';
    }
  } catch {
    // Keep defaultNote fallback
  }

  const note =
    typeof env.VITE_GLASSREEF_LOCAL_HERMES_NOTE === 'string' && env.VITE_GLASSREEF_LOCAL_HERMES_NOTE.trim()
      ? env.VITE_GLASSREEF_LOCAL_HERMES_NOTE.trim()
      : defaultNote;

  return {
    name,
    url: normalized.url,
    username,
    authMode,
    note,
  };
}
