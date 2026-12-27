/**
 * Conversations, messages, streaming buffers, queued prompts, drafts,
 * archive + Undo banner, and unified Recent feed store.
 */

import { atom, computed } from 'nanostores';
import { showToast } from './toast-store';
import { hermesDb } from '../lib/db/database';
import type { ConversationRow, DraftRow, MessageRow } from '../lib/db/schema';
import { tenantGuard } from '../lib/db/tenant-guard';
import { demoTransport } from '../lib/demo/demo-transport';
import {
  gatewaySocketPool,
  type GatewayInboundEvent,
  type GatewayProfileSocket,
} from '../lib/network/gateway-socket-pool';
import { hermesRestClient, type ServerConnectionTarget } from '../lib/network/rest-client';
import {
  extractWireTextContent,
  isJsonObject,
  readString,
  resolveSessionKey,
  resolveSessionTitle,
  resolveSessionUpdatedAtMs,
  type QueuedPrompt,
  type SessionMessageDto,
  type SessionSearchHitDto,
} from '../lib/protocol/dtos';
import { $activeServer, registerTenantLifecycle } from './servers-store';
import { $companions } from './companions-store';

export interface UndoArchiveBanner {
  readonly serverId: string;
  readonly profileName: string;
  readonly sessionKey: string;
  readonly title: string;
  readonly archivedAt: number;
}

export interface StagedAttachment {
  readonly path: string;
  readonly mime?: string;
  readonly name?: string;
}

export function conversationMapKey(profileName: string, sessionKey: string): string {
  return `${profileName}::${sessionKey}`;
}

export const $conversations = atom<ConversationRow[]>([]);
export const $archivedConversations = atom<ConversationRow[]>([]);
export const $activeConversationKey = atom<{
  readonly profileName: string;
  readonly sessionKey: string;
} | null>(null);
export const $messagesByConversation = atom<Readonly<Record<string, MessageRow[]>>>({});
export const $streamingTextByConversation = atom<Readonly<Record<string, string>>>({});
export const $streamingPhaseByConversation = atom<Readonly<Record<string, string>>>({});
export const $queuedPromptsByConversation = atom<Readonly<Record<string, QueuedPrompt[]>>>({});
export const $queueHeldByConversation = atom<Readonly<Record<string, boolean>>>({});
export const $draftsByConversation = atom<Readonly<Record<string, string>>>({});
export const $undoArchiveBanner = atom<UndoArchiveBanner | null>(null);

/**
 * Unified Recent feed (`RecentChatsModel.merge`):
 * Pinned conversations first (newest first), then unpinned chronological
 * across Main threads, Side chats, and Group Rooms.
 */
export const $recentFeed = computed($conversations, (conversations): ConversationRow[] =>
  conversations
    .filter((c) => !c.archived)
    .toSorted((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    }),
);

interface AttachedSession {
  readonly runtimeId: string;
  readonly socket: GatewayProfileSocket;
  readonly generation: number;
}

/** Sessions resumed on a live socket. An entry is valid only for the connection that resumed it. */
const attachedSessions = new Map<string, AttachedSession>();
const runtimeToConversation = new Map<
  string,
  { readonly profileName: string; readonly sessionKey: string }
>();

function recordSessionMapping(profileName: string, sessionKey: string, runtimeId: string): void {
  runtimeToConversation.set(runtimeId, { profileName, sessionKey });
  runtimeToConversation.set(sessionKey, { profileName, sessionKey });
}

function resetSessionsStore(): void {
  attachedSessions.clear();
  runtimeToConversation.clear();
  $conversations.set([]);
  $archivedConversations.set([]);
  $activeConversationKey.set(null);
  $messagesByConversation.set({});
  $streamingTextByConversation.set({});
  $streamingPhaseByConversation.set({});
  $queuedPromptsByConversation.set({});
  $queueHeldByConversation.set({});
  $draftsByConversation.set({});
  $undoArchiveBanner.set(null);
}

async function refreshConversationsFromDb(): Promise<ConversationRow[]> {
  const ctx = tenantGuard.getCurrentContext();
  if (!ctx) return [];
  const all = await tenantGuard.listRows<'conversations', ConversationRow>(ctx, 'conversations');
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];
  $conversations.set(all.filter((c) => !c.archived));
  $archivedConversations.set(
    all.filter((c) => c.archived).toSorted((a, b) => b.updatedAt - a.updatedAt),
  );
  return all;
}

async function refreshDraftsFromDb(): Promise<void> {
  const ctx = tenantGuard.getCurrentContext();
  if (!ctx) return;
  const rows = await tenantGuard.listRows<'drafts', DraftRow>(ctx, 'drafts');
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[conversationMapKey(row.profileName, row.conversationKey)] = row.text;
  }
  $draftsByConversation.set(map);
}

