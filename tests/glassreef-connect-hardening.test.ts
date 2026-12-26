// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createLocalMasterKeyWrapper,
  decryptEnvelopeString,
  encryptEnvelopeString,
} from '../packages/glassreef-connect/src/crypto';
import { BudgetMeteringService } from '../packages/glassreef-connect/src/metering';
import { OAuthBroker } from '../packages/glassreef-connect/src/oauth';
import {
  PostgresConnectionStore,
  type PgClient,
  type PgQueryable,
} from '../packages/glassreef-connect/src/postgres-store';
import { SqliteConnectionStore } from '../packages/glassreef-connect/src/store';

describe('glassreef-connect production hardening (H2, H3, M3, H9)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('M3: binds AES-256-GCM envelopes to AAD and records kekId', () => {
    const wrapper = createLocalMasterKeyWrapper('test-master-secret-at-least-32-chars!!', 'kms-key-2026');
    expect(wrapper.kekId).toBe('kms-key-2026');

    const enc = encryptEnvelopeString('super-secret-oauth-token', wrapper, 'tenant_a:conn_1:access');
    expect(enc.kekId).toBe('kms-key-2026');

    expect(
      decryptEnvelopeString(enc.dekEncrypted, enc.ciphertext, wrapper, 'tenant_a:conn_1:access'),
    ).toBe('super-secret-oauth-token');

    // Cross-tenant or cross-column transplant must fail GCM authentication
    expect(() =>
      decryptEnvelopeString(enc.dekEncrypted, enc.ciphertext, wrapper, 'tenant_b:conn_1:access'),
    ).toThrow();
    expect(() =>
      decryptEnvelopeString(enc.dekEncrypted, enc.ciphertext, wrapper, 'tenant_a:conn_1:refresh'),
    ).toThrow();
    expect(() =>
      decryptEnvelopeString(enc.dekEncrypted, enc.ciphertext, wrapper),
    ).toThrow();
  });

  it('H2: serializes concurrent resolveFreshToken and refreshExpiringConnections into a single refresh', async () => {
    const store = new SqliteConnectionStore(':memory:');
    const wrapper = createLocalMasterKeyWrapper('test-master-secret-at-least-32-chars!!');
    const broker = new OAuthBroker({
      store,
      keyWrapper: wrapper,
      publicBaseUrl: 'https://connect.example.com',
      sandboxMode: false,
      env: {
        GLASSREEF_OAUTH_ETSY_CLIENT_ID: 'etsy-client',
        GLASSREEF_OAUTH_ETSY_CLIENT_SECRET: 'etsy-secret',
      },
    });

    const connId = 'conn_etsy_1';
    const accessEnv = encryptEnvelopeString('old_access', wrapper, `tenant_1:${connId}:access`);
    const refreshEnv = encryptEnvelopeString('single_use_rt_1', wrapper, `tenant_1:${connId}:refresh`);
    const packedRefresh = Buffer.concat([
      Buffer.from([refreshEnv.dekEncrypted.length >> 8, refreshEnv.dekEncrypted.length & 0xff]),
      refreshEnv.dekEncrypted,
      refreshEnv.ciphertext,
    ]);
    store.upsertConnection(
      {
        id: connId,
        tenantId: 'tenant_1',
        provider: 'etsy',
        externalAccountId: 'shop_1',
        accountLabel: 'Etsy Shop',
        grantedScopes: ['shops_r'],
        status: 'connected',
        lastRefreshedAt: new Date(Date.now() - 3600_000).toISOString(),
        lastErrorCode: null,
      },
      {
        connectionId: connId,
        tenantId: 'tenant_1',
        dekEncrypted: accessEnv.dekEncrypted,
        accessTokenEnc: accessEnv.ciphertext,
        refreshTokenEnc: packedRefresh,
        // Already expired so both resolveFreshToken and refreshExpiringConnections want to refresh
        expiresAt: new Date(Date.now() - 5_000).toISOString(),
      },
    );

    let fetchCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      fetchCalls += 1;
      await new Promise((r) => setTimeout(r, 30));
      return new Response(
        JSON.stringify({
          access_token: 'fresh_etsy_access',
          refresh_token: 'single_use_rt_2',
          expires_in: 3600,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const [resolved, refreshedCount] = await Promise.all([
      broker.resolveFreshToken('tenant_1', 'etsy'),
      broker.refreshExpiringConnections(10 * 60 * 1000),
    ]);

    expect(fetchCalls).toBe(1);
    expect(resolved?.accessToken).toBe('fresh_etsy_access');
    expect(refreshedCount).toBe(1);
    store.close();
  });

  it('H3: PostgresConnectionStore.withRefreshLock checks out a dedicated client and uses 64-bit advisory lock', async () => {
    const clientLog: string[] = [];
    let released = 0;
    const dedicatedClient: PgClient = {
      async query(sql: string) {
        clientLog.push(sql);
        return { rows: [], rowCount: 0 };
      },
      release() {
        released += 1;
      },
    };
    const pool: PgQueryable = {
      async query() {
        throw new Error('pool.query must not be called directly inside withRefreshLock');
      },
      async connect() {
        return dedicatedClient;
      },
    };

    const pgStore = new PostgresConnectionStore(pool);
    const out = await pgStore.withRefreshLock('conn_etsy_42', async (tx) => {
      await tx.query('SELECT 1');
      return 'ok';
    });
    expect(out).toBe('ok');
    expect(released).toBe(1);
    expect(clientLog).toEqual([
      'BEGIN',
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      'SELECT 1',
      'COMMIT',
    ]);

    // Failure path must ROLLBACK and still release the client
    clientLog.length = 0;
    await expect(
      pgStore.withRefreshLock('conn_etsy_42', async () => {
        throw new Error('upstream failed');
      }),
    ).rejects.toThrow('upstream failed');
    expect(released).toBe(2);
    expect(clientLog).toEqual([
      'BEGIN',
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      'ROLLBACK',
    ]);
  });

  it('H9: persists monthly USD usage ledger in SQLite across restarts', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glassreef-metering-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'connect.db');

    const exceededEvents: number[] = [];
    const store1 = new SqliteConnectionStore(dbPath);
    const metering1 = new BudgetMeteringService({
      persistence: store1,
      onBudgetExceeded: (s) => exceededEvents.push(s.spentUsd),
    });
    metering1.setTenantMonthlyCap('tenant_1', 10);

    metering1.recordUsage({
      tenantId: 'tenant_1',
      profile: 'default',
      model: 'claude-sonnet-5-5',
      tokensIn: 1000,
      tokensOut: 500,
      estimatedUsd: 4.5,
      timestamp: '2026-12-22T12:00:00Z',
    });
    store1.close();

    // Reopen fresh SQLite connection + BudgetMeteringService (simulating container restart)
    const store2 = new SqliteConnectionStore(dbPath);
    const metering2 = new BudgetMeteringService({
      persistence: store2,
      onBudgetExceeded: (s) => exceededEvents.push(s.spentUsd),
    });
    metering2.setTenantMonthlyCap('tenant_1', 10);

    const before = metering2.getStatus('tenant_1', '2026-12');
    expect(before.spentUsd).toBe(4.5);
    expect(before.tokensIn).toBe(1000);
    expect(before.tokensOut).toBe(500);
    expect(before.budgetExceeded).toBe(false);

    const after = metering2.recordUsage({
      tenantId: 'tenant_1',
      profile: 'order-scout',
      model: 'gemini-2.5-flash',
      tokensIn: 2000,
      tokensOut: 1000,
      estimatedUsd: 6.25,
      timestamp: '2026-12-22T14:00:00Z',
    });
    expect(after.spentUsd).toBe(10.75);
    expect(after.budgetExceeded).toBe(true);
    expect(after.byProfile['default']?.spentUsd).toBe(4.5);
    expect(after.byProfile['order-scout']?.spentUsd).toBe(6.25);
    expect(exceededEvents).toEqual([10.75]);
    store2.close();
  });
});
