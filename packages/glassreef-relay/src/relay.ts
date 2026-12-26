import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import net from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type ClientOptions } from 'ws';

const RELAY_PREFIX = '/api/relay/';
const MAX_JSON_BODY_BYTES = 1024 * 1024;
const MAX_TLS_PFX_BASE64_CHARS = 512 * 1024;
const MAX_TLS_PEM_CHARS = 256 * 1024;
const MAX_TLS_PASSPHRASE_CHARS = 1024;
const MAX_WS_PAYLOAD_BYTES = 384 * 1024 * 1024;
const UPSTREAM_CONNECT_TIMEOUT_MS = 15_000;
const UPSTREAM_HTTP_TIMEOUT_MS = 45_000;
const WS_KEEPALIVE_PING_INTERVAL_MS = 25_000;

const PROXY_HEADER_NAMES = [
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'forwarded',
  'fly-client-ip',
  'x-real-ip',
  'cf-connecting-ip',
  'true-client-ip',
  'via',
] as const;

const WILDCARD_BIND_HOSTS = new Set<string>(['0.0.0.0', '::', '0:0:0:0:0:0:0:0']);

function hasProxyHeaders(req: IncomingMessage): boolean {
  for (const name of PROXY_HEADER_NAMES) {
    if (req.headers[name] !== undefined) {
      return true;
    }
  }
  return false;
}

function isLoopbackHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  try {
    const parsed = new URL(`http://${hostHeader}`);
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

function isLoopbackRemoteAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) return false;
  const addr = remoteAddress.toLowerCase();
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function isLoopbackRequest(req: IncomingMessage): boolean {
  if (hasProxyHeaders(req)) {
    return false;
  }
  return (
    isLoopbackHostHeader(req.headers.host) &&
    isLoopbackRemoteAddress(req.socket?.remoteAddress)
  );
}

function canManageTargets(req: IncomingMessage, isEdgeEnabled: boolean): boolean {
  if (isEdgeEnabled) {
    return false;
  }
  const bindHost = (process.env.HOST ?? '').trim().toLowerCase();
  if (WILDCARD_BIND_HOSTS.has(bindHost)) {
    return false;
  }
  if ((process.env.GLASSREEF_RELAY_ALLOW_TARGETS ?? '').trim().toLowerCase() === 'false') {
    return false;
  }
  return isLoopbackRequest(req);
}

const SERVER_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

const BLOCKED_METADATA_HOSTS = new Set<string>([
  '169.254.169.254',
  '169.254.170.2',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  '[::ffff:169.254.169.254]',
  '[::ffff:a9fe:a9fe]',
  '::ffff:169.254.169.254',
  '::ffff:a9fe:a9fe',
  '[fd00:ec2::254]',
  'fd00:ec2::254',
]);

const RESERVED_CUSTOM_HEADERS = new Set<string>([
  'authorization',
  'cookie',
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'upgrade',
  'x-hermes-session-token',
]);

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
  'origin',
  'referer',
  'cookie',
  'host',
  'forwarded',
  'x-real-ip',
]);

const KEEP_RESPONSE_HEADERS = new Set<string>([
  'content-type',
  'content-length',
  'content-encoding',
  'content-language',
  'content-disposition',
  'content-range',
  'accept-ranges',
  'vary',
  'retry-after',
]);

const RESPONSE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': 'sandbox',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

export interface RelayTlsOptions {
  readonly pfxBase64?: string;
  readonly passphrase?: string;
  readonly certPem?: string;
  readonly keyPem?: string;
  readonly caPem?: string;
}

export interface RelayTlsSummary {
  readonly hasClientCert: boolean;
  readonly hasCustomCa: boolean;
}

export interface RelayTargetSummary {
  readonly serverId: string;
  readonly baseUrl: string;
  readonly hasClientCert: boolean;
  readonly hasCustomCa: boolean;
}

export interface RelayTargetInput {
  readonly serverId: string;
  readonly baseUrl: string;
  readonly customHeaders?: Readonly<Record<string, string>>;
  readonly inheritCookiesFrom?: string;
  readonly tls?: RelayTlsOptions;
  /**
   * `Host` to present upstream in place of the one in `baseUrl`. Server-side callers only (the
   * edge directory); it is never read from a browser request. For a Hermes that checks `Host`
   * against its bound hostname while the relay reaches it by another name, such as
   * `host.docker.internal` from a container.
   */
  readonly hostHeader?: string;
}

const HOST_HEADER_PATTERN = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|\[[0-9A-Fa-f:]{2,45}\])(?::\d{1,5})?$/;

/** Returns the trimmed value, or throws when it is not a plain `host[:port]`. */
export function validateHostHeader(raw: string): string {
  const value = raw.trim();
  if (!HOST_HEADER_PATTERN.test(value)) {
    throw new RelayValidationError('Host override must be a plain host or host:port');
  }
  return value;
}

export interface RegisteredRelayTarget {
  readonly serverId: string;
  readonly baseUrl: string;
  readonly origin: string;
  readonly customHeaders: Readonly<Record<string, string>>;
  /** Isolated server-side upstream cookie jar (never forwarded to browser or other targets). */
  readonly upstreamCookies: Map<string, string>;
  /** Redacted TLS summary booleans (raw secrets are never echoed in GET/POST responses). */
  readonly tlsSummary: RelayTlsSummary;
  /** Dedicated per-target HTTPS/WSS agent carrying client cert and/or custom Root CA. */
  readonly httpsAgent?: https.Agent;
  /** Validated `Host` override; see `RelayTargetInput.hostHeader`. */
  readonly hostHeader?: string;
  /** Internal EdgeDirectory-managed target flag (never set from HTTP target registration). */
  readonly isInternalTarget?: boolean;
}

export function toRelayTargetSummary(target: RegisteredRelayTarget): RelayTargetSummary {
  return {
    serverId: target.serverId,
    baseUrl: target.baseUrl,
    hasClientCert: target.tlsSummary.hasClientCert,
    hasCustomCa: target.tlsSummary.hasCustomCa,
  };
}

export class RelayValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RelayValidationError';
  }
}

function stripIpBracketsAndZone(rawIp: string): string {
  let ip = rawIp.trim();
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx >= 0) {
    ip = ip.slice(0, zoneIdx);
  }
  return ip.toLowerCase();
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return true;
  const octets = parts.map((p) => Number.parseInt(p, 10));
  const a = octets[0];
  const b = octets[1];
  const c = octets[2];
  const d = octets[3];
  if (
    a === undefined ||
    b === undefined ||
    c === undefined ||
    d === undefined ||
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    !Number.isInteger(c) ||
    !Number.isInteger(d)
  ) {
    return true;
  }
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved/broadcast)
  return false;
}

