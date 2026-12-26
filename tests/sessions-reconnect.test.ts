import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GatewayProfileSocket,
  gatewaySocketPool,
  type WebSocketLike,
} from '@glassreef/core/lib/network/gateway-socket-pool';
import { HermesRestClient } from '@glassreef/core/lib/network/rest-client';
import { tenantGuard } from '@glassreef/core/lib/db/tenant-guard';
import { $activeServer } from '@glassreef/core/store/servers-store';
import { sendMessage, stopActiveTurn } from '@glassreef/core/store/sessions-store';

type Rpc = { id: string; method: string; params: Record<string, unknown> };

/** Mimics Hermes: a session accepts input only on the connection that resumed it. */
class FakeHermesSocket implements WebSocketLike {
  static all: FakeHermesSocket[] = [];
  static knownSessions = new Set<string>();
  readyState = 1;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
  readonly calls: Rpc[] = [];
  private readonly subscribed = new Set<string>();

  constructor() {
    FakeHermesSocket.all.push(this);
    setTimeout(() => this.emit({ jsonrpc: '2.0', method: 'event', params: { type: 'gateway.ready', payload: {} } }), 0);
  }

  send(data: string): void {
    const rpc = JSON.parse(data) as Rpc;
    this.calls.push(rpc);
    const sid = String(rpc.params['session_id'] ?? '');
    const refuse = (message: string) =>
      this.reply({ id: rpc.id, error: { code: 4001, message } });
    if (rpc.method === 'session.resume') {
      if (!FakeHermesSocket.knownSessions.has(sid)) return refuse('not_found');
      this.subscribed.add(sid);
      return this.reply({ id: rpc.id, result: { session_id: sid } });
    }
    if (rpc.method === 'prompt.submit' && !this.subscribed.has(sid)) {
      return refuse('permission_denied');
    }
    this.reply({ id: rpc.id, result: {} });
  }

  close(): void {
    this.readyState = 3;
  }

  drop(): void {
    this.onclose?.({ code: 1012, reason: 'restart' });
  }

  methods(): string[] {
    return this.calls.map((c) => c.method).filter((m) => m !== 'client.capabilities');
  }

  private reply(frame: object): void {
    queueMicrotask(() => this.emit({ jsonrpc: '2.0', ...frame }));
  }

  private emit(frame: object): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

describe('chat sessions across gateway reconnects', () => {
  let socket: GatewayProfileSocket;

  beforeEach(async () => {
    const { server } = await tenantGuard.createServer({
      name: 'Local',
      baseUrl: 'http://localhost:9135',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
      activate: true,
    });
    FakeHermesSocket.all = [];
    FakeHermesSocket.knownSessions = new Set(['s1']);
    const restClient = new HermesRestClient();
    vi.spyOn(restClient, 'mintSocketTicket').mockResolvedValue('ticket');
    socket = new GatewayProfileSocket(server, 'default', {
      restClient,
      webSocketFactory: () => new FakeHermesSocket(),
      reconnectBaseDelaysMs: [60_000],
    });
    vi.spyOn(gatewaySocketPool, 'ensureSocket').mockImplementation(async () => {
      if (socket.getStatus() !== 'connected') await socket.connect();
      return socket;
    });
    $activeServer.set(server);
  });

  afterEach(() => {
    socket.disconnect();
    $activeServer.set(null);
    vi.restoreAllMocks();
  });

  it('resumes once per connection and again after a reconnect', async () => {
    await sendMessage('default', 's1', 'one');
    await sendMessage('default', 's1', 'two');
    expect(FakeHermesSocket.all[0]?.methods()).toEqual([
      'session.resume',
      'prompt.submit',
      'prompt.submit',
    ]);

    FakeHermesSocket.all[0]?.drop();
    await sendMessage('default', 's1', 'three');
    expect(FakeHermesSocket.all).toHaveLength(2);
    expect(FakeHermesSocket.all[1]?.methods()).toEqual(['session.resume', 'prompt.submit']);
  });

  it('resumes before interrupting a turn on a new connection', async () => {
    await sendMessage('default', 's1', 'one');
    FakeHermesSocket.all[0]?.drop();
    await stopActiveTurn('default', 's1');
    expect(FakeHermesSocket.all[1]?.methods()).toEqual(['session.resume', 'session.interrupt']);
  });

  it('reports a failed resume instead of submitting, and retries it next time', async () => {
    await expect(sendMessage('default', 's2', 'hello')).rejects.toThrow('not_found');
    expect(FakeHermesSocket.all[0]?.methods()).toEqual(['session.resume']);

    FakeHermesSocket.knownSessions.add('s2');
    await sendMessage('default', 's2', 'hello');
    expect(FakeHermesSocket.all[0]?.methods()).toEqual([
      'session.resume',
      'session.resume',
      'prompt.submit',
    ]);
  });
});