async function loadMessagesForConversation(
  profileName: string,
  sessionKey: string,
): Promise<MessageRow[]> {
  const ctx = tenantGuard.getCurrentContext();
  if (!ctx) return [];
  const rows = await hermesDb.messages
    .where('[serverId+profileName+conversationKey]')
    .equals([ctx.serverId, profileName, sessionKey])
    .toArray();
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];
  const sorted = rows.toSorted((a, b) => a.createdAt - b.createdAt);
  const key = conversationMapKey(profileName, sessionKey);
  $messagesByConversation.set({
    ...$messagesByConversation.get(),
    [key]: sorted,
  });
  return sorted;
}

export async function loadConversations(): Promise<ConversationRow[]> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return [];

  await refreshConversationsFromDb();
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];
  await refreshDraftsFromDb();
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];

  if (server.isDemo) {
    return $conversations.get();
  }

  try {
    const remote = await hermesRestClient.listSessions(server, undefined, {
      includeArchived: true,
      limit: 100,
    });
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];
    const rows: ConversationRow[] = [];
    for (const s of remote) {
      const key = resolveSessionKey(s);
      if (!key) continue;
      rows.push({
        serverId: server.id,
        profileName: s.profile || 'default',
        sessionKey: key,
        title: resolveSessionTitle(s),
        preview: s.preview,
        source: s.source,
        isRoom: false,
        pinned: s.pinned === true,
        archived: s.archived === true,
        running: s.running === true || s.is_active === true,
        unread: false,
        lineageRootId: s._lineage_root_id,
        revision: s.revision,
        executionGeneration: s.execution_generation,
        updatedAt: resolveSessionUpdatedAtMs(s),
      });
    }

    if (rows.length > 0) {
      if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];
      await tenantGuard.bulkPutRows(ctx, 'conversations', rows);
      if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];
      await refreshConversationsFromDb();
    }
  } catch {
    // Keep cached conversations when offline
  }

  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return [];
  return $conversations.get();
}

export async function openCompanionMainChat(profileName: string): Promise<string | null> {
  const companions = $companions.get();
  const companion = companions.find((c) => c.profileName === profileName);
  const conversations = $conversations.get();

  const main =
    (companion?.canonicalSessionId
      ? conversations.find(
          (c) => c.profileName === profileName && c.sessionKey === companion.canonicalSessionId,
        )
      : undefined) ??
    conversations.find(
      (c) => !c.isRoom && c.profileName === profileName && c.title.toLowerCase() === 'bot chat',
    ) ??
    conversations.find((c) => !c.isRoom && c.profileName === profileName);

  if (main) {
    await openConversation(profileName, main.sessionKey);
    return main.sessionKey;
  }
  return createSideChat(profileName, 'Bot Chat');
}

