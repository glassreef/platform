/**
 * Minimal JWS helpers for the GlassReef edge (RS256 / ES256 only), built on `node:crypto`.
 *
 * The edge deliberately supports two asymmetric algorithms and nothing else: `none` and the
 * HMAC family are never accepted, so a token cannot downgrade its own verification.
 */

import crypto from 'node:crypto';
import type { JsonWebKey as NodeJsonWebKey, KeyObject } from 'node:crypto';

export type EdgeJwtAlgorithm = 'RS256' | 'ES256';

export interface EdgeJwk extends NodeJsonWebKey {
  readonly kid?: string;
  readonly use?: string;
  readonly alg?: string;
}

export interface ParsedJwt {
  readonly header: Readonly<Record<string, unknown>>;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly signingInput: string;
  readonly signature: Buffer;
}

/** Upper bound on an accepted compact JWT. Real ID tokens are a few kilobytes. */
export const MAX_JWT_LENGTH = 16 * 1024;

const BASE64URL_SEGMENT = /^[A-Za-z0-9_-]+$/;

export function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64url');
}

function decodeJsonSegment(segment: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Splits and decodes a compact JWS. Returns `null` for anything malformed. */
export function parseCompactJwt(token: string): ParsedJwt | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_JWT_LENGTH) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const [headerSeg, payloadSeg, signatureSeg] = parts as [string, string, string];
  if (
    !BASE64URL_SEGMENT.test(headerSeg) ||
    !BASE64URL_SEGMENT.test(payloadSeg) ||
    !BASE64URL_SEGMENT.test(signatureSeg)
  ) {
    return null;
  }
  const header = decodeJsonSegment(headerSeg);
  const payload = decodeJsonSegment(payloadSeg);
  if (!header || !payload) {
    return null;
  }
  return {
    header,
    payload,
    signingInput: `${headerSeg}.${payloadSeg}`,
    signature: Buffer.from(signatureSeg, 'base64url'),
  };
}

export function isSupportedAlgorithm(value: unknown): value is EdgeJwtAlgorithm {
  return value === 'RS256' || value === 'ES256';
}

/**
 * Imports a public JWK for the given algorithm. Returns `null` when the key type does not match
 * the algorithm (an RSA key can never verify an `ES256` token and vice versa) or the key is weak.
 */
export function importVerificationKey(jwk: EdgeJwk, alg: EdgeJwtAlgorithm): KeyObject | null {
  try {
    if (alg === 'RS256') {
      if (jwk.kty !== 'RSA') return null;
      const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
      const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;
      return bits >= 2048 ? key : null;
    }
    if (jwk.kty !== 'EC' || jwk.crv !== 'P-256') return null;
    return crypto.createPublicKey({ key: jwk, format: 'jwk' });
  } catch {
    return null;
  }
}

export function verifyJwtSignature(parsed: ParsedJwt, alg: EdgeJwtAlgorithm, key: KeyObject): boolean {
  try {
    const data = Buffer.from(parsed.signingInput, 'ascii');
    if (alg === 'RS256') {
      return crypto.verify('RSA-SHA256', data, key, parsed.signature);
    }
    // JWS carries ECDSA signatures as raw r||s, not DER.
    return crypto.verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, parsed.signature);
  } catch {
    return false;
  }
}

export function signRs256Jwt(
  header: Readonly<Record<string, unknown>>,
  payload: Readonly<Record<string, unknown>>,
  privateKey: KeyObject,
): string {
  const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(payload))}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'ascii'), privateKey);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

/** RFC 7638 thumbprint of an RSA public JWK, used as a stable `kid`. */
export function rsaJwkThumbprint(jwk: EdgeJwk): string {
  const canonical = JSON.stringify({ e: jwk.e, kty: 'RSA', n: jwk.n });
  return crypto.createHash('sha256').update(canonical).digest('base64url');
}
