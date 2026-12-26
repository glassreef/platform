// @vitest-environment node
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import http from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

import {
  EDGE_SESSION_VAULT_ID,
  EdgeGlassReefAuthProvider,
  EdgeRequestError,
  EdgeSession,
  EdgeSignInRequiredError,
  decodeJwtPayload,
} from '@glassreef/core/lib/network/edge-session';
import {
  HermesRestClient,
  HttpStatusError,
  isEdgeManagedServer,
  relayTargetIdFor,
  type ServerConnectionTarget,
} from '@glassreef/core/lib/network/rest-client';
import { WebCredentialVault } from '@glassreef/core/lib/security/credential-vault';
import {
  EdgeConfigError,
  EdgeDirectory,
  OidcVerifier,
  createEdgeRuntime,
  createRelayServer,
  loadEdgeConfigFromEnv,
  validateHostHeader,
  type EdgeRuntime,
  type RelayServerInstance,
} from '@glassreef/relay/index.js';
import { AUDIENCE, MockIdentityProvider, closeServer, listen } from './helpers/edge-fixtures';

const REDIRECT_URI = 'https://app.example/';
const SERVICE_TOKEN = 'hermes-service-token-for-acme';

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { dump(): string } {
  const store = new Map<string, string>();
  return {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
    removeItem: (k) => void store.delete(k),
    dump: () => JSON.stringify([...store.entries()]),
  };
}

let vaultCounter = 0;
function freshVault(): WebCredentialVault {
  vaultCounter += 1;
  return new WebCredentialVault(`edge_test_keys_${vaultCounter}`, `edge_test_vault_${vaultCounter}`);
}