function parseTimestampMs(raw: string | number | undefined, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < 10_000_000_000 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const asNum = Number(raw);
    if (Number.isFinite(asNum)) {
      return asNum < 10_000_000_000 ? asNum * 1000 : asNum;
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

async function syncRemoteMessages(
  server: ServerConnectionTarget,
  profileName: string,
  sessionKey: string,
): Promise<void> {
  const ctx = tenantGuard.getCurrentContext();
  if (!ctx || ctx.serverId !== server.id) return;
  try {
    const remote: SessionMessageDto[] = await hermesRestClient.getSessionMessages(
      server,
      sessionKey,
      profileName,
      150,
    );
    if (remote.length === 0) return;
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;

    const baseNow = Date.now() - remote.length * 1000;
    const rows: MessageRow[] = remote.map((m, idx) => {
      const role: MessageRow['role'] =
        m.role === 'user' || m.role === 'assistant' || m.role === 'tool' || m.role === 'system'
          ? m.role
          : 'assistant';
      const content = extractWireTextContent(m.content) ?? '';
      const createdAt = parseTimestampMs(m.created_at, baseNow + idx * 1000);
      return {
        serverId: server.id,
        profileName,
        conversationKey: sessionKey,
        rowId: m.id ? String(m.id) : `srv-${idx}-${createdAt}`,
        role,
        content,
        reasoning: m.reasoning,
        toolName: m.tool_name,
        createdAt,
      };
    });

    await tenantGuard.withTenantWrite(ctx, 'messages', async () => {
      // Clear stale local optimistic placeholders before storing server-canonical transcript
      const existing = await hermesDb.messages
        .where('[serverId+profileName+conversationKey]')
        .equals([server.id, profileName, sessionKey])
        .toArray();
      const localKeys = existing
        .filter((r) => r.rowId.startsWith('local-') || r.rowId.startsWith('stream-'))
        .map((r) => [r.serverId, r.profileName, r.conversationKey, r.rowId] as [string, string, string, string]);
      if (localKeys.length > 0) {
        await hermesDb.messages.bulkDelete(localKeys);
      }
      await hermesDb.messages.bulkPut(rows);
    });
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
    await loadMessagesForConversation(profileName, sessionKey);
  } catch {
    // Keep local cached messages when offline or endpoint unavailable
  }
}

/**
 * Returns the runtime id of a session this connection is subscribed to, resuming it first when
 * needed. Hermes drops subscriptions with the socket, so a reconnect always resumes again; it
 * refuses `prompt.submit` with `permission_denied` otherwise. Resume failures are thrown.
 */
async function ensureRuntimeSession(
  server: ServerConnectionTarget,
  profileName: string,
  sessionKey: string,
): Promise<string> {
  const mapKey = conversationMapKey(profileName, sessionKey);
  const socket = await gatewaySocketPool.ensureSocket(server, profileName);
  const generation = socket.getConnectionGeneration();
  const attached = attachedSessions.get(mapKey);
  if (attached && attached.socket === socket && attached.generation === generation) {
    return attached.runtimeId;
  }

  const resumed = await socket.call('session.resume', {
    session_id: sessionKey,
    profile: profileName,
    source: 'gui',
    omit_messages: true,
  });
  const runtimeId =
    (isJsonObject(resumed) ? readString(resumed['session_id']) : undefined) ?? sessionKey;
  attachedSessions.set(mapKey, { runtimeId, socket, generation });
  recordSessionMapping(profileName, sessionKey, runtimeId);
  return runtimeId;
}

export async function openConversation(profileName: string, sessionKey: string): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  $activeConversationKey.set({ profileName, sessionKey });
  await loadMessagesForConversation(profileName, sessionKey);

  // Clear unread indicator
  const existing = await hermesDb.conversations.get([server.id, profileName, sessionKey]);
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
  if (existing?.unread) {
    await tenantGuard.putRow(ctx, 'conversations', { ...existing, unread: false });
    if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
    await refreshConversationsFromDb();
  }

  if (!server.isDemo) {
    void syncRemoteMessages(server, profileName, sessionKey);
    try {
      await ensureRuntimeSession(server, profileName, sessionKey);
    } catch {
      // Offline / reconnect handled by socket pool
    }
  }
}

export async function createSideChat(profileName: string, title = 'New Chat'): Promise<string> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) throw new Error('No active server');

  let sessionKey = `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  if (!server.isDemo) {
    const socket = await gatewaySocketPool.ensureSocket(server, profileName);
    const trimmedTitle = title.trim();
    const isDefaultTitle = !trimmedTitle || trimmedTitle.toLowerCase() === 'new chat';
    // Hermes `session.create` with a `title` does a titled lookup-or-create and reuses an
    // existing session with the same title. Omit `title` for default "New Chat" so every
    // click mints a genuinely new empty session.
    const created = await socket.call('session.create', {
      profile: profileName,
      source: 'gui',
      ...(isDefaultTitle ? {} : { title: trimmedTitle }),
    });
    if (created && typeof created === 'object' && 'session_id' in created) {
      const sid = (created as { session_id?: unknown }).session_id;
      if (typeof sid === 'string' && sid.trim().length > 0) {
        sessionKey = sid;
      }
    }
  }

  const row: ConversationRow = {
    serverId: server.id,
    profileName,
    sessionKey,
    title,
    source: 'gui',
    isRoom: false,
    pinned: false,
    archived: false,
    running: false,
    unread: false,
    updatedAt: Date.now(),
  };
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return sessionKey;
  await tenantGuard.putRow(ctx, 'conversations', row);
  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return sessionKey;
  await refreshConversationsFromDb();
  await openConversation(profileName, sessionKey);
  return sessionKey;
}

async function executeSlashCommand(
  server: ServerConnectionTarget,
  profileName: string,
  sessionKey: string,
  commandText: string,
  isDemo: boolean,
): Promise<string | null> {
  const ctx = tenantGuard.getCurrentContext();
  if (!ctx) return null;

  const normalized = commandText.trim();
  const [rawName = '', ...argParts] = normalized.slice(1).split(/\s+/);
  const cmdName = rawName.toLowerCase();
  const cmdArg = argParts.join(' ').trim();

  let output = '';
  if (isDemo) {
    if (cmdName === 'help') {
      output =
        '**Available Demo Commands**\n- `/help` — Show available commands\n- `/status` — Show current companion & workspace status\n- `/model` — Show active companion model\n- `/clear` — Clear local messages in this thread';
    } else if (cmdName === 'status') {
      output = `**Workspace:** Demo Mode (\`${server.id}\`)\n**Companion:** \`${profileName}\`\n**Session:** \`${sessionKey}\``;
    } else if (cmdName === 'model') {
      const comp = $companions.get().find((c) => c.profileName === profileName);
      output = `**Active Model:** \`${comp?.model ?? 'anthropic/claude-sonnet-4'}\``;
    } else {
      output = `Ran \`${normalized}\` in offline Demo Mode.`;
    }
  } else {
    const runtimeId = await ensureRuntimeSession(server, profileName, sessionKey);
    const socket = await gatewaySocketPool.ensureSocket(server, profileName);
    let raw: unknown;
    try {
      raw = await socket.call('slash.exec', {
        session_id: runtimeId,
        command: normalized,
        profile: profileName,
      });
    } catch {
      raw = await socket.call('command.dispatch', {
        session_id: runtimeId,
        name: cmdName,
        ...(cmdArg ? { arg: cmdArg } : {}),
        profile: profileName,
      });
    }
    if (typeof raw === 'string') {
      output = raw;
    } else if (isJsonObject(raw)) {
      if (raw['type'] === 'send') {
        const promptText = readString(raw['text']) ?? readString(raw['prompt']);
        if (promptText) return promptText;
      }
      output =
        readString(raw['output']) ??
        readString(raw['text']) ??
        readString(raw['message']) ??
        readString(raw['result']) ??
        'Done.';
    } else {
      output = 'Done.';
    }
  }

  // Render gateway slash command output as Markdown under the command that produced it
  const markdown = `\`${normalized}\`\n\n${output.trimEnd()}`;
  await tenantGuard.putRow(ctx, 'messages', {
    serverId: server.id,
    profileName,
    conversationKey: sessionKey,
    rowId: `slash-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    role: 'assistant',
    content: markdown,
    createdAt: Date.now(),
  });
  await loadMessagesForConversation(profileName, sessionKey);
  return null;
}

async function drainNextDemoQueuedPrompt(profileName: string, sessionKey: string): Promise<void> {
  const mapKey = conversationMapKey(profileName, sessionKey);
  if ($queueHeldByConversation.get()[mapKey]) return;
  const queued = $queuedPromptsByConversation.get()[mapKey] ?? [];
  const next = queued[0];
  if (!next) return;

  $queuedPromptsByConversation.set({
    ...$queuedPromptsByConversation.get(),
    [mapKey]: queued.slice(1),
  });
  await sendMessage(profileName, sessionKey, next.text);
}

export async function sendMessage(
  profileName: string,
  sessionKey: string,
  text: string,
  attachments?: readonly StagedAttachment[],
  options?: { readonly skipSlashIntercept?: boolean },
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  const trimmed = text.trim();
  if (!trimmed && (!attachments || attachments.length === 0)) return;

  const mapKey = conversationMapKey(profileName, sessionKey);
  await saveDraft(profileName, sessionKey, '');

  // Execute `/slash` commands via client-local handlers or `slash.exec` / `command.dispatch`
  // Only match actual `/command` syntax (not file paths like `/opt/data/...`)
  const isSlashCommand =
    !options?.skipSlashIntercept &&
    (!attachments || attachments.length === 0) &&
    /^\/[a-z][a-z0-9_-]*(?:\s|$)/i.test(trimmed);

  if (isSlashCommand) {
    const [rawCmd = ''] = trimmed.slice(1).split(/\s+/);
    const cmd = rawCmd.toLowerCase();
    if (cmd === 'new' || cmd === 'reset' || cmd === 'clear') {
      await createSideChat(profileName);
      return;
    }
    if (cmd === 'retry') {
      await regenerateLastReply(profileName, sessionKey);
      return;
    }
    try {
      const rewrittenPrompt = await executeSlashCommand(
        server,
        profileName,
        sessionKey,
        trimmed,
        server.isDemo,
      );
      if (rewrittenPrompt) {
        await sendMessage(profileName, sessionKey, rewrittenPrompt, undefined, {
          skipSlashIntercept: true,
        });
      }
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : 'Unable to run slash command.';
      const friendlyDescription =
        rawMessage === 'unsupported_command'
          ? `/${cmd} is not supported in this chat session. Type /help to see available commands.`
          : rawMessage;
      showToast({
        title: 'Command failed',
        description: friendlyDescription,
        variant: 'danger',
      });
    }
    return;
  }

  if (server.isDemo) {
    // Queue behind an already-running demo turn instead of overlapping streams
    if ($streamingPhaseByConversation.get()[mapKey]) {
      await queuePrompt(profileName, sessionKey, trimmed);
      return;
    }

    $streamingPhaseByConversation.set({
      ...$streamingPhaseByConversation.get(),
      [mapKey]: 'Thinking...',
    });

    try {
      await demoTransport.streamDirectMessage(ctx, profileName, sessionKey, trimmed, {
        onToolStart: (toolName, toolCtx) => {
          $streamingPhaseByConversation.set({
            ...$streamingPhaseByConversation.get(),
            [mapKey]: `${toolName}: ${toolCtx}`,
          });
        },
        onDelta: (_delta, accumulated) => {
          $streamingTextByConversation.set({
            ...$streamingTextByConversation.get(),
            [mapKey]: accumulated,
          });
        },
        onComplete: () => {
          const nextText = { ...$streamingTextByConversation.get() };
          delete nextText[mapKey];
          $streamingTextByConversation.set(nextText);

          const nextPhase = { ...$streamingPhaseByConversation.get() };
          delete nextPhase[mapKey];
          $streamingPhaseByConversation.set(nextPhase);
        },
      });
      await loadMessagesForConversation(profileName, sessionKey);
      await refreshConversationsFromDb();
      void drainNextDemoQueuedPrompt(profileName, sessionKey);
    } catch (err) {
      const nextPhase = { ...$streamingPhaseByConversation.get() };
      delete nextPhase[mapKey];
      $streamingPhaseByConversation.set(nextPhase);
      throw err;
    }
    return;
  }

  // Live server submit
  const userRow: MessageRow = {
    serverId: server.id,
    profileName,
    conversationKey: sessionKey,
    rowId: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    role: 'user',
    content: trimmed,
    createdAt: Date.now(),
  };
  await tenantGuard.putRow(ctx, 'messages', userRow);
  await loadMessagesForConversation(profileName, sessionKey);

  $streamingPhaseByConversation.set({
    ...$streamingPhaseByConversation.get(),
    [mapKey]: 'Sending...',
  });

  try {
    const runtimeId = await ensureRuntimeSession(server, profileName, sessionKey);
    const socket = await gatewaySocketPool.ensureSocket(server, profileName);
    const params: Record<string, unknown> = {
      session_id: runtimeId,
      profile: profileName,
      text: trimmed,
      submission_id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      queued: false,
    };
    if (attachments && attachments.length > 0) {
      params['attachments'] = attachments.map((a) => ({ path: a.path, mime: a.mime }));
    }
    await socket.call(
      'prompt.submit',
      params as import('../lib/protocol/dtos').JsonObject,
      120_000,
    );
    // Once admitted, move indicator from Sending... to Thinking... if still on Sending...
    if ($streamingPhaseByConversation.get()[mapKey] === 'Sending...') {
      $streamingPhaseByConversation.set({
        ...$streamingPhaseByConversation.get(),
        [mapKey]: 'Thinking...',
      });
    }
  } catch (err) {
    const nextPhase = { ...$streamingPhaseByConversation.get() };
    delete nextPhase[mapKey];
    $streamingPhaseByConversation.set(nextPhase);
    showToast({
      title: 'Could not send message',
      description: err instanceof Error ? err.message : 'Request failed.',
      variant: 'danger',
    });
    throw err;
  }
}

export async function stopActiveTurn(profileName: string, sessionKey: string): Promise<void> {
  const server = $activeServer.get();
  if (!server) return;
  const mapKey = conversationMapKey(profileName, sessionKey);

  const nextPhase = { ...$streamingPhaseByConversation.get() };
  delete nextPhase[mapKey];
  $streamingPhaseByConversation.set(nextPhase);

  if (!server.isDemo) {
    const runtimeId = await ensureRuntimeSession(server, profileName, sessionKey);
    const socket = await gatewaySocketPool.ensureSocket(server, profileName);
    await socket.call('session.interrupt', { session_id: runtimeId });
  }
}

export async function steerActiveTurn(
  profileName: string,
  sessionKey: string,
  text: string,
): Promise<void> {
  const server = $activeServer.get();
  if (!server || !text.trim()) return;
  if (server.isDemo) {
    await sendMessage(profileName, sessionKey, text);
    return;
  }
  const runtimeId = await ensureRuntimeSession(server, profileName, sessionKey);
  const socket = await gatewaySocketPool.ensureSocket(server, profileName);
  await socket.call('session.steer', { session_id: runtimeId, text: text.trim() });
}

export async function redirectActiveTurn(
  profileName: string,
  sessionKey: string,
  text: string,
): Promise<void> {
  const server = $activeServer.get();
  if (!server || !text.trim()) return;
  if (server.isDemo) {
    await sendMessage(profileName, sessionKey, text);
    return;
  }
  const runtimeId = await ensureRuntimeSession(server, profileName, sessionKey);
  const socket = await gatewaySocketPool.ensureSocket(server, profileName);
  await socket.call('session.redirect', { session_id: runtimeId, text: text.trim() });
}

export async function queuePrompt(
  profileName: string,
  sessionKey: string,
  text: string,
): Promise<void> {
  const server = $activeServer.get();
  if (!server || !text.trim()) return;
  const mapKey = conversationMapKey(profileName, sessionKey);
  const admissionId = `adm-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;

  const queued: QueuedPrompt = {
    admission_id: admissionId,
    status: 'queued',
    text: text.trim(),
    input_id: admissionId,
  };

  const current = $queuedPromptsByConversation.get()[mapKey] ?? [];
  $queuedPromptsByConversation.set({
    ...$queuedPromptsByConversation.get(),
    [mapKey]: [...current, queued],
  });

  if (!server.isDemo) {
    const runtimeId = await ensureRuntimeSession(server, profileName, sessionKey);
    const socket = await gatewaySocketPool.ensureSocket(server, profileName);
    await socket.call('prompt.submit', {
      session_id: runtimeId,
      text: text.trim(),
      submission_id: admissionId,
      queued: true,
    });
  }
}

export async function editQueuedPrompt(
  profileName: string,
  sessionKey: string,
  prompt: QueuedPrompt,
  newText: string,
): Promise<void> {
  const server = $activeServer.get();
  if (!server) return;
  const mapKey = conversationMapKey(profileName, sessionKey);

  if (!server.isDemo) {
    await gatewaySocketPool.replaceQueuedPrompt(
      server,
      profileName,
      sessionKey,
      prompt.admission_id,
      newText.trim(),
    );
  }

  const current = $queuedPromptsByConversation.get()[mapKey] ?? [];
  $queuedPromptsByConversation.set({
    ...$queuedPromptsByConversation.get(),
    [mapKey]: current.map((item) =>
      item.admission_id === prompt.admission_id ? { ...item, text: newText.trim() } : item,
    ),
  });
}

export async function steerQueuedPrompt(
  profileName: string,
  sessionKey: string,
  prompt: QueuedPrompt,
): Promise<void> {
  const server = $activeServer.get();
  if (!server) return;
  const mapKey = conversationMapKey(profileName, sessionKey);

  const current = $queuedPromptsByConversation.get()[mapKey] ?? [];
  $queuedPromptsByConversation.set({
    ...$queuedPromptsByConversation.get(),
    [mapKey]: current.filter((item) => item.admission_id !== prompt.admission_id),
  });

  if (!server.isDemo) {
    const runtimeId = await ensureRuntimeSession(server, profileName, sessionKey);
    await gatewaySocketPool.steerQueuedPrompt(
      server,
      profileName,
      runtimeId,
      prompt.admission_id,
    );
  } else {
    const nextPhase = { ...$streamingPhaseByConversation.get() };
    delete nextPhase[mapKey];
    $streamingPhaseByConversation.set(nextPhase);
    await sendMessage(profileName, sessionKey, prompt.text);
  }
}

export async function cancelQueuedPrompt(
  profileName: string,
  sessionKey: string,
  prompt: QueuedPrompt,
): Promise<void> {
  const server = $activeServer.get();
  if (!server) return;
  const mapKey = conversationMapKey(profileName, sessionKey);

  if (!server.isDemo) {
    await gatewaySocketPool.cancelQueuedPrompt(
      server,
      profileName,
      sessionKey,
      prompt.admission_id,
    );
  }

  const current = $queuedPromptsByConversation.get()[mapKey] ?? [];
  $queuedPromptsByConversation.set({
    ...$queuedPromptsByConversation.get(),
    [mapKey]: current.filter((item) => item.admission_id !== prompt.admission_id),
  });
}

export async function resumeQueue(profileName: string, sessionKey: string): Promise<void> {
  const server = $activeServer.get();
  if (!server) return;
  const mapKey = conversationMapKey(profileName, sessionKey);
  $queueHeldByConversation.set({
    ...$queueHeldByConversation.get(),
    [mapKey]: false,
  });

  if (!server.isDemo) {
    const runtimeId = await ensureRuntimeSession(server, profileName, sessionKey);
    const socket = await gatewaySocketPool.ensureSocket(server, profileName);
    await socket.call('prompt.resume_queue', { session_id: runtimeId, profile: profileName });
  } else if (!$streamingPhaseByConversation.get()[mapKey]) {
    void drainNextDemoQueuedPrompt(profileName, sessionKey);
  }
}

export async function pinConversation(
  profileName: string,
  sessionKey: string,
  pinned: boolean,
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  const existing = await hermesDb.conversations.get([server.id, profileName, sessionKey]);
  if (!existing) return;

  let nextRevision = existing.revision;
  if (!server.isDemo && !existing.isRoom) {
    const snap = await hermesRestClient.patchSession(
      server,
      sessionKey,
      { pinned, expected_revision: existing.revision },
      profileName,
    );
    if (snap.revision !== undefined) nextRevision = snap.revision;
  }

  await tenantGuard.putRow(ctx, 'conversations', { ...existing, pinned, revision: nextRevision });
  await refreshConversationsFromDb();
}

export async function renameConversation(
  profileName: string,
  sessionKey: string,
  title: string,
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx || !title.trim()) return;

  const existing = await hermesDb.conversations.get([server.id, profileName, sessionKey]);
  if (!existing) return;

  let nextRevision = existing.revision;
  if (!server.isDemo && !existing.isRoom) {
    const snap = await hermesRestClient.patchSession(
      server,
      sessionKey,
      { title: title.trim(), expected_revision: existing.revision },
      profileName,
    );
    if (snap.revision !== undefined) nextRevision = snap.revision;
  }

  await tenantGuard.putRow(ctx, 'conversations', {
    ...existing,
    title: title.trim(),
    revision: nextRevision,
  });
  await refreshConversationsFromDb();
}

