/**
 * Multi-profile `hermes-gateway-v1` JSON-RPC 2.0 WebSocket pool:
 * - Control socket + lazy per-profile sockets (`?profile=<p>`)
 * - Single-use ticket minting + `Sec-WebSocket-Protocol` handshake
 * - 20s `gateway.ready` handshake + `client.capabilities`
 * - 15s `ping` / 45s dead-socket watchdog
 * - Jittered reconnect (`1s -> 60s`) + `online` / `visibilitychange` recovery
 * - `session.events.since` replay helper
 * - 80ms `message.delta` coalescing
 * - Strict `extra="forbid"` server-request responder preserving exact string vs number `id`
 * - High-level RPC helpers for queued prompts, rooms (`groups.*`), and connected apps (`connectors.*`)
 */

import { toWebSocketUrl } from '../protocol/address-parser';
import {
  isJsonObject,
  readNumber,
  readString,
  type ConnectedApp,
  type ConnectedAppsState,
  type JsonObject,
  type JsonValue,
  type RoomDto,
  type RoomMemberDto,
  type RpcId,
} from '../protocol/dtos';
import { EdgeSignInRequiredError } from './edge-session';
import {
  HttpStatusError,
  hermesRestClient,
  isEdgeManagedServer,
  relayTargetIdFor,
  type HermesRestClient,
  type ServerConnectionTarget,
} from './rest-client';

export type SocketConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'failed';

export interface GatewayReadyInfo {
  readonly replayEpoch?: string;
  readonly heartbeat?: boolean;
}

export interface GatewayInboundEvent {
  readonly profile?: string;
  readonly name: string;
  readonly sessionId?: string;
  readonly payload: JsonObject;
  readonly seq?: number;
  readonly replayEpoch?: string;
  readonly executionGeneration?: number;
}

export interface GatewayServerRequest {
  readonly profile?: string;
  readonly id: RpcId;
  readonly method: string;
  readonly params: JsonObject;
}

export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketFactory = (url: string, protocols: string[]) => WebSocketLike;

export interface GatewaySocketOptions {
  readonly restClient?: HermesRestClient;
  readonly webSocketFactory?: WebSocketFactory;
  readonly handshakeTimeoutMs?: number;
  readonly pingIntervalMs?: number;
  readonly livenessTimeoutMs?: number;
  readonly deltaCoalesceMs?: number;
  readonly reconnectBaseDelaysMs?: readonly number[];
  readonly maxReconnectDelayMs?: number;
  readonly clientVersion?: string;
}

const DEFAULT_HANDSHAKE_TIMEOUT_MS = 20_000;
const DEFAULT_PING_INTERVAL_MS = 15_000;
const DEFAULT_LIVENESS_TIMEOUT_MS = 45_000;
const DEFAULT_DELTA_COALESCE_MS = 80;
const DEFAULT_RECONNECT_DELAYS_MS = [1_000, 2_000, 5_000, 15_000, 30_000, 60_000] as const;

const SERVER_REQUEST_ALLOWED_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  approval: new Set(['decision', 'reason']),
  'tool.approval': new Set(['decision', 'reason']),
  clarify: new Set(['answers']),
  sudo: new Set(['password']),
  secret: new Set(['value']),
  'vault.unlock_prompt': new Set(['passphrase']),
  'vault.code': new Set(['code']),
};

export class ExtraForbiddenFieldError extends Error {
  readonly method: string;
  readonly forbiddenKeys: readonly string[];

  constructor(method: string, forbiddenKeys: readonly string[]) {
    super(
      `Strict server-request response for "${method}" forbids extra keys: ${forbiddenKeys.join(', ')}`,
    );
    this.name = 'ExtraForbiddenFieldError';
    this.method = method;
    this.forbiddenKeys = forbiddenKeys;
  }
}

/**
 * Validates a server->client request response against strict `extra="forbid"`
 * schemas and preserves the exact `string | number` JSON-RPC `id`.
 */