describe('web sign-in through the edge', () => {
  const idp = new MockIdentityProvider();
  let runtime: EdgeRuntime;
  let relay: RelayServerInstance;
  let relayBase = '';
  let keyDir = '';
  let hermes: http.Server;
  let hermesWss: WebSocketServer;
  let hermesRequests: Array<{ method: string; url: string; headers: IncomingHttpHeaders }> = [];
  let hermesHandshakes: Array<{ url: string; headers: IncomingHttpHeaders }> = [];
  /** Every request the browser-side code makes, so tests can assert where tokens went. */
  let outbound: Array<{ url: string; authorization: string | null }> = [];

  const recordingFetch: typeof fetch = async (input, init) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    // The web app calls its own origin with relative URLs; in the test that origin is the relay.
    const url = raw.startsWith('/') ? `${relayBase}${raw}` : raw;
    outbound.push({ url, authorization: new Headers(init?.headers).get('authorization') });
    return fetch(url, init);
  };

  function newSession(): { session: EdgeSession; vault: WebCredentialVault; storage: ReturnType<typeof memoryStorage> } {
    const vault = freshVault();
    const storage = memoryStorage();
    const session = new EdgeSession({ fetchImpl: recordingFetch, vault, storage, edgeBaseUrl: relayBase });
    return { session, vault, storage };
  }

  async function signIn(sub: string): Promise<ReturnType<typeof newSession>> {
    const ctx = newSession();
    const authorizeUrl = await ctx.session.beginSignIn({ redirectUri: REDIRECT_URI });
    await ctx.session.completeSignIn(idp.approve(authorizeUrl, sub));
    return ctx;
  }

  const cloudServer: ServerConnectionTarget = {
    id: '0b0f5a52-3c58-4b0c-9c57-6a6f4a3e9d11',
    baseUrl: 'https://app.example',
    useRelay: true,
    authType: 'cloud',
    edgeWorkspaceId: 'ws_acme',
  };

  beforeAll(async () => {
    await idp.start();
    hermes = http.createServer((req, res) => {
      hermesRequests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url?.startsWith('/api/webapp/socket-ticket')) {
        res.end(JSON.stringify({ ticket: 'hermes-ticket-1' }));
      } else {
        res.end(JSON.stringify({ ok: true, version: '1.0.8', install_id: 'install-acme' }));
      }
    });
    hermesWss = new WebSocketServer({
      noServer: true,
      handleProtocols: (protocols) => (protocols.has('hermes-gateway-v1') ? 'hermes-gateway-v1' : false),
    });
    hermes.on('upgrade', (req, socket, head) => {
      hermesHandshakes.push({ url: req.url ?? '', headers: req.headers });
      hermesWss.handleUpgrade(req, socket, head, (ws) => ws.send('hello'));
    });
    const hermesPort = await listen(hermes);

    keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glassreef-edge-web-'));
    runtime = createEdgeRuntime(
      { issuer: idp.issuer, audience: AUDIENCE, signingKeyDir: keyDir, directoryLocation: ':memory:' },
      { env: { ACME_HERMES_TOKEN: SERVICE_TOKEN } },
    );
    runtime.directory.createWorkspace({
      id: 'ws_acme',
      name: 'Acme',
      hermesBaseUrl: `http://127.0.0.1:${hermesPort}`,
      hermesServiceTokenRef: 'env:ACME_HERMES_TOKEN',
    });
    const user = runtime.directory.upsertUser(idp.issuer, 'owner', 'owner@example.com');
    const invite = runtime.directory.createInvitation('ws_acme', 'owner@example.com', 'owner');
    runtime.directory.acceptInvitation(invite.token, user, 'owner@example.com');

    relay = createRelayServer({ distDir: keyDir, edge: runtime });
    relayBase = `http://127.0.0.1:${await listen(relay.server)}`;
  });

  afterAll(async () => {
    await relay.close();
    hermesWss.close();
    await closeServer(hermes);
    await idp.stop();
    fs.rmSync(keyDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    hermesRequests = [];
    hermesHandshakes = [];
    outbound = [];
    idp.tokenRequests = [];
    idp.refuseRefresh = false;
  });

  it('reports whether the edge is on', async () => {
    const { session } = newSession();
    expect(await session.fetchStatus()).toEqual({ issuer: idp.issuer, audience: AUDIENCE });

    const plainRelay = createRelayServer({ distDir: keyDir, edge: null });
    const plainBase = `http://127.0.0.1:${await listen(plainRelay.server)}`;
    try {
      const off = new EdgeSession({ vault: freshVault(), storage: memoryStorage(), edgeBaseUrl: plainBase });
      expect(await off.fetchStatus()).toBeNull();
      await expect(off.beginSignIn({ redirectUri: REDIRECT_URI })).rejects.toThrow(/does not offer cloud sign-in/);
    } finally {
      await plainRelay.close();
    }
  });

  it('builds a code + PKCE request and never puts the verifier in the URL', async () => {
    const { session, storage } = newSession();
    const authorizeUrl = new URL(await session.beginSignIn({ redirectUri: REDIRECT_URI }));
    const q = authorizeUrl.searchParams;
    expect(`${authorizeUrl.origin}${authorizeUrl.pathname}`).toBe(`${idp.issuer}/authorize`);
    expect(q.get('response_type')).toBe('code');
    expect(q.get('client_id')).toBe(AUDIENCE);
    expect(q.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('scope')).toContain('openid');
    expect(q.get('state')?.length).toBeGreaterThanOrEqual(16);
    expect(q.get('nonce')?.length).toBeGreaterThanOrEqual(16);

    const pending = JSON.parse(storage.getItem('glassreef.edge.pendingSignIn') ?? '{}') as { codeVerifier: string };
    expect(pending.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(authorizeUrl.toString()).not.toContain(pending.codeVerifier);
  });

  it('completes sign-in, stores the session encrypted, and lists the workspace', async () => {
    const { session, vault, storage } = await signIn('owner');
    expect(await session.isSignedIn()).toBe(true);
    expect(storage.getItem('glassreef.edge.pendingSignIn')).toBeNull();

    const stored = await vault.loadCredentials(EDGE_SESSION_VAULT_ID);
    expect(decodeJwtPayload(stored?.accessToken ?? '')?.['sub']).toBe('owner');
    expect(stored?.refreshToken).toBeTruthy();

    const identity = await session.fetchIdentity();
    expect(identity.user.email).toBe('owner@example.com');
    expect(identity.workspaces).toEqual([{ id: 'ws_acme', name: 'Acme', role: 'owner' }]);

    const exchange = idp.tokenRequests[0];
    expect(exchange?.get('grant_type')).toBe('authorization_code');
    expect(exchange?.get('client_secret')).toBeNull();
  });

  it('refuses a callback with the wrong state, a replayed callback, and a provider error', async () => {
    const a = newSession();
    const url = await a.session.beginSignIn({ redirectUri: REDIRECT_URI });
    const callback = new URL(idp.approve(url, 'owner'));
    const forged = new URL(callback);
    forged.searchParams.set('state', 'attacker-chosen-state');
    expect(a.session.isSignInCallback(forged.toString())).toBe(false);
    await expect(a.session.completeSignIn(forged.toString())).rejects.toBeInstanceOf(EdgeSignInRequiredError);
    // The failed attempt consumed the pending record, so the genuine callback is dead too.
    await expect(a.session.completeSignIn(callback.toString())).rejects.toBeInstanceOf(EdgeSignInRequiredError);
    expect(await a.session.isSignedIn()).toBe(false);

    const b = await signIn('owner');
    await expect(b.session.completeSignIn(`${REDIRECT_URI}?code=x&state=y`)).rejects.toThrow(/No sign-in is in progress/);

    const c = newSession();
    const cUrl = new URL(await c.session.beginSignIn({ redirectUri: REDIRECT_URI }));
    const denied = `${REDIRECT_URI}?error=access_denied&state=${cUrl.searchParams.get('state') ?? ''}`;
    expect(c.session.isSignInCallback(denied)).toBe(true);
    await expect(c.session.completeSignIn(denied)).rejects.toThrow(/access_denied/);
  });

  it('refuses an ID token minted for another sign-in, audience or issuer', async () => {
    const tamper = async (overrides: Record<string, unknown>): Promise<unknown> => {
      const vault = freshVault();
      const storage = memoryStorage();
      const swapping: typeof fetch = async (input, init) => {
        const res = await recordingFetch(input, init);
        const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (!raw.endsWith('/token')) return res;
        const body = (await res.json()) as Record<string, unknown>;
        return new Response(JSON.stringify({ ...body, id_token: idp.token('owner', overrides) }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      };
      const session = new EdgeSession({ fetchImpl: swapping, vault, storage, edgeBaseUrl: relayBase });
      const url = await session.beginSignIn({ redirectUri: REDIRECT_URI });
      const err = await session.completeSignIn(idp.approve(url, 'owner')).then(
        () => null,
        (e: unknown) => e,
      );
      expect(await session.isSignedIn()).toBe(false);
      return err;
    };
    expect(await tamper({ nonce: 'nonce-from-another-browser' })).toBeInstanceOf(EdgeSignInRequiredError);
    expect(await tamper({ aud: 'another-app' })).toBeInstanceOf(EdgeSignInRequiredError);
    expect(await tamper({ iss: 'https://evil.example' })).toBeInstanceOf(EdgeSignInRequiredError);
  });

  it('refuses provider endpoints that are not https', async () => {
    const lying: typeof fetch = async (input, init) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (raw.endsWith('/.well-known/openid-configuration')) {
        return new Response(
          JSON.stringify({
            issuer: idp.issuer,
            authorization_endpoint: 'http://id.example/authorize',
            token_endpoint: 'http://id.example/token',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return recordingFetch(input, init);
    };
    const session = new EdgeSession({ fetchImpl: lying, vault: freshVault(), storage: memoryStorage(), edgeBaseUrl: relayBase });
    await expect(session.beginSignIn({ redirectUri: REDIRECT_URI })).rejects.toThrow(/https/);
  });

  it('renews an expiring session once for concurrent callers and rotates the refresh token', async () => {
    const vault = freshVault();
    const storage = memoryStorage();
    let now = Date.now();
    const session = new EdgeSession({ fetchImpl: recordingFetch, vault, storage, edgeBaseUrl: relayBase, now: () => now });
    await session.completeSignIn(idp.approve(await session.beginSignIn({ redirectUri: REDIRECT_URI }), 'owner'));
    const first = await session.getIdToken();
    const firstRefresh = (await vault.loadCredentials(EDGE_SESSION_VAULT_ID))?.refreshToken;
    idp.tokenRequests = [];

    expect(await session.getIdToken()).toBe(first);
    expect(idp.tokenRequests).toHaveLength(0);

    now += 10 * 60 * 1000; // past the 5 minute lifetime of the mock's tokens
    const [a, b, c] = await Promise.all([session.getIdToken(), session.getIdToken(), session.getIdToken()]);
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(idp.tokenRequests).toHaveLength(1);
    expect(idp.tokenRequests[0]?.get('grant_type')).toBe('refresh_token');
    const after = await vault.loadCredentials(EDGE_SESSION_VAULT_ID);
    expect(after?.accessToken).toBe(a);
    expect(after?.refreshToken).not.toBe(firstRefresh);
  });

  it('drops the session when the provider refuses to renew it', async () => {
    const { session, vault } = await signIn('owner');
    idp.refuseRefresh = true;
    await expect(session.getIdToken({ forceRefresh: true })).rejects.toBeInstanceOf(EdgeSignInRequiredError);
    expect(await vault.loadCredentials(EDGE_SESSION_VAULT_ID)).toBeNull();
    expect(await session.isSignedIn()).toBe(false);
    await expect(session.fetchIdentity()).rejects.toBeInstanceOf(EdgeSignInRequiredError);
  });

  it('signs out by deleting the stored session', async () => {
    const { session, vault } = await signIn('owner');
    await session.signOut();
    expect(await vault.loadCredentials(EDGE_SESSION_VAULT_ID)).toBeNull();
    await expect(session.getIdToken()).rejects.toBeInstanceOf(EdgeSignInRequiredError);
  });

  it('reports a non-member as refused rather than signed out', async () => {
    const { session } = await signIn('stranger');
    expect((await session.fetchIdentity()).workspaces).toEqual([]);
    const err = await session.mintSocketProtocol('ws_acme').then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(EdgeRequestError);
    // The edge answers as if the workspace did not exist, so membership cannot be probed.
    expect((err as EdgeRequestError).status).toBe(404);
  });

  describe('requests to a cloud workspace', () => {
    it('addresses the relay by workspace id, not by the local server id', () => {
      expect(isEdgeManagedServer(cloudServer)).toBe(true);
      expect(relayTargetIdFor(cloudServer)).toBe('ws_acme');
      const client = new HermesRestClient({ vault: freshVault() });
      expect(client.buildEndpointUrl(cloudServer, '/api/status')).toBe('/api/relay/ws_acme/api/status');
      const selfHosted: ServerConnectionTarget = { id: 'local-1', baseUrl: 'https://hermes.example', useRelay: true };
      expect(isEdgeManagedServer(selfHosted)).toBe(false);
      expect(client.buildEndpointUrl(selfHosted, '/api/status')).toBe('/api/relay/local-1/api/status');
    });

    it('reaches Hermes with the service token while the ID token stops at the edge', async () => {
      const { session, vault } = await signIn('owner');
      const idToken = await session.getIdToken();
      const client = new HermesRestClient({
        fetchImpl: recordingFetch,
        vault,
        authProvider: new EdgeGlassReefAuthProvider(session),
      });
      outbound = [];
      const status = await client.fetchAuthenticatedStatus(cloudServer);
      expect(status.install_id).toBe('install-acme');

      expect(outbound.map((o) => o.url)).toEqual([`${relayBase}/api/relay/ws_acme/api/status`]);
      expect(outbound[0]?.authorization).toBe(`Bearer ${idToken}`);
      const upstream = hermesRequests[0];
      expect(upstream?.url).toBe('/api/status');
      expect(upstream?.headers['x-hermes-session-token']).toBe(SERVICE_TOKEN);
      expect(upstream?.headers['authorization']).toBeUndefined();
      // The relay target belongs to the edge: the client must not try to register one.
      expect(outbound.some((o) => o.url.includes('/api/relay/targets'))).toBe(false);
    });

    it('never sends the ID token to a server that is not a cloud workspace', async () => {
      const { session } = await signIn('owner');
      const provider = new EdgeGlassReefAuthProvider(session);
      expect(await provider.resolveHeaders('local-1', { serverId: 'local-1', authType: 'password' })).toEqual({});
      expect(await provider.resolveHeaders('local-1', { serverId: 'local-1' })).toEqual({});
      expect(await provider.resolveHeaders('local-1')).toEqual({});
      expect(await provider.resolveSocketProtocols('local-1', { serverId: 'local-1', authType: 'pkce' })).toEqual([]);

      const seen: Array<string | null> = [];
      const capture: typeof fetch = async (_input, init) => {
        seen.push(new Headers(init?.headers).get('authorization'));
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
      };
      const client = new HermesRestClient({ fetchImpl: capture, vault: freshVault(), authProvider: provider });
      await client.fetchAuthenticatedStatus({ id: 'local-1', baseUrl: 'https://hermes.example', authType: 'none' });
      expect(seen).toEqual([null]);
    });

    it('renews the session once when the edge answers 401, then gives up', async () => {
      const { session, vault } = await signIn('owner');
      let stale = await session.getIdToken();
      let calls = 0;
      const firstStale: typeof fetch = async (input, init) => {
        calls += 1;
        if (calls === 1) {
          expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${stale}`);
          return new Response(JSON.stringify({ error: 'edge_token_invalid' }), { status: 401 });
        }
        return recordingFetch(input, init);
      };
      const unauthorized: string[] = [];
      const client = new HermesRestClient({
        fetchImpl: firstStale,
        vault,
        authProvider: new EdgeGlassReefAuthProvider(session),
        onUnauthorized: (id) => unauthorized.push(id),
      });
      idp.tokenRequests = [];
      await client.fetchAuthenticatedStatus(cloudServer);
      expect(idp.tokenRequests.map((r) => r.get('grant_type'))).toEqual(['refresh_token']);
      expect(await session.getIdToken()).not.toBe(stale);
      expect(unauthorized).toEqual([]);

      idp.refuseRefresh = true;
      stale = await session.getIdToken();
      calls = 0;
      await expect(client.fetchAuthenticatedStatus(cloudServer)).rejects.toMatchObject({ status: 401 });
      expect(unauthorized).toEqual([cloudServer.id]);
    });

    it('treats a missing session as an expired one', async () => {
      const { session, vault } = newSession();
      const unauthorized: string[] = [];
      const client = new HermesRestClient({
        fetchImpl: recordingFetch,
        vault,
        authProvider: new EdgeGlassReefAuthProvider(session),
        onUnauthorized: (id) => unauthorized.push(id),
      });
      const err = await client.fetchAuthenticatedStatus(cloudServer).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(HttpStatusError);
      expect((err as HttpStatusError).status).toBe(401);
      expect(unauthorized).toEqual([cloudServer.id]);
      expect(outbound).toEqual([]);
    });

    it('opens the gateway socket with a single-use edge ticket that Hermes never sees', async () => {
      const { session, vault } = await signIn('owner');
      const client = new HermesRestClient({
        fetchImpl: recordingFetch,
        vault,
        authProvider: new EdgeGlassReefAuthProvider(session),
      });
      const hermesTicket = await client.mintSocketTicket(cloudServer);
      expect(hermesTicket).toBe('hermes-ticket-1');
      const extra = await client.resolveSocketProtocols(cloudServer);
      expect(extra).toHaveLength(1);
      expect(extra[0]).toMatch(/^glassreef-edge-ticket\.[A-Za-z0-9_-]+$/);

      const protocols = ['hermes-gateway-v1', `hermes-gateway-ticket.${hermesTicket}`, ...extra];
      const wsUrl = `${relayBase.replace('http', 'ws')}/api/relay/ws_acme/api/ws`;
      const open = (): Promise<{ ok: boolean; protocol: string }> =>
        new Promise((resolve) => {
          const ws = new WebSocket(wsUrl, protocols);
          ws.once('message', () => {
            const protocol = ws.protocol;
            ws.close();
            resolve({ ok: true, protocol });
          });
          ws.once('error', () => resolve({ ok: false, protocol: '' }));
          ws.once('unexpected-response', () => resolve({ ok: false, protocol: '' }));
        });

      expect(await open()).toEqual({ ok: true, protocol: 'hermes-gateway-v1' });
      const handshake = hermesHandshakes[0];
      expect(String(handshake?.headers['sec-websocket-protocol']).split(/,\s*/)).toEqual([
        'hermes-gateway-v1',
        'hermes-gateway-ticket.hermes-ticket-1',
      ]);
      expect(handshake?.headers['x-hermes-session-token']).toBe(SERVICE_TOKEN);
      expect(JSON.stringify(handshake)).not.toContain('glassreef-edge-ticket');

      // The same ticket cannot open a second socket.
      expect((await open()).ok).toBe(false);
      expect(hermesHandshakes).toHaveLength(1);
    });

    it('offers no socket protocols for other servers', async () => {
      const { session, vault } = await signIn('owner');
      const client = new HermesRestClient({ fetchImpl: recordingFetch, vault, authProvider: new EdgeGlassReefAuthProvider(session) });
      outbound = [];
      expect(await client.resolveSocketProtocols({ id: 'local-1', baseUrl: 'https://hermes.example', authType: 'pkce' })).toEqual([]);
      expect(outbound).toEqual([]);
    });
  });

  describe('member management', () => {
    it('lets an owner invite, promote, demote and remove, and a member only leave', async () => {
      const owner = await signIn('owner');
      const ownerId = (await owner.session.fetchIdentity()).user.id;
      expect((await owner.session.listMembers('ws_acme')).map((m) => [m.email, m.role])).toEqual([
        ['owner@example.com', 'owner'],
      ]);

      const invitation = await owner.session.createInvitation('ws_acme', 'Newhire@Example.com', 'member');
      expect(invitation.email).toBe('newhire@example.com');
      expect(invitation.token.length).toBeGreaterThanOrEqual(32);

      const hire = await signIn('newhire');
      expect((await hire.session.fetchIdentity()).workspaces).toEqual([]);
      expect((await hire.session.acceptInvitation(invitation.token)).workspace).toEqual({
        id: 'ws_acme',
        name: 'Acme',
        role: 'member',
      });
      const hireId = (await hire.session.fetchIdentity()).user.id;
      // An invitation works once.
      await expect(hire.session.acceptInvitation(invitation.token)).rejects.toMatchObject({ status: 403 });

      // A member can see the list but cannot invite, change roles or remove others.
      expect((await hire.session.listMembers('ws_acme')).map((m) => m.email)).toEqual([
        'owner@example.com',
        'newhire@example.com',
      ]);
      await expect(hire.session.createInvitation('ws_acme', 'x@example.com', 'member')).rejects.toMatchObject({
        status: 403,
        code: 'glassreef_role_required',
      });
      await expect(hire.session.setMemberRole('ws_acme', hireId, 'owner')).rejects.toMatchObject({ status: 403 });
      await expect(hire.session.removeMember('ws_acme', ownerId)).rejects.toMatchObject({ status: 403 });

      // The last owner cannot be demoted or removed.
      await expect(owner.session.setMemberRole('ws_acme', ownerId, 'member')).rejects.toMatchObject({
        status: 409,
        code: 'last_owner',
      });
      await expect(owner.session.removeMember('ws_acme', ownerId)).rejects.toMatchObject({ code: 'last_owner' });

      await owner.session.setMemberRole('ws_acme', hireId, 'owner');
      expect((await hire.session.fetchIdentity()).workspaces[0]?.role).toBe('owner');
      await owner.session.setMemberRole('ws_acme', hireId, 'member');

      // Leaving is allowed for a member; afterwards the workspace is gone for them.
      await hire.session.removeMember('ws_acme', hireId);
      expect((await hire.session.fetchIdentity()).workspaces).toEqual([]);
      await expect(hire.session.listMembers('ws_acme')).rejects.toMatchObject({ status: 404 });
      expect((await owner.session.listMembers('ws_acme')).map((m) => m.email)).toEqual(['owner@example.com']);
    });

    it('refuses an invitation used by a different email address', async () => {
      const owner = await signIn('owner');
      const invitation = await owner.session.createInvitation('ws_acme', 'intended@example.com', 'member');
      const other = await signIn('someone-else');
      await expect(other.session.acceptInvitation(invitation.token)).rejects.toMatchObject({ status: 403 });
      expect((await other.session.fetchIdentity()).workspaces).toEqual([]);
    });
  });

  describe('deployment settings', () => {
    it('passes configured scopes to the client and defaults to no offline access', async () => {
      const { session } = newSession();
      const plain = new URL(await session.beginSignIn({ redirectUri: REDIRECT_URI }));
      expect(plain.searchParams.get('scope')).toBe('openid email profile');

      const scoped = createRelayServer({
        distDir: keyDir,
        edge: createEdgeRuntime(
          {
            issuer: idp.issuer,
            audience: AUDIENCE,
            signingKeyDir: keyDir,
            directoryLocation: ':memory:',
            scopes: 'openid email offline_access',
          },
          { env: {} },
        ),
      });
      const base = `http://127.0.0.1:${await listen(scoped.server)}`;
      try {
        const s = new EdgeSession({ vault: freshVault(), storage: memoryStorage(), edgeBaseUrl: base });
        expect((await s.fetchStatus())?.scopes).toBe('openid email offline_access');
        const url = new URL(await s.beginSignIn({ redirectUri: REDIRECT_URI }));
        expect(url.searchParams.get('scope')).toBe('openid email offline_access');
      } finally {
        await scoped.close();
      }
    });

    it('validates the scopes setting and reads the private key URL', () => {
      const base = {
        GLASSREEF_EDGE_OIDC_ISSUER: 'https://id.example/realms/glassreef',
        GLASSREEF_EDGE_OIDC_AUDIENCE: 'glassreef-web',
        GLASSREEF_EDGE_SIGNING_KEY_DIR: '/tmp/k',
        GLASSREEF_EDGE_DIRECTORY_URL: '/tmp/edge.db',
      };
      expect(loadEdgeConfigFromEnv(base)).not.toHaveProperty('scopes');
      expect(loadEdgeConfigFromEnv({ ...base, GLASSREEF_EDGE_OIDC_SCOPES: ' openid  email ' })?.scopes).toBe('openid email');
      expect(() => loadEdgeConfigFromEnv({ ...base, GLASSREEF_EDGE_OIDC_SCOPES: 'email profile' })).toThrow(/openid/);
      expect(() => loadEdgeConfigFromEnv({ ...base, GLASSREEF_EDGE_OIDC_SCOPES: 'openid bad"scope' })).toThrow(EdgeConfigError);
      expect(
        loadEdgeConfigFromEnv({ ...base, GLASSREEF_EDGE_OIDC_JWKS_URL: 'http://keycloak:8080/realms/glassreef/protocol/openid-connect/certs' })?.jwksUrl,
      ).toBe('http://keycloak:8080/realms/glassreef/protocol/openid-connect/certs');
    });

    it('presents the configured Host to Hermes on requests and sockets, and picks up a later change', async () => {
      runtime.directory.createWorkspace({
        id: 'ws_hosted',
        name: 'Hosted',
        hermesBaseUrl: runtime.directory.getWorkspace('ws_acme')?.hermesBaseUrl ?? '',
        hermesServiceTokenRef: 'env:ACME_HERMES_TOKEN',
        hermesHostHeader: '127.0.0.1:9120',
      });
      const user = runtime.directory.upsertUser(idp.issuer, 'owner', 'owner@example.com');
      const invite = runtime.directory.createInvitation('ws_hosted', 'owner@example.com', 'owner');
      runtime.directory.acceptInvitation(invite.token, user, 'owner@example.com');

      const { session, vault } = await signIn('owner');
      const hosted: ServerConnectionTarget = { ...cloudServer, id: 'local-hosted', edgeWorkspaceId: 'ws_hosted' };
      const client = new HermesRestClient({ fetchImpl: recordingFetch, vault, authProvider: new EdgeGlassReefAuthProvider(session) });
      hermesRequests = [];
      await client.fetchAuthenticatedStatus(hosted);
      expect(hermesRequests[0]?.headers.host).toBe('127.0.0.1:9120');
      // Other workspaces keep the Host from their URL.
      await client.fetchAuthenticatedStatus(cloudServer);
      expect(hermesRequests[1]?.headers.host).toMatch(/^127\.0\.0\.1:\d+$/);
      expect(hermesRequests[1]?.headers.host).not.toBe('127.0.0.1:9120');

      const extra = await client.resolveSocketProtocols(hosted);
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${relayBase.replace('http', 'ws')}/api/relay/ws_hosted/api/ws`, ['hermes-gateway-v1', ...extra]);
        ws.once('message', () => {
          ws.close();
          resolve();
        });
        ws.once('error', reject);
      });
      expect(hermesHandshakes[0]?.headers.host).toBe('127.0.0.1:9120');
      expect(hermesHandshakes[0]?.headers.origin).toBe('http://127.0.0.1:9120');

      runtime.directory.updateWorkspaceHermes('ws_hosted', { hermesHostHeader: 'localhost:9120' });
      await client.fetchAuthenticatedStatus(hosted);
      expect(hermesRequests.at(-1)?.headers.host).toBe('localhost:9120');
      runtime.directory.updateWorkspaceHermes('ws_hosted', { hermesHostHeader: null });
      await client.fetchAuthenticatedStatus(hosted);
      expect(hermesRequests.at(-1)?.headers.host).not.toBe('localhost:9120');
    });

    it('accepts only a plain host or host:port as a Host override', () => {
      expect(validateHostHeader(' 127.0.0.1:9120 ')).toBe('127.0.0.1:9120');
      expect(validateHostHeader('hermes.internal')).toBe('hermes.internal');
      expect(validateHostHeader('[::1]:9120')).toBe('[::1]:9120');
      for (const bad of ['', 'a b', 'host/path', 'user@host', 'host\r\nX-Evil: 1', 'host:port', 'http://host']) {
        expect(() => validateHostHeader(bad)).toThrow();
      }
    });

    it('opens a directory created before the Host override existed', () => {
      const file = path.join(keyDir, 'old-directory.db');
      const sqlite = process.getBuiltinModule('node:sqlite');
      const db = new sqlite.DatabaseSync(file);
      db.exec(`CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, hermes_base_url TEXT NOT NULL,
        hermes_service_token_ref TEXT NOT NULL, connect_base_url TEXT, created_at TEXT NOT NULL);
        INSERT INTO workspaces VALUES ('ws_old', 'Old', 'http://127.0.0.1:1', 'env:T', NULL, '2026-01-01T00:00:00.000Z');`);
      db.close();
      const directory = new EdgeDirectory(file);
      try {
        expect(directory.getWorkspace('ws_old')?.hermesHostHeader).toBeNull();
        expect(directory.updateWorkspaceHermes('ws_old', { hermesHostHeader: '127.0.0.1:9120' }).hermesHostHeader).toBe('127.0.0.1:9120');
        expect(directory.getWorkspace('ws_old')?.hermesHostHeader).toBe('127.0.0.1:9120');
      } finally {
        directory.close();
      }
    });

    it('verifies tokens with keys from a private address while still pinning the public issuer', async () => {
      const publicIssuer = 'https://login.example/realms/glassreef';
      const fetched: string[] = [];
      const verifier = new OidcVerifier({
        issuer: publicIssuer,
        audience: AUDIENCE,
        jwksUrl: `${idp.issuer}/jwks`,
        fetchImpl: async (input, init) => {
          fetched.push(String(input));
          return fetch(input, init);
        },
      });
      const good = await verifier.verify(idp.token('alice', { iss: publicIssuer }));
      expect(good.subject).toBe('alice');
      // Discovery at the public issuer was never contacted.
      expect(fetched).toEqual([`${idp.issuer}/jwks`]);
      // A token naming the private address as issuer is still refused.
      await expect(verifier.verify(idp.token('alice'))).rejects.toMatchObject({ status: 401 });
      expect(() => new OidcVerifier({ issuer: publicIssuer, audience: AUDIENCE, jwksUrl: 'ftp://keys' })).toThrow();
      expect(
        () => new OidcVerifier({ issuer: publicIssuer, audience: AUDIENCE, jwksUrl: 'http://user:pw@keycloak/certs' }),
      ).toThrow();
    });
  });
});