export async function archiveConversation(
  profileName: string,
  sessionKey: string,
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  const existing = await hermesDb.conversations.get([server.id, profileName, sessionKey]);
  if (!existing) return;

  let nextRevision = existing.revision;
  if (!server.isDemo && !existing.isRoom) {
    const snap = await hermesRestClient.patchSession(
      server,
      sessionKey,
      { archived: true, expected_revision: existing.revision },
      profileName,
    );
    if (snap.revision !== undefined) nextRevision = snap.revision;
  }

  await tenantGuard.putRow(ctx, 'conversations', {
    ...existing,
    archived: true,
    revision: nextRevision,
  });
  $undoArchiveBanner.set({
    serverId: server.id,
    profileName,
    sessionKey,
    title: existing.title,
    archivedAt: Date.now(),
  });
  await refreshConversationsFromDb();
}

export async function undoArchive(): Promise<void> {
  const banner = $undoArchiveBanner.get();
  if (!banner) return;
  $undoArchiveBanner.set(null);
  await unarchiveConversation(banner.profileName, banner.sessionKey);
}

export async function unarchiveConversation(
  profileName: string,
  sessionKey: string,
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  const existing = await hermesDb.conversations.get([server.id, profileName, sessionKey]);
  if (!existing) return;

  let nextRevision = existing.revision;
  if (!server.isDemo && !existing.isRoom) {
    const snap = await hermesRestClient.patchSession(
      server,
      sessionKey,
      { archived: false, expected_revision: existing.revision },
      profileName,
    );
    if (snap.revision !== undefined) nextRevision = snap.revision;
  }

  await tenantGuard.putRow(ctx, 'conversations', {
    ...existing,
    archived: false,
    revision: nextRevision,
  });
  await refreshConversationsFromDb();
}