function expandIpv6Groups(ip: string): number[] | null {
  let normalized = ip;
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon >= 0 && normalized.slice(lastColon + 1).includes('.')) {
    const ipv4Part = normalized.slice(lastColon + 1);
    const octets = ipv4Part.split('.').map((p) => Number.parseInt(p, 10));
    if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
      return null;
    }
    const o0 = octets[0] ?? 0;
    const o1 = octets[1] ?? 0;
    const o2 = octets[2] ?? 0;
    const o3 = octets[3] ?? 0;
    const high = ((o0 << 8) | o1).toString(16);
    const low = ((o2 << 8) | o3).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${high}:${low}`;
  }

  let groups: number[];
  if (normalized.includes('::')) {
    const halves = normalized.split('::');
    if (halves.length !== 2) return null;
    const leftRaw = halves[0] ?? '';
    const rightRaw = halves[1] ?? '';
    const left = leftRaw ? leftRaw.split(':').map((h) => Number.parseInt(h, 16)) : [];
    const right = rightRaw ? rightRaw.split(':').map((h) => Number.parseInt(h, 16)) : [];
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...Array<number>(missing).fill(0), ...right];
  } else {
    groups = normalized.split(':').map((h) => Number.parseInt(h, 16));
  }

  if (groups.length !== 8 || groups.some((g) => !Number.isInteger(g) || g < 0 || g > 0xffff)) {
    return null;
  }
  return groups;
}

function isBlockedIpv6(ip: string): boolean {
  const groups = expandIpv6Groups(ip);
  if (!groups) return true;
  const g0 = groups[0] ?? 0;
  const g1 = groups[1] ?? 0;
  const g2 = groups[2] ?? 0;
  const g3 = groups[3] ?? 0;
  const g4 = groups[4] ?? 0;
  const g5 = groups[5] ?? 0;
  const g6 = groups[6] ?? 0;
  const g7 = groups[7] ?? 0;

  // ::/128 (unspecified)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 0) {
    return true;
  }
  // ::1/128 (loopback)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) {
    return true;
  }
  // ::ffff:0:0/96 (IPv4-mapped IPv6) & ::/96 (IPv4-compatible IPv6)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) {
    const embeddedIpv4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
    return isBlockedIpv4(embeddedIpv4);
  }
  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return true;
  }
  // 64:ff9b:1::/48 (NAT64 local-use prefix)
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) {
    return true;
  }
  // fc00::/7 (Unique Local Addresses, including fd00::/8)
  if ((g0 & 0xfe00) === 0xfc00) {
    return true;
  }
  // fe80::/10 (Link-local)
  if ((g0 & 0xffc0) === 0xfe80) {
    return true;
  }
  // ff00::/8 (Multicast)
  if ((g0 & 0xff00) === 0xff00) {
    return true;
  }
  return false;
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const ip = stripIpBracketsAndZone(rawIp);
  if (!ip) return false;
  const family = net.isIP(ip);
  if (family === 4) {
    return isBlockedIpv4(ip);
  }
  if (family === 6) {
    return isBlockedIpv6(ip);
  }
  return false;
}

function isBlockedMetadataHost(rawHost: string): boolean {
  const stripped = stripIpBracketsAndZone(rawHost).replace(/\.+$/, '');
  if (!stripped) return true;
  if (BLOCKED_METADATA_HOSTS.has(stripped) || BLOCKED_METADATA_HOSTS.has(`[${stripped}]`)) {
    return true;
  }
  if (net.isIP(stripped) === 6) {
    const groups = expandIpv6Groups(stripped);
    if (
      groups &&
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      (groups[5] === 0xffff || groups[5] === 0)
    ) {
      const g6 = groups[6] ?? 0;
      const g7 = groups[7] ?? 0;
      const embedded = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
      if (embedded === '169.254.169.254' || embedded === '169.254.170.2') {
        return true;
      }
    }
  }
  return false;
}

export function isBlockedHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!normalized) return true;
  if (isBlockedMetadataHost(normalized)) {
    return true;
  }
  if (net.isIP(stripIpBracketsAndZone(normalized)) !== 0) {
    return false;
  }
  if (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal') ||
    normalized.endsWith('.localdomain') ||
    normalized.endsWith('.arpa') ||
    !normalized.includes('.')
  ) {
    return true;
  }
  return false;
}

function effectivePort(url: URL): string {
  if (url.port) return url.port;
  return url.protocol === 'https:' || url.protocol === 'wss:' ? '443' : '80';
}

function normalizeHttpProtocol(protocol: string): string {
  if (protocol === 'ws:') return 'http:';
  if (protocol === 'wss:') return 'https:';
  return protocol;
}

function normalizeUrlHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.+$/, '');
}

function sameOriginEndpoint(a: URL, b: URL): boolean {
  return (
    normalizeHttpProtocol(a.protocol) === normalizeHttpProtocol(b.protocol) &&
    normalizeUrlHostname(a.hostname) === normalizeUrlHostname(b.hostname) &&
    effectivePort(a) === effectivePort(b)
  );
}

function parseInternalTargetUrl(): URL | null {
  const raw = (process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL ?? '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isConfiguredInternalTargetUrl(url: URL): boolean {
  const internalTarget = parseInternalTargetUrl();
  if (!internalTarget) return false;
  return sameOriginEndpoint(url, internalTarget);
}

function matchesConfiguredPublicOrigin(url: URL): boolean {
  const defaultApiRaw = (process.env.GLASSREEF_DEFAULT_API_URL ?? '').trim();
  if (defaultApiRaw) {
    try {
      const defaultApiUrl = new URL(defaultApiRaw);
      if (defaultApiUrl.protocol !== 'http:' && defaultApiUrl.protocol !== 'https:') {
        return false;
      }
      return sameOriginEndpoint(url, defaultApiUrl);
    } catch {
      return false;
    }
  }

  const publicHostRaw = (process.env.GLASSREEF_RELAY_PUBLIC_HOST ?? '').trim();
  if (!publicHostRaw) {
    return false;
  }
  try {
    const publicParsed = new URL(`http://${publicHostRaw}`);
    if (
      publicParsed.username ||
      publicParsed.password ||
      publicParsed.pathname !== '/' ||
      publicParsed.search ||
      publicParsed.hash
    ) {
      return false;
    }
    const expectedHost = normalizeUrlHostname(publicParsed.hostname);
    if (normalizeUrlHostname(url.hostname) !== expectedHost) {
      return false;
    }
    const expectedPort = publicParsed.port || (url.protocol === 'https:' ? '443' : '80');
    return effectivePort(url) === expectedPort;
  } catch {
    return false;
  }
}

