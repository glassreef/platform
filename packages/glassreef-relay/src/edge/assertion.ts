/**
 * Edge Assertions: short-lived RS256 JWTs the edge signs for `glassreef-connect`, naming the tenant,
 * the signed-in user and that user's role. They replace the static `GLASSREEF_CONNECT_API_TOKEN`.
 *
 * The signing key lives in `GLASSREEF_EDGE_SIGNING_KEY_DIR` so it survives restarts; the matching public
 * key is published at `/edge/v1/jwks.json`.
 */

import crypto from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EdgeConfigError } from './errors.js';
import { rsaJwkThumbprint, signRs256Jwt, type EdgeJwk } from './jwt.js';
import type { EdgeRole } from './directory.js';

export const EDGE_ASSERTION_ISSUER = 'glassreef-edge';
export const EDGE_ASSERTION_AUDIENCE = 'glassreef-connect';
export const EDGE_ASSERTION_TTL_SECONDS = 60;

const KEY_FILE_NAME = 'edge-signing-key.pem';

export interface EdgeAssertionInput {
  readonly tenantId: string;
  readonly userId: string;
  readonly role: EdgeRole;
}

export interface EdgeAssertionSigner {
  readonly kid: string;
  mint(input: EdgeAssertionInput): string;
  getJwks(): { readonly keys: readonly EdgeJwk[] };
}

function loadOrCreatePrivateKey(keyDir: string): KeyObject {
  const keyPath = path.join(keyDir, KEY_FILE_NAME);
  try {
    fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new EdgeConfigError(`GLASSREEF_EDGE_SIGNING_KEY_DIR is not usable: ${detail}`);
  }

  if (!fs.existsSync(keyPath)) {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    try {
      // `wx` fails if another process created the key first; that process's key is then loaded.
      fs.writeFileSync(keyPath, pem, { mode: 0o600, flag: 'wx' });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
        const detail = err instanceof Error ? err.message : String(err);
        throw new EdgeConfigError(`Could not write the edge signing key: ${detail}`);
      }
    }
  }

  try {
    const key = crypto.createPrivateKey(fs.readFileSync(keyPath));
    if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
      throw new Error('expected an RSA key of at least 2048 bits');
    }
    return key;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new EdgeConfigError(`The edge signing key at ${keyPath} is not usable: ${detail}`);
  }
}

export function createEdgeAssertionSigner(options: {
  readonly keyDir: string;
  readonly now?: () => number;
}): EdgeAssertionSigner {
  const now = options.now ?? Date.now;
  const privateKey = loadOrCreatePrivateKey(options.keyDir);
  const exported = crypto.createPublicKey(privateKey).export({ format: 'jwk' }) as EdgeJwk;
  const kid = rsaJwkThumbprint(exported);
  const publicJwk: EdgeJwk = { kty: 'RSA', n: exported.n, e: exported.e, kid, use: 'sig', alg: 'RS256' };

  return {
    kid,
    mint(input: EdgeAssertionInput): string {
      const iat = Math.floor(now() / 1000);
      return signRs256Jwt(
        { alg: 'RS256', typ: 'JWT', kid },
        {
          iss: EDGE_ASSERTION_ISSUER,
          aud: EDGE_ASSERTION_AUDIENCE,
          tid: input.tenantId,
          sub: input.userId,
          role: input.role,
          jti: crypto.randomUUID(),
          iat,
          exp: iat + EDGE_ASSERTION_TTL_SECONDS,
        },
        privateKey,
      );
    },
    getJwks() {
      return { keys: [publicJwk] };
    },
  };
}
