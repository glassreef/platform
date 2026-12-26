// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import {
  EdgeConfigError,
  EdgeDirectory,
  EdgeError,
  OidcVerifier,
  SocketTicketStore,
  createEdgeRuntime,
  createRelayServer,
  importVerificationKey,
  loadEdgeConfigFromEnv,
  parseCompactJwt,
  verifyJwtSignature,
  type EdgeJwk,
  type EdgeRuntime,
  type RelayServerInstance,
} from '@glassreef/relay/index.js';
import {
  AUDIENCE,
  MockIdentityProvider,
  b64url,
  closeServer,
  listen,
  request,
} from './helpers/edge-fixtures';

async function expectTokenRejected(verifier: OidcVerifier, token: string, reason: string): Promise<void> {
  const err = await verifier.verify(token).then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(EdgeError);
  expect((err as EdgeError).status).toBe(401);
  expect((err as EdgeError).extra['reason']).toBe(reason);
}

describe('edge configuration', () => {
  it('is off when the issuer is unset', () => {
    expect(loadEdgeConfigFromEnv({})).toBeNull();
  });

  it('refuses a partly configured edge', () => {
    expect(() => loadEdgeConfigFromEnv({ GLASSREEF_EDGE_OIDC_ISSUER: 'https://id.example' })).toThrow(EdgeConfigError);
    expect(() => loadEdgeConfigFromEnv({ GLASSREEF_EDGE_DIRECTORY_URL: '/tmp/x.db' })).toThrow(EdgeConfigError);
  });

  it('refuses a Postgres directory until it is supported', () => {
    expect(() =>
      loadEdgeConfigFromEnv({
        GLASSREEF_EDGE_OIDC_ISSUER: 'https://id.example',
        GLASSREEF_EDGE_OIDC_AUDIENCE: 'a',
        GLASSREEF_EDGE_SIGNING_KEY_DIR: '/tmp/k',
        GLASSREEF_EDGE_DIRECTORY_URL: 'postgres://db/edge',
      }),
    ).toThrow(/Postgres/);
  });

  it('accepts a complete configuration', () => {
    expect(
      loadEdgeConfigFromEnv({
        GLASSREEF_EDGE_OIDC_ISSUER: 'https://id.example',
        GLASSREEF_EDGE_OIDC_AUDIENCE: 'a',
        GLASSREEF_EDGE_SIGNING_KEY_DIR: '/tmp/k',
        GLASSREEF_EDGE_DIRECTORY_URL: 'sqlite:///var/lib/glassreef/edge.db',
      }),
    ).toEqual({
      issuer: 'https://id.example',
      audience: 'a',
      signingKeyDir: '/tmp/k',
      directoryLocation: '/var/lib/glassreef/edge.db',
    });
  });

  it('requires an https issuer off loopback', () => {
    expect(() => new OidcVerifier({ issuer: 'http://id.example', audience: 'a' })).toThrow(EdgeError);
  });
});

