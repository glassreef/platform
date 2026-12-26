/**
 * Verifies Edge Assertions: the short-lived RS256 JWTs the authenticating edge in `@glassreef/relay`
 * signs for every public `/api/connectors/*` request (see `docs/EDGE_AUTH_CONTRACT.md` §6).
 *
 * An assertion names the tenant (`tid`), the signed-in user (`sub`) and that user's role. It is the
 * only source of the tenant in edge mode, replacing the static `GLASSREEF_CONNECT_API_TOKENS` mapping.
 *
 * Checks: RS256 only, signature against the edge's JWKS, `iss`, `aud`, a short bounded lifetime,
 * and single use (`jti`), so a captured assertion cannot be replayed inside its 60 second window.
 */

import crypto from 'node:crypto';
import type { KeyObject } from 'node:crypto';

export const EDGE_ASSERTION_ISSUER = 'glassreef-edge';
export const EDGE_ASSERTION_AUDIENCE = 'glassreef-connect';

export type EdgeAssertionRole = 'owner' | 'member';

export interface EdgeCaller {
  readonly tenantId: string;
  readonly userId: string;
  readonly role: EdgeAssertionRole;
}

export type EdgeAssertionFailure =
  | 'missing'
  | 'malformed'
  | 'unsupported_algorithm'
  | 'unknown_key'
  | 'bad_signature'
  | 'issuer_mismatch'
  | 'audience_mismatch'
  | 'expired'
  | 'lifetime_too_long'
  | 'invalid_claims'
  | 'replayed'
  | 'keys_unavailable';

export type EdgeAssertionResult =
  | { readonly ok: true; readonly caller: EdgeCaller }
  | { readonly ok: false; readonly reason: EdgeAssertionFailure };

export interface EdgeAssertionVerifierOptions {
  /** Where the edge publishes its public key, e.g. `http://glassreef-web:4173/edge/v1/jwks.json`. */
  readonly jwksUrl: string;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
}

const MAX_ASSERTION_LENGTH = 4096;
const MAX_LIFETIME_SECONDS = 120;
const CLOCK_TOLERANCE_SECONDS = 30;
const JWKS_TTL_MS = 5 * 60 * 1000;
const JWKS_REFETCH_COOLDOWN_MS = 10 * 1000;
const FETCH_TIMEOUT_MS = 5_000;
const MAX_TRACKED_JTIS = 50_000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,96}$/;
const BASE64URL_SEGMENT = /^[A-Za-z0-9_-]+$/;

interface CachedKey {
  readonly kid: string;
  readonly key: KeyObject;
}

