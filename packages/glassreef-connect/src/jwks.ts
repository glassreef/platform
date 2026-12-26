/**
 * RS256 JWKS authority & Profile JWT minter for `glassreef-connect`.
 *
 * `agentgateway.dev` validates incoming Hermes Profile JWTs against
 * `GET /.well-known/jwks.json` served by `glassreef-connect`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ProfileJwtClaims {
  readonly sub: string; // e.g. "profile:order-scout"
  readonly tid: string; // e.g. "tenant_default"
  readonly bp?: string; // blueprint id
}

export interface JwksAuthority {
  readonly issuer: string;
  readonly kid: string;
  getJwks(): { readonly keys: readonly Record<string, unknown>[] };
  mintProfileJwt(claims: ProfileJwtClaims, ttlSeconds?: number): string;
  mintSignedJwt(claims: Readonly<Record<string, unknown>>, ttlSeconds?: number): string;
  verifySignature(signingInput: string, signatureBase64Url: string): boolean;
}

export function createJwksAuthority(options: {
  readonly issuer?: string;
  readonly keyDir?: string;
}): JwksAuthority {
  const issuer = options.issuer ?? 'https://glassreef-control-plane.local';
  const kid = 'glassreef-connect-rs256-1';

  let privateKey: crypto.KeyObject;
  let publicKey: crypto.KeyObject;

  const privPath = options.keyDir ? path.join(options.keyDir, 'jwks-private.pem') : null;
  if (privPath && fs.existsSync(privPath)) {
    privateKey = crypto.createPrivateKey(fs.readFileSync(privPath, 'utf8'));
    publicKey = crypto.createPublicKey(privateKey);
  } else {
    const generated = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    privateKey = generated.privateKey;
    publicKey = generated.publicKey;
    if (privPath) {
      fs.mkdirSync(path.dirname(privPath), { recursive: true });
      fs.writeFileSync(privPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), {
        mode: 0o600,
      });
    }
  }

  const pubJwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
  pubJwk['kid'] = kid;
  pubJwk['use'] = 'sig';
  pubJwk['alg'] = 'RS256';

  return {
    issuer,
    kid,
    getJwks() {
      return { keys: [pubJwk] };
    },
    mintProfileJwt(claims: ProfileJwtClaims, ttlSeconds = 3600): string {
      return this.mintSignedJwt(claims as unknown as Record<string, unknown>, ttlSeconds);
    },
    mintSignedJwt(claims: Readonly<Record<string, unknown>>, ttlSeconds = 3600): string {
      const now = Math.floor(Date.now() / 1000);
      const header = Buffer.from(
        JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }),
        'utf8',
      ).toString('base64url');
      const payload = Buffer.from(
        JSON.stringify({
          iss: issuer,
          iat: now,
          exp: now + ttlSeconds,
          ...claims,
        }),
        'utf8',
      ).toString('base64url');
      const signature = crypto
        .sign('RSA-SHA256', Buffer.from(`${header}.${payload}`, 'utf8'), privateKey)
        .toString('base64url');
      return `${header}.${payload}.${signature}`;
    },
    verifySignature(signingInput: string, signatureBase64Url: string): boolean {
      try {
        return crypto.verify(
          'RSA-SHA256',
          Buffer.from(signingInput, 'utf8'),
          publicKey,
          Buffer.from(signatureBase64Url, 'base64url'),
        );
      } catch {
        return false;
      }
    },
  };
}