export interface ValidateTargetUrlOptions {
  readonly allowPrivateTargets?: boolean;
}

export function validateTargetUrl(rawUrl: string, options?: ValidateTargetUrlOptions): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new RelayValidationError('Target baseUrl must not be empty');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new RelayValidationError('Target baseUrl is not a valid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new RelayValidationError(`Unsupported target scheme: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new RelayValidationError('Target baseUrl must not embed credentials');
  }
  const host = parsed.hostname.toLowerCase();
  if (isBlockedMetadataHost(host)) {
    throw new RelayValidationError(`Target host is blocked: ${host}`);
  }
  if (options?.allowPrivateTargets) {
    return parsed;
  }

  const internalTarget = parseInternalTargetUrl();
  if (internalTarget) {
    if (sameOriginEndpoint(parsed, internalTarget) || matchesConfiguredPublicOrigin(parsed)) {
      return parsed;
    }
  }

  if (isBlockedIpAddress(host) || isBlockedHostname(host)) {
    throw new RelayValidationError(`Target host is blocked: ${host}`);
  }
  return parsed;
}

export const ssrfSafeLookup: net.LookupFunction = (
  hostname,
  options,
  callback,
): void => {
  const normalizedHost = stripIpBracketsAndZone(hostname).replace(/\.+$/, '');
  if (isBlockedHostname(normalizedHost) || isBlockedIpAddress(normalizedHost)) {
    const err: NodeJS.ErrnoException = new RelayValidationError(
      `Target host is blocked: ${hostname}`,
    );
    err.code = 'ERR_SSRF_BLOCKED';
    callback(err, '');
    return;
  }

  const optsObj: dns.LookupOptions =
    typeof options === 'number' ? { family: options } : (options ?? {});

  dns.lookup(hostname, { ...optsObj, all: true }, (err, addresses) => {
    if (err) {
      callback(err, '');
      return;
    }
    if (!Array.isArray(addresses) || addresses.length === 0) {
      const noAddrErr: NodeJS.ErrnoException = new Error(`No DNS records found for ${hostname}`);
      noAddrErr.code = 'ENOTFOUND';
      callback(noAddrErr, '');
      return;
    }
    for (const entry of addresses) {
      if (isBlockedIpAddress(entry.address)) {
        const blockedErr: NodeJS.ErrnoException = new RelayValidationError(
          `Target host resolved to blocked IP address: ${entry.address}`,
        );
        blockedErr.code = 'ERR_SSRF_BLOCKED';
        callback(blockedErr, '');
        return;
      }
    }
    if (optsObj.all) {
      callback(null, addresses);
      return;
    }
    const first = addresses[0];
    if (!first) {
      const noAddrErr: NodeJS.ErrnoException = new Error(`No DNS records found for ${hostname}`);
      noAddrErr.code = 'ENOTFOUND';
      callback(noAddrErr, '');
      return;
    }
    callback(null, first.address, first.family);
  });
};

export function validateCustomHeaders(
  headers: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headers) {
    return result;
  }
  for (const [rawKey, rawValue] of Object.entries(headers)) {
    const key = rawKey.trim();
    if (!key || !HEADER_NAME_PATTERN.test(key)) {
      throw new RelayValidationError(`Invalid header name: ${rawKey}`);
    }
    const lower = key.toLowerCase();
    if (RESERVED_CUSTOM_HEADERS.has(lower) || lower.startsWith('sec-websocket-')) {
      throw new RelayValidationError(`Reserved header is not allowed: ${key}`);
    }
    if (typeof rawValue !== 'string' || /[\r\n]/.test(rawValue)) {
      throw new RelayValidationError(`Invalid header value for ${key}`);
    }
    result[key] = rawValue.trim();
  }
  return result;
}

const STRICT_BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

function validatePemBlock(
  pem: string,
  fieldLabel: string,
  expectedKind: 'certificate' | 'privateKey',
): string {
  const trimmed = pem.trim();
  if (!trimmed) {
    throw new RelayValidationError(`${fieldLabel} must not be empty`);
  }
  if (trimmed.length > MAX_TLS_PEM_CHARS) {
    throw new RelayValidationError(`${fieldLabel} exceeds maximum PEM size`);
  }
  if (expectedKind === 'certificate') {
    if (
      !trimmed.includes('-----BEGIN CERTIFICATE-----') ||
      !trimmed.includes('-----END CERTIFICATE-----')
    ) {
      throw new RelayValidationError(`${fieldLabel} must be a valid PEM certificate`);
    }
  } else if (
    !trimmed.includes('-----BEGIN ') ||
    !trimmed.includes('PRIVATE KEY-----') ||
    !trimmed.includes('-----END ')
  ) {
    throw new RelayValidationError(`${fieldLabel} must be a valid PEM private key`);
  }
  return trimmed;
}

export function validateRelayTlsOptions(
  tls: RelayTlsOptions | undefined,
): { readonly tlsSummary: RelayTlsSummary; readonly httpsAgent?: https.Agent } {
  if (!tls) {
    return {
      tlsSummary: { hasClientCert: false, hasCustomCa: false },
    };
  }

  let pfxBuffer: Buffer | undefined;
  if (tls.pfxBase64 !== undefined && tls.pfxBase64.trim().length > 0) {
    const compact = tls.pfxBase64.replace(/\s+/g, '');
    if (compact.length > MAX_TLS_PFX_BASE64_CHARS) {
      throw new RelayValidationError('tls.pfxBase64 exceeds maximum allowed size');
    }
    if (compact.length % 4 !== 0 || !STRICT_BASE64_PATTERN.test(compact)) {
      throw new RelayValidationError('tls.pfxBase64 is not valid base64');
    }
    const decoded = Buffer.from(compact, 'base64');
    if (decoded.byteLength === 0) {
      throw new RelayValidationError('tls.pfxBase64 decoded to empty payload');
    }
    pfxBuffer = decoded;
  }

  const hasCertPem = tls.certPem !== undefined && tls.certPem.trim().length > 0;
  const hasKeyPem = tls.keyPem !== undefined && tls.keyPem.trim().length > 0;

  if (pfxBuffer && (hasCertPem || hasKeyPem)) {
    throw new RelayValidationError(
      'Specify either tls.pfxBase64 or tls.certPem + tls.keyPem, not both',
    );
  }
  if (hasCertPem !== hasKeyPem) {
    throw new RelayValidationError('Both tls.certPem and tls.keyPem are required for PEM mTLS');
  }

  const certPem = hasCertPem
    ? validatePemBlock(tls.certPem ?? '', 'tls.certPem', 'certificate')
    : undefined;
  const keyPem = hasKeyPem
    ? validatePemBlock(tls.keyPem ?? '', 'tls.keyPem', 'privateKey')
    : undefined;
  const caPem =
    tls.caPem !== undefined && tls.caPem.trim().length > 0
      ? validatePemBlock(tls.caPem, 'tls.caPem', 'certificate')
      : undefined;

  let passphrase: string | undefined;
  if (tls.passphrase !== undefined) {
    if (typeof tls.passphrase !== 'string') {
      throw new RelayValidationError('tls.passphrase must be a string');
    }
    if (tls.passphrase.length > MAX_TLS_PASSPHRASE_CHARS) {
      throw new RelayValidationError('tls.passphrase exceeds maximum allowed length');
    }
    if (tls.passphrase.length > 0) {
      passphrase = tls.passphrase;
    }
  }

  const hasClientCert = Boolean(pfxBuffer || (certPem && keyPem));
  const hasCustomCa = Boolean(caPem);
  const tlsSummary: RelayTlsSummary = { hasClientCert, hasCustomCa };

  if (!hasClientCert && !hasCustomCa) {
    return { tlsSummary };
  }

  try {
    const httpsAgent = new https.Agent({
      keepAlive: true,
      ...(pfxBuffer ? { pfx: pfxBuffer } : {}),
      ...(certPem && keyPem ? { cert: certPem, key: keyPem } : {}),
      ...(passphrase !== undefined ? { passphrase } : {}),
      ...(caPem ? { ca: caPem } : {}),
    });
    return { tlsSummary, httpsAgent };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Invalid TLS configuration';
    throw new RelayValidationError(`Failed to initialize TLS agent: ${detail}`);
  }
}