export async function deleteConversation(
  profileName: string,
  sessionKey: string,
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  const existing = await hermesDb.conversations.get([server.id, profileName, sessionKey]);
  if (!server.isDemo && !existing?.isRoom) {
    await hermesRestClient.deleteSession(server, sessionKey, {
      profile: profileName,
      expectedRevision: existing?.revision,
    });
  }

  if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
  await tenantGuard.withTenantWrite(ctx, 'conversations', async () => {
    await hermesDb.conversations.delete([server.id, profileName, sessionKey]);
  });
  await refreshConversationsFromDb();
}

export async function saveDraft(
  profileName: string,
  sessionKey: string,
  text: string,
): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || !ctx) return;

  const mapKey = conversationMapKey(profileName, sessionKey);
  $draftsByConversation.set({
    ...$draftsByConversation.get(),
    [mapKey]: text,
  });

  await tenantGuard.putRow(ctx, 'drafts', {
    serverId: server.id,
    profileName,
    conversationKey: sessionKey,
    text,
    updatedAt: Date.now(),
  });
}

export async function regenerateLastReply(
  profileName: string,
  sessionKey: string,
): Promise<void> {
  const mapKey = conversationMapKey(profileName, sessionKey);
  const messages = $messagesByConversation.get()[mapKey] ?? [];
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  if (!lastUser) {
    // Automated / cron / kanban deliveries have no prior user message; ask the agent to continue.
    await sendMessage(
      profileName,
      sessionKey,
      'Please continue from where the previous response was interrupted.',
      undefined,
      { skipSlashIntercept: true },
    );
    return;
  }
  await sendMessage(profileName, sessionKey, lastUser.content, undefined, {
    skipSlashIntercept: true,
  });
}

