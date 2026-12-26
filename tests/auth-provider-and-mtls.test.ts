// @vitest-environment node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { TLSSocket } from 'node:tls';
import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

import {
  DefaultGlassReefAuthProvider,
  getCustomAuthProvider,
  registerCustomAuthProvider,
  type GlassReefAuthProvider,
} from '@glassreef/core/lib/network/auth-provider';
import {
  HermesRestClient,
  fetchStatusAnonymously,
} from '@glassreef/core/lib/network/rest-client';
import {
  WebCredentialVault,
  redactSecrets,
} from '@glassreef/core/lib/security/credential-vault';
import {
  attachRelayToServer,
  createRelayServer,
  type RelayServerInstance,
} from '@glassreef/relay/index.js';

interface EphemeralMtlsPki {
  readonly caCertPem: string;
  readonly serverCertPem: string;
  readonly serverKeyPem: string;
  readonly clientCertPem: string;
  readonly clientKeyPem: string;
  readonly clientPfxBase64: string;
  readonly clientPfxPassphrase: string;
}

function generateEphemeralMtlsPki(): EphemeralMtlsPki {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glassreef-mtls-test-'));
  try {
    const caKey = path.join(tmpDir, 'ca.key');
    const caCert = path.join(tmpDir, 'ca.crt');
    const caSrl = path.join(tmpDir, 'ca.srl');
    const srvKey = path.join(tmpDir, 'srv.key');
    const srvCsr = path.join(tmpDir, 'srv.csr');
    const srvExt = path.join(tmpDir, 'srv.ext');
    const srvCert = path.join(tmpDir, 'srv.crt');
    const cliKey = path.join(tmpDir, 'cli.key');
    const cliCsr = path.join(tmpDir, 'cli.csr');
    const cliCert = path.join(tmpDir, 'cli.crt');
    const cliPfx = path.join(tmpDir, 'cli.p12');
    const passphrase = 'ephemeral-pass-secret';

    const runOpenssl = (args: string[]) => {
      execFileSync('openssl', args, { stdio: 'ignore' });
    };

    runOpenssl([
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      caKey,
      '-out',
      caCert,
      '-days',
      '1',
      '-subj',
      '/CN=GlassReefTestRootCA',
    ]);

    runOpenssl([
      'req',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      srvKey,
      '-out',
      srvCsr,
      '-subj',
      '/CN=127.0.0.1',
    ]);
    fs.writeFileSync(srvExt, 'subjectAltName=IP:127.0.0.1,DNS:localhost\n', 'utf8');
    runOpenssl([
      'x509',
      '-req',
      '-in',
      srvCsr,
      '-CA',
      caCert,
      '-CAkey',
      caKey,
      '-CAcreateserial',
      '-CAserial',
      caSrl,
      '-out',
      srvCert,
      '-days',
      '1',
      '-extfile',
      srvExt,
    ]);

    runOpenssl([
      'req',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      cliKey,
      '-out',
      cliCsr,
      '-subj',
      '/CN=glassreef-operator-client',
    ]);
    runOpenssl([
      'x509',
      '-req',
      '-in',
      cliCsr,
      '-CA',
      caCert,
      '-CAkey',
      caKey,
      '-CAserial',
      caSrl,
      '-out',
      cliCert,
      '-days',
      '1',
    ]);
    runOpenssl([
      'pkcs12',
      '-export',
      '-inkey',
      cliKey,
      '-in',
      cliCert,
      '-certfile',
      caCert,
      '-out',
      cliPfx,
      '-passout',
      `pass:${passphrase}`,
    ]);

    return {
      caCertPem: fs.readFileSync(caCert, 'utf8'),
      serverCertPem: fs.readFileSync(srvCert, 'utf8'),
      serverKeyPem: fs.readFileSync(srvKey, 'utf8'),
      clientCertPem: fs.readFileSync(cliCert, 'utf8'),
      clientKeyPem: fs.readFileSync(cliKey, 'utf8'),
      clientPfxBase64: fs.readFileSync(cliPfx).toString('base64'),
      clientPfxPassphrase: passphrase,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function listenOnLoopback(server: http.Server | https.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const addr = server.address() as AddressInfo | null;
      if (!addr) {
        reject(new Error('Failed to resolve bound port'));
        return;
      }
      resolve(addr.port);
    });
  });
}

