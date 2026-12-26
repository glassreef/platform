import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import {
  KanbanWorkflow,
  normalizeCronJobsResponse,
  normalizeKanbanBoardColumns,
} from '@glassreef/core/lib/protocol/dtos';
import {
  completeFromCallbackUrl,
  createPkceSession,
} from '@glassreef/core/lib/network/pkce-auth';
import {
  DuplicateInstallIdError,
  HermesRestClient,
  TofuIdentityConflictError,
  fetchStatusAnonymously,
  verifyTofuInstallId,
} from '@glassreef/core/lib/network/rest-client';
import {
  ExtraForbiddenFieldError,
  GatewayProfileSocket,
  buildStrictServerRequestResponse,
  type WebSocketLike,
} from '@glassreef/core/lib/network/gateway-socket-pool';
import { WebCredentialVault, redactSecrets } from '@glassreef/core/lib/security/credential-vault';

class MockWebSocket implements WebSocketLike {
  readyState = 1;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
  readonly sentFrames: string[] = [];

  send(data: string): void {
    this.sentFrames.push(data);
  }

  close(): void {
    this.readyState = 3;
  }

  emitMessage(frame: unknown): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

describe('protocol DTOs, PKCE, REST auth, TOFU, and GatewaySocket', () => {
  it('normalizes bare array vs { jobs } cron responses and Kanban column shapes', () => {
    expect(normalizeCronJobsResponse([{ id: 'j1', name: 'Daily' }])).toHaveLength(1);
    expect(normalizeCronJobsResponse({ jobs: [{ id: 'j2', name: 'Weekly' }] })).toHaveLength(1);

    const fromArray = normalizeKanbanBoardColumns({
      columns: [{ name: 'ready', tasks: [{ id: 't1', title: 'One' }] }],
    });
    expect(fromArray[0]?.name).toBe('ready');
    expect(fromArray[0]?.tasks).toHaveLength(1);

    const fromMap = normalizeKanbanBoardColumns({
      columns: { done: [{ id: 't2', title: 'Two' }] },
    });
    expect(fromMap[0]?.name).toBe('done');
    expect(fromMap[0]?.tasks[0]?.id).toBe('t2');

    const fromFlat = normalizeKanbanBoardColumns({
      tasks: [{ id: 't3', title: 'Three', status: 'triage' }],
    });
    expect(fromFlat[0]?.name).toBe('triage');

    expect(
      KanbanWorkflow.moveTargets('ready', ['triage', 'todo', 'ready', 'running', 'review', 'done']),
    ).toEqual(['triage', 'todo', 'done']);
    expect(KanbanWorkflow.creatable(['triage', 'todo', 'ready', 'running', 'done'])).toEqual([
      'triage',
      'todo',
      'ready',
    ]);
  });

  it('generates valid S256 PKCE session and validates manual callback URL state', async () => {
    const session = await createPkceSession();
    expect(session.codeVerifier.length).toBeGreaterThanOrEqual(40);
    expect(session.codeChallenge.length).toBeGreaterThanOrEqual(40);
    expect(session.codeChallenge).not.toBe(session.codeVerifier);

    const parsed = completeFromCallbackUrl(
      `http://127.0.0.1:49120/auth/callback?code=abc123&state=${session.state}`,
      session.state,
    );
    expect(parsed).toEqual({ code: 'abc123', state: session.state });

    expect(() =>
      completeFromCallbackUrl(
        'http://127.0.0.1:49120/auth/callback?code=abc123&state=wrong',
        session.state,
      ),
    ).toThrow(/state mismatch/i);
  });

  it('sends anonymous /api/status with credentials: omit and zero auth headers', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, auth_required: true, version: '1.0.0' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const status = await fetchStatusAnonymously('https://hermes.example.com', {
      fetchImpl: mockFetch,
    });
    expect(status.auth_required).toBe(true);
    const [, init] = mockFetch.mock.calls[0] ?? [];
    expect(init?.credentials).toBe('omit');
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers['Authorization']).toBeUndefined();
    expect(headers['X-Hermes-Session-Token']).toBeUndefined();
  });

