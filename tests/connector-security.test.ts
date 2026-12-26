// @vitest-environment node
/**
 * Regression suite for the 2026-12-18 connector security review:
 *  C1 approval gate fail-closed · C2 relay proxy traversal · C3 public API auth + server-side tenant
 *  C4 shared gateway key file · H1 sandbox code in live mode · H6 backslash open redirect
 *  H7 malformed MCP body · H8 Gmail CRLF header injection · H10 known/absent master key
 *  H5 compiler internal-secret header.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GlassReefConnectConfigError,
  createGlassReefConnectServer,
  createLocalMasterKeyWrapper,
  isSafeReturnUrl,
  OAuthBroker,
  parseApiTokensEnv,
  SqliteConnectionStore,
  type GlassReefConnectInstance,
} from '../packages/glassreef-connect/src/index';
import { classifyConnectRequest, createGlassReefConnectProxyMiddleware } from '../packages/glassreef-relay/src/connect-proxy';
import { buildGmailRawMime, createEtsyMcpServer, createGmailMcpServer } from '../packages/mcp-connectors/src/connectors';
import { createHttpApprovalVerifier, type CuratedMcpServerInstance } from '../packages/mcp-connectors/src/harness';
import { compileGlassReefBlueprint, type GlassReefBlueprint } from '../packages/glassreef-core/src/index';

const SMB_EXAMPLE_BLUEPRINT_FOR_TESTS: GlassReefBlueprint = {
  apiVersion: 'glassreef.dev/v1',
  kind: 'Blueprint',
  metadata: { id: 'smb-sec', name: 'SMB Security Fixture', description: 'fixture' },
  hermesBackend: {
    profiles: [{ name: 'default', displayName: 'Lead', role: 'Orchestrator', primaryOrchestrator: true }],
    boards: [{ slug: 'ops', name: 'Ops', primary: true, columns: ['triage', 'done'] }],
  },
  connectors: [
    {
      id: 'etsy',
      provider: 'etsy',
      displayName: 'Etsy',
      authType: 'oauth2_pkce',
      required: true,
      scopes: ['transactions_r'],
      mcpServer: 'mcp-etsy',
    },
  ],
  uiComposition: { entrySurface: 'kanban-command-center', inlineApprovalBar: true },
};

const LIVE_TOKEN_A = 'tenant-a-api-token-0123456789abcdef';
const LIVE_TOKEN_B = 'tenant-b-api-token-0123456789abcdef';
const INTERNAL_SECRET = 'internal-secret-0123456789abcdef';

function liveConfig(overrides: Partial<Parameters<typeof createGlassReefConnectServer>[0]> = {}) {
  return {
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    sandboxMode: false,
    masterKey: crypto.randomBytes(32).toString('hex'),
    internalSecret: INTERNAL_SECRET,
    apiTokens: { [LIVE_TOKEN_A]: 'tenant_a', [LIVE_TOKEN_B]: 'tenant_b' },
    refreshIntervalMs: 0,
    ...overrides,
  };
}

describe('glassreef-connect fail-closed configuration (H10, C3)', () => {
  it('refuses to start in live mode without a strong master key, internal secret, or API tokens', () => {
    const base = liveConfig();
    expect(() => createGlassReefConnectServer({ ...base, masterKey: '' })).toThrow(GlassReefConnectConfigError);
    expect(() =>
      createGlassReefConnectServer({ ...base, masterKey: 'glassreef-dev-ephemeral-master-key-change-in-prod' }),
    ).toThrow(GlassReefConnectConfigError);
    expect(() => createGlassReefConnectServer({ ...base, masterKey: 'glassreef-local-dev-master-key' })).toThrow(
      GlassReefConnectConfigError,
    );
    expect(() => createGlassReefConnectServer({ ...base, masterKey: 'too-short' })).toThrow(GlassReefConnectConfigError);
    expect(() => createGlassReefConnectServer({ ...base, internalSecret: '' })).toThrow(GlassReefConnectConfigError);
    expect(() => createGlassReefConnectServer({ ...base, apiTokens: {} })).toThrow(GlassReefConnectConfigError);
  });

  it('parses GLASSREEF_CONNECT_API_TOKENS and rejects weak or malformed entries', () => {
    expect(parseApiTokensEnv(`tenant_a:${LIVE_TOKEN_A}, tenant_b:${LIVE_TOKEN_B}`)).toEqual({
      [LIVE_TOKEN_A]: 'tenant_a',
      [LIVE_TOKEN_B]: 'tenant_b',
    });
    expect(parseApiTokensEnv('')).toEqual({});
    expect(() => parseApiTokensEnv('tenant_a:short')).toThrow(GlassReefConnectConfigError);
    expect(() => parseApiTokensEnv('no-separator')).toThrow(GlassReefConnectConfigError);
  });
});

describe('glassreef-connect public API authentication and tenant derivation (C3, C4)', () => {
  let instance: GlassReefConnectInstance | null = null;
  let keysDir: string | null = null;

  afterEach(async () => {
    await instance?.stop();
    instance = null;
    if (keysDir) fs.rmSync(keysDir, { recursive: true, force: true });
    keysDir = null;
  });

  it('rejects unauthenticated, wrong-token, and tenant-spoofing requests', async () => {
    instance = createGlassReefConnectServer(liveConfig());
    const { baseUrl } = await instance.start();

    expect((await fetch(`${baseUrl}/api/connectors`)).status).toBe(401);
    expect(
      (await fetch(`${baseUrl}/api/connectors`, { headers: { authorization: 'Bearer not-a-real-token' } }))
        .status,
    ).toBe(401);
    // Header tenant cannot override the token's tenant.
    expect(
      (
        await fetch(`${baseUrl}/api/connectors`, {
          headers: { authorization: `Bearer ${LIVE_TOKEN_A}`, 'x-glassreef-tenant-id': 'tenant_b' },
        })
      ).status,
    ).toBe(403);

    const ok = await fetch(`${baseUrl}/api/connectors`, { headers: { authorization: `Bearer ${LIVE_TOKEN_A}` } });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { tenantId: string }).tenantId).toBe('tenant_a');
  });

  it('does not expose approval minting publicly outside sandbox mode, but serves it internally', async () => {
    instance = createGlassReefConnectServer(liveConfig());
    const { baseUrl } = await instance.start();
    const body = JSON.stringify({ tool: 'etsy_issue_refund', cardId: 'card_1', approvedBy: 'attacker' });

    const publicMint = await fetch(`${baseUrl}/api/connectors/approvals/mint`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${LIVE_TOKEN_A}` },
      body,
    });
    expect(publicMint.status).toBe(404);

    const internalNoSecret = await fetch(`${baseUrl}/internal/v1/approvals/mint`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    expect(internalNoSecret.status).toBe(403);

    const internalMint = await fetch(`${baseUrl}/internal/v1/approvals/mint`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-glassreef-internal-secret': INTERNAL_SECRET,
        'x-glassreef-tenant-id': 'tenant_a',
      },
      body,
    });
    expect(internalMint.status).toBe(200);
  });

  it('returns 400 (not 500) for malformed JSON and does not leak internal error messages', async () => {
    instance = createGlassReefConnectServer(liveConfig());
    const { baseUrl } = await instance.start();
    const res = await fetch(`${baseUrl}/api/connectors/etsy/oauth/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${LIVE_TOKEN_A}` },
      body: '{not json',
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('invalid_json');
  });

  it('only lets the configured gateway tenant overwrite the shared agentgateway key files', async () => {
    keysDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glassreef-gw-keys-'));
    instance = createGlassReefConnectServer(liveConfig({ gatewayKeysDir: keysDir, gatewayTenantId: 'tenant_a' }));
    const { baseUrl } = await instance.start();

    const asB = await fetch(`${baseUrl}/api/connectors/anthropic/credentials`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${LIVE_TOKEN_B}` },
      body: JSON.stringify({ apiKey: 'sk-tenant-b-attacker-key' }),
    });
    expect(asB.status).toBe(200);
    expect(((await asB.json()) as { keyFileWritten: boolean }).keyFileWritten).toBe(false);
    expect(fs.existsSync(path.join(keysDir, 'anthropic.key'))).toBe(false);

    const asA = await fetch(`${baseUrl}/api/connectors/anthropic/credentials`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${LIVE_TOKEN_A}` },
      body: JSON.stringify({ apiKey: 'sk-tenant-a-operator-key' }),
    });
    expect(((await asA.json()) as { keyFileWritten: boolean }).keyFileWritten).toBe(true);
    expect(fs.readFileSync(path.join(keysDir, 'anthropic.key'), 'utf8').trim()).toBe('sk-tenant-a-operator-key');
  });

  it('blocks internal routes and the sandbox consent page in live mode', async () => {
    instance = createGlassReefConnectServer(liveConfig());
    const { baseUrl } = await instance.start();
    expect((await fetch(`${baseUrl}/internal/v1/ext-authz/etsy`)).status).toBe(403);
    expect((await fetch(`${baseUrl}/sandbox/authorize?provider=etsy&state=x`)).status).toBe(404);
  });
});

describe('OAuth broker hardening (H1, H6)', () => {
  it('rejects backslash, control-character, credentialed, and loopback return URLs in live mode', () => {
    const allowed = ['https://app.example.com'];
    expect(isSafeReturnUrl('/\\evil.com', allowed)).toBe(false);
    expect(isSafeReturnUrl('/ok\\..\\evil', allowed)).toBe(false);
    expect(isSafeReturnUrl('/path\r\nSet-Cookie: x', allowed)).toBe(false);
    expect(isSafeReturnUrl('//evil.com', allowed)).toBe(false);
    expect(isSafeReturnUrl('https://user:pw@app.example.com/', allowed)).toBe(false);
    expect(isSafeReturnUrl('http://localhost:9999/steal', allowed)).toBe(false);
    expect(isSafeReturnUrl('http://localhost:5175', allowed, { allowLoopback: true })).toBe(true);
    expect(isSafeReturnUrl('/settings?tab=connectors', allowed)).toBe(true);
    expect(isSafeReturnUrl('https://app.example.com/done', allowed)).toBe(true);
    expect(isSafeReturnUrl('glassreef://oauth/callback', allowed)).toBe(true);
  });

  it('never accepts sandbox_code_ authorization codes or silently downgrades to sandbox in live mode', async () => {
    const store = new SqliteConnectionStore(':memory:');
    const broker = new OAuthBroker({
      store,
      keyWrapper: createLocalMasterKeyWrapper(crypto.randomBytes(32).toString('hex')),
      publicBaseUrl: 'https://connect.example.com',
      sandboxMode: false,
      env: {},
    });
    // Missing client ID: refuse instead of falling back to the sandbox consent page.
    expect(() => broker.startOAuth({ tenantId: 't', provider: 'etsy', returnUrl: '/' })).toThrow(
      'oauth_provider_not_configured',
    );

    const live = new OAuthBroker({
      store,
      keyWrapper: createLocalMasterKeyWrapper(crypto.randomBytes(32).toString('hex')),
      publicBaseUrl: 'https://connect.example.com',
      sandboxMode: false,
      env: { GLASSREEF_OAUTH_ETSY_CLIENT_ID: 'live-client' },
    });
    const started = live.startOAuth({ tenantId: 't', provider: 'etsy', returnUrl: '/' });
    expect(started.sandbox).toBe(false);

    const originalFetch = globalThis.fetch;
    let tokenEndpointCalled = false;
    globalThis.fetch = (async () => {
      tokenEndpointCalled = true;
      return new Response('{}', { status: 400 });
    }) as typeof fetch;
    try {
      await expect(
        live.completeCallback({ provider: 'etsy', code: 'sandbox_code_attacker', state: started.state }),
      ).rejects.toThrow(/token exchange failed/);
      expect(tokenEndpointCalled).toBe(true);
      expect(store.getConnectionByProvider('t', 'etsy')).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
      store.close();
    }
  });
});

describe('@glassreef/relay connect-proxy traversal and header hardening (C2, M4)', () => {
  it('classifies traversal, encoded, and non-allowlisted targets as rejected', () => {
    const reject = [
      ['GET', '/api/connectors/../../internal/v1/ext-authz/etsy'],
      ['POST', '/api/connectors/../internal/v1/approvals/mint'],
      ['GET', '/oauth/callback/%2E%2E/%2E%2E/internal/v1/approvals/verify'],
      ['GET', '/oauth/callback/..%2f..%2finternal'],
      ['GET', '/api/connectors/x\\..\\..\\internal'],
      ['GET', '/api/connectors/./usage'],
      ['POST', '/api/connectors/approvals/mint'],
      ['GET', '/api/connectors/etsy/oauth/start'],
      ['PUT', '/api/connectors/etsy'],
    ] as const;
    for (const [method, url] of reject) {
      expect(classifyConnectRequest(method, url), `${method} ${url}`).toBe('reject');
    }
    expect(classifyConnectRequest('GET', '/api/connectors')).toBe('allow');
    expect(classifyConnectRequest('GET', '/api/connectors?x=1')).toBe('allow');
    expect(classifyConnectRequest('POST', '/api/connectors/etsy/oauth/start')).toBe('allow');
    expect(classifyConnectRequest('GET', '/oauth/callback/etsy?code=a&state=b')).toBe('allow');
    expect(classifyConnectRequest('DELETE', '/api/connectors/conn_abc123')).toBe('allow');
    expect(classifyConnectRequest('GET', '/api/status')).toBe('pass');
    expect(classifyConnectRequest('GET', '/internal/v1/ext-authz/etsy')).toBe('pass');
  });

  it('never forwards traversal to upstream, strips client trust headers, injects the token, and strips response credentials', async () => {
    const seen: Array<{ url: string; headers: http.IncomingHttpHeaders }> = [];
    const upstream = http.createServer((req, res) => {
      seen.push({ url: req.url ?? '', headers: req.headers });
      res.writeHead(200, {
        'content-type': 'application/json',
        'set-cookie': 'sid=upstream',
        authorization: 'Bearer leaked-user-oauth-token',
      });
      res.end('{"ok":true}');
    });
    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', () => r()));
    const upstreamPort = (upstream.address() as { port: number }).port;

    const mw = createGlassReefConnectProxyMiddleware({
      targetBaseUrl: `http://127.0.0.1:${upstreamPort}`,
      apiToken: LIVE_TOKEN_A,
    });
    const relay = http.createServer((req, res) =>
      mw(req, res, () => {
        res.writeHead(418);
        res.end();
      }),
    );
    await new Promise<void>((r) => relay.listen(0, '127.0.0.1', () => r()));
    const relayPort = (relay.address() as { port: number }).port;

    const rawGet = (p: string, headers: Record<string, string> = {}) =>
      new Promise<{ status: number; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: relayPort, path: p, method: 'GET', headers }, (res) => {
          res.resume();
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
        });
        req.on('error', reject);
        req.end();
      });

    try {
      const traversal = await rawGet('/api/connectors/../../internal/v1/ext-authz/etsy');
      expect(traversal.status).toBe(404);
      const encoded = await rawGet('/oauth/callback/%2E%2E/%2E%2E/internal/v1/approvals/verify');
      expect(encoded.status).toBe(404);
      expect(seen).toHaveLength(0);

      const ok = await rawGet('/api/connectors', {
        cookie: 'hermes_session=secret',
        authorization: 'Bearer client-supplied',
        'x-glassreef-internal-secret': 'guess',
        'x-glassreef-tenant-id': 'tenant_b',
        'x-forwarded-for': '1.2.3.4',
      });
      expect(ok.status).toBe(200);
      expect(ok.headers['set-cookie']).toBeUndefined();
      expect(ok.headers['authorization']).toBeUndefined();
      expect(ok.headers['content-security-policy']).toContain('sandbox');
      expect(ok.headers['x-content-type-options']).toBe('nosniff');

      expect(seen).toHaveLength(1);
      const forwarded = seen[0]!.headers;
      expect(seen[0]!.url).toBe('/api/connectors');
      expect(forwarded['cookie']).toBeUndefined();
      expect(forwarded['x-glassreef-internal-secret']).toBeUndefined();
      expect(forwarded['x-glassreef-tenant-id']).toBeUndefined();
      expect(forwarded['x-forwarded-for']).toBeUndefined();
      expect(forwarded['authorization']).toBe(`Bearer ${LIVE_TOKEN_A}`);
    } finally {
      await new Promise<void>((r) => relay.close(() => r()));
      await new Promise<void>((r) => upstream.close(() => r()));
    }
  });
});

describe('MCP connector harness hardening (C1, H7, H8)', () => {
  const servers: CuratedMcpServerInstance[] = [];
  afterEach(async () => {
    while (servers.length > 0) await servers.pop()?.stop();
  });

  const call = (port: number, body: string, headers: Record<string, string> = {}) =>
    fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer glassreef_sandbox_tok', ...headers },
      body,
    });

  it('refuses write/destructive tools when no approval verifier is configured (fail closed)', async () => {
    const etsy = createEtsyMcpServer();
    servers.push(etsy);
    const { port } = await etsy.start(0);
    const res = await call(
      port,
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'etsy_issue_refund', arguments: { receiptId: 1 } },
      }),
    );
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).toContain('verifier_not_configured');

    const read = await call(
      port,
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'etsy_list_open_orders' } }),
    );
    expect(read.status).toBe(200);
  });

  it('denies when the HTTP approval verifier is unreachable or the token is missing', async () => {
    const verifier = createHttpApprovalVerifier({
      glassreefConnectUrl: 'http://127.0.0.1:1',
      internalSecret: INTERNAL_SECRET,
      timeoutMs: 500,
    });
    expect(await verifier({ token: null, tenantId: 't', tool: 'x' })).toEqual({
      valid: false,
      reason: 'missing_token',
    });
    expect((await verifier({ token: 'tok', tenantId: 't', tool: 'x' })).valid).toBe(false);
  });

  it('returns JSON-RPC errors for malformed or oversized bodies instead of crashing', async () => {
    const gmail = createGmailMcpServer();
    servers.push(gmail);
    const { port } = await gmail.start(0);

    const bad = await call(port, '{"jsonrpc":');
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: number } }).error.code).toBe(-32700);

    const huge = await call(port, JSON.stringify({ pad: 'x'.repeat(1024 * 1024 + 10) }));
    expect(huge.status).toBe(413);

    // Server still alive afterwards.
    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(health.status).toBe(200);
  });

  it('rejects CR/LF header injection and invalid recipients in Gmail MIME', () => {
    expect(() => buildGmailRawMime('a@b.com\r\nBcc: spy@evil.com', 'hi', 'body')).toThrow(/invalid_header_value/);
    expect(() => buildGmailRawMime('a@b.com', 'hi\r\nBcc: spy@evil.com', 'body')).toThrow(/invalid_header_value/);
    expect(() => buildGmailRawMime('not-an-email', 'hi', 'body')).toThrow(/invalid_recipient/);
    const raw = Buffer.from(buildGmailRawMime('a@b.com, c@d.org', 'Café ☕', 'hello'), 'base64url').toString('utf8');
    expect(raw).toContain('To: a@b.com, c@d.org\r\n');
    expect(raw).toMatch(/Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=\r\n/);
    expect(raw).not.toContain('Bcc');
  });
});

describe('Blueprint compiler extAuthz internal secret (H5)', () => {
  it('emits x-glassreef-internal-secret on extAuthz when configured and rejects unsafe secrets', () => {
    const withSecret = compileGlassReefBlueprint(SMB_EXAMPLE_BLUEPRINT_FOR_TESTS, { internalSecret: INTERNAL_SECRET });
    expect(withSecret.agentgatewayYaml).toContain(`x-glassreef-internal-secret: '"${INTERNAL_SECRET}"'`);
    const without = compileGlassReefBlueprint(SMB_EXAMPLE_BLUEPRINT_FOR_TESTS);
    expect(without.agentgatewayYaml).not.toContain('x-glassreef-internal-secret');
    expect(() =>
      compileGlassReefBlueprint(SMB_EXAMPLE_BLUEPRINT_FOR_TESTS, { internalSecret: `bad'secret"value-123` }),
    ).toThrow(/internalSecret/);
  });
});
