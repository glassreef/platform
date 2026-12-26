/**
 * Backend-agnostic Connector & OAuth Client (`@glassreef/core`).
 *
 * Talks to `/api/connectors/*` (proxied via `@glassreef/relay` to `glassreef-connect` on Web,
 * or directly to the customer's `glassreef-connect` origin on Mobile).
 */

export type ConnectorLifecycleStatus = 'missing' | 'connected' | 'expiring' | 'needs_reauth' | 'revoked';

export interface ConnectorSummaryDto {
  readonly provider: string;
  readonly displayName: string;
  readonly authType: string;
  readonly status: ConnectorLifecycleStatus;
  readonly connectionId: string | null;
  readonly accountLabel: string | null;
  readonly grantedScopes: readonly string[];
  readonly lastRefreshedAt: string | null;
  readonly lastErrorCode: string | null;
  readonly oauthConfigured?: boolean;
}

export interface ConnectorsListResponseDto {
  readonly tenantId: string;
  readonly sandboxMode: boolean;
  readonly connectors: readonly ConnectorSummaryDto[];
  readonly llmProviders: readonly {
    readonly provider: string;
    readonly baseUrl: string | null;
    readonly configured: boolean;
    readonly updatedAt: string;
  }[];
}

export interface StartOAuthResponseDto {
  readonly authorizeUrl: string;
  readonly state: string;
  readonly sandbox: boolean;
}

export interface MintApprovalTokenRequestDto {
  readonly tool: string;
  readonly cardId: string;
  readonly approvedBy?: string;
  readonly argsHash?: string;
  readonly ttlSeconds?: number;
}

export interface MintApprovalTokenResponseDto {
  readonly token: string;
  readonly jti: string;
  readonly expiresAt: string;
}

function stableJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJsonStringify(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).toSorted(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJsonStringify(v)}`).join(',')}}`;
}

/**
 * Computes the canonical SHA-256 hex digest of tool arguments matching
 * `glassreef-connect`'s `hashApprovalArgs()` for Human-Approval Token `argsHash` binding.
 */
export async function computeApprovalArgsHash(args: unknown): Promise<string> {
  const canonical = stableJsonStringify(args ?? {});
  const encoded = new TextEncoder().encode(canonical);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface ConnectorClientOptions {
  readonly baseUrl?: string;
  readonly tenantId?: string;
  readonly fetchImpl?: typeof fetch;
}

/**
 * Supplies per-request auth headers for connector calls (the edge's `Authorization` and
 * `X-GlassReef-Workspace`). Returns `{}` when the active server does not use the edge.
 */
export type ConnectorAuthResolver = () => Promise<Record<string, string>>;

let connectorAuthResolver: ConnectorAuthResolver | null = null;

export function registerConnectorAuthResolver(resolver: ConnectorAuthResolver | null): void {
  connectorAuthResolver = resolver;
}

/** Wraps `fetch` so every connector request carries the resolver's headers, when one is set. */
function withConnectorAuth(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    if (!connectorAuthResolver) return fetchImpl(input, init);
    const authHeaders = await connectorAuthResolver();
    if (Object.keys(authHeaders).length === 0) return fetchImpl(input, init);
    const headers = new Headers(init?.headers);
    for (const [name, value] of Object.entries(authHeaders)) headers.set(name, value);
    return fetchImpl(input, { ...init, headers });
  };
}

export class ConnectorClient {
  private readonly baseUrl: string;
  private readonly tenantId?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ConnectorClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
    this.tenantId = options.tenantId;
    this.fetchImpl = withConnectorAuth(options.fetchImpl ?? globalThis.fetch.bind(globalThis));
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return {
      accept: 'application/json',
      ...(this.tenantId ? { 'x-glassreef-tenant-id': this.tenantId } : {}),
      ...extra,
    };
  }

  async listConnectors(): Promise<ConnectorsListResponseDto> {
    const res = await this.fetchImpl(`${this.baseUrl}/api/connectors`, {
      method: 'GET',
      headers: this.headers(),
    });
    if (!res.ok) {
      throw new Error(`Failed to load connectors (${res.status})`);
    }
    return (await res.json()) as ConnectorsListResponseDto;
  }

  async startOAuth(
    provider: string,
    params: { readonly scopes?: readonly string[]; readonly returnUrl?: string } = {},
  ): Promise<StartOAuthResponseDto> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/api/connectors/${encodeURIComponent(provider)}/oauth/start`,
      {
        method: 'POST',
        headers: this.headers({ 'content-type': 'application/json' }),
        body: JSON.stringify(params),
      },
    );
    if (!res.ok) {
      throw new Error(`Failed to start OAuth for ${provider} (${res.status})`);
    }
    return (await res.json()) as StartOAuthResponseDto;
  }

  async saveCredentials(
    provider: string,
    params: { readonly apiKey: string; readonly baseUrl?: string },
  ): Promise<{ readonly ok: boolean; readonly hotReloaded: boolean }> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/api/connectors/${encodeURIComponent(provider)}/credentials`,
      {
        method: 'POST',
        headers: this.headers({ 'content-type': 'application/json' }),
        body: JSON.stringify(params),
      },
    );
    if (!res.ok) {
      throw new Error(`Failed to save credentials for ${provider} (${res.status})`);
    }
    return (await res.json()) as { readonly ok: boolean; readonly hotReloaded: boolean };
  }

  async testConnection(connectionId: string): Promise<{ readonly ok: boolean; readonly status: string }> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/api/connectors/${encodeURIComponent(connectionId)}/test`,
      {
        method: 'POST',
        headers: this.headers(),
      },
    );
    return (await res.json()) as { readonly ok: boolean; readonly status: string };
  }

  async disconnect(connectionId: string): Promise<boolean> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/api/connectors/${encodeURIComponent(connectionId)}`,
      {
        method: 'DELETE',
        headers: this.headers(),
      },
    );
    if (!res.ok) return false;
    const data = (await res.json()) as { deleted?: boolean; ok?: boolean };
    return Boolean(data.deleted ?? data.ok);
  }

  /**
   * Mints a single-use RS256 Human-Approval Token for a governed write/destructive MCP tool.
   * Note: `/api/connectors/approvals/mint` is only exposed in `glassreef-connect` sandbox mode;
   * production verticals should supply an authenticated server-side approval endpoint path.
   */
  async mintApprovalToken(
    params: MintApprovalTokenRequestDto,
    endpointPath = '/api/connectors/approvals/mint',
  ): Promise<MintApprovalTokenResponseDto> {
    const normalizedPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
    const res = await this.fetchImpl(`${this.baseUrl}${normalizedPath}`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify(params),
    });
    if (!res.ok) {
      throw new Error(`Failed to mint approval token for ${params.tool} (${res.status})`);
    }
    return (await res.json()) as MintApprovalTokenResponseDto;
  }
}
