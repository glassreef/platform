/**
 * Hermes server address normalization, WebSocket URL derivation,
 * cleartext heuristics, same-origin redirect verification, and
 * reserved custom proxy header validation.
 */

export type AddressParseErrorCode =
  | 'empty'
  | 'invalid_format'
  | 'missing_hostname'
  | 'unsupported_scheme';

export class HermesAddressError extends Error {
  readonly code: AddressParseErrorCode;

  constructor(code: AddressParseErrorCode, message: string) {
    super(message);
    this.name = 'HermesAddressError';
    this.code = code;
  }
}

export type AddressParseResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly error: HermesAddressError };

const STRIP_DASHBOARD_SEGMENTS = new Set<string>(['login', 'auth', 'api', 'chat', 'sessions']);

const RESERVED_EXACT_HEADERS = new Set<string>([
  'authorization',
  'cookie',
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'upgrade',
  'x-hermes-session-token',
]);

function extractHostForSchemeInference(input: string): string {
  const withoutPath = input.split('/')[0] ?? '';
  if (withoutPath.startsWith('[')) {
    const endBracket = withoutPath.indexOf(']');
    if (endBracket > 1) {
      return withoutPath.slice(1, endBracket).toLowerCase();
    }
    return '';
  }
  const colonIdx = withoutPath.indexOf(':');
  return (colonIdx >= 0 ? withoutPath.slice(0, colonIdx) : withoutPath).toLowerCase();
}

export function isPrivateOrLocalHostname(hostname: string): boolean {
  const hostOnly = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostOnly) return false;
  if (
    hostOnly === 'localhost' ||
    hostOnly === '127.0.0.1' ||
    hostOnly === '::1' ||
    hostOnly.endsWith('.local')
  ) {
    return true;
  }

  // Strictly four numeric IPv4 octets: `10.0.0.1.example.com` is public, not private.
  const labels = hostOnly.split('.');
  if (labels.length === 4 && labels.every((label) => /^\d+$/.test(label))) {
    const octets = labels.map((label) => Number(label));
    if (octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      const a = octets[0] ?? -1;
      const b = octets[1] ?? -1;
      if (a === 10) return true;
      if (a === 192 && b === 168) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 100 && b >= 64 && b <= 127) return true; // Tailscale CGNAT (100.64.0.0/10)
    }
  }
  return false;
}

function trimDashboardSegments(rawPath: string): string {
  if (!rawPath || rawPath === '/') return '';
  const parts = rawPath.split('/').filter((segment) => segment.length > 0);
  const kept: string[] = [];
  for (const segment of parts) {
    if (STRIP_DASHBOARD_SEGMENTS.has(segment.toLowerCase())) {
      break;
    }
    kept.push(segment);
  }
  return kept.length === 0 ? '' : `/${kept.join('/')}`;
}

/**
 * Normalizes a user-entered Hermes server URL:
 * - Trims whitespace and dashboard path suffixes (`/login`, `/auth`, `/api`, `/chat`, `/sessions`)
 * - Converts `ws://` -> `http://`, `wss://` -> `https://`
 * - Infers `http://` for loopback, `*.local`, RFC1918, and Tailscale CGNAT (`100.64.0.0/10`);
 *   `https://` for everything else.
 */
export function normalizeServerUrl(rawInput: string): AddressParseResult {
  const trimmed = rawInput.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: new HermesAddressError('empty', 'Enter a server address') };
  }

  const lower = trimmed.toLowerCase();
  let withScheme: string;

  if (lower.startsWith('https://') || lower.startsWith('http://')) {
    withScheme = trimmed;
  } else if (lower.startsWith('wss://')) {
    withScheme = `https://${trimmed.slice(6)}`;
  } else if (lower.startsWith('ws://')) {
    withScheme = `http://${trimmed.slice(5)}`;
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(trimmed);
    const scheme = schemeMatch?.[1]?.toLowerCase() ?? '';
    return {
      ok: false,
      error: new HermesAddressError('unsupported_scheme', `Unsupported scheme: ${scheme}`),
    };
  } else {
    const inferredHost = extractHostForSchemeInference(trimmed);
    withScheme = isPrivateOrLocalHostname(inferredHost)
      ? `http://${trimmed}`
      : `https://${trimmed}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: new HermesAddressError('invalid_format', 'Invalid URL format') };
  }

  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') {
    return {
      ok: false,
      error: new HermesAddressError('unsupported_scheme', `Unsupported scheme: ${scheme}`),
    };
  }

  if (!parsed.hostname) {
    return { ok: false, error: new HermesAddressError('missing_hostname', 'Missing hostname') };
  }

  const portPart = parsed.port ? `:${parsed.port}` : '';
  const cleanPath = trimDashboardSegments(parsed.pathname);
  return {
    ok: true,
    url: `${scheme}://${parsed.hostname}${portPart}${cleanPath}`,
  };
}