export async function searchConversations(
  query: string,
  includeAutomated = false,
): Promise<SessionSearchHitDto[]> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  const trimmed = query.trim().toLowerCase();
  if (!server || !ctx || !trimmed) return [];

  if (!server.isDemo) {
    try {
      const hits = await hermesRestClient.searchSessions(server, query.trim());
      return includeAutomated
        ? hits
        : hits.filter((h) => h.source !== 'cron' && h.source !== 'automation');
    } catch {
      // Fall back to local IndexedDB search
    }
  }

  const allMessages = await tenantGuard.listRows<'messages', MessageRow>(ctx, 'messages');
  const conversations = $conversations.get();
  const convByKey = new Map(
    conversations.map((c) => [conversationMapKey(c.profileName, c.sessionKey), c]),
  );

  const hits: SessionSearchHitDto[] = [];
  for (const msg of allMessages) {
    if (!msg.content.toLowerCase().includes(trimmed)) continue;
    const conv = convByKey.get(conversationMapKey(msg.profileName, msg.conversationKey));
    if (!includeAutomated && (conv?.source === 'cron' || msg.conversationKey.startsWith('cron-'))) {
      continue;
    }
    hits.push({
      id: msg.conversationKey,
      session_id: msg.conversationKey,
      profile: msg.profileName,
      title: conv?.title ?? msg.conversationKey,
      snippet: msg.content.slice(0, 160),
      role: msg.role,
      source: conv?.source,
      last_active: msg.createdAt,
    });
  }
  return hits.slice(0, 40);
}

