import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hashApprovalArgs } from '../packages/glassreef-connect/src/approval-tokens';
import { hermesDb } from '@glassreef/core/lib/db/database';
import { tenantGuard } from '@glassreef/core/lib/db/tenant-guard';
import {
  ConnectorClient,
  computeApprovalArgsHash,
} from '@glassreef/core/lib/network/connectors-client';
import { gatewaySocketPool } from '@glassreef/core/lib/network/gateway-socket-pool';
import type { PendingDecisionDto } from '@glassreef/core/lib/protocol/dtos';
import {
  $activeServer,
  registerApprovalTokenMinter,
  respondToDecision,
} from '@glassreef/core/store';

describe('Human-Approval Token minting in @glassreef/core', () => {
  beforeEach(async () => {
    await hermesDb.servers.clear();
    await hermesDb.pendingDecisions.clear();
    $activeServer.set(null);
    registerApprovalTokenMinter(null);
  });

  afterEach(() => {
    registerApprovalTokenMinter(null);
    vi.restoreAllMocks();
  });

  it('computes canonical argsHash byte-identically to glassreef-connect hashApprovalArgs', async () => {
    const a = { z: 2, a: { y: 'hello', x: [1, { b: true, a: false }] } };
    const b = { a: { x: [1, { a: false, b: true }], y: 'hello' }, z: 2 };
    const webHashA = await computeApprovalArgsHash(a);
    const webHashB = await computeApprovalArgsHash(b);
    expect(webHashA).toBe(webHashB);
    expect(webHashA).toBe(hashApprovalArgs(a));
  });

  it('mints and attaches approval_token + argsHash when approving a governed tool decision', async () => {
    const { server } = await tenantGuard.createServer({
      name: 'Live Governed Server',
      baseUrl: 'https://factory.example.com',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
      activate: true,
    });
    $activeServer.set(server);

    const respondSpy = vi.fn();
    vi.spyOn(gatewaySocketPool, 'ensureSocket').mockResolvedValue({
      respondToServerRequest: respondSpy,
    } as never);

    const minter = vi.fn(async () => ({
      token: 'eyJ.fake.token',
      jti: 'apr_123',
      expiresAt: '2026-12-23T00:00:00.000Z',
    }));
    registerApprovalTokenMinter(minter);

    const decision: PendingDecisionDto = {
      request_id: 'req-1',
      rpc_id: 'rpc-1',
      card_id: 'card-42',
      profile: 'default',
      kind: 'approval',
      method: 'tool.approval',
      tool_name: 'etsy_issue_refund',
      arguments: { order_id: 'ord-9', amount: 25 },
    };

    await respondToDecision(decision, 'allow_once');

    expect(minter).toHaveBeenCalledTimes(1);
    expect(minter).toHaveBeenCalledWith({
      decision,
      tool: 'etsy_issue_refund',
      cardId: 'card-42',
      argsHash: hashApprovalArgs({ order_id: 'ord-9', amount: 25 }),
      choice: 'allow_once',
    });
    expect(respondSpy).toHaveBeenCalledWith('rpc-1', 'tool.approval', {
      decision: 'allow_once',
      approval_token: 'eyJ.fake.token',
      approval_jti: 'apr_123',
      approval_expires_at: '2026-12-23T00:00:00.000Z',
    });
  });

  it('does not mint on deny and fails closed when minting throws', async () => {
    const { server } = await tenantGuard.createServer({
      name: 'Live Governed Server',
      baseUrl: 'https://factory.example.com',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
      activate: true,
    });
    $activeServer.set(server);

    const respondSpy = vi.fn();
    vi.spyOn(gatewaySocketPool, 'ensureSocket').mockResolvedValue({
      respondToServerRequest: respondSpy,
    } as never);

    const failingMinter = vi.fn(async () => {
      throw new Error('approval mint service unavailable');
    });

    const decision: PendingDecisionDto = {
      request_id: 'req-2',
      rpc_id: 'rpc-2',
      profile: 'default',
      kind: 'approval',
      method: 'tool.approval',
      tool_name: 'gmail_send_message',
    };

    // Deny must not invoke the minter
    await respondToDecision(decision, 'deny', 'too risky', { mintApprovalToken: failingMinter });
    expect(failingMinter).not.toHaveBeenCalled();
    expect(respondSpy).toHaveBeenCalledWith('rpc-2', 'tool.approval', {
      decision: 'deny',
      reason: 'too risky',
    });

    // Approve must fail closed if the minter throws
    respondSpy.mockClear();
    await expect(
      respondToDecision(decision, 'allow_once', undefined, { mintApprovalToken: failingMinter }),
    ).rejects.toThrow('approval mint service unavailable');
    expect(respondSpy).not.toHaveBeenCalled();
  });

  it('ConnectorClient.mintApprovalToken posts to the configured approval endpoint', async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const client = new ConnectorClient({
      baseUrl: 'http://127.0.0.1:3100',
      tenantId: 'tenant-1',
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), body: String(init?.body ?? '') });
        return new Response(
          JSON.stringify({
            token: 'tok-abc',
            jti: 'apr_xyz',
            expiresAt: '2026-12-23T01:00:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof fetch,
    });

    const res = await client.mintApprovalToken({
      tool: 'stripe_create_refund',
      cardId: 'card-7',
      argsHash: 'deadbeef',
    });

    expect(res).toEqual({
      token: 'tok-abc',
      jti: 'apr_xyz',
      expiresAt: '2026-12-23T01:00:00.000Z',
    });
    expect(calls[0]?.url).toBe('http://127.0.0.1:3100/api/connectors/approvals/mint');
    expect(JSON.parse(calls[0]!.body)).toEqual({
      tool: 'stripe_create_refund',
      cardId: 'card-7',
      argsHash: 'deadbeef',
    });
  });
});
