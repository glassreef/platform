/**
 * OIDC ID-token verification for the GlassReef edge.
 *
 * Checks, in order: token shape, algorithm allowlist (RS256 / ES256), signature against the
 * issuer's published JWKS, then `iss`, `aud` (+ `azp`), `exp`, `nbf` and `iat`. Keys are found via
 * OIDC discovery and cached; an unknown `kid` triggers at most one refetch per cooldown window so
 * a stream of forged tokens cannot be turned into a request flood against the issuer.
 */

import { EdgeError } from './errors.js';
import {
  importVerificationKey,
  isSupportedAlgorithm,
  parseCompactJwt,
  verifyJwtSignature,
  type EdgeJwk,
} from './jwt.js';

export interface VerifiedIdentity {
  readonly issuer: string;
  readonly subject: string;
  /** Lower-cased email, present only when the token carries one. */
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly expiresAt: number;
}

export interface OidcVerifierOptions {
  readonly issuer: string;
  readonly audience: string;
  /**
   * Where to fetch the issuer's keys, skipping discovery. For deployments where the edge reaches
   * the provider on a private address (`http://keycloak:8080/...` inside Docker Compose) while
   * browsers use the public issuer URL. Tokens must still carry the configured `issuer`.
   */
  readonly jwksUrl?: string;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  /** Accepted clock difference between the edge and the issuer, in seconds. */
  readonly clockToleranceSeconds?: number;
  readonly jwksTtlMs?: number;
  readonly jwksRefetchCooldownMs?: number;
}

const DEFAULT_CLOCK_TOLERANCE_SECONDS = 60;
const DEFAULT_JWKS_TTL_MS = 10 * 60 * 1000;
const DEFAULT_JWKS_REFETCH_COOLDOWN_MS = 30 * 1000;
const FETCH_TIMEOUT_MS = 5_000;
const MAX_METADATA_BYTES = 256 * 1024;
const MAX_SUBJECT_LENGTH = 255;

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/** Issuer and key URLs must be HTTPS; plain HTTP is accepted on loopback only (local testing). */
export function assertSecureOidcUrl(raw: string, label: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new EdgeError(500, 'edge_oidc_misconfigured', { detail: `${label} is not a valid URL` });
  }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname));
  if (!secure || url.username || url.password) {
    throw new EdgeError(500, 'edge_oidc_misconfigured', { detail: `${label} must be an https URL` });
  }
  return url;
}

/**
 * A key URL the operator set by hand may be plain HTTP on any host: it names a private network
 * address they chose. Discovery-supplied URLs never get this allowance.
 */
function assertOperatorKeyUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new EdgeError(500, 'edge_oidc_misconfigured', { detail: 'JWKS URL is not a valid URL' });
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) {
    throw new EdgeError(500, 'edge_oidc_misconfigured', { detail: 'JWKS URL must be an http(s) URL without credentials' });
  }
  return url;
}

function stripTrailingSlash(value: string): string {
  return value.endsWith('/') ? value.slice(0, -1) : value;
}

export class OidcVerifier {
  readonly issuer: string;
  readonly audience: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly clockToleranceSeconds: number;
  private readonly jwksTtlMs: number;
  private readonly jwksRefetchCooldownMs: number;

  private jwksUri: string | null = null;
  private keys: readonly EdgeJwk[] = [];
  private keysFetchedAt = 0;
  private inflight: Promise<void> | null = null;

  constructor(options: OidcVerifierOptions) {
    assertSecureOidcUrl(options.issuer, 'issuer');
    if (!options.audience.trim()) {
      throw new EdgeError(500, 'edge_oidc_misconfigured', { detail: 'audience is required' });
    }
    this.issuer = options.issuer;
    this.audience = options.audience;
    if (options.jwksUrl) {
      this.jwksUri = assertOperatorKeyUrl(options.jwksUrl).toString();
    }
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.clockToleranceSeconds = options.clockToleranceSeconds ?? DEFAULT_CLOCK_TOLERANCE_SECONDS;
    this.jwksTtlMs = options.jwksTtlMs ?? DEFAULT_JWKS_TTL_MS;
    this.jwksRefetchCooldownMs = options.jwksRefetchCooldownMs ?? DEFAULT_JWKS_REFETCH_COOLDOWN_MS;
  }