export function buildStrictServerRequestResponse(
  id: RpcId,
  method: string,
  result: JsonObject,
): { readonly jsonrpc: '2.0'; readonly id: RpcId; readonly result: JsonObject } {
  const allowed = SERVER_REQUEST_ALLOWED_KEYS[method];
  const cleanResult: JsonObject = {};

  if (allowed) {
    const forbidden: string[] = [];
    for (const [key, value] of Object.entries(result)) {
      if (value === undefined) continue;
      if (!allowed.has(key)) {
        forbidden.push(key);
      } else {
        cleanResult[key] = value;
      }
    }
    if (forbidden.length > 0) {
      throw new ExtraForbiddenFieldError(method, forbidden);
    }
  } else {
    for (const [key, value] of Object.entries(result)) {
      if (value !== undefined) {
        cleanResult[key] = value;
      }
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    result: cleanResult,
  };
}

export function buildServerRequestDecline(
  id: RpcId,
  message: string,
  code = -32601,
): {
  readonly jsonrpc: '2.0';
  readonly id: RpcId;
  readonly error: { readonly code: number; readonly message: string };
} {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message },
  };
}

function defaultWebSocketFactory(url: string, protocols: string[]): WebSocketLike {
  return new WebSocket(url, protocols) as unknown as WebSocketLike;
}

