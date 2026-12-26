// @vitest-environment node
import dns from 'node:dns';
import http from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import {
  createRelayServer,
  isBlockedHostname,
  isBlockedIpAddress,
  validateTargetUrl,
  type RelayServerInstance,
} from '@glassreef/relay/index.js';

interface RecordedUpstreamRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

interface RecordedWsHandshake {
  url: string;
  origin: string | undefined;
  cookie: string | undefined;
  protocol: string | undefined;
  customHeader: string | string[] | undefined;
}

function listenOnLoopback(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const addr = server.address() as AddressInfo | null;
      if (!addr) {
        reject(new Error('Failed to get bound port'));
        return;
      }
      resolve(addr.port);
    });
  });
}

function closeHttpServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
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

describe('Hermes local relay & loopback PKCE server', () => {
  let upstreamServer: http.Server;
  let upstreamWss: WebSocketServer;
  let upstreamPort: number;
  let relayInstance: RelayServerInstance;
  let relayPort: number;

  let lastUpstreamReq: RecordedUpstreamRequest | null = null;
  let lastWsHandshake: RecordedWsHandshake | null = null;
  let previousInternalTargetUrl: string | undefined;

  beforeAll(async () => {
    previousInternalTargetUrl = process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL;
    upstreamServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        lastUpstreamReq = {
          method: req.method ?? 'GET',
          url: req.url ?? '/',
          headers: req.headers,
          body,
        };

        if (req.url === '/api/redirect-same') {
          res.writeHead(302, { Location: '/api/status?from=redirect' });
          res.end();
          return;
        }
        if (req.url === '/api/redirect-external') {
          res.writeHead(302, { Location: 'https://evil.example/phish' });
          res.end();
          return;
        }

        const payload = JSON.stringify({
          ok: true,
          echoedBody: body,
          receivedUrl: req.url,
        });
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'inline',
          'Retry-After': '5',
          'Set-Cookie': 'upstream_secret=should_not_leak; HttpOnly',
          'Access-Control-Allow-Origin': '*',
          'X-Powered-By': 'mock-upstream',
        });
        res.end(payload);
      });
    });

    upstreamWss = new WebSocketServer({
      noServer: true,
      handleProtocols: (protocols) => {
        if (protocols.has('hermes-gateway-v1')) {
          return 'hermes-gateway-v1';
        }
        return false;
      },
    });

    upstreamServer.on('upgrade', (req, socket, head) => {
      lastWsHandshake = {
        url: req.url ?? '',
        origin: req.headers.origin,
        cookie: req.headers.cookie,
        protocol: req.headers['sec-websocket-protocol'],
        customHeader: req.headers['cf-access-client-id'],
      };
      upstreamWss.handleUpgrade(req, socket, head, (ws) => {
        ws.on('message', (data, isBinary) => {
          if (isBinary) {
            ws.send(data, { binary: true });
            return;
          }
          const text = data.toString('utf8');
          if (text === 'trigger-close') {
            ws.close(4001, 'custom-close');
            return;
          }
          ws.send(`echo:${text}`);
        });
      });
    });

    upstreamPort = await listenOnLoopback(upstreamServer);
    process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL = `http://127.0.0.1:${upstreamPort}`;

    relayInstance = createRelayServer({ pkceTtlMs: 30_000 });
    relayPort = await listenOnLoopback(relayInstance.server);
  });

  afterAll(async () => {
    if (previousInternalTargetUrl === undefined) {
      delete process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL;
    } else {
      process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL = previousInternalTargetUrl;
    }
    await relayInstance.close();
    upstreamWss.close();
    await closeHttpServer(upstreamServer);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports relay capabilities on GET /api/relay-capabilities', async () => {
    const res = await httpRequest({
      port: relayPort,
      path: '/api/relay-capabilities',
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      ok: true,
      relay: true,
      pkceLoopback: true,
    });
  });

  it('validates target URLs, blocks cloud metadata IPs, and rejects reserved custom headers', async () => {
    const badSchemes = ['file:///etc/passwd', 'ftp://example.com', 'javascript:alert(1)'];
    for (const baseUrl of badSchemes) {
      const res = await httpRequest({
        port: relayPort,
        method: 'POST',
        path: '/api/relay/targets',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverId: 'bad-scheme', baseUrl }),
      });
      expect(res.statusCode).toBe(400);
    }

    const metadataUrls = [
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://[::ffff:169.254.169.254]/',
    ];
    for (const baseUrl of metadataUrls) {
      const res = await httpRequest({
        port: relayPort,
        method: 'POST',
        path: '/api/relay/targets',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverId: 'ssrf-test', baseUrl }),
      });
      expect(res.statusCode).toBe(400);
    }

    const reservedHeaders = [
      'Authorization',
      'Cookie',
      'Host',
      'Content-Length',
      'Connection',
      'Transfer-Encoding',
      'Upgrade',
      'Sec-WebSocket-Protocol',
      'X-Hermes-Session-Token',
    ];
    for (const headerName of reservedHeaders) {
      const res = await httpRequest({
        port: relayPort,
        method: 'POST',
        path: '/api/relay/targets',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverId: 'reserved-hdr',
          baseUrl: `http://127.0.0.1:${upstreamPort}`,
          customHeaders: { [headerName]: 'forbidden' },
        }),
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it('strips browser provenance/cookie headers, forwards allowed & custom headers, and enforces sandbox CSP', async () => {
    const registerRes = await httpRequest({
      port: relayPort,
      method: 'POST',
      path: '/api/relay/targets',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serverId: 'srv-1',
        baseUrl: `http://127.0.0.1:${upstreamPort}`,
        customHeaders: {
          'CF-Access-Client-Id': 'client-id-123',
        },
      }),
    });
    expect(registerRes.statusCode).toBe(200);

    const payload = JSON.stringify({ hello: 'world' });
    const proxyRes = await httpRequest({
      port: relayPort,
      method: 'POST',
      path: '/api/relay/srv-1/api/sessions?limit=10',
      headers: {
        Origin: 'https://app.hermes.eidolonlabs.ai',
        Referer: 'https://app.hermes.eidolonlabs.ai/chat',
        Cookie: 'browser_session=secret_cookie',
        Forwarded: 'for=1.2.3.4',
        'X-Forwarded-For': '1.2.3.4',
        Authorization: 'Bearer token-abc',
        'X-Hermes-Session-Token': 'sess-xyz',
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: payload,
    });

    expect(proxyRes.statusCode).toBe(200);
    expect(lastUpstreamReq).not.toBeNull();
    expect(lastUpstreamReq?.url).toBe('/api/sessions?limit=10');
    expect(lastUpstreamReq?.body).toBe(payload);

    // Stripped browser provenance & hop-by-hop headers
    expect(lastUpstreamReq?.headers.origin).toBeUndefined();
    expect(lastUpstreamReq?.headers.referer).toBeUndefined();
    expect(lastUpstreamReq?.headers.cookie).toBeUndefined();
    expect(lastUpstreamReq?.headers.forwarded).toBeUndefined();
    expect(lastUpstreamReq?.headers['x-forwarded-for']).toBeUndefined();

    // Forwarded auth, content, and registered custom headers
    expect(lastUpstreamReq?.headers.authorization).toBe('Bearer token-abc');
    expect(lastUpstreamReq?.headers['x-hermes-session-token']).toBe('sess-xyz');
    expect(lastUpstreamReq?.headers['content-type']).toBe('application/json');
    expect(lastUpstreamReq?.headers.accept).toBe('application/json');
    expect(lastUpstreamReq?.headers['cf-access-client-id']).toBe('client-id-123');

    // Response security headers enforced
    expect(proxyRes.headers['content-security-policy']).toBe('sandbox');
    expect(proxyRes.headers['x-content-type-options']).toBe('nosniff');
    expect(proxyRes.headers['cache-control']).toBe('no-store');

    // Safe body-describing headers kept; dangerous upstream headers stripped
    expect(proxyRes.headers['content-type']).toContain('application/json');
    expect(proxyRes.headers['content-disposition']).toBe('inline');
    expect(proxyRes.headers['retry-after']).toBe('5');
    expect(proxyRes.headers['set-cookie']).toBeUndefined();
    expect(proxyRes.headers['access-control-allow-origin']).toBeUndefined();
    expect(proxyRes.headers['x-powered-by']).toBeUndefined();

    // Same-origin redirect rewritten under relay; cross-origin redirect rejected
    const sameRedirect = await httpRequest({
      port: relayPort,
      path: '/api/relay/srv-1/api/redirect-same',
    });
    expect(sameRedirect.statusCode).toBe(302);
    expect(sameRedirect.headers.location).toBe('/api/relay/srv-1/api/status?from=redirect');

    const extRedirect = await httpRequest({
      port: relayPort,
      path: '/api/relay/srv-1/api/redirect-external',
    });
    expect(extRedirect.statusCode).toBe(502);
  });

  it('relays WebSocket frames bidirectionally, rewrites Origin, and forwards Sec-WebSocket-Protocol', async () => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${relayPort}/api/relay/srv-1/api/ws?profile=atlas`,
      ['hermes-gateway-v1', 'hermes-gateway-ticket.tok999'],
      {
        headers: {
          Origin: 'https://app.hermes.eidolonlabs.ai',
          Cookie: 'browser_cookie=should_strip',
        },
      },
    );

    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    expect(ws.protocol).toBe('hermes-gateway-v1');
    expect(lastWsHandshake).not.toBeNull();
    expect(lastWsHandshake?.url).toBe('/api/ws?profile=atlas');
    expect(lastWsHandshake?.origin).toBe(`http://127.0.0.1:${upstreamPort}`);
    expect(lastWsHandshake?.cookie).toBeUndefined();
    expect(lastWsHandshake?.protocol).toContain('hermes-gateway-v1');
    expect(lastWsHandshake?.protocol).toContain('hermes-gateway-ticket.tok999');
    expect(lastWsHandshake?.customHeader).toBe('client-id-123');

    // Text frame relay
    const textReply = await new Promise<string>((resolve) => {
      ws.once('message', (data) => resolve(data.toString('utf8')));
      ws.send('ping-hermes');
    });
    expect(textReply).toBe('echo:ping-hermes');

    // Binary frame relay
    const binPayload = Buffer.from([1, 2, 3, 4]);
    const binReply = await new Promise<Buffer>((resolve) => {
      ws.once('message', (data) => resolve(Buffer.from(data as Buffer)));
      ws.send(binPayload);
    });
    expect(binReply.equals(binPayload)).toBe(true);

    // Close code propagation from upstream
    const closeInfo = await new Promise<{ code: number; reason: string }>((resolve) => {
      ws.once('close', (code, reason) => resolve({ code, reason: reason.toString('utf8') }));
      ws.send('trigger-close');
    });
    expect(closeInfo.code).toBe(4001);
    expect(closeInfo.reason).toBe('custom-close');

    // Deleting target removes it from registry
    const delRes = await httpRequest({
      port: relayPort,
      method: 'DELETE',
      path: '/api/relay/targets/srv-1',
    });
    expect(delRes.statusCode).toBe(200);
    expect(JSON.parse(delRes.body)).toEqual({ ok: true, deleted: true });

    const afterDelete = await httpRequest({
      port: relayPort,
      path: '/api/relay/srv-1/api/status',
    });
    expect(afterDelete.statusCode).toBe(404);
  });

  it('completes the loopback PKCE start, callback, poll, and delete lifecycle', async () => {
    const startRes = await httpRequest({
      port: relayPort,
      method: 'POST',
      path: '/api/relay/pkce/start',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: `http://127.0.0.1:${upstreamPort}`,
        codeChallenge: 'challenge-xyz-123',
        state: 'state-abc-456',
      }),
    });
    expect(startRes.statusCode).toBe(200);

    const started = JSON.parse(startRes.body) as {
      flowId: string;
      authorizeUrl: string;
      redirectUri: string;
    };
    expect(started.flowId).toBeTruthy();
    expect(started.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);

    const authUrl = new URL(started.authorizeUrl);
    expect(authUrl.pathname).toBe('/auth/native/authorize');
    expect(authUrl.searchParams.get('response_type')).toBe('code');
    expect(authUrl.searchParams.get('code_challenge')).toBe('challenge-xyz-123');
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authUrl.searchParams.get('redirect_uri')).toBe(started.redirectUri);
    expect(authUrl.searchParams.get('state')).toBe('state-abc-456');

    // Poll before callback -> pending
    const pendingRes = await httpRequest({
      port: relayPort,
      path: `/api/relay/pkce/poll/${encodeURIComponent(started.flowId)}`,
    });
    expect(pendingRes.statusCode).toBe(200);
    expect(JSON.parse(pendingRes.body)).toEqual({ status: 'pending' });

    // Deliver callback to ephemeral loopback listener
    const callbackUrl = new URL(started.redirectUri);
    const cbRes = await httpRequest({
      port: Number(callbackUrl.port),
      path: `${callbackUrl.pathname}?code=auth-code-789&state=state-abc-456`,
    });
    expect(cbRes.statusCode).toBe(200);
    expect(cbRes.headers['content-type']).toContain('text/html');
    expect(cbRes.body).toContain('Signed in');
    expect(cbRes.body).toContain('window.close()');

    // Poll after callback -> complete with code & state
    const completeRes = await httpRequest({
      port: relayPort,
      path: `/api/relay/pkce/poll/${encodeURIComponent(started.flowId)}`,
    });
    expect(completeRes.statusCode).toBe(200);
    expect(JSON.parse(completeRes.body)).toEqual({
      status: 'complete',
      code: 'auth-code-789',
      state: 'state-abc-456',
    });

    // Delete flow -> subsequent poll reports expired
    const deleteRes = await httpRequest({
      port: relayPort,
      method: 'DELETE',
      path: `/api/relay/pkce/${encodeURIComponent(started.flowId)}`,
    });
    expect(deleteRes.statusCode).toBe(200);
    expect(JSON.parse(deleteRes.body)).toEqual({ ok: true, deleted: true });

    const expiredRes = await httpRequest({
      port: relayPort,
      path: `/api/relay/pkce/poll/${encodeURIComponent(started.flowId)}`,
    });
    expect(expiredRes.statusCode).toBe(200);
    expect(JSON.parse(expiredRes.body)).toEqual({ status: 'expired' });
  });

  it('blocks private/RFC1918/loopback/link-local/CGNAT/ULA/IPv4-mapped IPs and internal hostnames', async () => {
    const blockedIps = [
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '100.127.255.254',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.254',
      '192.0.0.1',
      '192.0.2.1',
      '192.168.1.10',
      '198.18.0.1',
      '198.51.100.1',
      '203.0.113.1',
      '224.0.0.1',
      '240.0.0.1',
      '::',
      '[::]',
      '::1',
      '[::1]',
      '[::1%eth0]',
      '::ffff:127.0.0.1',
      '[::ffff:7f00:1]',
      '[::ffff:a9fe:a9fe]',
      '::10.0.0.1',
      '64:ff9b::1',
      '64:ff9b:1::1',
      'fc00::1',
      'fd00:ec2::254',
      'fe80::1%en0',
      '[fe80::1%eth0]',
      'ff02::1',
    ];
    for (const ip of blockedIps) {
      expect(isBlockedIpAddress(ip)).toBe(true);
    }

    const allowedIps = ['8.8.8.8', '1.1.1.1', '100.63.255.255', '172.32.0.1', '[2001:4860:4860::8888]', '::ffff:8.8.8.8'];
    for (const ip of allowedIps) {
      expect(isBlockedIpAddress(ip)).toBe(false);
    }

    const blockedHosts = [
      'localhost',
      'localhost.',
      'LOCALHOST.',
      'sub.localhost',
      'printer.local',
      'printer.local.',
      'metadata.google.internal',
      'metadata.google.internal.',
      'host.docker.internal',
      'router.localdomain',
      '1.0.0.127.in-addr.arpa',
      'control-plane',
      'postgres',
      'keycloak',
      'metadata',
    ];
    for (const host of blockedHosts) {
      expect(isBlockedHostname(host)).toBe(true);
    }
    expect(isBlockedHostname('hermes.example.com')).toBe(false);
    expect(isBlockedHostname('hermes.example.com.')).toBe(false);
    expect(isBlockedHostname('[2001:4860:4860::8888]')).toBe(false);

    const ssrfUrls = [
      'http://10.0.0.1:8080',
      'http://172.16.0.5:8080',
      'http://192.168.1.20:8080',
      'http://100.64.0.10:8080',
      `http://127.0.0.1:${upstreamPort + 1}`,
      'http://[::1]:8080',
      'http://[::ffff:127.0.0.1]:8080',
      'http://[::ffff:7f00:1]/',
      'http://[fd00:ec2::254]/',
      'http://[fc00::1]:8080/',
      'http://localhost./',
      'http://localhost:5432',
      'http://control-plane:8080',
      'http://postgres:5432',
      'http://printer.local/',
      'http://db.localdomain/',
      'http://1.0.0.127.in-addr.arpa/',
      'http://metadata.google.internal./',
    ];
    for (const baseUrl of ssrfUrls) {
      const targetRes = await httpRequest({
        port: relayPort,
        method: 'POST',
        path: '/api/relay/targets',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverId: 'ssrf-blocked', baseUrl }),
      });
      expect([baseUrl, targetRes.statusCode]).toEqual([baseUrl, 400]);

      const pkceRes = await httpRequest({
        port: relayPort,
        method: 'POST',
        path: '/api/relay/pkce/start',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl,
          codeChallenge: 'challenge-ssrf',
          state: 'state-ssrf',
        }),
      });
      expect([baseUrl, pkceRes.statusCode]).toEqual([baseUrl, 400]);
    }
  });

  it('scopes GLASSREEF_RELAY_PUBLIC_HOST / GLASSREEF_DEFAULT_API_URL strictly by origin & port and removes GLASSREEF_RELAY_LOOPBACK_HOST bypass', async () => {
    const prevPublicHost = process.env.GLASSREEF_RELAY_PUBLIC_HOST;
    const prevDefaultApi = process.env.GLASSREEF_DEFAULT_API_URL;
    const prevLoopbackHost = process.env.GLASSREEF_RELAY_LOOPBACK_HOST;

    try {
      delete process.env.GLASSREEF_DEFAULT_API_URL;
      process.env.GLASSREEF_RELAY_PUBLIC_HOST = 'localhost';
      process.env.GLASSREEF_RELAY_LOOPBACK_HOST = 'evil-loopback-override';

      // With GLASSREEF_RELAY_PUBLIC_HOST=localhost (no port) and no GLASSREEF_DEFAULT_API_URL, only default 80/443 ports match.
      expect(validateTargetUrl('http://localhost').hostname).toBe('localhost');
      expect(() => validateTargetUrl('http://localhost:5432')).toThrow();
      expect(() => validateTargetUrl('http://localhost:8081')).toThrow();

      // With GLASSREEF_DEFAULT_API_URL set, exact protocol + hostname + port are enforced.
      process.env.GLASSREEF_DEFAULT_API_URL = `http://localhost:${upstreamPort}`;
      expect(validateTargetUrl(`http://localhost:${upstreamPort}`).port).toBe(String(upstreamPort));
      expect(() => validateTargetUrl('http://localhost')).toThrow();
      expect(() => validateTargetUrl('http://localhost:5432')).toThrow();
      expect(() => validateTargetUrl(`https://localhost:${upstreamPort}`)).toThrow();

      // Registering the exact GLASSREEF_DEFAULT_API_URL succeeds and proxies through to GLASSREEF_RELAY_INTERNAL_TARGET_URL.
      const regRes = await httpRequest({
        port: relayPort,
        method: 'POST',
        path: '/api/relay/targets',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverId: 'public-origin-srv',
          baseUrl: `http://localhost:${upstreamPort}`,
        }),
      });
      expect(regRes.statusCode).toBe(200);

      const proxyRes = await httpRequest({
        port: relayPort,
        path: '/api/relay/public-origin-srv/api/status',
      });
      expect(proxyRes.statusCode).toBe(200);

      // Remove GLASSREEF_RELAY_INTERNAL_TARGET_URL -> GLASSREEF_RELAY_LOOPBACK_HOST must not allow localhost/127.0.0.1.
      const savedInternal = process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL;
      delete process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL;
      try {
        expect(() => validateTargetUrl(`http://localhost:${upstreamPort}`)).toThrow();
        expect(() => validateTargetUrl(`http://127.0.0.1:${upstreamPort}`)).toThrow();
      } finally {
        process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL = savedInternal;
      }

      await httpRequest({
        port: relayPort,
        method: 'DELETE',
        path: '/api/relay/targets/public-origin-srv',
      });
    } finally {
      if (prevPublicHost === undefined) delete process.env.GLASSREEF_RELAY_PUBLIC_HOST;
      else process.env.GLASSREEF_RELAY_PUBLIC_HOST = prevPublicHost;
      if (prevDefaultApi === undefined) delete process.env.GLASSREEF_DEFAULT_API_URL;
      else process.env.GLASSREEF_DEFAULT_API_URL = prevDefaultApi;
      if (prevLoopbackHost === undefined) delete process.env.GLASSREEF_RELAY_LOOPBACK_HOST;
      else process.env.GLASSREEF_RELAY_LOOPBACK_HOST = prevLoopbackHost;
    }
  });

  it('blocks DNS rebinding at HTTP and WebSocket connect time via ssrfSafeLookup', async () => {
    const regRes = await httpRequest({
      port: relayPort,
      method: 'POST',
      path: '/api/relay/targets',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serverId: 'rebind-srv',
        baseUrl: 'http://rebind-test.example:8080',
      }),
    });
    expect(regRes.statusCode).toBe(200);

    vi.spyOn(dns, 'lookup').mockImplementation(((
      _hostname: string,
      _options: unknown,
      cb?: (err: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void,
    ) => {
      const callback = typeof _options === 'function' ? (_options as typeof cb) : cb;
      callback?.(null, [
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ]);
    }) as unknown as typeof dns.lookup);

    const httpBlocked = await httpRequest({
      port: relayPort,
      path: '/api/relay/rebind-srv/api/status',
    });
    expect(httpBlocked.statusCode).toBe(502);
    expect(JSON.parse(httpBlocked.body)).toMatchObject({
      error: 'relay_unreachable',
    });

    const wsStatus = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${relayPort}/api/relay/rebind-srv/api/ws`);
      ws.once('unexpected-response', (_req, res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      ws.once('error', () => resolve(502));
      ws.once('open', () => {
        ws.close();
        resolve(101);
      });
    });
    expect(wsStatus).toBe(502);

    await httpRequest({
      port: relayPort,
      method: 'DELETE',
      path: '/api/relay/targets/rebind-srv',
    });
  });

  it('locks down /api/relay/targets*, reports relay:false + pkceLoopback:true, and isolates cookies when edge is off', async () => {
    const prevHost = process.env.HOST;
    const prevAllowTargets = process.env.GLASSREEF_RELAY_ALLOW_TARGETS;

    try {
      // 1. Register a target on loopback first, then simulate non-loopback proxy requests to verify cookie jar isolation.
      const regRes = await httpRequest({
        port: relayPort,
        method: 'POST',
        path: '/api/relay/targets',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverId: 'cookie-iso-srv',
          baseUrl: `http://127.0.0.1:${upstreamPort}`,
        }),
      });
      expect(regRes.statusCode).toBe(200);

      // Non-loopback (proxy header) request must NOT absorb upstream Set-Cookie into target.upstreamCookies.
      const proxiedRes = await httpRequest({
        port: relayPort,
        path: '/api/relay/cookie-iso-srv/api/status',
        headers: { 'X-Forwarded-For': '203.0.113.5' },
      });
      expect(proxiedRes.statusCode).toBe(200);
      expect(relayInstance.registry.get('cookie-iso-srv')?.upstreamCookies.size).toBe(0);

      // Loopback request DOES absorb cookie, and subsequent non-loopback request must NOT attach it.
      await httpRequest({
        port: relayPort,
        path: '/api/relay/cookie-iso-srv/api/status',
      });
      expect(relayInstance.registry.get('cookie-iso-srv')?.upstreamCookies.get('upstream_secret')).toBe(
        'should_not_leak',
      );

      await httpRequest({
        port: relayPort,
        path: '/api/relay/cookie-iso-srv/api/status',
        headers: { 'X-Forwarded-For': '203.0.113.5' },
      });
      expect(lastUpstreamReq?.headers.cookie).toBeUndefined();

      // 2. Proxy headers or non-loopback Host block all target management routes with 403.
      const proxyHeadersList: ReadonlyArray<Record<string, string>> = [
        { 'X-Forwarded-For': '203.0.113.10' },
        { 'X-Real-IP': '203.0.113.10' },
        { 'CF-Connecting-IP': '203.0.113.10' },
        { 'True-Client-IP': '203.0.113.10' },
        { Via: '1.1 proxy' },
        { Host: 'glassreef.example.com' },
      ];
      for (const proxyHeader of proxyHeadersList) {
        const listForbidden = await httpRequest({
          port: relayPort,
          path: '/api/relay/targets',
          headers: proxyHeader,
        });
        expect(listForbidden.statusCode).toBe(403);
        expect(JSON.parse(listForbidden.body)).toMatchObject({ error: 'relay_targets_forbidden' });
      }

      // 3. Wildcard HOST bind (0.0.0.0, ::, 0:0:0:0:0:0:0:0) locks down targets and reports relay:false,
      //    while keeping pkceLoopback:true when GLASSREEF_RELAY_INTERNAL_TARGET_URL + loopback Host + no proxy headers.
      for (const wildcard of ['0.0.0.0', '::', '0:0:0:0:0:0:0:0']) {
        process.env.HOST = wildcard;
        for (const [method, reqPath] of [
          ['GET', '/api/relay/targets'],
          ['GET', '/api/relay/targets/cookie-iso-srv'],
          ['POST', '/api/relay/targets'],
          ['DELETE', '/api/relay/targets/cookie-iso-srv'],
        ] as const) {
          const forbidden = await httpRequest({
            port: relayPort,
            method,
            path: reqPath,
            headers: { 'Content-Type': 'application/json' },
            body: method === 'POST' ? JSON.stringify({ serverId: 'x', baseUrl: `http://127.0.0.1:${upstreamPort}` }) : undefined,
          });
          expect([wildcard, method, reqPath, forbidden.statusCode]).toEqual([wildcard, method, reqPath, 403]);
        }

        const capsDirect = await httpRequest({
          port: relayPort,
          path: '/api/relay-capabilities',
          headers: { Host: `localhost:${relayPort}` },
        });
        expect(capsDirect.statusCode).toBe(200);
        expect(JSON.parse(capsDirect.body)).toEqual({
          ok: true,
          relay: false,
          pkceLoopback: true,
        });

        const capsProxied = await httpRequest({
          port: relayPort,
          path: '/api/relay-capabilities',
          headers: { Host: `localhost:${relayPort}`, 'X-Forwarded-For': '203.0.113.10' },
        });
        expect(capsProxied.statusCode).toBe(200);
        expect(JSON.parse(capsProxied.body)).toEqual({
          ok: true,
          relay: false,
          pkceLoopback: false,
        });

        const capsHttpsProxy = await httpRequest({
          port: relayPort,
          path: '/api/relay-capabilities',
          headers: { Host: 'glassreef.example.com', 'X-Forwarded-Proto': 'https' },
        });
        expect(capsHttpsProxy.statusCode).toBe(200);
        expect(JSON.parse(capsHttpsProxy.body)).toEqual({
          ok: true,
          relay: false,
          pkceLoopback: true,
        });
      }

      delete process.env.HOST;
      process.env.GLASSREEF_RELAY_ALLOW_TARGETS = 'false';
      const optOutRes = await httpRequest({ port: relayPort, path: '/api/relay/targets' });
      expect(optOutRes.statusCode).toBe(403);
      const optOutCaps = await httpRequest({ port: relayPort, path: '/api/relay-capabilities' });
      expect(JSON.parse(optOutCaps.body)).toMatchObject({ ok: true, relay: false });
    } finally {
      if (prevHost === undefined) delete process.env.HOST;
      else process.env.HOST = prevHost;
      if (prevAllowTargets === undefined) delete process.env.GLASSREEF_RELAY_ALLOW_TARGETS;
      else process.env.GLASSREEF_RELAY_ALLOW_TARGETS = prevAllowTargets;
      await httpRequest({
        port: relayPort,
        method: 'DELETE',
        path: '/api/relay/targets/cookie-iso-srv',
      });
    }
  });

  it('allows WebSocket upgrades when GLASSREEF_RELAY_INTERNAL_TARGET_URL uses a hostname (e.g. localhost or control-plane)', async () => {
    const prevInternal = process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL;
    const prevDefaultApi = process.env.GLASSREEF_DEFAULT_API_URL;
    try {
      process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL = `http://localhost:${upstreamPort}`;
      process.env.GLASSREEF_DEFAULT_API_URL = `http://localhost:${upstreamPort}`;

      const regRes = await httpRequest({
        port: relayPort,
        method: 'POST',
        path: '/api/relay/targets',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverId: 'internal-hostname-ws',
          baseUrl: `http://localhost:${upstreamPort}`,
        }),
      });
      expect(regRes.statusCode).toBe(200);

      const wsStatus = await new Promise<number>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${relayPort}/api/relay/internal-hostname-ws/api/ws`);
        ws.once('unexpected-response', (_req, res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        ws.once('error', () => resolve(502));
        ws.once('open', () => {
          ws.close();
          resolve(101);
        });
      });
      expect(wsStatus).toBe(101);
    } finally {
      if (prevInternal === undefined) delete process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL;
      else process.env.GLASSREEF_RELAY_INTERNAL_TARGET_URL = prevInternal;
      if (prevDefaultApi === undefined) delete process.env.GLASSREEF_DEFAULT_API_URL;
      else process.env.GLASSREEF_DEFAULT_API_URL = prevDefaultApi;
      await httpRequest({
        port: relayPort,
        method: 'DELETE',
        path: '/api/relay/targets/internal-hostname-ws',
      });
    }
  });
});