  private async fetchJson(url: string): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`unexpected status ${res.status}`);
    }
    const text = await res.text();
    if (text.length > MAX_METADATA_BYTES) {
      throw new Error('response too large');
    }
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('response is not a JSON object');
    }
    return parsed as Record<string, unknown>;
  }

  private async loadKeys(): Promise<void> {
    if (!this.jwksUri) {
      const discoveryUrl = `${stripTrailingSlash(this.issuer)}/.well-known/openid-configuration`;
      const metadata = await this.fetchJson(discoveryUrl);
      // RFC 8414 §3.3: the advertised issuer must be exactly the configured one.
      if (metadata['issuer'] !== this.issuer) {
        throw new Error('discovery document issuer mismatch');
      }
      const jwksUri = metadata['jwks_uri'];
      if (typeof jwksUri !== 'string') {
        throw new Error('discovery document has no jwks_uri');
      }
      this.jwksUri = assertSecureOidcUrl(jwksUri, 'jwks_uri').toString();
    }
    const jwks = await this.fetchJson(this.jwksUri);
    const rawKeys = jwks['keys'];
    if (!Array.isArray(rawKeys)) {
      throw new Error('JWKS has no keys array');
    }
    this.keys = rawKeys.filter(
      (key): key is EdgeJwk => typeof key === 'object' && key !== null && !Array.isArray(key),
    );
    this.keysFetchedAt = this.now();
  }

  private async refreshKeys(): Promise<void> {
    if (!this.inflight) {
      this.inflight = this.loadKeys().finally(() => {
        this.inflight = null;
      });
    }
    try {
      await this.inflight;
    } catch {
      throw new EdgeError(503, 'edge_identity_provider_unavailable');
    }
  }

  private findKey(kid: string | undefined): EdgeJwk | null {
    const candidates = this.keys.filter((key) => key.use === undefined || key.use === 'sig');
    if (kid !== undefined) {
      return candidates.find((key) => key.kid === kid) ?? null;
    }
    // A token without `kid` is only unambiguous when the issuer publishes a single signing key.
    return candidates.length === 1 ? (candidates[0] ?? null) : null;
  }

  private async resolveKey(kid: string | undefined): Promise<EdgeJwk | null> {
    const age = this.now() - this.keysFetchedAt;
    if (this.keysFetchedAt === 0 || age > this.jwksTtlMs) {
      await this.refreshKeys();
      return this.findKey(kid);
    }
    const cached = this.findKey(kid);
    if (cached || age < this.jwksRefetchCooldownMs) {
      return cached;
    }
    await this.refreshKeys();
    return this.findKey(kid);
  }

  /** Verifies a compact ID token. Throws `EdgeError(401, 'edge_token_invalid')` on any failure. */
  async verify(token: string): Promise<VerifiedIdentity> {
    const invalid = (reason: string): EdgeError => new EdgeError(401, 'edge_token_invalid', { reason });

    const parsed = parseCompactJwt(token);
    if (!parsed) throw invalid('malformed');

    const alg = parsed.header['alg'];
    if (!isSupportedAlgorithm(alg)) throw invalid('unsupported_algorithm');
    const rawKid = parsed.header['kid'];
    if (rawKid !== undefined && typeof rawKid !== 'string') throw invalid('malformed');

    const jwk = await this.resolveKey(rawKid);
    if (!jwk) throw invalid('unknown_key');
    if (jwk.alg !== undefined && jwk.alg !== alg) throw invalid('algorithm_mismatch');
    const key = importVerificationKey(jwk, alg);
    if (!key) throw invalid('unusable_key');
    if (!verifyJwtSignature(parsed, alg, key)) throw invalid('bad_signature');

    const claims = parsed.payload;
    if (claims['iss'] !== this.issuer) throw invalid('issuer_mismatch');

    const aud = claims['aud'];
    const audiences = Array.isArray(aud) ? aud : [aud];
    if (!audiences.includes(this.audience)) throw invalid('audience_mismatch');
    // OIDC Core §3.1.3.7: with several audiences the authorized party must be this client.
    if (audiences.length > 1 && claims['azp'] !== this.audience) throw invalid('audience_mismatch');

    const nowSeconds = Math.floor(this.now() / 1000);
    const exp = claims['exp'];
    if (typeof exp !== 'number' || !Number.isFinite(exp)) throw invalid('missing_expiry');
    if (nowSeconds >= exp + this.clockToleranceSeconds) throw invalid('expired');
    const nbf = claims['nbf'];
    if (nbf !== undefined && (typeof nbf !== 'number' || nowSeconds + this.clockToleranceSeconds < nbf)) {
      throw invalid('not_yet_valid');
    }
    const iat = claims['iat'];
    if (iat !== undefined && (typeof iat !== 'number' || iat > nowSeconds + this.clockToleranceSeconds)) {
      throw invalid('issued_in_future');
    }

    const sub = claims['sub'];
    if (typeof sub !== 'string' || sub.length === 0 || sub.length > MAX_SUBJECT_LENGTH) {
      throw invalid('missing_subject');
    }

    const rawEmail = claims['email'];
    const email = typeof rawEmail === 'string' && rawEmail.includes('@') ? rawEmail.trim().toLowerCase() : null;

    return {
      issuer: this.issuer,
      subject: sub,
      email,
      // Only the boolean `true` counts. A string or a missing claim is treated as unverified.
      emailVerified: email !== null && claims['email_verified'] === true,
      expiresAt: exp,
    };
  }
}