export interface RelayRegisterInternalOptions {
  readonly allowPrivateTargets?: boolean;
}

export class RelayTargetRegistry {
  private readonly targets = new Map<string, RegisteredRelayTarget>();
  private readonly onRemoveListeners = new Set<(serverId: string) => void>();

  register(
    input: RelayTargetInput,
    internalOptions?: RelayRegisterInternalOptions,
  ): RegisteredRelayTarget {
    const serverId = typeof input.serverId === 'string' ? input.serverId.trim() : '';
    if (!SERVER_ID_PATTERN.test(serverId)) {
      throw new RelayValidationError('Invalid serverId');
    }
    const allowPrivateTargets = Boolean(internalOptions?.allowPrivateTargets);
    const parsed = validateTargetUrl(
      typeof input.baseUrl === 'string' ? input.baseUrl : '',
      allowPrivateTargets ? { allowPrivateTargets: true } : undefined,
    );
    const customHeaders = validateCustomHeaders(input.customHeaders);
    const { tlsSummary, httpsAgent } = validateRelayTlsOptions(input.tls);
    const normalizedPath = parsed.pathname.replace(/\/+$/, '');
    const baseUrl = `${parsed.origin}${normalizedPath}`;

    const previous = this.targets.get(serverId);
    previous?.httpsAgent?.destroy();
    const upstreamCookies = new Map<string, string>();
    if (previous && previous.baseUrl === baseUrl) {
      for (const [k, v] of previous.upstreamCookies) {
        upstreamCookies.set(k, v);
      }
    }
    if (typeof input.inheritCookiesFrom === 'string' && input.inheritCookiesFrom.trim()) {
      const source = this.targets.get(input.inheritCookiesFrom.trim());
      if (source && source.baseUrl === baseUrl) {
        for (const [k, v] of source.upstreamCookies) {
          upstreamCookies.set(k, v);
        }
      }
    }

    const entry: RegisteredRelayTarget = {
      serverId,
      baseUrl,
      origin: parsed.origin,
      customHeaders,
      upstreamCookies,
      tlsSummary,
      ...(httpsAgent ? { httpsAgent } : {}),
      ...(input.hostHeader ? { hostHeader: validateHostHeader(input.hostHeader) } : {}),
      ...(allowPrivateTargets ? { isInternalTarget: true } : {}),
    };
    this.targets.set(serverId, entry);
    if (previous && previous.baseUrl !== entry.baseUrl) {
      this.notifyRemoved(serverId);
    }
    return entry;
  }

  get(serverId: string): RegisteredRelayTarget | undefined {
    return this.targets.get(serverId);
  }

  delete(serverId: string): boolean {
    const existing = this.targets.get(serverId);
    existing?.httpsAgent?.destroy();
    const deleted = this.targets.delete(serverId);
    if (deleted) {
      this.notifyRemoved(serverId);
    }
    return deleted;
  }

  list(): RegisteredRelayTarget[] {
    return Array.from(this.targets.values());
  }

  clear(): void {
    const entries = Array.from(this.targets.values());
    this.targets.clear();
    for (const entry of entries) {
      entry.httpsAgent?.destroy();
      this.notifyRemoved(entry.serverId);
    }
  }

  onRemove(listener: (serverId: string) => void): () => void {
    this.onRemoveListeners.add(listener);
    return () => {
      this.onRemoveListeners.delete(listener);
    };
  }

  private notifyRemoved(serverId: string): void {
    for (const listener of this.onRemoveListeners) {
      listener(serverId);
    }
  }
}

export function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  extraHeaders?: Readonly<Record<string, string>>,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(payload)),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

export async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    total += buf.length;
    if (total > MAX_JSON_BODY_BYTES) {
      throw new RelayValidationError('Request body too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {};
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new RelayValidationError('Malformed JSON body');
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractStringRecord(value: unknown): Record<string, string> | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isPlainRecord(value)) {
    throw new RelayValidationError('customHeaders must be an object of string values');
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v !== 'string') {
      throw new RelayValidationError(`Header value for ${k} must be a string`);
    }
    out[k] = v;
  }
  return out;
}

function extractTlsOptions(value: unknown): RelayTlsOptions | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!isPlainRecord(value)) {
    throw new RelayValidationError('tls must be an object');
  }
  const readOptionalString = (field: string): string | undefined => {
    const raw = value[field];
    if (raw === undefined || raw === null) {
      return undefined;
    }
    if (typeof raw !== 'string') {
      throw new RelayValidationError(`tls.${field} must be a string`);
    }
    return raw;
  };
  return {
    pfxBase64: readOptionalString('pfxBase64'),
    passphrase: readOptionalString('passphrase'),
    certPem: readOptionalString('certPem'),
    keyPem: readOptionalString('keyPem'),
    caPem: readOptionalString('caPem'),
  };
}

