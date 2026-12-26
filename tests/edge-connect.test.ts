// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashApprovalArgs } from '../packages/glassreef-connect/src/approval-tokens';
import {
  GlassReefConnectConfigError,
  createGlassReefConnectServer,
  type GlassReefConnectInstance,
} from '../packages/glassreef-connect/src/server';
import {
  createEdgeRuntime,
  createRelayServer,
  signRs256Jwt,
  type EdgeRuntime,
  type RelayServerInstance,
} from '@glassreef/relay/index.js';
import { AUDIENCE, MockIdentityProvider, listen, request } from './helpers/edge-fixtures';

const MASTER_KEY = crypto.randomBytes(32).toString('hex');
const INTERNAL_SECRET = crypto.randomBytes(24).toString('hex');

describe('glassreef-connect edge mode configuration', () => {
  it('starts in live mode with the edge as its only public credential', () => {
    const instance = createGlassReefConnectServer({
      sandboxMode: false,
      masterKey: MASTER_KEY,
      internalSecret: INTERNAL_SECRET,
      edgeJwksUrl: 'http://127.0.0.1:1/edge/v1/jwks.json',
    });
    expect(instance.server).toBeDefined();
  });

  it('refuses static API tokens next to the edge', () => {
    expect(() =>
      createGlassReefConnectServer({
        sandboxMode: false,
        masterKey: MASTER_KEY,
        internalSecret: INTERNAL_SECRET,
        edgeJwksUrl: 'http://127.0.0.1:1/edge/v1/jwks.json',
        apiTokens: { 'static-token-of-at-least-24-chars': 'ws_acme' },
      }),
    ).toThrow(GlassReefConnectConfigError);
  });

  it('still refuses live mode with neither credential', () => {
    expect(() =>
      createGlassReefConnectServer({ sandboxMode: false, masterKey: MASTER_KEY, internalSecret: INTERNAL_SECRET }),
    ).toThrow(/GLASSREEF_CONNECT_API_TOKENS or GLASSREEF_CONNECT_EDGE_JWKS_URL/);
  });

  it('rejects a malformed JWKS URL', () => {
    expect(() =>
      createGlassReefConnectServer({ sandboxMode: true, edgeJwksUrl: 'file:///etc/passwd' }),
    ).toThrow(GlassReefConnectConfigError);
  });
});