describe('OIDC token verification', () => {
  const idp = new MockIdentityProvider();
  let verifier: OidcVerifier;

  beforeAll(async () => {
    await idp.start();
    verifier = new OidcVerifier({ issuer: idp.issuer, audience: AUDIENCE });
  });
  afterAll(async () => {
    await idp.stop();
  });

  it('accepts RS256 and ES256 tokens from the issuer', async () => {
    const rs = await verifier.verify(idp.token('alice'));
    expect(rs).toMatchObject({ subject: 'alice', email: 'alice@example.com', emailVerified: true });
    const es = await verifier.verify(idp.sign(idp.claims('bob'), { alg: 'ES256' }));
    expect(es.subject).toBe('bob');
  });

  it('treats a non-boolean email_verified as unverified', async () => {
    const identity = await verifier.verify(idp.token('carol', { email_verified: 'true' }));
    expect(identity.emailVerified).toBe(false);
  });

  it('rejects wrong issuer, audience, expiry and future tokens', async () => {
    await expectTokenRejected(verifier, idp.token('a', { iss: 'https://evil.example' }), 'issuer_mismatch');
    await expectTokenRejected(verifier, idp.token('a', { aud: 'another-app' }), 'audience_mismatch');
    await expectTokenRejected(
      verifier,
      idp.token('a', { aud: [AUDIENCE, 'another-app'], azp: 'another-app' }),
      'audience_mismatch',
    );
    const past = Math.floor(Date.now() / 1000) - 3600;
    await expectTokenRejected(verifier, idp.token('a', { exp: past }), 'expired');
    await expectTokenRejected(verifier, idp.token('a', { exp: undefined }), 'missing_expiry');
    const future = Math.floor(Date.now() / 1000) + 3600;
    await expectTokenRejected(verifier, idp.token('a', { nbf: future }), 'not_yet_valid');
    await expectTokenRejected(verifier, idp.token('a', { sub: '' }), 'missing_subject');
  });

  it('rejects unsigned tokens and HMAC tokens keyed with the public key', async () => {
    const claims = b64url(JSON.stringify(idp.claims('mallory')));
    const none = `${b64url(JSON.stringify({ alg: 'none', kid: idp.rsaKid }))}.${claims}.`;
    await expectTokenRejected(verifier, none, 'malformed');
    const noneWithSig = `${b64url(JSON.stringify({ alg: 'none', kid: idp.rsaKid }))}.${claims}.AAAA`;
    await expectTokenRejected(verifier, noneWithSig, 'unsupported_algorithm');

    // Classic algorithm confusion: sign with HS256 using the published RSA public key as the secret.
    const header = b64url(JSON.stringify({ alg: 'HS256', kid: idp.rsaKid }));
    const pem = idp.rsa.publicKey.export({ type: 'spki', format: 'pem' });
    const mac = crypto.createHmac('sha256', pem).update(`${header}.${claims}`).digest();
    await expectTokenRejected(verifier, `${header}.${claims}.${b64url(mac)}`, 'unsupported_algorithm');
  });

  it('rejects a token signed by a different key, and a key of the wrong type for the algorithm', async () => {
    const stranger = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    await expectTokenRejected(verifier, idp.sign(idp.claims('a'), { key: stranger.privateKey }), 'bad_signature');
    // ES256 header pointing at the RSA key id.
    await expectTokenRejected(
      verifier,
      idp.sign(idp.claims('a'), { alg: 'ES256', kid: idp.rsaKid }),
      'algorithm_mismatch',
    );
    const tampered = idp.token('a').split('.');
    tampered[1] = b64url(JSON.stringify(idp.claims('admin')));
    await expectTokenRejected(verifier, tampered.join('.'), 'bad_signature');
  });

  it('does not refetch keys for every unknown key id', async () => {
    await verifier.verify(idp.token('alice'));
    const before = idp.jwksFetches;
    for (let i = 0; i < 5; i += 1) {
      await expectTokenRejected(verifier, idp.sign(idp.claims('a'), { kid: `unknown-${i}` }), 'unknown_key');
    }
    expect(idp.jwksFetches).toBe(before);
  });

  it('reports the identity provider as unavailable when keys cannot be fetched', async () => {
    const dead = new OidcVerifier({ issuer: 'http://127.0.0.1:9', audience: AUDIENCE });
    const err = await dead.verify(idp.token('alice')).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EdgeError);
    expect((err as EdgeError).status).toBe(503);
  });
});