function sanitizeCloseCode(code: number | undefined): number {
  if (code === undefined) {
    return 1011;
  }
  if (
    (code >= 1000 && code <= 1003) ||
    (code >= 1007 && code <= 1014) ||
    (code >= 3000 && code <= 4999)
  ) {
    return code;
  }
  return 1011;
}

function normalizeDotSegments(pathname: string): string {
  const segments = pathname.split('/').slice(1);
  const kept: string[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i] ?? '';
    const lower = seg.toLowerCase();
    if (lower === '..' || lower === '.%2e' || lower === '%2e.' || lower === '%2e%2e') {
      kept.pop();
    } else if (lower !== '.' && lower !== '%2e') {
      kept.push(seg);
      continue;
    }
    if (i === segments.length - 1) {
      kept.push('');
    }
  }
  return `/${kept.join('/')}`;
}

function hasUnsafeLocationChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return /\s/.test(value);
}

function rewriteRedirectLocation(
  rawLocation: string,
  target: RegisteredRelayTarget,
): string | null {
  let relative = rawLocation;
  if (relative === target.baseUrl || relative.startsWith(`${target.baseUrl}/`)) {
    relative = relative.slice(target.baseUrl.length) || '/';
  } else if (relative === target.origin || relative.startsWith(`${target.origin}/`)) {
    relative = relative.slice(target.origin.length) || '/';
  }
  if (
    !relative.startsWith('/') ||
    relative.startsWith('//') ||
    relative.includes('\\') ||
    hasUnsafeLocationChar(relative)
  ) {
    return null;
  }
  const queryIdx = relative.indexOf('?');
  const hashIdx = relative.indexOf('#');
  const cut =
    queryIdx >= 0 && hashIdx >= 0
      ? Math.min(queryIdx, hashIdx)
      : Math.max(queryIdx, hashIdx);
  const pathPart = cut >= 0 ? relative.slice(0, cut) : relative;
  const suffix = cut >= 0 ? relative.slice(cut) : '';
  return `${RELAY_PREFIX}${encodeURIComponent(target.serverId)}${normalizeDotSegments(pathPart)}${suffix}`;
}

function parseConnectionHeaderTokens(headers: IncomingHttpHeaders): Set<string> {
  const tokens = new Set<string>();
  const raw = headers.connection;
  const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const entry of values) {
    for (const part of entry.split(',')) {
      const token = part.trim().toLowerCase();
      if (token) {
        tokens.add(token);
      }
    }
  }
  return tokens;
}

function buildUpstreamHttpHeaders(
  incoming: IncomingHttpHeaders,
  target: RegisteredRelayTarget,
  useUpstreamCookies: boolean,
): Record<string, string | string[]> {
  const connectionTokens = parseConnectionHeaderTokens(incoming);
  const out: Record<string, string | string[]> = {};

  for (const [rawKey, value] of Object.entries(incoming)) {
    if (value === undefined) {
      continue;
    }
    const lower = rawKey.toLowerCase();
    if (
      DROP_REQUEST_HEADERS.has(lower) ||
      connectionTokens.has(lower) ||
      lower.startsWith('x-forwarded-') ||
      lower.startsWith('sec-fetch-')
    ) {
      continue;
    }
    out[lower] = value;
  }

  for (const [key, value] of Object.entries(target.customHeaders)) {
    out[key.toLowerCase()] = value;
  }
  if (target.hostHeader) {
    out['host'] = target.hostHeader;
  }

  if (useUpstreamCookies && target.upstreamCookies.size > 0) {
    const cookiePairs: string[] = [];
    for (const [name, val] of target.upstreamCookies) {
      cookiePairs.push(`${name}=${val}`);
    }
    out.cookie = cookiePairs.join('; ');
  }

  return out;
}

function absorbUpstreamSetCookies(
  upstreamHeaders: IncomingHttpHeaders,
  target: RegisteredRelayTarget,
): void {
  const raw = upstreamHeaders['set-cookie'];
  if (!raw) return;
  const list = Array.isArray(raw) ? raw : [raw];
  for (const header of list) {
    const parts = header.split(';').map((p) => p.trim());
    const first = parts[0];
    if (!first) continue;
    const eqIdx = first.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = first.slice(0, eqIdx).trim();
    const val = first.slice(eqIdx + 1).trim();
    const maxAgeZero = parts.some((p) => /^max-age\s*=\s*0$/i.test(p));
    if (!val || maxAgeZero) {
      target.upstreamCookies.delete(name);
    } else {
      target.upstreamCookies.set(name, val);
    }
  }
}

function buildSanitizedResponseHeaders(
  upstreamHeaders: IncomingHttpHeaders,
  target: RegisteredRelayTarget,
): { headers: Record<string, string | string[]>; redirectInvalid: boolean } {
  const out: Record<string, string | string[]> = {};
  for (const [rawKey, value] of Object.entries(upstreamHeaders)) {
    if (value === undefined) {
      continue;
    }
    const lower = rawKey.toLowerCase();
    if (KEEP_RESPONSE_HEADERS.has(lower)) {
      out[lower] = value;
    }
  }

  const rawLocation = upstreamHeaders.location;
  const locationValue = Array.isArray(rawLocation) ? rawLocation[0] : rawLocation;
  if (locationValue !== undefined) {
    const rewritten = rewriteRedirectLocation(locationValue, target);
    if (rewritten === null) {
      return { headers: out, redirectInvalid: true };
    }
    out.location = rewritten;
  }

  for (const [key, value] of Object.entries(RESPONSE_SECURITY_HEADERS)) {
    out[key] = value;
  }
  return { headers: out, redirectInvalid: false };
}

interface ParsedRelayRoute {
  readonly serverId: string;
  readonly upstreamPathAndQuery: string;
}

function parseRelayRoute(rawUrl: string): ParsedRelayRoute | null {
  if (!rawUrl.startsWith(RELAY_PREFIX)) {
    return null;
  }
  const withoutPrefix = rawUrl.slice(RELAY_PREFIX.length);
  const queryIndex = withoutPrefix.indexOf('?');
  const pathPart = queryIndex >= 0 ? withoutPrefix.slice(0, queryIndex) : withoutPrefix;
  const queryPart = queryIndex >= 0 ? withoutPrefix.slice(queryIndex) : '';

  const slashIndex = pathPart.indexOf('/');
  const encodedServerId = slashIndex >= 0 ? pathPart.slice(0, slashIndex) : pathPart;
  const restPath = slashIndex >= 0 ? pathPart.slice(slashIndex) : '/';

  let serverId: string;
  try {
    serverId = decodeURIComponent(encodedServerId);
  } catch {
    return null;
  }
  if (!serverId || serverId === 'targets' || serverId === 'pkce') {
    return null;
  }
  if (!restPath.startsWith('/') || restPath.startsWith('//') || restPath.startsWith(RELAY_PREFIX)) {
    return null;
  }

  return {
    serverId,
    upstreamPathAndQuery: `${restPath}${queryPart}`,
  };
}

