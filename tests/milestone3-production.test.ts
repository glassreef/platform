// @vitest-environment node
import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createGlassReefConnectServer,
  createCachedKmsWrapper,
  PostgresConnectionStore,
  type GlassReefConnectInstance,
  type PgQueryable,
} from '../packages/glassreef-connect/src/index';
import { createEtsyMcpServer } from '../packages/mcp-connectors/src/connectors';
import type { CuratedMcpServerInstance } from '../packages/mcp-connectors/src/harness';

describe('Milestone 3: Human-Approval Tokens, USD Metering, Postgres Store & KMS Cache', () => {
  let connect: GlassReefConnectInstance | null = null;
  let etsy: CuratedMcpServerInstance | null = null;

  afterEach(async () => {
    if (etsy) {
      await etsy.stop();
      etsy = null;
    }
    if (connect) {
      await connect.stop();
      connect = null;
    }
  });

  it('enforces single-use RS256 Human-Approval Tokens on destructive MCP tools and blocks replays', async () => {
    connect = createGlassReefConnectServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      sandboxMode: true,
      internalSecret: 'm3-internal-secret',
      refreshIntervalMs: 0,
    });
    const { baseUrl } = await connect.start();

    etsy = createEtsyMcpServer({
      approvalVerifier: async ({ token, tenantId, tool }) => {
        const res = await fetch(`${baseUrl}/internal/v1/approvals/verify`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-glassreef-internal-secret': 'm3-internal-secret',
          },
          body: JSON.stringify({ token, tenantId, tool }),
        });
        return (await res.json()) as { valid: boolean; reason?: string };
      },
    });
    const { port: etsyPort } = await etsy.start(0);
    const mcpUrl = `http://127.0.0.1:${etsyPort}/mcp`;
    const sandboxToken = 'glassreef_sandbox_etsy_token';

    // 1. Read tool works with zero approval token
    const readRes = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${sandboxToken}`,
        'x-glassreef-tenant-id': 'tenant_smb',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'etsy_list_open_orders', arguments: {} },
      }),
    });
    expect(readRes.status).toBe(200);

    // 2. Destructive tool without approval token -> 403 glassreef_human_approval_required:missing_token
    const noApproval = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${sandboxToken}`,
        'x-glassreef-tenant-id': 'tenant_smb',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'etsy_issue_refund', arguments: { receiptId: 4821 } },
      }),
    });
    expect(noApproval.status).toBe(403);
    const noApprovalBody = (await noApproval.json()) as { error: { code: number; message: string } };
    expect(noApprovalBody.error.code).toBe(-32003);
    expect(noApprovalBody.error.message).toContain('missing_token');

    // 3. Mint single-use approval token for etsy_issue_refund
    const mintRes = await fetch(`${baseUrl}/api/connectors/approvals/mint`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-glassreef-tenant-id': 'tenant_smb' },
      body: JSON.stringify({ tool: 'etsy_issue_refund', cardId: 'card_4821', approvedBy: 'mark' }),
    });
    expect(mintRes.status).toBe(200);
    const minted = (await mintRes.json()) as { token: string; jti: string };

    // 4. First use succeeds (200)
    const approvedCall = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${sandboxToken}`,
        'x-glassreef-tenant-id': 'tenant_smb',
        'x-glassreef-approval-token': minted.token,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'etsy_issue_refund', arguments: { receiptId: 4821 } },
      }),
    });
    expect(approvedCall.status).toBe(200);
    const approvedText = JSON.stringify(await approvedCall.json());
    expect(approvedText).toContain('refund_submitted');

    // 5. Replaying the exact same approval token -> 403 replayed
    const replayCall = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${sandboxToken}`,
        'x-glassreef-tenant-id': 'tenant_smb',
        'x-glassreef-approval-token': minted.token,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'etsy_issue_refund', arguments: { receiptId: 4821 } },
      }),
    });
    expect(replayCall.status).toBe(403);
    const replayBody = (await replayCall.json()) as { error: { message: string } };
    expect(replayBody.error.message).toContain('replayed');
  });

  it('tracks monthly USD spend, triggers onBudgetExceeded, and blocks extAuthz with 429', async () => {
    let exceededTriggered = false;
    connect = createGlassReefConnectServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      sandboxMode: true,
      refreshIntervalMs: 0,
      onBudgetExceeded: () => {
        exceededTriggered = true;
      },
    });
    const { baseUrl } = await connect.start();
    connect.metering.setTenantMonthlyCap('tenant_budget', 10.0);

    // Connect Etsy in sandbox
    const started = connect.oauth.startOAuth({ tenantId: 'tenant_budget', provider: 'etsy' });
    await connect.oauth.completeCallback({ provider: 'etsy', code: 'sandbox_code_b', state: started.state });

    // Record $6.50 -> under cap
    const r1 = await fetch(`${baseUrl}/internal/v1/usage/record`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tenantId: 'tenant_budget',
        profile: 'order-scout',
        model: 'gemini-2.5-flash',
        tokensIn: 50000,
        tokensOut: 10000,
        estimatedUsd: 6.5,
      }),
    });
    expect(r1.status).toBe(200);
    expect(exceededTriggered).toBe(false);

    // Record $4.00 -> exceeds $10.00 cap
    const r2 = await fetch(`${baseUrl}/internal/v1/usage/record`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tenantId: 'tenant_budget',
        profile: 'default',
        model: 'claude-sonnet-5-5',
        tokensIn: 20000,
        tokensOut: 8000,
        estimatedUsd: 4.0,
      }),
    });
    expect(r2.status).toBe(429);
    expect(exceededTriggered).toBe(true);

    // extAuthz now returns 429 glassreef_budget_exceeded
    const extBlocked = await fetch(`${baseUrl}/internal/v1/ext-authz/etsy`, {
      headers: { 'x-glassreef-tenant-id': 'tenant_budget' },
    });
    expect(extBlocked.status).toBe(429);
    const extBody = (await extBlocked.json()) as { error: string };
    expect(extBody.error).toBe('glassreef_budget_exceeded');
  });

  it('executes PostgresConnectionStore advisory lock and caches KMS DEK unwraps', async () => {
    const queries: string[] = [];
    const mockPg: PgQueryable = {
      async query(sql) {
        queries.push(sql.trim());
        return { rows: [], rowCount: 1 };
      },
    };
    const pgStore = new PostgresConnectionStore(mockPg);
    await pgStore.migrate();
    await pgStore.withRefreshLock('conn_etsy_1', async () => 'refreshed');
    const firstDelivery = await pgStore.recordWebhookDelivery('etsy', 'deliv_99');

    expect(firstDelivery).toBe(true);
    expect(queries.some((q) => q.includes('CREATE TABLE IF NOT EXISTS connections'))).toBe(true);
    expect(queries.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(true);
    expect(queries).toContain('COMMIT');

    // KMS DEK unwrap cache hits after first unwrap
    let unwrapCalls = 0;
    const cachedKms = createCachedKmsWrapper({
      providerName: 'aws-kms-mock',
      async wrapKey(dek) {
        return Buffer.concat([Buffer.from('kms:'), dek]);
      },
      async unwrapKey(wrapped) {
        unwrapCalls += 1;
        return wrapped.subarray(4);
      },
    });
    const dek = crypto.randomBytes(32);
    const wrapped = await cachedKms.wrapKey(dek);
    const u1 = await cachedKms.unwrapKey(wrapped);
    const u2 = await cachedKms.unwrapKey(wrapped);
    expect(u1.equals(dek)).toBe(true);
    expect(u2.equals(dek)).toBe(true);
    expect(unwrapCalls).toBe(1);
  });
});