interface PendingRpc {
  readonly resolve: (value: JsonValue) => void;
  readonly reject: (reason: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface DeltaBufferEntry {
  text: string;
  lastEvent: GatewayInboundEvent;
}

export class GatewayProfileSocket {
  readonly server: ServerConnectionTarget;
  readonly profile?: string;

  private readonly restClient: HermesRestClient;
  private readonly wsFactory: WebSocketFactory;
  private readonly handshakeTimeoutMs: number;
  private readonly pingIntervalMs: number;
  private readonly livenessTimeoutMs: number;
  private readonly deltaCoalesceMs: number;
  private readonly reconnectDelaysMs: readonly number[];
  private readonly maxReconnectDelayMs: number;
  private readonly clientVersion: string;

  private socket: WebSocketLike | null = null;
  private status: SocketConnectionStatus = 'disconnected';
  private connectPromise: Promise<GatewayReadyInfo> | null = null;
  private replayEpoch: string | undefined;
  private connectionGeneration = 0;
  private manualDisconnect = false;
  private authPaused = false;
  private rpcCounter = 1;
  private lastActivityMs = 0;
  private reconnectAttempt = 0;

  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private deltaFlushTimer: ReturnType<typeof setTimeout> | null = null;

  private handshakeResolve: ((info: GatewayReadyInfo) => void) | null = null;
  private handshakeReject: ((err: Error) => void) | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly pendingRpcs = new Map<string, PendingRpc>();
  private readonly deltaBuffers = new Map<string, DeltaBufferEntry>();
  private readonly eventListeners = new Set<(event: GatewayInboundEvent) => void>();
  private readonly serverRequestListeners = new Set<(req: GatewayServerRequest) => void>();
  private readonly statusListeners = new Set<(status: SocketConnectionStatus) => void>();

  constructor(
    server: ServerConnectionTarget,
    profile: string | undefined,
    options: GatewaySocketOptions = {},
  ) {
    this.server = server;
    this.profile = profile;
    this.restClient = options.restClient ?? hermesRestClient;
    this.wsFactory = options.webSocketFactory ?? defaultWebSocketFactory;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;
    this.pingIntervalMs = options.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
    this.livenessTimeoutMs = options.livenessTimeoutMs ?? DEFAULT_LIVENESS_TIMEOUT_MS;
    this.deltaCoalesceMs = options.deltaCoalesceMs ?? DEFAULT_DELTA_COALESCE_MS;
    this.reconnectDelaysMs = options.reconnectBaseDelaysMs ?? DEFAULT_RECONNECT_DELAYS_MS;
    this.maxReconnectDelayMs = options.maxReconnectDelayMs ?? 60_000;
    this.clientVersion = options.clientVersion ?? '1.0.0';
  }

  getStatus(): SocketConnectionStatus {
    return this.status;
  }

  getReplayEpoch(): string | undefined {
    return this.replayEpoch;
  }

  /**
   * Increments on every completed handshake. Hermes session subscriptions belong to one
   * connection, so anything resumed under an earlier generation must be resumed again.
   */
  getConnectionGeneration(): number {
    return this.connectionGeneration;
  }

  onEvent(listener: (event: GatewayInboundEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  onServerRequest(listener: (req: GatewayServerRequest) => void): () => void {
    this.serverRequestListeners.add(listener);
    return () => {
      this.serverRequestListeners.delete(listener);
    };
  }

  onStatusChange(listener: (status: SocketConnectionStatus) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private setStatus(next: SocketConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const listener of this.statusListeners) {
      listener(next);
    }
  }

  resolveWebSocketUrl(): string {
    if (this.server.useRelay || isEdgeManagedServer(this.server)) {
      const protocol =
        typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = typeof window !== 'undefined' ? window.location.host : '127.0.0.1:4173';
      const query = this.profile ? `?profile=${encodeURIComponent(this.profile)}` : '';
      return `${protocol}//${host}/api/relay/${encodeURIComponent(relayTargetIdFor(this.server))}/api/ws${query}`;
    }
    return toWebSocketUrl(this.server.baseUrl, this.profile);
  }

  async connect(): Promise<GatewayReadyInfo> {
    if (this.status === 'connected') {
      return { replayEpoch: this.replayEpoch, heartbeat: true };
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }
    const run = this.connectInternal().finally(() => {
      if (this.connectPromise === run) {
        this.connectPromise = null;
      }
    });
    this.connectPromise = run;
    return run;
  }

  private async connectInternal(): Promise<GatewayReadyInfo> {
    this.manualDisconnect = false;
    this.authPaused = false;
    this.clearReconnectTimer();
    this.setStatus(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

    let ticket: string;
    try {
      ticket = await this.restClient.mintSocketTicket(this.server, this.profile);
    } catch (err) {
      if (err instanceof HttpStatusError && err.status === 401) {
        this.authPaused = true;
        this.clearReconnectTimer();
        this.setStatus('failed');
      }
      throw err;
    }
    const wsUrl = this.resolveWebSocketUrl();
    let extraProtocols: string[];
    try {
      extraProtocols = await this.restClient.resolveSocketProtocols(this.server, this.profile);
    } catch (err) {
      // No usable sign-in: stop reconnecting until the user signs in again.
      if (err instanceof EdgeSignInRequiredError) {
        this.authPaused = true;
        this.clearReconnectTimer();
        this.setStatus('failed');
      }
      throw err;
    }
    const protocols = ['hermes-gateway-v1', `hermes-gateway-ticket.${ticket}`, ...extraProtocols];

    const readyPromise = new Promise<GatewayReadyInfo>((resolve, reject) => {
      this.handshakeResolve = resolve;
      this.handshakeReject = reject;
      this.handshakeTimer = setTimeout(() => {
        this.rejectHandshake(new Error('Timed out waiting for gateway.ready handshake'));
        this.teardownSocket('Handshake timed out');
      }, this.handshakeTimeoutMs);
    });

    const ws = this.wsFactory(wsUrl, protocols);
    this.socket = ws;
    this.lastActivityMs = Date.now();

    ws.onopen = () => {
      this.lastActivityMs = Date.now();
    };

    ws.onmessage = (ev) => {
      this.lastActivityMs = Date.now();
      if (typeof ev.data === 'string') {
        for (const line of ev.data.split('\n')) {
          const trimmed = line.trim();
          if (trimmed) this.handleRawMessage(trimmed);
        }
      } else if (typeof Blob !== 'undefined' && ev.data instanceof Blob) {
        void ev.data.text().then((text) => {
          for (const line of text.split('\n')) {
            const trimmed = line.trim();
            if (trimmed) this.handleRawMessage(trimmed);
          }
        });
      }
    };

    ws.onerror = () => {
      if (this.socket === ws) {
        this.rejectHandshake(new Error('WebSocket transport error'));
      }
    };

    ws.onclose = (ev) => {
      if (this.socket !== ws) return;
      const reason = ev.reason || `WebSocket closed (code ${ev.code ?? 1006})`;
      this.rejectHandshake(new Error(reason));
      this.handleTransportDrop(reason);
    };

    const ready = await readyPromise;
    this.replayEpoch = ready.replayEpoch;
    this.reconnectAttempt = 0;
    this.connectionGeneration += 1;

    // Advertise capabilities; older gateways may reject unknown method, which is non-fatal.
    await this.call('client.capabilities', {
      server_requests: true,
      client: {
        name: 'glassreef-web',
        kind: 'web',
        version: this.clientVersion,
      },
    }).catch(() => undefined);

    if (this.socket !== ws) {
      throw new Error('Connection dropped during gateway handshake');
    }

    this.setStatus('connected');
    this.startHeartbeatAndWatchdog();
    return ready;
  }

  disconnect(): void {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.flushAllDeltas();
    this.teardownSocket('Manual disconnect');
    this.setStatus('disconnected');
  }

  pauseForUnauthorized(): void {
    this.authPaused = true;
    this.clearReconnectTimer();
    this.teardownSocket('Session expired');
    this.setStatus('failed');
  }

  /**
   * Triggers immediate recovery when the browser comes back online or the tab
   * becomes visible again.
   */
  triggerImmediateRecovery(): void {
    if (this.manualDisconnect || this.authPaused) return;
    if (this.status === 'connected') {
      void this.call('ping', {}).catch(() => {
        this.handleTransportDrop('Ping failed on recovery');
      });
      return;
    }
    this.reconnectAttempt = 0;
    this.clearReconnectTimer();
    void this.connect().catch(() => {
      this.scheduleReconnect();
    });
  }

  async call(
    method: string,
    params: JsonObject = {},
    timeoutMs = 30_000,
  ): Promise<JsonValue> {
    const ws = this.socket;
    if (!ws) {
      throw new Error(`Socket not connected (${method})`);
    }
    const id = `req-${this.rpcCounter++}`;
    const frame = JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      params,
    });

    return new Promise<JsonValue>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(id);
        reject(new Error(`RPC request timed out (${method})`));
      }, timeoutMs);

      this.pendingRpcs.set(id, { resolve, reject, timer });
      try {
        ws.send(frame);
      } catch (err) {
        clearTimeout(timer);
        this.pendingRpcs.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  /**
   * Sends a strict `extra="forbid"` response to a blocking server->client request,
   * preserving exact string vs numeric JSON-RPC `id`.
   */
  respondToServerRequest(id: RpcId, method: string, result: JsonObject): boolean {
    const ws = this.socket;
    if (!ws) return false;
    const envelope = buildStrictServerRequestResponse(id, method, result);
    ws.send(JSON.stringify(envelope));
    return true;
  }

  declineServerRequest(id: RpcId, message: string, code = -32601): boolean {
    const ws = this.socket;
    if (!ws) return false;
    const envelope = buildServerRequestDecline(id, message, code);
    ws.send(JSON.stringify(envelope));
    return true;
  }

  /**
   * Replays missed streaming frames when `replay_epoch` matches.
   */
  async replaySessionEventsSince(
    sessionId: string,
    lastSequence: number,
    expectedReplayEpoch?: string,
  ): Promise<{
    readonly events: JsonObject[];
    readonly replayEpoch?: string;
    readonly lastSequence?: number;
    readonly truncated: boolean;
    readonly snapshotRequired: boolean;
  }> {
    if (expectedReplayEpoch && this.replayEpoch && expectedReplayEpoch !== this.replayEpoch) {
      return {
        events: [],
        replayEpoch: this.replayEpoch,
        lastSequence,
        truncated: false,
        snapshotRequired: true,
      };
    }

    const raw = await this.call('session.events.since', {
      session_id: sessionId,
      since_sequence: lastSequence,
      replay_epoch: expectedReplayEpoch ?? this.replayEpoch,
    });

    if (!isJsonObject(raw)) {
      return {
        events: [],
        replayEpoch: this.replayEpoch,
        lastSequence,
        truncated: false,
        snapshotRequired: true,
      };
    }

    const rawEvents = Array.isArray(raw['events'])
      ? raw['events'].filter((item): item is JsonObject => isJsonObject(item))
      : [];

    return {
      events: rawEvents,
      replayEpoch: readString(raw['replay_epoch']) ?? this.replayEpoch,
      lastSequence: readNumber(raw['last_sequence']),
      truncated: raw['truncated'] === true,
      snapshotRequired: raw['snapshot_required'] === true,
    };
  }

  private handleRawMessage(rawText: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return;
    }
    if (!isJsonObject(parsed)) return;

    const rawId = parsed['id'];
    const hasId = typeof rawId === 'string' || typeof rawId === 'number';
    const method = readString(parsed['method']);

    // 1. Response to a client->server RPC call
    if (hasId && !method && ('result' in parsed || 'error' in parsed)) {
      const pending = this.pendingRpcs.get(String(rawId));
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pendingRpcs.delete(String(rawId));

      if (isJsonObject(parsed['error'])) {
        const msg = readString(parsed['error']['message']) ?? 'RPC error';
        pending.reject(new Error(msg));
      } else {
        pending.resolve((parsed['result'] ?? null) as JsonValue);
      }
      return;
    }

    // 2. Blocking server->client request (preserves exact string or number `id`)
    if (hasId && method) {
      const params = isJsonObject(parsed['params']) ? parsed['params'] : {};
      const req: GatewayServerRequest = {
        profile: this.profile,
        id: rawId,
        method,
        params,
      };
      for (const listener of this.serverRequestListeners) {
        listener(req);
      }
      return;
    }

    // 3. Server->client event notification
    const paramsObj = isJsonObject(parsed['params']) ? parsed['params'] : undefined;
    let eventName: string | undefined;
    let payload: JsonObject;
    let seq: number | undefined;
    let sessionId: string | undefined;

    if (method === 'event' && paramsObj) {
      eventName = readString(paramsObj['type']);
      payload = isJsonObject(paramsObj['payload']) ? paramsObj['payload'] : {};
      seq = readNumber(paramsObj['seq']);
      sessionId = readString(paramsObj['session_id']) ?? readString(payload['session_id']);
    } else {
      eventName = readString(parsed['event']) ?? method;
      payload = isJsonObject(parsed['payload'])
        ? parsed['payload']
        : paramsObj ?? {};
      seq = readNumber(parsed['seq']);
      sessionId = readString(parsed['session_id']) ?? readString(payload['session_id']);
    }

    if (!eventName) return;

    const replayEpoch = readString(paramsObj?.['replay_epoch']) ?? readString(payload['replay_epoch']);
    const executionGeneration =
      readNumber(paramsObj?.['execution_generation']) ??
      readNumber(payload['execution_generation']);

    if (eventName === 'gateway.ready') {
      this.resolveHandshake({
        replayEpoch,
        heartbeat: payload['heartbeat'] === true,
      });
    }

    const inboundEvent: GatewayInboundEvent = {
      profile: this.profile,
      name: eventName,
      sessionId,
      payload,
      seq,
      replayEpoch,
      executionGeneration,
    };

    if (eventName === 'message.delta') {
      this.enqueueDelta(inboundEvent);
      return;
    }

    // Flush buffered deltas for this session before delivering terminal/tool events
    if (
      sessionId &&
      (eventName === 'message.complete' ||
        eventName === 'tool.start' ||
        eventName === 'tool.complete')
    ) {
      this.flushDeltaForSession(sessionId);
    }

    this.dispatchEvent(inboundEvent);
  }

  private enqueueDelta(event: GatewayInboundEvent): void {
    const key = event.sessionId ?? '__default__';
    const chunk =
      (typeof event.payload['delta'] === 'string' ? event.payload['delta'] : undefined) ??
      (typeof event.payload['text'] === 'string' ? event.payload['text'] : undefined) ??
      '';

    const existing = this.deltaBuffers.get(key);
    if (existing) {
      existing.text += chunk;
      existing.lastEvent = event;
    } else {
      this.deltaBuffers.set(key, { text: chunk, lastEvent: event });
    }

    if (this.deltaFlushTimer === null) {
      this.deltaFlushTimer = setTimeout(() => {
        this.deltaFlushTimer = null;
        this.flushAllDeltas();
      }, this.deltaCoalesceMs);
    }
  }

  private flushDeltaForSession(sessionId: string): void {
    const entry = this.deltaBuffers.get(sessionId);
    if (!entry) return;
    this.deltaBuffers.delete(sessionId);
    this.dispatchEvent({
      ...entry.lastEvent,
      payload: {
        ...entry.lastEvent.payload,
        delta: entry.text,
      },
    });
  }

  flushAllDeltas(): void {
    if (this.deltaFlushTimer !== null) {
      clearTimeout(this.deltaFlushTimer);
      this.deltaFlushTimer = null;
    }
    const entries = Array.from(this.deltaBuffers.entries());
    this.deltaBuffers.clear();
    for (const [, entry] of entries) {
      this.dispatchEvent({
        ...entry.lastEvent,
        payload: {
          ...entry.lastEvent.payload,
          delta: entry.text,
        },
      });
    }
  }

  private dispatchEvent(event: GatewayInboundEvent): void {
    for (const listener of this.eventListeners) {
      listener(event);
    }
  }

  private resolveHandshake(info: GatewayReadyInfo): void {
    if (this.handshakeTimer !== null) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    const resolve = this.handshakeResolve;
    this.handshakeResolve = null;
    this.handshakeReject = null;
    resolve?.(info);
  }

  private rejectHandshake(err: Error): void {
    if (this.handshakeTimer !== null) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    const reject = this.handshakeReject;
    this.handshakeResolve = null;
    this.handshakeReject = null;
    reject?.(err);
  }

  private startHeartbeatAndWatchdog(): void {
    this.stopHeartbeatAndWatchdog();

    this.pingTimer = setInterval(() => {
      if (this.status !== 'connected') return;
      void this.call('ping', {}, 10_000).catch(() => {
        this.handleTransportDrop('Heartbeat ping failed');
      });
    }, this.pingIntervalMs);

    this.watchdogTimer = setInterval(() => {
      if (this.status !== 'connected') return;
      if (Date.now() - this.lastActivityMs > this.livenessTimeoutMs) {
        this.handleTransportDrop('Liveness watchdog expired (45s silence)');
      }
    }, Math.min(this.pingIntervalMs, 5_000));
  }

  private stopHeartbeatAndWatchdog(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.watchdogTimer !== null) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private teardownSocket(reason: string): void {
    this.stopHeartbeatAndWatchdog();
    const ws = this.socket;
    this.socket = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close(1000, reason);
      } catch {
        // Ignore close errors on already-closed sockets
      }
    }

    const err = new Error(reason);
    for (const [id, pending] of this.pendingRpcs.entries()) {
      clearTimeout(pending.timer);
      pending.reject(err);
      this.pendingRpcs.delete(id);
    }
  }