describe('edge-enabled relay in front of a live glassreef-connect', () => {
  const idp = new MockIdentityProvider();
  let keyDir: string;
  let runtime: EdgeRuntime;
  let relay: RelayServerInstance;
  let relayPort: number;
  let connect: GlassReefConnectInstance;
  let connectPort: number;
  let memberId: string;

  const ownerToken = (): string => idp.token('owner');
  const memberToken = (): string => idp.token('member');

  const direct = (options: { method?: string; path: string; bearer?: string; headers?: Record<string, string>; body?: unknown }) =>
    request({
      port: connectPort,
      method: options.method,
      path: options.path,
      ...(options.bearer ? { token: options.bearer } : {}),
      ...(options.headers ? { headers: options.headers } : {}),
      ...(options.body !== undefined ? { body: options.body } : {}),
    });

  beforeAll(async () => {
    await idp.start();
    keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glassreef-edge-connect-'));
    runtime = createEdgeRuntime(
      { issuer: idp.issuer, audience: AUDIENCE, signingKeyDir: keyDir, directoryLocation: ':memory:' },
      { env: { ACME_HERMES_TOKEN: 'unused-in-this-suite' } },
    );
    relay = createRelayServer({ distDir: keyDir, edge: runtime });
    relayPort = await listen(relay.server);

    connect = createGlassReefConnectServer({
      port: 0,
      host: '127.0.0.1',
      sandboxMode: false,
      masterKey: MASTER_KEY,
      internalSecret: INTERNAL_SECRET,
      gatewayTenantId: 'ws_acme',
      edgeJwksUrl: `http://127.0.0.1:${relayPort}/edge/v1/jwks.json`,
    });
    await connect.start();
    connectPort = (connect.server.address() as AddressInfo).port;

    runtime.directory.createWorkspace({
      id: 'ws_acme',
      name: 'Acme',
      hermesBaseUrl: 'http://127.0.0.1:9',
      hermesServiceTokenRef: 'env:ACME_HERMES_TOKEN',
      connectBaseUrl: `http://127.0.0.1:${connectPort}`,
    });
    for (const [sub, role] of [
      ['owner', 'owner'],
      ['member', 'member'],
    ] as const) {
      const user = runtime.directory.upsertUser(idp.issuer, sub, `${sub}@example.com`);
      const invite = runtime.directory.createInvitation('ws_acme', `${sub}@example.com`, role);
      runtime.directory.acceptInvitation(invite.token, user, `${sub}@example.com`);
      if (sub === 'member') memberId = user.id;
    }
  });

  afterAll(async () => {
    await relay.close();
    await connect.stop();
    await idp.stop();
    fs.rmSync(keyDir, { recursive: true, force: true });
  });

  it('serves a signed-in member through the relay', async () => {
    const res = await request({ port: relayPort, path: '/api/connectors', token: memberToken() });
    expect(res.status).toBe(200);
    expect(res.json).toHaveProperty('connectors');
  });

  it('refuses everything that is not a fresh assertion from the edge', async () => {
    const anonymous = await direct({ path: '/api/connectors' });
    expect(anonymous.status).toBe(401);
    // The user's own ID token is not a credential for glassreef-connect.
    expect((await direct({ path: '/api/connectors', bearer: memberToken() })).status).toBe(401);
    expect((await direct({ path: '/api/connectors', bearer: 'a-static-token-of-at-least-24-chars' })).status).toBe(401);

    // Same `kid`, same claims, but signed with a key the edge does not hold.
    const stranger = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const now = Math.floor(Date.now() / 1000);
    const forged = signRs256Jwt(
      { alg: 'RS256', typ: 'JWT', kid: runtime.signer.kid },
      { iss: 'glassreef-edge', aud: 'glassreef-connect', tid: 'ws_acme', sub: memberId, role: 'owner', jti: 'x', iat: now, exp: now + 60 },
      stranger.privateKey,
    );
    const forgedRes = await direct({ path: '/api/connectors', bearer: forged });
    expect(forgedRes.status).toBe(401);
    expect(forgedRes.json).toEqual({ error: 'unauthorized' });
  });

  it('accepts an assertion once', async () => {
    const assertion = runtime.signer.mint({ tenantId: 'ws_acme', userId: memberId, role: 'member' });
    expect((await direct({ path: '/api/connectors', bearer: assertion })).status).toBe(200);
    expect((await direct({ path: '/api/connectors', bearer: assertion })).status).toBe(401);
  });

  it('pins the tenant to this stack and to the assertion', async () => {
    const otherTenant = runtime.signer.mint({ tenantId: 'ws_other', userId: memberId, role: 'owner' });
    const res = await direct({ path: '/api/connectors', bearer: otherTenant });
    expect(res.status).toBe(403);
    expect(res.json).toEqual({ error: 'tenant_mismatch' });

    const conflicting = runtime.signer.mint({ tenantId: 'ws_acme', userId: memberId, role: 'owner' });
    const headerRes = await direct({
      path: '/api/connectors',
      bearer: conflicting,
      headers: { 'x-glassreef-tenant-id': 'ws_other' },
    });
    expect(headerRes.status).toBe(403);
  });

  it('enforces the owner role again from the signed claim', async () => {
    const asMember = runtime.signer.mint({ tenantId: 'ws_acme', userId: memberId, role: 'member' });
    const denied = await direct({
      method: 'POST',
      path: '/api/connectors/github/credentials',
      bearer: asMember,
      body: { token: 'ghp_example' },
    });
    expect(denied.status).toBe(403);
    expect(denied.json).toEqual({ error: 'glassreef_role_required', role: 'owner' });
  });

  it('keeps internal routes behind the internal secret, not the edge', async () => {
    const assertion = runtime.signer.mint({ tenantId: 'ws_acme', userId: memberId, role: 'owner' });
    const res = await direct({
      method: 'POST',
      path: '/internal/v1/approvals/mint',
      bearer: assertion,
      body: { tool: 'gmail_send_message', cardId: 'card_1' },
    });
    expect(res.status).toBe(403);
  });

  it('mints an approval for a signed-in member, naming the verified approver', async () => {
    const args = { to: 'buyer@example.com', subject: 'Refund issued' };
    const argsHash = hashApprovalArgs(args);
    const res = await request({
      port: relayPort,
      method: 'POST',
      path: '/api/connectors/approvals/mint',
      token: memberToken(),
      body: { tool: 'gmail_send_message', cardId: 'card_42', argsHash, approvedBy: 'someone-else', tenantId: 'ws_other' },
    });
    expect(res.status).toBe(200);
    const token = String(res.json['token']);

    const wrongArgs = connect.approvals.verifyAndConsume({
      token,
      expectedTenantId: 'ws_acme',
      expectedTool: 'gmail_send_message',
      expectedArgsHash: hashApprovalArgs({ ...args, to: 'attacker@example.com' }),
    });
    expect(wrongArgs.valid).toBe(false);

    const verified = connect.approvals.verifyAndConsume({
      token,
      expectedTenantId: 'ws_acme',
      expectedTool: 'gmail_send_message',
      expectedArgsHash: argsHash,
    });
    expect(verified.valid).toBe(true);
    expect(verified.claims).toMatchObject({ tid: 'ws_acme', approvedBy: memberId, cardId: 'card_42', argsHash });
  });

  it('requires the argument hash and a signed-in caller to mint', async () => {
    const noHash = await request({
      port: relayPort,
      method: 'POST',
      path: '/api/connectors/approvals/mint',
      token: ownerToken(),
      body: { tool: 'gmail_send_message', cardId: 'card_43' },
    });
    expect(noHash.status).toBe(400);

    const anonymous = await request({
      port: relayPort,
      method: 'POST',
      path: '/api/connectors/approvals/mint',
      body: { tool: 'gmail_send_message', cardId: 'card_44', argsHash: hashApprovalArgs({}) },
    });
    expect(anonymous.status).toBe(401);
  });
});

describe('relay without the edge', () => {
  it('does not forward approval minting', async () => {
    const previous = process.env['GLASSREEF_CONNECT_URL'];
    process.env['GLASSREEF_CONNECT_URL'] = 'http://127.0.0.1:9';
    const relay = createRelayServer({ distDir: os.tmpdir(), edge: null });
    const port = await listen(relay.server);
    try {
      const res = await request({
        port,
        method: 'POST',
        path: '/api/connectors/approvals/mint',
        body: { tool: 't', cardId: 'c' },
      });
      expect(res.status).toBe(404);
    } finally {
      await relay.close();
      if (previous === undefined) delete process.env['GLASSREEF_CONNECT_URL'];
      else process.env['GLASSREEF_CONNECT_URL'] = previous;
    }
  });
});
