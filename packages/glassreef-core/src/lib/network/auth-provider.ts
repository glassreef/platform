/**
 * Tier-1 Pluggable Authentication Provider (`GlassReefAuthProvider`).
 *
 * Allows enterprise and custom Layer-3 shells (Clerk, Okta, MDM device certificates,
 * custom JWT brokers) to supply per-request headers and optional WebSocket tickets
 * programmatically, bypassing built-in login UI while keeping TenantGuard RLS
 * and anonymous Phase-1 `/api/status` probing intact.
 */

import { validateCustomHeaders } from '../protocol/address-parser';
import {
  credentialVault,
  type WebCredentialVault,
} from '../security/credential-vault';

export interface GlassReefAuthContext {
  readonly serverId: string;
  readonly baseUrl?: string;
  readonly profile?: string;
  /** How this server authenticates, so a provider can decline servers it is not meant for. */
  readonly authType?: string;
  /** Workspace id for servers reached through the authenticating edge. */
  readonly edgeWorkspaceId?: string;
}

export interface GlassReefAuthProvider {
  resolveHeaders(
    serverId: string,
    context?: GlassReefAuthContext,
  ): Promise<Record<string, string>> | Record<string, string>;
  mintSocketTicket?(
    serverId: string,
    socketKind: 'gateway',
    profile?: string,
  ): Promise<string | null>;
  /**
   * Extra `Sec-WebSocket-Protocol` entries to offer on the gateway socket handshake, next to the
   * Hermes ones. The authenticating edge uses this for its single-use ticket.
   */
  resolveSocketProtocols?(
    serverId: string,
    context?: GlassReefAuthContext,
  ): Promise<readonly string[]> | readonly string[];
  /**
   * Called once when the server answered 401 to this provider's headers. The provider should
   * renew whatever it caches; the request is then retried once with fresh `resolveHeaders`.
   * Throwing means the credentials cannot be renewed.
   */
  renewCredentials?(serverId: string, context?: GlassReefAuthContext): Promise<void>;
}

const DISALLOWED_PROVIDER_HEADERS = new Set<string>([
  'cookie',
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'upgrade',
]);

const SAFE_HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * Sanitizes headers returned by a custom `GlassReefAuthProvider`: permits `Authorization`,
 * `X-Hermes-Session-Token`, and custom reverse-proxy headers while blocking hop-by-hop
 * headers, `Cookie`, and CRLF header injection.
 */
export function sanitizeAuthProviderHeaders(
  headers: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const sanitized: Record<string, string> = {};
  if (!headers) {
    return sanitized;
  }
  for (const [rawName, rawValue] of Object.entries(headers)) {
    const name = rawName.trim();
    if (!name || !SAFE_HEADER_NAME_RE.test(name)) {
      continue;
    }
    const lower = name.toLowerCase();
    if (DISALLOWED_PROVIDER_HEADERS.has(lower) || lower.startsWith('sec-websocket-')) {
      continue;
    }
    if (typeof rawValue !== 'string' || /[\r\n]/.test(rawValue)) {
      continue;
    }
    const trimmedValue = rawValue.trim();
    if (trimmedValue.length > 0) {
      sanitized[name] = trimmedValue;
    }
  }
  return sanitized;
}

/**
 * Default vault-backed authentication provider reading encrypted per-server
 * credentials and custom proxy headers from `WebCredentialVault`.
 */
export class DefaultGlassReefAuthProvider implements GlassReefAuthProvider {
  private readonly vault: WebCredentialVault;

  constructor(vault: WebCredentialVault = credentialVault) {
    this.vault = vault;
  }

  async resolveHeaders(serverId: string): Promise<Record<string, string>> {
    const creds = await this.vault.loadCredentials(serverId);
    const headers: Record<string, string> = {};
    if (!creds) {
      return headers;
    }
    if (creds.customHeaders) {
      const validated = validateCustomHeaders(creds.customHeaders);
      Object.assign(headers, validated.sanitized);
    }
    if (creds.accessToken) {
      headers['Authorization'] = `Bearer ${creds.accessToken}`;
    } else if (creds.sessionToken) {
      headers['X-Hermes-Session-Token'] = creds.sessionToken;
    }
    return headers;
  }
}

let customAuthProvider: GlassReefAuthProvider | null = null;

/**
 * Registers (or clears when `null`) a global Tier-1 `GlassReefAuthProvider` used by
 * `hermesRestClient` and `GatewaySocketPool` across the application.
 */
export function registerCustomAuthProvider(provider: GlassReefAuthProvider | null): void {
  customAuthProvider = provider;
}

export function getCustomAuthProvider(): GlassReefAuthProvider | null {
  return customAuthProvider;
}
