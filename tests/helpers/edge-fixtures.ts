import crypto from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import http from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { EdgeJwk } from '@glassreef/relay/index.js';

export const AUDIENCE = 'glassreef-web-client';

export function b64url(input: Buffer | string): string {
  return (typeof input === 'string' ? Buffer.from(input, 'utf8') : input).toString('base64url');
}

export function listen(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

export function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

export interface HttpResult {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
  readonly json: Record<string, unknown>;
}

export function request(options: {
  port: number;
  method?: string;
  path: string;
  token?: string;
  headers?: Record<string, string>;
  body?: unknown;
}): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: options.port,
        method: options.method ?? 'GET',
        path: options.path,
        headers: {
          ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
          ...(payload ? { 'content-type': 'application/json' } : {}),
          ...options.headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          try {
            json = JSON.parse(body) as Record<string, unknown>;
          } catch {
            // non-JSON body
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body, json });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

/** A local identity provider: OIDC discovery, a JWKS, and a way to mint arbitrary tokens. */
export class MockIdentityProvider {
  readonly rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  readonly ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  readonly rsaKid = 'rsa-key-1';
  readonly ecKid = 'ec-key-1';
  issuer = '';
  jwksFetches = 0;
  private server: http.Server | null = null;

  async start(): Promise<void> {
    this.server = http.createServer((req, res) => {
      const send = (body: unknown): void => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.url === '/.well-known/openid-configuration') {
        send({
          issuer: this.issuer,
          jwks_uri: `${this.issuer}/jwks`,
          authorization_endpoint: `${this.issuer}/authorize`,
          token_endpoint: `${this.issuer}/token`,
        });
      } else if (req.url === '/token' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const result = this.handleToken(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
          res.writeHead(result.status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(result.body));
        });
      } else if (req.url === '/jwks') {
        this.jwksFetches += 1;
        send({ keys: this.jwks() });
      } else {
        res.writeHead(404).end();
      }
    });
    const port = await listen(this.server);
    this.issuer = `http://127.0.0.1:${port}`;
  }

  async stop(): Promise<void> {
    if (this.server) await closeServer(this.server);
  }

  // ── Authorization-code + PKCE flow, as a hosted provider would run it ──────────────────────

  tokenRequests: URLSearchParams[] = [];
  /** When set, refresh requests are refused, as after a revoked session. */
  refuseRefresh = false;
  private readonly codes = new Map<
    string,
    { sub: string; nonce: string; challenge: string; redirectUri: string; clientId: string }
  >();
  private readonly refreshTokens = new Map<string, string>();

  /**
   * Plays the user approving sign-in at the provider: takes the authorize URL the client built
   * and returns the URL the provider would redirect the browser back to.
   */
  approve(authorizeUrl: string, sub: string): string {
    const url = new URL(authorizeUrl);
    const q = url.searchParams;
    if (`${url.origin}${url.pathname}` !== `${this.issuer}/authorize`) throw new Error('wrong authorize endpoint');
    if (q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256') {
      throw new Error('authorize request is not code + S256');
    }
    const code = crypto.randomBytes(16).toString('hex');
    this.codes.set(code, {
      sub,
      nonce: q.get('nonce') ?? '',
      challenge: q.get('code_challenge') ?? '',
      redirectUri: q.get('redirect_uri') ?? '',
      clientId: q.get('client_id') ?? '',
    });
    const back = new URL(q.get('redirect_uri') ?? '');
    back.searchParams.set('code', code);
    back.searchParams.set('state', q.get('state') ?? '');
    return back.toString();
  }

  private handleToken(form: URLSearchParams): { status: number; body: Record<string, unknown> } {
    this.tokenRequests.push(form);
    const issue = (sub: string, nonce?: string): { status: number; body: Record<string, unknown> } => {
      const refresh = crypto.randomBytes(16).toString('hex');
      this.refreshTokens.set(refresh, sub);
      return {
        status: 200,
        body: {
          token_type: 'Bearer',
          access_token: 'opaque-access-token',
          id_token: this.token(sub, nonce ? { nonce } : {}),
          refresh_token: refresh,
        },
      };
    };
    if (form.get('grant_type') === 'authorization_code') {
      const code = form.get('code') ?? '';
      const grant = this.codes.get(code);
      this.codes.delete(code);
      const challenge = crypto.createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      if (
        !grant ||
        grant.challenge !== challenge ||
        grant.redirectUri !== form.get('redirect_uri') ||
        grant.clientId !== form.get('client_id')
      ) {
        return { status: 400, body: { error: 'invalid_grant' } };
      }
      return issue(grant.sub, grant.nonce);
    }
    if (form.get('grant_type') === 'refresh_token') {
      const presented = form.get('refresh_token') ?? '';
      const sub = this.refreshTokens.get(presented);
      if (!sub || this.refuseRefresh) return { status: 400, body: { error: 'invalid_grant' } };
      this.refreshTokens.delete(presented);
      return issue(sub);
    }
    return { status: 400, body: { error: 'unsupported_grant_type' } };
  }

  jwks(): EdgeJwk[] {
    return [
      { ...(this.rsa.publicKey.export({ format: 'jwk' }) as EdgeJwk), kid: this.rsaKid, use: 'sig', alg: 'RS256' },
      { ...(this.ec.publicKey.export({ format: 'jwk' }) as EdgeJwk), kid: this.ecKid, use: 'sig', alg: 'ES256' },
    ];
  }

  claims(sub: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    const now = Math.floor(Date.now() / 1000);
    return {
      iss: this.issuer,
      aud: AUDIENCE,
      sub,
      email: `${sub}@example.com`,
      email_verified: true,
      iat: now,
      exp: now + 300,
      ...overrides,
    };
  }

  sign(
    payload: Record<string, unknown>,
    options: { alg?: string; kid?: string; key?: KeyObject } = {},
  ): string {
    const alg = options.alg ?? 'RS256';
    const header = { alg, typ: 'JWT', kid: options.kid ?? (alg === 'ES256' ? this.ecKid : this.rsaKid) };
    const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
    const data = Buffer.from(signingInput, 'ascii');
    let signature: Buffer;
    if (alg === 'ES256') {
      signature = crypto.sign('sha256', data, { key: options.key ?? this.ec.privateKey, dsaEncoding: 'ieee-p1363' });
    } else {
      signature = crypto.sign('RSA-SHA256', data, options.key ?? this.rsa.privateKey);
    }
    return `${signingInput}.${b64url(signature)}`;
  }

  token(sub: string, overrides: Record<string, unknown> = {}): string {
    return this.sign(this.claims(sub, overrides));
  }
}