function resolveContainerUpstreamUrl(baseUrl: string, pathAndQuery: string): URL {
  const url = new URL(`${baseUrl}${pathAndQuery}`);
  const internalTarget = parseInternalTargetUrl();
  if (internalTarget && matchesConfiguredPublicOrigin(url)) {
    url.protocol = internalTarget.protocol;
    url.hostname = internalTarget.hostname;
    url.port = internalTarget.port;
  }
  return url;
}

function proxyHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  target: RegisteredRelayTarget,
  upstreamPathAndQuery: string,
  useUpstreamCookies: boolean,
): void {
  const upstreamUrl = resolveContainerUpstreamUrl(target.baseUrl, upstreamPathAndQuery);
  const isHttps = upstreamUrl.protocol === 'https:';
  const transport = isHttps ? https : http;
  const headers = buildUpstreamHttpHeaders(req.headers, target, useUpstreamCookies);
  const method = (req.method ?? 'GET').toUpperCase();
  const skipSsrfLookup =
    Boolean(target.isInternalTarget) || isConfiguredInternalTargetUrl(upstreamUrl);

  const upstreamReq = transport.request(
    upstreamUrl,
    {
      method,
      headers,
      timeout: UPSTREAM_HTTP_TIMEOUT_MS,
      ...(isHttps && target.httpsAgent ? { agent: target.httpsAgent } : {}),
      ...(skipSsrfLookup ? {} : { lookup: ssrfSafeLookup }),
    },
    (upstreamRes) => {
      if (useUpstreamCookies) {
        absorbUpstreamSetCookies(upstreamRes.headers, target);
      }
      const { headers: outHeaders, redirectInvalid } = buildSanitizedResponseHeaders(
        upstreamRes.headers,
        target,
      );
      if (redirectInvalid) {
        upstreamRes.resume();
        sendJson(
          res,
          502,
          { error: 'relay_redirect', detail: 'Upstream redirected outside its origin' },
          RESPONSE_SECURITY_HEADERS,
        );
        return;
      }
      res.writeHead(upstreamRes.statusCode ?? 502, outHeaders);
      upstreamRes.pipe(res);
    },
  );

  upstreamReq.on('timeout', () => {
    upstreamReq.destroy(new Error('Upstream request timed out'));
  });

  upstreamReq.on('error', (err) => {
    if (!res.headersSent) {
      sendJson(
        res,
        502,
        { error: 'relay_unreachable', detail: err.message || 'Upstream unreachable' },
        RESPONSE_SECURITY_HEADERS,
      );
    } else {
      res.destroy(err);
    }
  });

  res.on('close', () => {
    if (!res.writableEnded) {
      upstreamReq.destroy();
    }
  });

  const hasBody =
    (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') ||
    req.headers['transfer-encoding'] !== undefined ||
    (req.headers['content-length'] !== undefined && req.headers['content-length'] !== '0');

  if (hasBody) {
    req.pipe(upstreamReq);
  } else {
    upstreamReq.end();
  }
}

export type RelayNextFn = (err?: unknown) => void;

export type RelayMiddleware = (
  req: IncomingMessage,
  res: ServerResponse,
  next: RelayNextFn,
) => void;

export interface CreateRelayMiddlewareOptions {
  readonly isEdgeEnabled?: boolean;
}

export function createRelayMiddleware(
  registry: RelayTargetRegistry,
  options?: CreateRelayMiddlewareOptions,
): RelayMiddleware {
  const isEdgeEnabled = Boolean(options?.isEdgeEnabled);

  return (req: IncomingMessage, res: ServerResponse, next: RelayNextFn): void => {
    const rawUrl = req.url ?? '/';
    const pathname = rawUrl.split('?', 1)[0] ?? '/';
    const method = (req.method ?? 'GET').toUpperCase();

    if (pathname === '/api/relay-capabilities' && method === 'GET') {
      const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '')
        .split(',')[0]
        ?.trim()
        .toLowerCase();
      const defaultApiUrl = (process.env.GLASSREEF_DEFAULT_API_URL ?? '').trim();
      const internalTargetConfigured = Boolean(
        (process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL ?? '').trim(),
      );
      sendJson(res, 200, {
        ok: true,
        relay: isEdgeEnabled || canManageTargets(req, isEdgeEnabled),
        pkceLoopback:
          isLoopbackRequest(req) ||
          forwardedProto === 'https' ||
          (internalTargetConfigured &&
            isLoopbackHostHeader(req.headers.host) &&
            !hasProxyHeaders(req)),
        ...(defaultApiUrl ? { defaultApiUrl } : {}),
      });
      return;
    }

    if (pathname === '/api/relay/targets' && method === 'GET') {
      if (!canManageTargets(req, isEdgeEnabled)) {
        sendJson(res, 403, {
          error: 'relay_targets_forbidden',
          detail: 'Target registration and listing are disabled when GLASSREEF_EDGE_* is off',
        });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        targets: registry.list().map(toRelayTargetSummary),
      });
      return;
    }

    if (pathname.startsWith('/api/relay/targets/') && method === 'GET') {
      if (!canManageTargets(req, isEdgeEnabled)) {
        sendJson(res, 403, {
          error: 'relay_targets_forbidden',
          detail: 'Target registration and listing are disabled when GLASSREEF_EDGE_* is off',
        });
        return;
      }
      const encodedId = pathname.slice('/api/relay/targets/'.length);
      let serverId: string;
      try {
        serverId = decodeURIComponent(encodedId);
      } catch {
        sendJson(res, 400, { error: 'invalid_target', detail: 'Malformed serverId' });
        return;
      }
      if (!serverId || serverId.includes('/')) {
        sendJson(res, 400, { error: 'invalid_target', detail: 'Invalid serverId' });
        return;
      }
      const target = registry.get(serverId);
      if (!target) {
        sendJson(res, 404, { error: 'unknown_target', detail: 'Relay target not found' });
        return;
      }
      sendJson(res, 200, { ok: true, target: toRelayTargetSummary(target) });
      return;
    }

    if (pathname === '/api/relay/targets' && method === 'POST') {
      if (!canManageTargets(req, isEdgeEnabled)) {
        sendJson(res, 403, {
          error: 'relay_targets_forbidden',
          detail: 'Target registration and listing are disabled when GLASSREEF_EDGE_* is off',
        });
        return;
      }
      const allowCookieInheritance = isLoopbackRequest(req);
      void (async () => {
        try {
          const body = await readJsonBody(req);
          if (!isPlainRecord(body)) {
            throw new RelayValidationError('Request body must be a JSON object');
          }
          const serverId = typeof body.serverId === 'string' ? body.serverId : '';
          const baseUrl = typeof body.baseUrl === 'string' ? body.baseUrl : '';
          const customHeaders = extractStringRecord(body.customHeaders);
          const inheritCookiesFrom =
            typeof body.inheritCookiesFrom === 'string' ? body.inheritCookiesFrom : undefined;
          if (inheritCookiesFrom && inheritCookiesFrom.trim() && !allowCookieInheritance) {
            throw new RelayValidationError(
              'inheritCookiesFrom is only allowed for loopback requests',
            );
          }
          const tls = extractTlsOptions(body.tls);
          const registered = registry.register({
            serverId,
            baseUrl,
            customHeaders,
            inheritCookiesFrom,
            ...(tls ? { tls } : {}),
          });
          sendJson(res, 200, {
            ok: true,
            ...toRelayTargetSummary(registered),
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Invalid relay target';
          sendJson(res, 400, { error: 'invalid_target', detail: message });
        }
      })();
      return;
    }

    if (pathname.startsWith('/api/relay/targets/') && method === 'DELETE') {
      if (!canManageTargets(req, isEdgeEnabled)) {
        sendJson(res, 403, {
          error: 'relay_targets_forbidden',
          detail: 'Target registration and listing are disabled when GLASSREEF_EDGE_* is off',
        });
        return;
      }
      const encodedId = pathname.slice('/api/relay/targets/'.length);
      let serverId: string;
      try {
        serverId = decodeURIComponent(encodedId);
      } catch {
        sendJson(res, 400, { error: 'invalid_target', detail: 'Malformed serverId' });
        return;
      }
      if (!serverId || serverId.includes('/')) {
        sendJson(res, 400, { error: 'invalid_target', detail: 'Invalid serverId' });
        return;
      }
      const deleted = registry.delete(serverId);
      sendJson(res, 200, { ok: true, deleted });
      return;
    }

    const parsedRoute = parseRelayRoute(rawUrl);
    if (!parsedRoute) {
      next();
      return;
    }

    const target = registry.get(parsedRoute.serverId);
    if (!target) {
      sendJson(
        res,
        404,
        { error: 'unknown_target', detail: `Relay target "${parsedRoute.serverId}" is not registered` },
        RESPONSE_SECURITY_HEADERS,
      );
      return;
    }

    const useUpstreamCookies = isEdgeEnabled || isLoopbackRequest(req);
    proxyHttpRequest(req, res, target, parsedRoute.upstreamPathAndQuery, useUpstreamCookies);
  };
}

function parseOfferedProtocols(rawHeader: string | string[] | undefined): string[] {
  const joined = Array.isArray(rawHeader) ? rawHeader.join(',') : (rawHeader ?? '');
  return joined
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function writeRawUpgradeError(socket: Duplex, statusCode: number, statusText: string): void {
  if (!socket.destroyed) {
    socket.write(
      `HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
    socket.destroy();
  }
}

export interface RelayUpgradeAuthorization {
  readonly upstreamPathAndQuery: string;
  readonly headers: Readonly<Record<string, string>>;
  /** Subprotocols to offer upstream in place of the client's full list. */
  readonly protocols: readonly string[];
}

export interface RelayUpgradeOptions {
  /**
   * Edge mode: decides whether a WebSocket handshake may proceed. When set, the handshake is
   * refused with `401` unless this returns a decision, and the client's own `Authorization` /
   * `X-Hermes-Session-Token` headers are never forwarded upstream.
   */
  readonly authorizeUpgrade?: (route: {
    readonly serverId: string;
    readonly upstreamPathAndQuery: string;
    readonly offeredProtocols: readonly string[];
  }) => RelayUpgradeAuthorization | null;
}

export function attachRelayUpgradeHandler(
  server: http.Server | https.Server,
  registry: RelayTargetRegistry,
  options?: RelayUpgradeOptions,
): () => void {
  const negotiatedProtocols = new WeakMap<IncomingMessage, string>();
  const activeSocketsByServer = new Map<string, Set<WebSocket>>();

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
    handleProtocols: (_protocols, request) => {
      const selected = negotiatedProtocols.get(request);
      return selected !== undefined && selected.length > 0 ? selected : false;
    },
  });

  const trackSocket = (serverId: string, ws: WebSocket): void => {
    let bucket = activeSocketsByServer.get(serverId);
    if (!bucket) {
      bucket = new Set<WebSocket>();
      activeSocketsByServer.set(serverId, bucket);
    }
    bucket.add(ws);
    ws.once('close', () => {
      bucket?.delete(ws);
      if (bucket && bucket.size === 0) {
        activeSocketsByServer.delete(serverId);
      }
    });
  };

  const unsubscribeRemove = registry.onRemove((serverId) => {
    const bucket = activeSocketsByServer.get(serverId);
    if (!bucket) {
      return;
    }
    for (const ws of bucket) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(4404, 'Relay target removed');
      }
    }
    activeSocketsByServer.delete(serverId);
  });

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const rawUrl = req.url ?? '';
    const requestedRoute = parseRelayRoute(rawUrl);
    if (!requestedRoute) {
      return;
    }
    let parsedRoute = requestedRoute;
    let edgeHeaders: Readonly<Record<string, string>> | null = null;
    let edgeProtocols: readonly string[] | null = null;
    if (options?.authorizeUpgrade) {
      const decision = options.authorizeUpgrade({
        ...requestedRoute,
        offeredProtocols: parseOfferedProtocols(req.headers['sec-websocket-protocol']),
      });
      if (!decision) {
        writeRawUpgradeError(socket, 401, 'Unauthorized');
        return;
      }
      parsedRoute = { serverId: requestedRoute.serverId, upstreamPathAndQuery: decision.upstreamPathAndQuery };
      edgeHeaders = decision.headers;
      edgeProtocols = decision.protocols;
    }
    const upstreamPathOnly = parsedRoute.upstreamPathAndQuery.split('?', 1)[0] ?? '';
    if (!upstreamPathOnly.startsWith('/api/ws')) {
      writeRawUpgradeError(socket, 404, 'Not Found');
      return;
    }

    const target = registry.get(parsedRoute.serverId);
    if (!target) {
      writeRawUpgradeError(socket, 404, 'Not Found');
      return;
    }

    const targetHttpUrl = resolveContainerUpstreamUrl(target.baseUrl, parsedRoute.upstreamPathAndQuery);
    const isInternalConfigured = isConfiguredInternalTargetUrl(targetHttpUrl);
    targetHttpUrl.protocol = targetHttpUrl.protocol === 'https:' ? 'wss:' : 'ws:';

    const offeredProtocols = edgeProtocols
      ? [...edgeProtocols]
      : parseOfferedProtocols(req.headers['sec-websocket-protocol']);
    const upstreamHeaders: Record<string, string> = {
      ...target.customHeaders,
      // With a Host override the Origin follows it, so same-origin checks upstream still hold.
      Origin: target.hostHeader ? `${new URL(target.origin).protocol}//${target.hostHeader}` : target.origin,
      ...(target.hostHeader ? { Host: target.hostHeader } : {}),
    };

    if (edgeHeaders) {
      Object.assign(upstreamHeaders, edgeHeaders);
    } else {
      const authHeader = req.headers.authorization;
      if (typeof authHeader === 'string' && authHeader.length > 0) {
        upstreamHeaders.Authorization = authHeader;
      }
      const sessionTokenHeader = req.headers['x-hermes-session-token'];
      if (typeof sessionTokenHeader === 'string' && sessionTokenHeader.length > 0) {
        upstreamHeaders['X-Hermes-Session-Token'] = sessionTokenHeader;
      }
    }

    const skipSsrfLookup =
      Boolean(target.isInternalTarget) ||
      isInternalConfigured ||
      isConfiguredInternalTargetUrl(targetHttpUrl);
    const upstreamWsOptions: ClientOptions & { lookup?: net.LookupFunction } = {
      headers: upstreamHeaders,
      handshakeTimeout: UPSTREAM_CONNECT_TIMEOUT_MS,
      maxPayload: MAX_WS_PAYLOAD_BYTES,
      perMessageDeflate: false,
      ...(targetHttpUrl.protocol === 'wss:' && target.httpsAgent
        ? { agent: target.httpsAgent }
        : {}),
      ...(skipSsrfLookup ? {} : { lookup: ssrfSafeLookup }),
    };

    const upstreamWs = new WebSocket(targetHttpUrl.toString(), offeredProtocols, upstreamWsOptions);

    // Buffer any early frames (such as `gateway.ready`) that arrive between
    // `upstreamWs` opening and `wss.handleUpgrade` completing so they are never dropped.
    let activeClientWs: WebSocket | null = null;
    const earlyUpstreamFrames: Array<{ data: WebSocket.RawData; isBinary: boolean }> = [];
    upstreamWs.on('message', (data, isBinary) => {
      if (activeClientWs && activeClientWs.readyState === WebSocket.OPEN) {
        activeClientWs.send(data, { binary: isBinary });
      } else {
        earlyUpstreamFrames.push({ data, isBinary });
      }
    });

    let upgraded = false;

    const abortBeforeUpgrade = (statusCode: number, statusText: string): void => {
      if (upgraded) {
        return;
      }
      upgraded = true;
      writeRawUpgradeError(socket, statusCode, statusText);
      if (
        upstreamWs.readyState === WebSocket.CONNECTING ||
        upstreamWs.readyState === WebSocket.OPEN
      ) {
        upstreamWs.terminate();
      }
    };

    socket.once('close', () => {
      if (!upgraded) {
        upstreamWs.terminate();
      }
    });

    upstreamWs.once('unexpected-response', (_upstreamReq, upstreamRes) => {
      const code = upstreamRes.statusCode ?? 502;
      upstreamRes.resume();
      abortBeforeUpgrade(code, upstreamRes.statusMessage ?? 'Bad Gateway');
    });

    upstreamWs.once('error', () => {
      if (!upgraded) {
        abortBeforeUpgrade(502, 'Bad Gateway');
      }
    });

    upstreamWs.once('open', () => {
      if (upgraded || socket.destroyed) {
        upstreamWs.close(1000);
        return;
      }
      upgraded = true;
      if (upstreamWs.protocol) {
        negotiatedProtocols.set(req, upstreamWs.protocol);
      }

      wss.handleUpgrade(req, socket, head, (clientWs) => {
        trackSocket(target.serverId, clientWs);
        activeClientWs = clientWs;

        // Flush any early frames (e.g. `gateway.ready`) received before client upgrade completed
        for (const frame of earlyUpstreamFrames) {
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(frame.data, { binary: frame.isBinary });
          }
        }
        earlyUpstreamFrames.length = 0;

        // Keep both sides warm through cloud edge proxies (e.g. Fly.io 60s idle timeout)
        // even when a backgrounded browser tab throttles application-level timers.
        const keepaliveTimer = setInterval(() => {
          if (clientWs.readyState === WebSocket.OPEN) {
            try {
              clientWs.ping();
            } catch {
              // Ignore ping errors on closing socket
            }
          }
          if (upstreamWs.readyState === WebSocket.OPEN) {
            try {
              upstreamWs.ping();
            } catch {
              // Ignore ping errors on closing socket
            }
          }
        }, WS_KEEPALIVE_PING_INTERVAL_MS);
        keepaliveTimer.unref();

        const stopKeepalive = () => {
          clearInterval(keepaliveTimer);
        };

        clientWs.on('message', (data, isBinary) => {
          if (upstreamWs.readyState === WebSocket.OPEN) {
            upstreamWs.send(data, { binary: isBinary });
          }
        });

        clientWs.on('close', (code, reason) => {
          stopKeepalive();
          if (
            upstreamWs.readyState === WebSocket.OPEN ||
            upstreamWs.readyState === WebSocket.CONNECTING
          ) {
            const sendCode = code === 1005 || code === 1006 ? 1000 : sanitizeCloseCode(code);
            upstreamWs.close(sendCode, reason.toString('utf8').slice(0, 123));
          }
        });

        upstreamWs.on('close', (code, reason) => {
          stopKeepalive();
          if (
            clientWs.readyState === WebSocket.OPEN ||
            clientWs.readyState === WebSocket.CONNECTING
          ) {
            clientWs.close(sanitizeCloseCode(code), reason.toString('utf8').slice(0, 123));
          }
        });

        clientWs.on('error', () => {
          stopKeepalive();
          if (upstreamWs.readyState === WebSocket.OPEN) {
            upstreamWs.close(1011);
          }
        });

        upstreamWs.on('error', () => {
          stopKeepalive();
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.close(1011);
          }
        });
      });
    });
  };

  server.on('upgrade', onUpgrade);

  return () => {
    server.off('upgrade', onUpgrade);
    unsubscribeRemove();
    for (const bucket of activeSocketsByServer.values()) {
      for (const ws of bucket) {
        ws.terminate();
      }
    }
    activeSocketsByServer.clear();
    wss.close();
  };
}