function httpRequest(options: {
  port: number;
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ statusCode: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: options.port,
        method: options.method ?? 'GET',
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

describe('Tier-1 GlassReefAuthProvider & CredentialVault TLS persistence', () => {
  afterEach(() => {
    registerCustomAuthProvider(null);
  });

  it('resolves DefaultGlassReefAuthProvider headers and encrypts/redacts TLS credentials in WebCredentialVault', async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const vault = new WebCredentialVault(`ks_ap_${suffix}`, `vt_ap_${suffix}`);

    await vault.saveCredentials('srv-vault', {
      accessToken: 'vault-jwt-secret-123',
      customHeaders: { 'CF-Access-Client-Id': 'cf-id-99' },
      tls: {
        pfxBase64: 'MIIF0gIBAzCCBZcGCSqGSIb3DQEHAaCCBYgEggWE',
        pfxFileName: 'operator.p12',
        passphrase: 'super-secret-pfx-pass',
        caPem: '-----BEGIN CERTIFICATE-----\nTESTCA\n-----END CERTIFICATE-----',
      },
    });

    const loaded = await vault.loadCredentials('srv-vault');
    expect(loaded?.tls?.pfxFileName).toBe('operator.p12');
    expect(loaded?.tls?.passphrase).toBe('super-secret-pfx-pass');
    expect(redactSecrets('failed with super-secret-pfx-pass', ['super-secret-pfx-pass'])).toBe(
      'failed with [REDACTED]',
    );

    const defaultProvider = new DefaultGlassReefAuthProvider(vault);
    const headers = await defaultProvider.resolveHeaders('srv-vault');
    expect(headers).toEqual({
      'CF-Access-Client-Id': 'cf-id-99',
      Authorization: 'Bearer vault-jwt-secret-123',
    });
  });

  it('injects custom GlassReefAuthProvider headers & socket tickets while keeping fetchStatusAnonymously strictly anonymous', async () => {
    const customProvider: GlassReefAuthProvider = {
      resolveHeaders: async (serverId) => ({
        Authorization: `Bearer enterprise-jwt-for-${serverId}`,
        'X-Enterprise-Tenant': 'acme-prod',
        Cookie: 'must-be-dropped=1',
        Host: 'evil.example.com',
      }),
      mintSocketTicket: async (serverId, socketKind) => `byo-ticket-${serverId}-${socketKind}`,
    };

    registerCustomAuthProvider(customProvider);
    expect(getCustomAuthProvider()).toBe(customProvider);

    const observedCalls: Array<{ url: string; headers: Record<string, string> }> = [];
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      observedCalls.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      return new Response(JSON.stringify({ ok: true, auth_required: true, version: '1.0.6' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    // Phase 1 anonymous probe MUST NOT invoke or leak GlassReefAuthProvider headers
    await fetchStatusAnonymously('https://hermes.example.com', { fetchImpl: mockFetch });
    expect(observedCalls[0]?.headers['Authorization']).toBeUndefined();
    expect(observedCalls[0]?.headers['X-Enterprise-Tenant']).toBeUndefined();

    // Authenticated requests MUST carry sanitized GlassReefAuthProvider headers
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const vault = new WebCredentialVault(`ks_byo_${suffix}`, `vt_byo_${suffix}`);
    const client = new HermesRestClient({ fetchImpl: mockFetch, vault });
    const target = { id: 'srv-okta', baseUrl: 'https://hermes.example.com' };

    await client.fetchAuthenticatedStatus(target);
    expect(observedCalls[1]?.headers['Authorization']).toBe('Bearer enterprise-jwt-for-srv-okta');
    expect(observedCalls[1]?.headers['X-Enterprise-Tenant']).toBe('acme-prod');
    expect(observedCalls[1]?.headers['Cookie']).toBeUndefined();
    expect(observedCalls[1]?.headers['Host']).toBeUndefined();

    // Custom mintSocketTicket short-circuits HTTP ticket minting when non-null
    const ticket = await client.mintSocketTicket(target, 'glassreef');
    expect(ticket).toBe('byo-ticket-srv-okta-gateway');
    expect(observedCalls).toHaveLength(2);

    // Null fallback delegates to /api/webapp/socket-ticket carrying custom resolveHeaders
    registerCustomAuthProvider({
      resolveHeaders: () => ({ Authorization: 'Bearer fallback-jwt' }),
      mintSocketTicket: async () => null,
    });
    mockFetch.mockImplementationOnce(async (input, init) => {
      observedCalls.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      return new Response(JSON.stringify({ ok: true, ticket: 'server-minted-tkt' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const serverTicket = await client.mintSocketTicket(target);
    expect(serverTicket).toBe('server-minted-tkt');
    expect(observedCalls[2]?.headers['Authorization']).toBe('Bearer fallback-jwt');
  });
});

describe('@glassreef/relay per-target mTLS, Custom Root CA & secret redaction', () => {
  let pki: EphemeralMtlsPki;
  let mtlsUpstream: https.Server;
  let mtlsWss: WebSocketServer;
  let mtlsPort: number;
  let relay: RelayServerInstance;
  let relayPort: number;
  let lastVerifiedClientCn: string | undefined;
  let previousInternalTargetUrl: string | undefined;

  beforeAll(async () => {
    previousInternalTargetUrl = process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL;
    pki = generateEphemeralMtlsPki();

    mtlsUpstream = https.createServer(
      {
        key: pki.serverKeyPem,
        cert: pki.serverCertPem,
        ca: pki.caCertPem,
        requestCert: true,
        rejectUnauthorized: true,
      },
      (req, res) => {
        const tlsSocket = req.socket as TLSSocket;
        const peer = tlsSocket.getPeerCertificate();
        const rawCn = peer?.subject?.CN;
        lastVerifiedClientCn = Array.isArray(rawCn) ? rawCn[0] : rawCn;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            clientCn: lastVerifiedClientCn ?? null,
            path: req.url,
          }),
        );
      },
    );

    mtlsWss = new WebSocketServer({
      noServer: true,
      handleProtocols: (protocols) =>
        protocols.has('hermes-gateway-v1') ? 'hermes-gateway-v1' : false,
    });

    mtlsUpstream.on('upgrade', (req, socket, head) => {
      const tlsSocket = req.socket as TLSSocket;
      const peer = tlsSocket.getPeerCertificate();
      const rawCn = peer?.subject?.CN;
      const cn = Array.isArray(rawCn) ? rawCn[0] : rawCn;
      mtlsWss.handleUpgrade(req, socket, head, (ws) => {
        ws.on('message', (msg) => {
          ws.send(`mtls:${cn ?? 'anon'}:${msg.toString('utf8')}`);
        });
      });
    });

    mtlsPort = await listenOnLoopback(mtlsUpstream);
    process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL = `https://127.0.0.1:${mtlsPort}`;
    relay = createRelayServer({ pkceTtlMs: 15_000 });
    relayPort = await listenOnLoopback(relay.server);
  });

  afterAll(async () => {
    if (previousInternalTargetUrl === undefined) {
      delete process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL;
    } else {
      process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL = previousInternalTargetUrl;
    }
    await relay.close();
    mtlsWss.close();
    await new Promise<void>((resolve) => {
      mtlsUpstream.close(() => resolve());
      if (typeof mtlsUpstream.closeAllConnections === 'function') {
        mtlsUpstream.closeAllConnections();
      }
    });
  });

  it('rejects malformed TLS inputs, mixed pfx/pem, SSRF metadata IPs, and reserved headers', async () => {
    const invalidPayloads = [
      {
        serverId: 'bad-b64',
        baseUrl: `https://127.0.0.1:${mtlsPort}`,
        tls: { pfxBase64: '%%%not-base64%%%' },
      },
      {
        serverId: 'missing-key',
        baseUrl: `https://127.0.0.1:${mtlsPort}`,
        tls: { certPem: pki.clientCertPem },
      },
      {
        serverId: 'mixed-tls',
        baseUrl: `https://127.0.0.1:${mtlsPort}`,
        tls: {
          pfxBase64: pki.clientPfxBase64,
          certPem: pki.clientCertPem,
          keyPem: pki.clientKeyPem,
        },
      },
      {
        serverId: 'bad-ca',
        baseUrl: `https://127.0.0.1:${mtlsPort}`,
        tls: { caPem: 'not-a-pem-block' },
      },
      {
        serverId: 'ssrf-mtls',
        baseUrl: 'https://169.254.169.254',
        tls: { caPem: pki.caCertPem },
      },
      {
        serverId: 'ssrf-rfc1918',
        baseUrl: 'https://10.0.0.1:8443',
        tls: { caPem: pki.caCertPem },
      },
      {
        serverId: 'ssrf-wrong-port',
        baseUrl: `https://127.0.0.1:${mtlsPort + 1}`,
        tls: { caPem: pki.caCertPem },
      },
      {
        serverId: 'ssrf-ula',
        baseUrl: 'https://[fd00::1]:8443',
        tls: { caPem: pki.caCertPem },
      },
      {
        serverId: 'ssrf-v4mapped',
        baseUrl: 'https://[::ffff:7f00:1]/',
        tls: { caPem: pki.caCertPem },
      },
      {
        serverId: 'ssrf-local',
        baseUrl: 'https://internal.service.local',
        tls: { caPem: pki.caCertPem },
      },
    ];

    for (const payload of invalidPayloads) {
      const res = await httpRequest({
        port: relayPort,
        method: 'POST',
        path: '/api/relay/targets',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it('proxies HTTPS + WSS over per-target PEM and PKCS#12 mTLS agents, redacts all secrets on GET, and destroys agents on update/delete', async () => {
    // 1. Without mTLS / Custom CA, upstream TLS handshake fails cleanly with 502
    await httpRequest({
      port: relayPort,
      method: 'POST',
      path: '/api/relay/targets',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serverId: 'mtls-srv',
        baseUrl: `https://127.0.0.1:${mtlsPort}`,
      }),
    });
    const unauthRes = await httpRequest({
      port: relayPort,
      path: '/api/relay/mtls-srv/api/status',
    });
    expect(unauthRes.statusCode).toBe(502);

    // 2. Register with PEM client cert + key + custom Root CA
    const regPemRes = await httpRequest({
      port: relayPort,
      method: 'POST',
      path: '/api/relay/targets',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serverId: 'mtls-srv',
        baseUrl: `https://127.0.0.1:${mtlsPort}`,
        customHeaders: { 'CF-Access-Client-Secret': 'top-secret-header' },
        tls: {
          certPem: pki.clientCertPem,
          keyPem: pki.clientKeyPem,
          caPem: pki.caCertPem,
        },
      }),
    });
    expect(regPemRes.statusCode).toBe(200);
    const regSummary = JSON.parse(regPemRes.body) as Record<string, unknown>;
    expect(regSummary).toEqual({
      ok: true,
      serverId: 'mtls-srv',
      baseUrl: `https://127.0.0.1:${mtlsPort}`,
      hasClientCert: true,
      hasCustomCa: true,
    });

    // Verify GET /api/relay/targets and GET /api/relay/targets/:id NEVER leak TLS or header secrets
    const listRes = await httpRequest({ port: relayPort, path: '/api/relay/targets' });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.body).not.toContain('BEGIN');
    expect(listRes.body).not.toContain('top-secret-header');

    const singleRes = await httpRequest({ port: relayPort, path: '/api/relay/targets/mtls-srv' });
    expect(singleRes.statusCode).toBe(200);
    expect(JSON.parse(singleRes.body)).toEqual({
      ok: true,
      target: {
        serverId: 'mtls-srv',
        baseUrl: `https://127.0.0.1:${mtlsPort}`,
        hasClientCert: true,
        hasCustomCa: true,
      },
    });

    // Spy on the active https.Agent.destroy before updating to PKCS#12
    const firstAgent = relay.registry.get('mtls-srv')?.httpsAgent;
    expect(firstAgent).toBeDefined();
    const firstDestroySpy = vi.spyOn(firstAgent!, 'destroy');

    // HTTPS request succeeds through PEM mTLS agent
    const pemHttpRes = await httpRequest({
      port: relayPort,
      path: '/api/relay/mtls-srv/api/status',
    });
    expect(pemHttpRes.statusCode).toBe(200);
    expect(JSON.parse(pemHttpRes.body)).toMatchObject({
      ok: true,
      clientCn: 'glassreef-operator-client',
    });

    // 3. Re-register with PKCS#12 (.p12 base64 + passphrase) + custom Root CA -> destroys previous agent
    const regPfxRes = await httpRequest({
      port: relayPort,
      method: 'POST',
      path: '/api/relay/targets',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serverId: 'mtls-srv',
        baseUrl: `https://127.0.0.1:${mtlsPort}`,
        tls: {
          pfxBase64: pki.clientPfxBase64,
          passphrase: pki.clientPfxPassphrase,
          caPem: pki.caCertPem,
        },
      }),
    });
    expect(regPfxRes.statusCode).toBe(200);
    expect(firstDestroySpy).toHaveBeenCalledTimes(1);
    expect(regPfxRes.body).not.toContain(pki.clientPfxPassphrase);
    expect(regPfxRes.body).not.toContain(pki.clientPfxBase64.slice(0, 16));

    const secondAgent = relay.registry.get('mtls-srv')?.httpsAgent;
    expect(secondAgent).toBeDefined();
    const secondDestroySpy = vi.spyOn(secondAgent!, 'destroy');

    // WSS WebSocket upgrade succeeds through the PKCS#12 mTLS agent
    const ws = new WebSocket(
      `ws://127.0.0.1:${relayPort}/api/relay/mtls-srv/api/ws?profile=glassreef`,
      ['hermes-gateway-v1'],
    );
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    const wsEcho = await new Promise<string>((resolve) => {
      ws.once('message', (data) => resolve(data.toString('utf8')));
      ws.send('hello-mtls');
    });
    expect(wsEcho).toBe('mtls:glassreef-operator-client:hello-mtls');
    ws.close();

    // Deleting target destroys its https.Agent
    const delRes = await httpRequest({
      port: relayPort,
      method: 'DELETE',
      path: '/api/relay/targets/mtls-srv',
    });
    expect(delRes.statusCode).toBe(200);
    expect(secondDestroySpy).toHaveBeenCalledTimes(1);

    // Also verify attachRelayToServer helper mounts & detaches cleanly
    const bareServer = http.createServer();
    const handle = attachRelayToServer(bareServer);
    expect(handle.registry).toBeDefined();
    await handle.detach();
  });
});