describe('edge directory', () => {
  function seeded(now?: () => number) {
    const directory = new EdgeDirectory(':memory:', now ? { now } : undefined);
    const workspace = directory.createWorkspace({
      id: 'ws_one',
      name: 'One',
      hermesBaseUrl: 'http://127.0.0.1:9120',
      hermesServiceTokenRef: 'env:WS_ONE_TOKEN',
    });
    return { directory, workspace };
  }

  it('keeps one user per issuer and subject and refreshes the email', () => {
    const { directory } = seeded();
    const first = directory.upsertUser('https://id', 'sub-1', 'a@example.com');
    const second = directory.upsertUser('https://id', 'sub-1', 'b@example.com');
    const other = directory.upsertUser('https://other', 'sub-1', 'a@example.com');
    expect(second.id).toBe(first.id);
    expect(second.email).toBe('b@example.com');
    expect(other.id).not.toBe(first.id);
  });

  it('rejects reserved workspace ids and malformed token references', () => {
    const { directory } = seeded();
    const base = { name: 'X', hermesBaseUrl: 'http://h', hermesServiceTokenRef: 'env:T' };
    expect(() => directory.createWorkspace({ ...base, id: 'targets' })).toThrow(EdgeError);
    expect(() => directory.createWorkspace({ ...base, id: 'a/b' })).toThrow(EdgeError);
    expect(() => directory.createWorkspace({ ...base, hermesServiceTokenRef: 'plain-secret' })).toThrow(EdgeError);
    expect(() => directory.createWorkspace({ ...base, id: 'ws_one' })).toThrow(/workspace_exists/);
  });

  it('accepts an invitation once, only for the invited verified email', () => {
    const { directory, workspace } = seeded();
    const alice = directory.upsertUser('https://id', 'alice', 'alice@example.com');
    const mallory = directory.upsertUser('https://id', 'mallory', 'mallory@example.com');
    const invite = directory.createInvitation(workspace.id, ' Alice@Example.com ', 'owner');
    expect(invite.email).toBe('alice@example.com');

    expect(() => directory.acceptInvitation(invite.token, mallory, 'mallory@example.com')).toThrow(/invitation_invalid/);
    expect(() => directory.acceptInvitation(invite.token, alice, null)).toThrow(/invitation_invalid/);
    expect(() => directory.acceptInvitation('wrong-token', alice, 'alice@example.com')).toThrow(/invitation_invalid/);

    const membership = directory.acceptInvitation(invite.token, alice, 'alice@example.com');
    expect(membership.role).toBe('owner');
    expect(() => directory.acceptInvitation(invite.token, alice, 'alice@example.com')).toThrow(/invitation_invalid/);
    expect(directory.listMemberships(mallory.id)).toEqual([]);
  });

  it('refuses an expired invitation', () => {
    let clock = Date.parse('2026-01-01T00:00:00Z');
    const { directory, workspace } = seeded(() => clock);
    const alice = directory.upsertUser('https://id', 'alice', 'alice@example.com');
    const invite = directory.createInvitation(workspace.id, 'alice@example.com', 'member', 1000);
    clock += 1001;
    expect(() => directory.acceptInvitation(invite.token, alice, 'alice@example.com')).toThrow(/invitation_invalid/);
  });

  it('never removes or demotes the last owner', () => {
    const { directory, workspace } = seeded();
    const alice = directory.upsertUser('https://id', 'alice', 'alice@example.com');
    const bob = directory.upsertUser('https://id', 'bob', 'bob@example.com');
    directory.acceptInvitation(
      directory.createInvitation(workspace.id, 'alice@example.com', 'owner').token,
      alice,
      'alice@example.com',
    );
    directory.acceptInvitation(
      directory.createInvitation(workspace.id, 'bob@example.com', 'member').token,
      bob,
      'bob@example.com',
    );

    expect(() => directory.removeMember(workspace.id, alice.id)).toThrow(/last_owner/);
    expect(() => directory.setMemberRole(workspace.id, alice.id, 'member')).toThrow(/last_owner/);

    directory.setMemberRole(workspace.id, bob.id, 'owner');
    directory.setMemberRole(workspace.id, alice.id, 'member');
    expect(directory.listMembers(workspace.id).map((m) => [m.user.id, m.role])).toEqual([
      [alice.id, 'member'],
      [bob.id, 'owner'],
    ]);
    directory.removeMember(workspace.id, alice.id);
    expect(directory.getMembership(alice.id, workspace.id)).toBeNull();
  });
});

describe('socket tickets', () => {
  it('are single-use and expire', () => {
    let clock = 1_000_000;
    const store = new SocketTicketStore({ now: () => clock });
    const grant = { userId: 'u', workspaceId: 'w', role: 'member' as const };
    const first = store.issue(grant);
    expect(store.consume(first.ticket)).toEqual(grant);
    expect(store.consume(first.ticket)).toBeNull();
    const second = store.issue(grant);
    clock += 30_001;
    expect(store.consume(second.ticket)).toBeNull();
    expect(store.consume('')).toBeNull();
  });
});