  private handleTransportDrop(reason: string): void {
    this.flushAllDeltas();
    this.teardownSocket(reason);
    if (!this.manualDisconnect) {
      this.setStatus('failed');
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.manualDisconnect || this.authPaused || this.reconnectTimer !== null) return;
    const idx = Math.min(this.reconnectAttempt, this.reconnectDelaysMs.length - 1);
    const baseDelay = Math.min(
      this.reconnectDelaysMs[idx] ?? 1_000,
      this.maxReconnectDelayMs,
    );
    this.reconnectAttempt += 1;
    // Up to 25% positive jitter to prevent thundering herd
    const jitter = Math.round(Math.random() * baseDelay * 0.25);
    const delayMs = Math.min(baseDelay + jitter, this.maxReconnectDelayMs);

    this.setStatus('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualDisconnect || this.authPaused) return;
      void this.connect().catch((err) => {
        if (!(err instanceof HttpStatusError && err.status === 401) && !this.authPaused) {
          this.scheduleReconnect();
        }
      });
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

/**
 * Manages a control socket + lazy per-profile sockets for the active server,
 * wired to browser `online` and `visibilitychange` events.
 */
export class GatewaySocketPool {
  private readonly options: GatewaySocketOptions;
  private activeServer: ServerConnectionTarget | null = null;
  private readonly sockets = new Map<string, GatewayProfileSocket>();
  private readonly eventListeners = new Set<(event: GatewayInboundEvent) => void>();
  private readonly serverRequestListeners = new Set<(req: GatewayServerRequest) => void>();
  private browserListenersAttached = false;

  private readonly handleOnline = (): void => {
    for (const socket of this.sockets.values()) {
      socket.triggerImmediateRecovery();
    }
  };

  private readonly handleVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      for (const socket of this.sockets.values()) {
        socket.triggerImmediateRecovery();
      }
    }
  };

  constructor(options: GatewaySocketOptions = {}) {
    this.options = options;
  }

  private keyForProfile(profile?: string): string {
    return profile && profile.trim().length > 0 ? profile.trim() : '__control__';
  }

  private attachBrowserListeners(): void {
    if (this.browserListenersAttached || typeof window === 'undefined') return;
    window.addEventListener('online', this.handleOnline);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.browserListenersAttached = true;
  }

  private detachBrowserListeners(): void {
    if (!this.browserListenersAttached || typeof window === 'undefined') return;
    window.removeEventListener('online', this.handleOnline);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.browserListenersAttached = false;
  }

  onEvent(listener: (event: GatewayInboundEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  onServerRequest(listener: (req: GatewayServerRequest) => void): () => void {
    this.serverRequestListeners.add(listener);
    return () => {
      this.serverRequestListeners.delete(listener);
    };
  }

  /**
   * Ensures a connected socket for `profile` (or the control socket when
   * `profile` is omitted). Switching `server.id` automatically disconnects all
   * sockets from the previous server.
   */
  async ensureSocket(
    server: ServerConnectionTarget,
    profile?: string,
  ): Promise<GatewayProfileSocket> {
    if (this.activeServer && this.activeServer.id !== server.id) {
      this.disconnectAll();
    }
    this.activeServer = server;
    this.attachBrowserListeners();

    const key = this.keyForProfile(profile);
    let socket = this.sockets.get(key);
    if (!socket) {
      socket = new GatewayProfileSocket(server, profile, this.options);
      socket.onEvent((event) => {
        for (const listener of this.eventListeners) {
          listener(event);
        }
      });
      socket.onServerRequest((req) => {
        for (const listener of this.serverRequestListeners) {
          listener(req);
        }
      });
      this.sockets.set(key, socket);
    }

    if (socket.getStatus() !== 'connected') {
      await socket.connect();
    }
    return socket;
  }

  getSocket(profile?: string): GatewayProfileSocket | undefined {
    return this.sockets.get(this.keyForProfile(profile));
  }

  pauseAuthRetries(serverId?: string): void {
    if (serverId && this.activeServer && this.activeServer.id !== serverId) {
      return;
    }
    for (const socket of this.sockets.values()) {
      socket.pauseForUnauthorized();
    }
  }

  disconnectAll(): void {
    for (const socket of this.sockets.values()) {
      socket.disconnect();
    }
    this.sockets.clear();
    this.activeServer = null;
    this.detachBrowserListeners();
  }

  // --- Queued Prompt & Live Turn RPC Helpers ---

  async replaceQueuedPrompt(
    server: ServerConnectionTarget,
    profile: string,
    sessionId: string,
    admissionId: string,
    text: string,
  ): Promise<JsonValue> {
    const socket = await this.ensureSocket(server, profile);
    return socket.call('prompt.replace_queued', {
      session_id: sessionId,
      admission_id: admissionId,
      text,
    });
  }

  async steerQueuedPrompt(
    server: ServerConnectionTarget,
    profile: string,
    sessionId: string,
    admissionId: string,
  ): Promise<JsonValue> {
    const socket = await this.ensureSocket(server, profile);
    return socket.call('prompt.steer_queued', {
      session_id: sessionId,
      admission_id: admissionId,
    });
  }

  async cancelQueuedPrompt(
    server: ServerConnectionTarget,
    profile: string,
    sessionId: string,
    admissionId: string,
  ): Promise<JsonValue> {
    const socket = await this.ensureSocket(server, profile);
    return socket.call('prompt.cancel', {
      session_id: sessionId,
      admission_id: admissionId,
    });
  }

  // --- Group Room RPC Helpers (groups.*) ---

  async renameRoom(
    server: ServerConnectionTarget,
    ownerProfile: string,
    roomId: string,
    name: string,
    eventId: string,
  ): Promise<JsonValue> {
    const socket = await this.ensureSocket(server, ownerProfile);
    return socket.call('groups.rename', {
      profile: ownerProfile,
      room_id: roomId,
      event_id: eventId,
      name: name.trim(),
    });
  }

  async updateRoomMembers(
    server: ServerConnectionTarget,
    ownerProfile: string,
    roomId: string,
    expectedRevision: number,
    members: readonly RoomMemberDto[],
    eventId: string,
  ): Promise<JsonValue> {
    if (members.length < 2 || members.length > 6) {
      throw new Error('A room requires between 2 and 6 members.');
    }
    const socket = await this.ensureSocket(server, ownerProfile);
    return socket.call('groups.members.update', {
      profile: ownerProfile,
      room_id: roomId,
      event_id: eventId,
      expected_revision: expectedRevision,
      members: members.map((m) => ({
        member_id: m.member_id,
        profile: m.profile,
        handle: m.handle,
        display_name: m.display_name,
      })),
    });
  }

  async disbandRoom(
    server: ServerConnectionTarget,
    ownerProfile: string,
    roomId: string,
    eventId: string,
  ): Promise<JsonValue> {
    const socket = await this.ensureSocket(server, ownerProfile);
    return socket.call('groups.disband', {
      profile: ownerProfile,
      room_id: roomId,
      event_id: eventId,
    });
  }

  async listRooms(server: ServerConnectionTarget, profile?: string): Promise<RoomDto[]> {
    const socket = await this.ensureSocket(server, profile);
    const raw = await socket.call('groups.list_all', {});
    if (isJsonObject(raw) && Array.isArray(raw['rooms'])) {
      return raw['rooms'] as unknown as RoomDto[];
    }
    return [];
  }

  // --- Hosted Connected Apps RPC Helpers (connectors.*) ---

  async fetchConnectedApps(
    server: ServerConnectionTarget,
    profile: string,
  ): Promise<ConnectedAppsState> {
    const socket = await this.ensureSocket(server, profile);
    const owner: JsonObject = { type: 'account' };

    const listRaw = await socket.call('connectors.list', { owner });
    const listObj = isJsonObject(listRaw) ? listRaw : {};
    const available = listObj['available'] === true;

    const listedBySlug = new Map<string, JsonObject>();
    if (Array.isArray(listObj['connectors'])) {
      for (const item of listObj['connectors']) {
        if (!isJsonObject(item)) continue;
        const slug = readString(item['connector']) ?? readString(item['slug']);
        if (slug) listedBySlug.set(slug, item);
      }
    }

    const catalogRaw = await socket.call('connectors.catalog', {}).catch(() => null);
    const catalogList =
      isJsonObject(catalogRaw) && Array.isArray(catalogRaw['connectors'])
        ? catalogRaw['connectors'].filter((item): item is JsonObject => isJsonObject(item))
        : [];

    const accountsRaw = await socket.call('connectors.accounts', {}).catch(() => null);
    const accountsList =
      isJsonObject(accountsRaw) && Array.isArray(accountsRaw['accounts'])
        ? accountsRaw['accounts'].filter((item): item is JsonObject => isJsonObject(item))
        : [];

    const slugSet = new Set<string>();
    for (const item of catalogList) {
      const slug = readString(item['slug']);
      if (slug) slugSet.add(slug);
    }
    for (const slug of listedBySlug.keys()) {
      slugSet.add(slug);
    }

    const apps: ConnectedApp[] = Array.from(slugSet)
      .map((slug) => {
        const cat = catalogList.find((c) => readString(c['slug']) === slug);
        const row = listedBySlug.get(slug);
        const account =
          accountsList.find(
            (a) => readString(a['connector']) === slug && readString(a['status']) === 'active',
          ) ?? accountsList.find((a) => readString(a['connector']) === slug);

        return {
          slug,
          name:
            readString(cat?.['name']) ??
            readString(row?.['name']) ??
            slug.charAt(0).toUpperCase() + slug.slice(1),
          description: readString(cat?.['description']) ?? '',
          connected: row?.['connected'] === true,
          status: readString(row?.['connection_status']) ?? readString(account?.['status']),
          connectionId: readString(account?.['connection_id']),
        };
      })
      .toSorted((a, b) => {
        if (a.connected !== b.connected) return a.connected ? -1 : 1;
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      });

    return {
      loaded: true,
      available: available || apps.length > 0,
      apps,
    };
  }

  async startConnectorOperation(
    server: ServerConnectionTarget,
    profile: string,
    slugs: readonly string[],
  ): Promise<JsonObject> {
    const socket = await this.ensureSocket(server, profile);
    const raw = await socket.call('connectors.connect', {
      owner: { type: 'account' },
      connectors: [...slugs],
    });
    return isJsonObject(raw) ? raw : {};
  }

  async getConnectorOperationStatus(
    server: ServerConnectionTarget,
    profile: string,
    opId: string,
  ): Promise<JsonObject> {
    const socket = await this.ensureSocket(server, profile);
    const raw = await socket.call('connectors.operation.status', {
      owner: { type: 'account' },
      op_id: opId,
    });
    return isJsonObject(raw) ? raw : {};
  }

  async removeConnectedAccount(
    server: ServerConnectionTarget,
    profile: string,
    connectionId: string,
  ): Promise<void> {
    const socket = await this.ensureSocket(server, profile);
    await socket.call('connectors.accounts.remove', {
      connection_id: connectionId,
    });
  }
}

export const gatewaySocketPool = new GatewaySocketPool();
