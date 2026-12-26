/**
 * Cryptographic Human-Approval Tokens for `write` and `destructive` MCP tools.
 *
 * When a user clicks **Approve** on an GlassReef Kanban / Approval card, `glassreef-connect`
 * mints a short-lived (default 5m), single-use RS256 JWT bound to:
 *   - `tid`: tenant ID
 *   - `tool`: exact MCP tool name (e.g. `etsy_issue_refund`, `gmail_send_message`)
 *   - `cardId`: Kanban task / decision ID
 *   - `jti`: unique nonce consumed on first use (replay protection)
 */

import crypto from 'node:crypto';
import type { JwksAuthority } from './jwks.js';

export const APPROVAL_TOKEN_AUDIENCE = 'glassreef-mcp-approval';

export function hashApprovalArgs(args: unknown): string {
  const canonical = stableJsonStringify(args ?? {});
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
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

export interface ApprovalTokenClaims {
  readonly sub: string; // e.g. "approval:<cardId>"
  readonly aud: string;
  readonly tid: string;
  readonly tool: string;
  readonly cardId: string;
  readonly approvedBy: string;
  readonly argsHash?: string;
  readonly jti: string;
  readonly iat: number;
  readonly exp: number;
  readonly iss: string;
}

export interface VerifyApprovalResult {
  readonly valid: boolean;
  readonly reason?:
    | 'missing_token'
    | 'malformed_token'
    | 'invalid_signature'
    | 'expired'
    | 'audience_mismatch'
    | 'tenant_mismatch'
    | 'tool_mismatch'
    | 'args_mismatch'
    | 'replayed';
  readonly claims?: ApprovalTokenClaims;
}

export class ApprovalTokenService {
  private readonly jwks: JwksAuthority;
  private readonly consumedJtis = new Map<string, number>(); // jti -> expMs
  private readonly startedAtSec = Math.floor(Date.now() / 1000);

  constructor(jwks: JwksAuthority) {
    this.jwks = jwks;
  }

  private pruneConsumed(): void {
    const now = Date.now();
    for (const [jti, expMs] of this.consumedJtis.entries()) {
      if (now > expMs) this.consumedJtis.delete(jti);
    }
  }

  mintApprovalToken(params: {
    readonly tenantId: string;
    readonly tool: string;
    readonly cardId: string;
    readonly approvedBy: string;
    readonly argsHash?: string;
    readonly ttlSeconds?: number;
  }): { readonly token: string; readonly jti: string; readonly expiresAt: string } {
    const ttl = Math.min(900, Math.max(30, params.ttlSeconds ?? 300));
    const jti = `apr_${crypto.randomBytes(16).toString('hex')}`;
    const token = this.jwks.mintSignedJwt(
      {
        sub: `approval:${params.cardId}`,
        aud: APPROVAL_TOKEN_AUDIENCE,
        tid: params.tenantId,
        tool: params.tool,
        cardId: params.cardId,
        approvedBy: params.approvedBy,
        ...(params.argsHash ? { argsHash: params.argsHash } : {}),
        jti,
      },
      ttl,
    );
    return {
      token,
      jti,
      expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
    };
  }

  verifyAndConsume(params: {
    readonly token: string | null | undefined;
    readonly expectedTenantId: string;
    readonly expectedTool: string;
    readonly expectedArgsHash?: string;
  }): VerifyApprovalResult {
    const raw = params.token?.trim();
    if (!raw) return { valid: false, reason: 'missing_token' };

    const parts = raw.split('.');
    if (parts.length !== 3) return { valid: false, reason: 'malformed_token' };
    const [headerB64, payloadB64, sigB64] = parts;
    if (!headerB64 || !payloadB64 || !sigB64) {
      return { valid: false, reason: 'malformed_token' };
    }

    const sigValid = this.jwks.verifySignature(`${headerB64}.${payloadB64}`, sigB64);
    if (!sigValid) return { valid: false, reason: 'invalid_signature' };

    let claims: ApprovalTokenClaims;
    try {
      claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as ApprovalTokenClaims;
    } catch {
      return { valid: false, reason: 'malformed_token' };
    }

    if (claims.iss !== this.jwks.issuer || typeof claims.exp !== 'number' || typeof claims.jti !== 'string') {
      return { valid: false, reason: 'malformed_token' };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec >= claims.exp) {
      return { valid: false, reason: 'expired' };
    }
    // Consumed ids live in memory while the signing key may persist, so a token issued before this
    // process started cannot be proven unused: fail closed and require a fresh approval.
    if (typeof claims.iat !== 'number' || claims.iat < this.startedAtSec) {
      return { valid: false, reason: 'expired' };
    }

    if (claims.aud !== APPROVAL_TOKEN_AUDIENCE) {
      return { valid: false, reason: 'audience_mismatch' };
    }

    if (claims.tid !== params.expectedTenantId) {
      return { valid: false, reason: 'tenant_mismatch' };
    }

    if (claims.tool !== params.expectedTool) {
      return { valid: false, reason: 'tool_mismatch' };
    }

    if (claims.argsHash && claims.argsHash !== params.expectedArgsHash) {
      return { valid: false, reason: 'args_mismatch' };
    }

    this.pruneConsumed();
    if (this.consumedJtis.has(claims.jti)) {
      return { valid: false, reason: 'replayed' };
    }

    // Single-use consumption
    this.consumedJtis.set(claims.jti, claims.exp * 1000 + 60_000);
    return { valid: true, claims };
  }
}