describe('relay with the authenticating edge on', () => {
  const idp = new MockIdentityProvider();
  const SERVICE_TOKEN = 'hermes-service-token-for-ws-acme';
  let keyDir: string;
  let runtime: EdgeRuntime;
  let relay: RelayServerInstance;
  let relayPort: number;
  let hermes: http.Server;
  let hermesWss: WebSocketServer;
  let connect: http.Server;
  let hermesRequests: Array<{ url: string; headers: IncomingHttpHeaders }> = [];
  let hermesHandshakes: Array<{ url: string; headers: IncomingHttpHeaders }> = [];
  let connectRequests: Array<{ method: string; url: string; headers: IncomingHttpHeaders }> = [];

  const ownerToken = (): string => idp.token('owner');
  const memberToken = (): string => idp.token('member');
  const strangerToken = (): string => idp.token('stranger');

  beforeAll(async () => {
    await idp.start();

    hermes = http.createServer((req, res) => {
      hermesRequests.push({ url: req.url ?? '', headers: req.headers });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    hermesWss = new WebSocketServer({
      noServer: true,
      handleProtocols: (protocols) => (protocols.has('hermes-gateway-v1') ? 'hermes-gateway-v1' : false),
    });
    hermes.on('upgrade', (req, socket, head) => {
      hermesHandshakes.push({ url: req.url ?? '', headers: req.headers });
      hermesWss.handleUpgrade(req, socket, head, (ws) => {
        ws.send('hello');
      });
    });
    const hermesPort = await listen(hermes);

    connect = http.createServer((req, res) => {
      connectRequests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ connectors: [] }));
    });
    const connectPort = await listen(connect);

    keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glassreef-edge-keys-'));
    runtime = createEdgeRuntime(
      { issuer: idp.issuer, audience: AUDIENCE, signingKeyDir: keyDir, directoryLocation: ':memory:' },
      { env: { ACME_HERMES_TOKEN: SERVICE_TOKEN } },
    );
    runtime.directory.createWorkspace({
      id: 'ws_acme',
      name: 'Acme',
      hermesBaseUrl: `http://127.0.0.1:${hermesPort}`,
      hermesServiceTokenRef: 'env:ACME_HERMES_TOKEN',
      connectBaseUrl: `http://127.0.0.1:${connectPort}`,
    });
    runtime.directory.createWorkspace({
      id: 'ws_other',
      name: 'Other',
      hermesBaseUrl: `http://127.0.0.1:${hermesPort}`,
      hermesServiceTokenRef: 'env:MISSING_TOKEN',
    });
    const seed = (sub: string, workspaceId: string, role: 'owner' | 'member'): void => {
      const user = runtime.directory.upsertUser(idp.issuer, sub, `${sub}@example.com`);
      const invite = runtime.directory.createInvitation(workspaceId, `${sub}@example.com`, role);
      runtime.directory.acceptInvitation(invite.token, user, `${sub}@example.com`);
    };
    seed('owner', 'ws_acme', 'owner');
    seed('member', 'ws_acme', 'member');
    seed('other-owner', 'ws_other', 'owner');

    relay = createRelayServer({ distDir: keyDir, edge: runtime });
    relayPort = await listen(relay.server);
  });

  afterAll(async () => {
    await relay.close();
    hermesWss.close();
    await closeServer(hermes);
    await closeServer(connect);
    await idp.stop();
    fs.rmSync(keyDir, { recursive: true, force: true });
  });

  it('writes the signing key with owner-only permissions', () => {
    const mode = fs.statSync(path.join(keyDir, 'edge-signing-key.pem')).mode & 0o777;
    expect(mode).toBe(0o600);
  });

  it('serves status and JWKS anonymously and nothing else', async () => {
    const status = await request({ port: relayPort, path: '/edge/v1/status' });
    expect(status.status).toBe(200);
    expect(status.json).toMatchObject({ edge: true, issuer: idp.issuer, audience: AUDIENCE });
    const jwks = await request({ port: relayPort, path: '/edge/v1/jwks.json' });
    expect(jwks.status).toBe(200);
    expect(JSON.stringify(jwks.json)).not.toContain('"d"');

    const before = hermesRequests.length;
    for (const [method, target] of [
      ['GET', '/api/relay/ws_acme/api/status'],
      ['GET', '/api/relay/targets'],
      ['POST', '/api/relay/targets'],
      ['GET', '/api/connectors'],
      ['GET', '/edge/v1/me'],
      ['GET', '/API/relay/ws_acme/api/status'],
      ['GET', '/api/anything-else'],
    ] as const) {
      const res = await request({ port: relayPort, method, path: target });
      expect([method, target, res.status]).toEqual([method, target, 401]);
      expect(res.headers['www-authenticate']).toBe('Bearer');
    }
    expect(hermesRequests.length).toBe(before);
  });

  it('rejects a forged token without revealing why', async () => {
    const stranger = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const forged = idp.sign(idp.claims('owner'), { key: stranger.privateKey });
    const res = await request({ port: relayPort, path: '/api/relay/ws_acme/api/status', token: forged });
    expect(res.status).toBe(401);
    expect(res.json).toEqual({ error: 'edge_token_invalid' });
  });

  it('lists only the caller’s own workspaces', async () => {
    const me = await request({ port: relayPort, path: '/edge/v1/me', token: memberToken() });
    expect(me.status).toBe(200);
    expect(me.json['workspaces']).toEqual([{ id: 'ws_acme', name: 'Acme', role: 'member' }]);
    const nobody = await request({ port: relayPort, path: '/edge/v1/me', token: strangerToken() });
    expect(nobody.json['workspaces']).toEqual([]);
  });

  it('swaps the client token for the workspace service token toward Hermes', async () => {
    hermesRequests = [];
    const res = await request({
      port: relayPort,
      path: '/api/relay/ws_acme/api/status?x=1',
      token: memberToken(),
      headers: { 'x-hermes-session-token': 'client-supplied', cookie: 'a=b' },
    });
    expect(res.status).toBe(200);
    expect(hermesRequests).toHaveLength(1);
    const seen = hermesRequests[0]!;
    expect(seen.url).toBe('/api/status?x=1');
    expect(seen.headers['x-hermes-session-token']).toBe(SERVICE_TOKEN);
    expect(seen.headers.authorization).toBeUndefined();
    expect(seen.headers.cookie).toBeUndefined();
  });

  it('hides workspaces the caller does not belong to', async () => {
    hermesRequests = [];
    for (const target of ['/api/relay/ws_other/api/status', '/api/relay/ws_missing/api/status']) {
      const res = await request({ port: relayPort, path: target, token: memberToken() });
      expect(res.status).toBe(404);
      expect(res.json).toEqual({ error: 'workspace_not_found' });
    }
    const none = await request({ port: relayPort, path: '/api/relay/ws_acme/api/status', token: strangerToken() });
    expect(none.status).toBe(404);
    expect(hermesRequests).toHaveLength(0);
  });

  it('fails closed when a workspace has no service token', async () => {
    const res = await request({
      port: relayPort,
      path: '/api/relay/ws_other/api/status',
      token: idp.token('other-owner'),
    });
    expect(res.status).toBe(502);
    expect(res.json).toEqual({ error: 'edge_workspace_unavailable' });
  });

  it('refuses client-driven target registration, even for an owner', async () => {
    const res = await request({
      port: relayPort,
      method: 'POST',
      path: '/api/relay/targets',
      token: ownerToken(),
      body: { serverId: 'ws_acme', baseUrl: 'http://attacker.example' },
    });
    expect(res.status).toBe(403);
    expect(res.json).toEqual({ error: 'glassreef_edge_managed_targets' });
    expect(relay.registry.get('ws_acme')?.baseUrl).not.toContain('attacker');
  });

  it('sends glassreef-connect a verifiable assertion naming tenant, user and role', async () => {
    connectRequests = [];
    const res = await request({
      port: relayPort,
      path: '/api/connectors',
      token: memberToken(),
      headers: { 'x-glassreef-tenant-id': 'ws_other' },
    });
    expect(res.status).toBe(200);
    expect(connectRequests).toHaveLength(1);
    const seen = connectRequests[0]!;
    expect(seen.headers['x-glassreef-tenant-id']).toBeUndefined();
    expect(seen.headers['x-glassreef-workspace']).toBeUndefined();

    const assertion = /^Bearer (.+)$/.exec(String(seen.headers.authorization))?.[1] ?? '';
    const parsed = parseCompactJwt(assertion);
    expect(parsed).not.toBeNull();
    const jwks = await request({ port: relayPort, path: '/edge/v1/jwks.json' });
    const jwk = (jwks.json['keys'] as EdgeJwk[])[0]!;
    expect(parsed!.header['kid']).toBe(jwk.kid);
    expect(verifyJwtSignature(parsed!, 'RS256', importVerificationKey(jwk, 'RS256')!)).toBe(true);

    const member = runtime.directory.upsertUser(idp.issuer, 'member', null);
    expect(parsed!.payload).toMatchObject({
      iss: 'glassreef-edge',
      aud: 'glassreef-connect',
      tid: 'ws_acme',
      sub: member.id,
      role: 'member',
    });
    const { iat, exp } = parsed!.payload as { iat: number; exp: number };
    expect(exp - iat).toBe(60);
  });

  it('lets only owners change connectors', async () => {
    connectRequests = [];
    const denied = await request({
      port: relayPort,
      method: 'POST',
      path: '/api/connectors/github/credentials',
      token: memberToken(),
      body: { token: 'x' },
    });
    expect(denied.status).toBe(403);
    expect(denied.json).toEqual({ error: 'glassreef_role_required', role: 'owner' });
    expect(connectRequests).toHaveLength(0);

    for (const [method, target] of [
      ['POST', '/api/connectors/github/credentials'],
      ['POST', '/api/connectors/gmail/oauth/start'],
      ['DELETE', '/api/connectors/conn_1'],
    ] as const) {
      const ok = await request({
        port: relayPort,
        method,
        path: target,
        token: ownerToken(),
        ...(method === 'POST' ? { body: {} } : {}),
      });
      expect([target, ok.status]).toEqual([target, 200]);
    }
    expect(connectRequests).toHaveLength(3);
  });

  it('will not act in a workspace named by header unless the caller belongs to it', async () => {
    connectRequests = [];
    const res = await request({
      port: relayPort,
      path: '/api/connectors',
      token: memberToken(),
      headers: { 'x-glassreef-workspace': 'ws_other' },
    });
    expect(res.status).toBe(404);
    const none = await request({ port: relayPort, path: '/api/connectors', token: strangerToken() });
    expect(none.status).toBe(403);
    expect(none.json).toEqual({ error: 'glassreef_no_workspace' });
    expect(connectRequests).toHaveLength(0);
  });

  it('still blocks traversal toward glassreef-connect internals', async () => {
    connectRequests = [];
    const res = await request({
      port: relayPort,
      path: '/api/connectors/../internal/v1/profile-jwt',
      token: ownerToken(),
    });
    expect(res.status).toBe(404);
    expect(connectRequests).toHaveLength(0);
  });

  it('runs the invitation flow and enforces member management roles', async () => {
    const forbidden = await request({
      port: relayPort,
      method: 'POST',
      path: '/edge/v1/workspaces/ws_acme/invitations',
      token: memberToken(),
      body: { email: 'new@example.com' },
    });
    expect(forbidden.status).toBe(403);

    const invite = await request({
      port: relayPort,
      method: 'POST',
      path: '/edge/v1/workspaces/ws_acme/invitations',
      token: ownerToken(),
      body: { email: 'new@example.com', role: 'member' },
    });
    expect(invite.status).toBe(201);
    const token = String(invite.json['token']);

    const wrongPerson = await request({
      port: relayPort,
      method: 'POST',
      path: '/edge/v1/invitations/accept',
      token: strangerToken(),
      body: { token },
    });
    expect(wrongPerson.status).toBe(403);
    const unverified = await request({
      port: relayPort,
      method: 'POST',
      path: '/edge/v1/invitations/accept',
      token: idp.token('new', { email_verified: false }),
      body: { token },
    });
    expect(unverified.status).toBe(403);

    const accepted = await request({
      port: relayPort,
      method: 'POST',
      path: '/edge/v1/invitations/accept',
      token: idp.token('new'),
      body: { token },
    });
    expect(accepted.status).toBe(200);
    expect(accepted.json['workspace']).toEqual({ id: 'ws_acme', name: 'Acme', role: 'member' });

    const members = await request({ port: relayPort, path: '/edge/v1/workspaces/ws_acme/members', token: idp.token('new') });
    const list = members.json['members'] as Array<{ userId: string; email: string; role: string }>;
    expect(list.map((m) => m.email).toSorted()).toEqual(['member@example.com', 'new@example.com', 'owner@example.com']);
    const newUser = list.find((m) => m.email === 'new@example.com')!;
    const owner = list.find((m) => m.email === 'owner@example.com')!;

    const memberPromotes = await request({
      port: relayPort,
      method: 'PATCH',
      path: `/edge/v1/workspaces/ws_acme/members/${newUser.userId}`,
      token: memberToken(),
      body: { role: 'owner' },
    });
    expect(memberPromotes.status).toBe(403);
    const memberRemovesOther = await request({
      port: relayPort,
      method: 'DELETE',
      path: `/edge/v1/workspaces/ws_acme/members/${newUser.userId}`,
      token: memberToken(),
    });
    expect(memberRemovesOther.status).toBe(403);

    const lastOwner = await request({
      port: relayPort,
      method: 'DELETE',
      path: `/edge/v1/workspaces/ws_acme/members/${owner.userId}`,
      token: ownerToken(),
    });
    expect(lastOwner.status).toBe(409);
    expect(lastOwner.json).toEqual({ error: 'last_owner' });

    const leaves = await request({
      port: relayPort,
      method: 'DELETE',
      path: `/edge/v1/workspaces/ws_acme/members/${newUser.userId}`,
      token: idp.token('new'),
    });
    expect(leaves.status).toBe(200);
    const gone = await request({ port: relayPort, path: '/api/relay/ws_acme/api/status', token: idp.token('new') });
    expect(gone.status).toBe(404);
  });

  function openSocket(
    target: string,
    protocols: string[] = [],
  ): Promise<{ status: number; firstMessage: string | null; protocol: string }> {
    return new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${relayPort}${target}`, protocols, {
        headers: { authorization: 'Bearer client-header', 'x-hermes-session-token': 'client-supplied' },
      });
      ws.once('unexpected-response', (_req, res) => {
        res.resume();
        resolve({ status: res.statusCode ?? 0, firstMessage: null, protocol: '' });
      });
      ws.once('error', () => resolve({ status: 0, firstMessage: null, protocol: '' }));
      ws.once('message', (data) => {
        const firstMessage = data.toString();
        const { protocol } = ws;
        ws.close();
        resolve({ status: 101, firstMessage, protocol });
      });
    });
  }

  async function ticketProtocolFor(token: string, workspaceId?: string): Promise<string> {
    const res = await request({
      port: relayPort,
      method: 'POST',
      path: '/edge/v1/socket-ticket',
      token,
      body: workspaceId ? { workspaceId } : {},
    });
    expect(res.status).toBe(200);
    expect(res.json['protocol']).toBe(`glassreef-edge-ticket.${String(res.json['ticket'])}`);
    return String(res.json['protocol']);
  }

  it('requires a single-use ticket for WebSocket handshakes', async () => {
    hermesHandshakes = [];
    const hermesProtocols = ['hermes-gateway-v1', 'hermes-gateway-ticket.abc'];
    expect((await openSocket('/api/relay/ws_acme/api/ws', hermesProtocols)).status).toBe(401);
    expect((await openSocket('/api/relay/ws_acme/api/ws', [...hermesProtocols, 'glassreef-edge-ticket.made-up'])).status).toBe(401);
    // A ticket in the URL is not accepted: it would end up in access logs.
    const urlTicket = (await ticketProtocolFor(memberToken())).slice('glassreef-edge-ticket.'.length);
    expect((await openSocket(`/api/relay/ws_acme/api/ws?edge_ticket=${urlTicket}`, hermesProtocols)).status).toBe(401);
    expect(hermesHandshakes).toHaveLength(0);

    const ticket = await ticketProtocolFor(memberToken());
    const opened = await openSocket('/api/relay/ws_acme/api/ws?profile=main', [...hermesProtocols, ticket]);
    expect(opened).toEqual({ status: 101, firstMessage: 'hello', protocol: 'hermes-gateway-v1' });
    expect(hermesHandshakes).toHaveLength(1);
    const seen = hermesHandshakes[0]!;
    expect(seen.url).toBe('/api/ws?profile=main');
    expect(seen.headers['x-hermes-session-token']).toBe(SERVICE_TOKEN);
    expect(seen.headers.authorization).toBeUndefined();
    // Hermes sees its own protocols and never the edge ticket.
    expect(seen.headers['sec-websocket-protocol']).toBe('hermes-gateway-v1,hermes-gateway-ticket.abc');

    expect((await openSocket('/api/relay/ws_acme/api/ws', [...hermesProtocols, ticket])).status).toBe(401);
    expect(hermesHandshakes).toHaveLength(1);
  });

  it('binds a ticket to its workspace and refuses tickets for non-members', async () => {
    hermesHandshakes = [];
    const ticket = await ticketProtocolFor(memberToken(), 'ws_acme');
    expect((await openSocket('/api/relay/ws_other/api/ws', ['hermes-gateway-v1', ticket])).status).toBe(401);
    const denied = await request({
      port: relayPort,
      method: 'POST',
      path: '/edge/v1/socket-ticket',
      token: memberToken(),
      body: { workspaceId: 'ws_other' },
    });
    expect(denied.status).toBe(404);
    expect(hermesHandshakes).toHaveLength(0);
  });

  it('still blocks metadata hosts in EdgeDirectory workspaces while allowing internal loopback targets', async () => {
    runtime.directory.createWorkspace({
      id: 'ws_meta',
      name: 'Metadata',
      hermesBaseUrl: 'http://169.254.169.254/latest/meta-data',
      hermesServiceTokenRef: 'env:ACME_HERMES_TOKEN',
    });
    const owner = runtime.directory.upsertUser(idp.issuer, 'owner', 'owner@example.com');
    const invite = runtime.directory.createInvitation('ws_meta', 'owner@example.com', 'owner');
    runtime.directory.acceptInvitation(invite.token, owner, 'owner@example.com');

    const res = await request({
      port: relayPort,
      path: '/api/relay/ws_meta/api/status',
      token: ownerToken(),
    });
    expect(res.status).toBe(502);
    expect(res.json).toEqual({ error: 'edge_workspace_unavailable' });
  });
});

describe('relay with the edge off', () => {
  it('keeps the existing unauthenticated relay surface on loopback and locks down non-loopback/wildcard targets', async () => {
    const relay = createRelayServer({ distDir: os.tmpdir(), edge: null });
    const port = await listen(relay.server);
    const prevHost = process.env.HOST;
    try {
      expect(relay.edge).toBeNull();
      const targets = await request({ port, path: '/api/relay/targets' });
      expect(targets.status).toBe(200);
      const status = await request({ port, path: '/edge/v1/status' });
      expect(status.json['edge']).toBeUndefined();

      const proxiedGet = await request({
        port,
        path: '/api/relay/targets',
        headers: { 'x-forwarded-for': '203.0.113.10' },
      });
      expect(proxiedGet.status).toBe(403);
      expect(proxiedGet.json).toMatchObject({ error: 'relay_targets_forbidden' });

      const nonLoopbackHostPost = await request({
        port,
        method: 'POST',
        path: '/api/relay/targets',
        headers: { host: 'app.example' },
        body: { serverId: 'x', baseUrl: 'https://example.com' },
      });
      expect(nonLoopbackHostPost.status).toBe(403);

      process.env.HOST = '0.0.0.0';
      const wildcardTargets = await request({ port, path: '/api/relay/targets' });
      expect(wildcardTargets.status).toBe(403);
      const wildcardCaps = await request({ port, path: '/api/relay-capabilities' });
      expect(wildcardCaps.status).toBe(200);
      expect(wildcardCaps.json).toMatchObject({ ok: true, relay: false });
    } finally {
      if (prevHost === undefined) delete process.env.HOST;
      else process.env.HOST = prevHost;
      await relay.close();
    }
  });
});