function decodeSegment(segment: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export class EdgeAssertionVerifier {
  private readonly jwksUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private keys: readonly CachedKey[] = [];
  private keysFetchedAt = 0;
  private inflight: Promise<boolean> | null = null;
  private readonly seenJtis = new Map<string, number>(); // jti -> expiry (ms)

  constructor(options: EdgeAssertionVerifierOptions) {
    const url = new URL(options.jwksUrl);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) {
      throw new Error('edge JWKS URL must be an http(s) URL without credentials');
    }
    this.jwksUrl = url.toString();
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
  }

  private async loadKeys(): Promise<boolean> {
    try {
      const res = await this.fetchImpl(this.jwksUrl, {
        headers: { accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return false;
      const body = (await res.json()) as { keys?: unknown };
      if (!Array.isArray(body.keys)) return false;
      const keys: CachedKey[] = [];
      for (const raw of body.keys) {
        if (typeof raw !== 'object' || raw === null) continue;
        const jwk = raw as Record<string, unknown>;
        if (jwk['kty'] !== 'RSA' || typeof jwk['kid'] !== 'string') continue;
        try {
          const key = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: 'jwk' });
          if ((key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048) {
            keys.push({ kid: jwk['kid'], key });
          }
        } catch {
          // Skip a key that does not import; the others may still be usable.
        }
      }
      this.keys = keys;
      this.keysFetchedAt = this.now();
      return true;
    } catch {
      return false;
    }
  }

  private refreshKeys(): Promise<boolean> {
    if (!this.inflight) {
      this.inflight = this.loadKeys().finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  private async resolveKey(kid: string): Promise<KeyObject | 'unavailable' | null> {
    const find = (): KeyObject | null => this.keys.find((entry) => entry.kid === kid)?.key ?? null;
    const age = this.now() - this.keysFetchedAt;
    const stale = this.keysFetchedAt === 0 || age > JWKS_TTL_MS;
    const cached = stale ? null : find();
    if (cached) return cached;
    // The edge may have rotated its key; refetch, but not for every unknown `kid` in a burst.
    if (!stale && age < JWKS_REFETCH_COOLDOWN_MS) return null;
    const loaded = await this.refreshKeys();
    if (!loaded && this.keys.length === 0) return 'unavailable';
    return find();
  }

  private rememberJti(jti: string, expMs: number): boolean {
    const now = this.now();
    if (this.seenJtis.size >= MAX_TRACKED_JTIS) {
      for (const [key, exp] of this.seenJtis) {
        if (exp <= now) this.seenJtis.delete(key);
      }
      // Still full of live entries: refuse rather than forget one and allow its replay.
      if (this.seenJtis.size >= MAX_TRACKED_JTIS) return false;
    }
    const existing = this.seenJtis.get(jti);
    if (existing !== undefined && existing > now) return false;
    this.seenJtis.set(jti, expMs);
    return true;
  }

  /** Verifies and consumes an assertion taken from an `Authorization: Bearer` header. */
  async verify(token: string | undefined): Promise<EdgeAssertionResult> {
    const fail = (reason: EdgeAssertionFailure): EdgeAssertionResult => ({ ok: false, reason });
    if (!token) return fail('missing');
    if (token.length > MAX_ASSERTION_LENGTH) return fail('malformed');
    const parts = token.split('.');
    if (parts.length !== 3 || !parts.every((part) => BASE64URL_SEGMENT.test(part))) {
      return fail('malformed');
    }
    const [headerSeg, payloadSeg, signatureSeg] = parts as [string, string, string];
    const header = decodeSegment(headerSeg);
    const claims = decodeSegment(payloadSeg);
    if (!header || !claims) return fail('malformed');
    if (header['alg'] !== 'RS256') return fail('unsupported_algorithm');
    if (typeof header['kid'] !== 'string') return fail('malformed');

    const key = await this.resolveKey(header['kid']);
    if (key === 'unavailable') return fail('keys_unavailable');
    if (!key) return fail('unknown_key');
    let signatureOk = false;
    try {
      signatureOk = crypto.verify(
        'RSA-SHA256',
        Buffer.from(`${headerSeg}.${payloadSeg}`, 'ascii'),
        key,
        Buffer.from(signatureSeg, 'base64url'),
      );
    } catch {
      signatureOk = false;
    }
    if (!signatureOk) return fail('bad_signature');

    if (claims['iss'] !== EDGE_ASSERTION_ISSUER) return fail('issuer_mismatch');
    if (claims['aud'] !== EDGE_ASSERTION_AUDIENCE) return fail('audience_mismatch');

    const { iat, exp, tid, sub, role, jti } = claims;
    if (typeof iat !== 'number' || typeof exp !== 'number' || !Number.isFinite(iat) || !Number.isFinite(exp)) {
      return fail('invalid_claims');
    }
    const nowSeconds = Math.floor(this.now() / 1000);
    if (exp - iat > MAX_LIFETIME_SECONDS || exp <= iat) return fail('lifetime_too_long');
    if (nowSeconds >= exp + CLOCK_TOLERANCE_SECONDS || iat > nowSeconds + CLOCK_TOLERANCE_SECONDS) {
      return fail('expired');
    }
    if (
      typeof tid !== 'string' ||
      !ID_PATTERN.test(tid) ||
      typeof sub !== 'string' ||
      !ID_PATTERN.test(sub) ||
      (role !== 'owner' && role !== 'member') ||
      typeof jti !== 'string' ||
      jti.length === 0 ||
      jti.length > 128
    ) {
      return fail('invalid_claims');
    }
    if (!this.rememberJti(jti, (exp + CLOCK_TOLERANCE_SECONDS) * 1000)) return fail('replayed');

    return { ok: true, caller: { tenantId: tid, userId: sub, role } };
  }
}
