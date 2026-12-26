// @vitest-environment node
import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createGlassReefConnectServer,
  createLocalMasterKeyWrapper,
  decryptEnvelopeString,
  encryptEnvelopeString,
  type GlassReefConnectInstance,
} from '../packages/glassreef-connect/src/index';

describe('glassreef-connect OAuth vault, extAuthz, and webhook verification', () => {
  let instance: GlassReefConnectInstance | null = null;

  afterEach(async () => {
    if (instance) {
      await instance.stop();
      instance = null;
    }
  });

  it('round-trips AES-256-GCM envelope encryption with per-row DEKs', () => {
    const wrapper = createLocalMasterKeyWrapper('test-master-secret-32-bytes-minimum');
    const a = encryptEnvelopeString('secret-token-value', wrapper);
    const b = encryptEnvelopeString('secret-token-value', wrapper);
    expect(a.dekEncrypted.equals(b.dekEncrypted)).toBe(false);
    expect(decryptEnvelopeString(a.dekEncrypted, a.ciphertext, wrapper)).toBe('secret-token-value');
  });

  it('runs full Sandbox OAuth -> extAuthz token swap -> needs_reauth 401 -> disconnect', async () => {
    let hotReloadCount = 0;
    instance = createGlassReefConnectServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      sandboxMode: true,
      webhookSecrets: { etsy: 'etsy-wh-secret' },
      onGatewayConfigChange: () => {
        hotReloadCount += 1;
      },
    });
    const { baseUrl } = await instance.start();

    // 1. JWKS & Profile JWT minting
    const jwksRes = await fetch(`${baseUrl}/.well-known/jwks.json`);
    expect(jwksRes.status).toBe(200);
    const jwks = (await jwksRes.json()) as { keys: Array<{ kid: string }> };
    expect(jwks.keys[0]?.kid).toBe('glassreef-connect-rs256-1');

    // 2. Start Sandbox OAuth for Etsy
    const startRes = await fetch(`${baseUrl}/api/connectors/etsy/oauth/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-glassreef-tenant-id': 'tenant_shop_1' },
      body: JSON.stringify({ returnUrl: 'http://localhost:5175' }),
    });
    expect(startRes.status).toBe(200);
    const started = (await startRes.json()) as { authorizeUrl: string; state: string; sandbox: boolean };
    expect(started.sandbox).toBe(true);

    // 3. Complete OAuth callback
    const cbRes = await fetch(
      `${baseUrl}/oauth/callback/etsy?code=sandbox_code_test1&state=${encodeURIComponent(started.state)}`,
      { headers: { accept: 'application/json' } },
    );
    expect(cbRes.status).toBe(200);
    const cbBody = (await cbRes.json()) as { ok: boolean; connection: { id: string; status: string } };
    expect(cbBody.ok).toBe(true);
    expect(cbBody.connection.status).toBe('connected');
    expect(hotReloadCount).toBe(1);

    // 4. extAuthz returns 200 + injected Authorization header
    const extRes = await fetch(`${baseUrl}/internal/v1/ext-authz/etsy`, {
      headers: { 'x-glassreef-tenant-id': 'tenant_shop_1' },
    });
    expect(extRes.status).toBe(200);
    expect(extRes.headers.get('authorization')).toMatch(/^Bearer glassreef_sandbox_etsy_/);

    // 5. Simulate expiry -> extAuthz blocks with 401 glassreef_connector_reauth_required
    const expRes = await fetch(
      `${baseUrl}/api/connectors/${encodeURIComponent(cbBody.connection.id)}/simulate-expire`,
      { method: 'POST', headers: { 'x-glassreef-tenant-id': 'tenant_shop_1' } },
    );
    expect(expRes.status).toBe(200);

    const extExpired = await fetch(`${baseUrl}/internal/v1/ext-authz/etsy`, {
      headers: { 'x-glassreef-tenant-id': 'tenant_shop_1' },
    });
    expect(extExpired.status).toBe(401);
    const expBody = (await extExpired.json()) as { error: string };
    expect(expBody.error).toBe('glassreef_connector_reauth_required');

    // 6. Webhook HMAC verification + deduplication
    const payload = JSON.stringify({ event: 'order.created', receipt_id: 4821 });
    const sig = `sha256=${crypto.createHmac('sha256', 'etsy-wh-secret').update(payload).digest('hex')}`;
    const badWh = await fetch(`${baseUrl}/webhooks/etsy`, {
      method: 'POST',
      headers: { 'x-hub-signature-256': 'sha256=bad' },
      body: payload,
    });
    expect(badWh.status).toBe(401);

    const okWh1 = await fetch(`${baseUrl}/webhooks/etsy`, {
      method: 'POST',
      headers: { 'x-hub-signature-256': sig, 'x-glassreef-delivery-id': 'deliv_1' },
      body: payload,
    });
    expect(okWh1.status).toBe(202);

    const okWhDup = await fetch(`${baseUrl}/webhooks/etsy`, {
      method: 'POST',
      headers: { 'x-hub-signature-256': sig, 'x-glassreef-delivery-id': 'deliv_1' },
      body: payload,
    });
    expect(okWhDup.status).toBe(200);
    expect(((await okWhDup.json()) as { duplicate?: boolean }).duplicate).toBe(true);

    // 7. Disconnect
    const delRes = await fetch(
      `${baseUrl}/api/connectors/${encodeURIComponent(cbBody.connection.id)}`,
      { method: 'DELETE', headers: { 'x-glassreef-tenant-id': 'tenant_shop_1' } },
    );
    expect(delRes.status).toBe(200);
  });

  it('blocks open redirects, guards internal endpoints with internalSecret, and fails closed on unconfigured webhooks', async () => {
    instance = createGlassReefConnectServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      sandboxMode: false,
      masterKey: crypto.randomBytes(32).toString('hex'),
      internalSecret: 'super-secret-internal-key',
      apiTokens: { 'live-api-token-0123456789abcdef': 'tenant_live' },
      refreshIntervalMs: 0,
    });
    const { baseUrl } = await instance.start();
    const authed = {
      'content-type': 'application/json',
      authorization: 'Bearer live-api-token-0123456789abcdef',
    };

    // Open redirect blocked
    const evilRedirect = await fetch(`${baseUrl}/api/connectors/etsy/oauth/start`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ returnUrl: 'https://evil.example/phish' }),
    });
    expect(evilRedirect.status).toBe(400);

    const protoRelRedirect = await fetch(`${baseUrl}/api/connectors/etsy/oauth/start`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ returnUrl: '//evil.example/phish' }),
    });
    expect(protoRelRedirect.status).toBe(400);

    const backslashRedirect = await fetch(`${baseUrl}/api/connectors/etsy/oauth/start`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ returnUrl: '/\\evil.example/phish' }),
    });
    expect(backslashRedirect.status).toBe(400);

    // Internal profile-jwt endpoint blocked without x-glassreef-internal-secret
    const unauthJwt = await fetch(`${baseUrl}/internal/v1/profile-jwt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profile: 'default' }),
    });
    expect(unauthJwt.status).toBe(403);

    // Succeeds with valid x-glassreef-internal-secret
    const okJwt = await fetch(`${baseUrl}/internal/v1/profile-jwt`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-glassreef-internal-secret': 'super-secret-internal-key',
      },
      body: JSON.stringify({ profile: 'default' }),
    });
    expect(okJwt.status).toBe(200);

    // Non-sandbox webhook fails closed when webhookSecret is not configured
    const unconfiguredWh = await fetch(`${baseUrl}/webhooks/etsy`, {
      method: 'POST',
      body: JSON.stringify({ event: 'order.created' }),
    });
    expect(unconfiguredWh.status).toBe(401);
  });
});