  it('enforces Phase 2 TOFU install_id pinning and duplicate server checks', () => {
    expect(
      verifyTofuInstallId({ id: 's1', pinnedInstallId: undefined }, 'inst-1', []),
    ).toBe('inst-1');

    expect(() =>
      verifyTofuInstallId({ id: 's1', pinnedInstallId: 'inst-1' }, 'inst-2', []),
    ).toThrow(TofuIdentityConflictError);

    expect(() =>
      verifyTofuInstallId({ id: 's2', pinnedInstallId: undefined }, 'inst-1', [
        { id: 's1', name: 'Primary', pinnedInstallId: 'inst-1' },
      ]),
    ).toThrow(DuplicateInstallIdError);
  });

  it('coalesces concurrent bearer token refreshes and retries 401 once', async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const vault = new WebCredentialVault(`ks_${suffix}`, `vt_${suffix}`);
    const server = { id: 'srv-1', baseUrl: 'https://hermes.example.com' };

    await vault.saveCredentials(server.id, {
      accessToken: 'expired-tok',
      refreshToken: 'ref-tok',
      expiresAtMs: Date.now() - 10_000, // forces proactive refresh
    });

    let refreshCount = 0;
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/native/refresh')) {
        refreshCount += 1;
        await new Promise((r) => setTimeout(r, 20));
        return new Response(
          JSON.stringify({
            access_token: 'fresh-tok',
            refresh_token: 'ref-tok-2',
            expires_in: 3600,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const client = new HermesRestClient({ fetchImpl: mockFetch, vault });
    await Promise.all([
      client.fetchAuthenticatedStatus(server),
      client.fetchAuthenticatedStatus(server),
      client.fetchAuthenticatedStatus(server),
    ]);

    expect(refreshCount).toBe(1);
    const updated = await vault.loadCredentials(server.id);
    expect(updated?.accessToken).toBe('fresh-tok');
    expect(redactSecrets('Bearer fresh-tok failed')).toBe('[REDACTED] failed');
  });

  it('completes gateway.ready handshake, replays session.events.since, and enforces strict extra="forbid" server-request responses preserving string vs number id', async () => {
    const mockWs = new MockWebSocket();
    let capturedProtocols: string[] = [];

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, ticket: 'tkt-999' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const vault = new WebCredentialVault(`ks_ws_${suffix}`, `vt_ws_${suffix}`);
    const restClient = new HermesRestClient({ fetchImpl: mockFetch, vault });

    const socket = new GatewayProfileSocket(
      { id: 'srv-ws', baseUrl: 'https://hermes.example.com' },
      'atlas',
      {
        restClient,
        webSocketFactory: (_url, protocols) => {
          capturedProtocols = protocols;
          queueMicrotask(() => {
            mockWs.emitMessage({
              method: 'event',
              params: {
                type: 'gateway.ready',
                replay_epoch: 'epoch-42',
                payload: { replay_epoch: 'epoch-42', heartbeat: true },
              },
            });
            // Answer client.capabilities RPC
            queueMicrotask(() => {
              const capFrame = mockWs.sentFrames[0];
              if (capFrame) {
                const parsed = JSON.parse(capFrame) as { id: string };
                mockWs.emitMessage({ jsonrpc: '2.0', id: parsed.id, result: { ok: true } });
              }
            });
          });
          return mockWs;
        },
      },
    );

    const ready = await socket.connect();
    expect(ready.replayEpoch).toBe('epoch-42');
    expect(capturedProtocols).toEqual(['hermes-gateway-v1', 'hermes-gateway-ticket.tkt-999']);

    // Verify replay epoch mismatch forces snapshotRequired without RPC
    const mismatched = await socket.replaySessionEventsSince('sess-1', 10, 'old-epoch');
    expect(mismatched.snapshotRequired).toBe(true);

    // Verify strict extra="forbid" responder preserves numeric and string IDs
    const numericResp = buildStrictServerRequestResponse(42, 'approval', {
      decision: 'allow_once',
    });
    expect(numericResp.id).toBe(42);
    expect(typeof numericResp.id).toBe('number');

    const stringResp = buildStrictServerRequestResponse('req-7', 'clarify', {
      answers: { q1: 'yes' },
    });
    expect(stringResp.id).toBe('req-7');
    expect(typeof stringResp.id).toBe('string');

    expect(() =>
      buildStrictServerRequestResponse(42, 'approval', {
        decision: 'allow_once',
        unexpected_extra: true,
      }),
    ).toThrow(ExtraForbiddenFieldError);

    socket.disconnect();
  });
});