/**
 * Converts an HTTP(S) Hermes server base URL into a WebSocket endpoint URL
 * (`/api/ws` with optional `?profile=<profile>`).
 */
export function toWebSocketUrl(baseUrl: string, profile?: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  let wsBase: string;
  if (trimmed.startsWith('https://')) {
    wsBase = `wss://${trimmed.slice('https://'.length)}`;
  } else if (trimmed.startsWith('http://')) {
    wsBase = `ws://${trimmed.slice('http://'.length)}`;
  } else {
    wsBase = trimmed;
  }

  try {
    const url = new URL(`${wsBase}/api/ws`);
    if (profile && profile.trim().length > 0) {
      url.searchParams.set('profile', profile.trim());
    }
    return url.toString();
  } catch {
    const suffix =
      profile && profile.trim().length > 0
        ? `?profile=${encodeURIComponent(profile.trim())}`
        : '';
    return `${wsBase}/api/ws${suffix}`;
  }
}

/**
 * Returns true when a server URL uses cleartext `http://` over a non-local,
 * non-Tailscale host where the user should see a transport security warning.
 */
export function isCleartextWarningUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('.ts.net')) return false;
    // Single-label Docker Compose / LAN service hostnames (e.g. `hermes-gateway`) are internal, not public
    if (!host.includes('.') && !host.includes(':')) return false;
    return !isPrivateOrLocalHostname(host);
  } catch {
    return false;
  }
}

function effectivePort(url: URL): string {
  if (url.port) return url.port;
  return url.protocol === 'https:' || url.protocol === 'wss:' ? '443' : '80';
}

/**
 * Ensures a redirect target stays strictly on the same scheme, host, and
 * effective port as the original request URL.
 */
export function isSameOriginRedirect(originalUrl: string, redirectTarget: string): boolean {
  try {
    const orig = new URL(originalUrl);
    const target = new URL(redirectTarget, orig);
    return (
      orig.protocol.toLowerCase() === target.protocol.toLowerCase() &&
      orig.hostname.toLowerCase() === target.hostname.toLowerCase() &&
      effectivePort(orig) === effectivePort(target)
    );
  } catch {
    return false;
  }
}

export interface CustomHeadersValidationResult {
  readonly valid: boolean;
  readonly sanitized: Record<string, string>;
  readonly errors: string[];
}

export function isReservedHeaderName(headerName: string): boolean {
  const lower = headerName.trim().toLowerCase();
  if (RESERVED_EXACT_HEADERS.has(lower)) return true;
  if (lower.startsWith('sec-websocket-')) return true;
  return false;
}

/**
 * Validates user-configured custom proxy headers, rejecting reserved auth,
 * transport, and WebSocket framing headers as well as CRLF injection.
 */
export function validateCustomHeaders(
  headers: Readonly<Record<string, string>>,
): CustomHeadersValidationResult {
  const sanitized: Record<string, string> = {};
  const errors: string[] = [];

  for (const [rawKey, rawValue] of Object.entries(headers)) {
    const key = rawKey.trim();
    const value = rawValue.trim();

    if (key.length === 0) {
      errors.push('Header name cannot be empty.');
      continue;
    }

    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(key)) {
      errors.push(`Invalid header name "${key}".`);
      continue;
    }

    if (isReservedHeaderName(key)) {
      errors.push(`Header "${key}" is reserved and cannot be overridden.`);
      continue;
    }

    if (/[\r\n]/.test(value)) {
      errors.push(`Header "${key}" contains illegal newline characters.`);
      continue;
    }

    sanitized[key] = value;
  }

  return {
    valid: errors.length === 0,
    sanitized,
    errors,
  };
}