function resolveConversationForEvent(
  event: GatewayInboundEvent,
): { readonly profileName: string; readonly sessionKey: string } | null {
  const sid = event.sessionId ?? readString(event.payload['session_id']);
  if (sid) {
    const mapped = runtimeToConversation.get(sid);
    if (mapped) return mapped;
    const matched = $conversations.get().find((c) => c.sessionKey === sid);
    if (matched) return { profileName: matched.profileName, sessionKey: matched.sessionKey };
  }
  const active = $activeConversationKey.get();
  if (active && (!event.profile || active.profileName === event.profile)) {
    return active;
  }
  if (sid) {
    return { profileName: event.profile ?? 'default', sessionKey: sid };
  }
  return null;
}

async function handleGatewayEvent(event: GatewayInboundEvent): Promise<void> {
  const server = $activeServer.get();
  const ctx = tenantGuard.getCurrentContext();
  if (!server || server.isDemo || !ctx) return;

  const target = resolveConversationForEvent(event);
  if (!target) return;
  const { profileName, sessionKey } = target;
  const mapKey = conversationMapKey(profileName, sessionKey);

  switch (event.name) {
    case 'message.start': {
      $streamingTextByConversation.set({
        ...$streamingTextByConversation.get(),
        [mapKey]: '',
      });
      $streamingPhaseByConversation.set({
        ...$streamingPhaseByConversation.get(),
        [mapKey]: 'Thinking...',
      });
      return;
    }

    case 'thinking.delta':
    case 'reasoning.delta': {
      $streamingPhaseByConversation.set({
        ...$streamingPhaseByConversation.get(),
        [mapKey]: 'Thinking...',
      });
      return;
    }

    case 'tool.generating':
    case 'tool.start': {
      const toolName =
        readString(event.payload['tool_name']) ??
        readString(event.payload['name']) ??
        readString(event.payload['tool']);
      $streamingPhaseByConversation.set({
        ...$streamingPhaseByConversation.get(),
        [mapKey]: toolName ? `Using ${toolName}...` : 'Using tool...',
      });
      return;
    }

    case 'tool.complete': {
      const toolName =
        readString(event.payload['tool_name']) ??
        readString(event.payload['name']) ??
        'tool';
      const output =
        readString(event.payload['output']) ??
        readString(event.payload['result']) ??
        readString(event.payload['content']) ??
        '';
      const toolRow: MessageRow = {
        serverId: server.id,
        profileName,
        conversationKey: sessionKey,
        rowId: `stream-tool-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'tool',
        content: output,
        toolName,
        createdAt: Date.now(),
      };
      await tenantGuard.putRow(ctx, 'messages', toolRow);
      await loadMessagesForConversation(profileName, sessionKey);
      return;
    }

    case 'message.delta': {
      const rawText = event.payload['delta'] ?? event.payload['text'];
      if (rawText === null) return;
      const chunk = typeof rawText === 'string' ? rawText : '';
      if (!chunk) return;
      const prev = $streamingTextByConversation.get()[mapKey] ?? '';
      $streamingTextByConversation.set({
        ...$streamingTextByConversation.get(),
        [mapKey]: prev + chunk,
      });
      $streamingPhaseByConversation.set({
        ...$streamingPhaseByConversation.get(),
        [mapKey]: 'Writing...',
      });
      return;
    }

    case 'message.interim': {
      const interimText =
        readString(event.payload['text']) ??
        readString(event.payload['content']) ??
        $streamingTextByConversation.get()[mapKey] ??
        '';
      if (interimText.trim()) {
        await tenantGuard.putRow(ctx, 'messages', {
          serverId: server.id,
          profileName,
          conversationKey: sessionKey,
          rowId: `stream-interim-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          content: interimText,
          createdAt: Date.now(),
        });
        await loadMessagesForConversation(profileName, sessionKey);
      }
      const nextText = { ...$streamingTextByConversation.get() };
      delete nextText[mapKey];
      $streamingTextByConversation.set(nextText);
      return;
    }

    case 'message.complete':
    case 'turn.interrupted':
    case 'error': {
      const accumulated = $streamingTextByConversation.get()[mapKey] ?? '';
      const nextText = { ...$streamingTextByConversation.get() };
      delete nextText[mapKey];
      $streamingTextByConversation.set(nextText);

      const nextPhase = { ...$streamingPhaseByConversation.get() };
      delete nextPhase[mapKey];
      $streamingPhaseByConversation.set(nextPhase);

      const finalText =
        readString(event.payload['text']) ??
        readString(event.payload['content']) ??
        (event.name === 'error'
          ? `⚠️ ${readString(event.payload['message']) ?? readString(event.payload['error']) ?? 'Turn failed.'}`
          : accumulated);

      if (finalText.trim()) {
        await tenantGuard.putRow(ctx, 'messages', {
          serverId: server.id,
          profileName,
          conversationKey: sessionKey,
          rowId: `stream-asst-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          content: finalText,
          createdAt: Date.now(),
        });
        await loadMessagesForConversation(profileName, sessionKey);
      }

      if (event.name === 'message.complete') {
        void syncRemoteMessages(server, profileName, sessionKey);
      }
      return;
    }

    case 'status.update': {
      const phase =
        readString(event.payload['phase']) ??
        readString(event.payload['status']) ??
        readString(event.payload['message']);
      if (phase) {
        $streamingPhaseByConversation.set({
          ...$streamingPhaseByConversation.get(),
          [mapKey]: phase,
        });
      }
      return;
    }

    default:
      return;
  }
}

gatewaySocketPool.onEvent((event) => {
  void handleGatewayEvent(event);
});

registerTenantLifecycle({
  hydrate: async () => {
    await loadConversations();
  },
  reset: resetSessionsStore,
});
