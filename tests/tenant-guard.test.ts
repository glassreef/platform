import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HermesDatabase } from '@glassreef/core/lib/db/database';
import {
  RlsTenantViolationError,
  StaleWorkspaceGenerationError,
  TenantGuard,
} from '@glassreef/core/lib/db/tenant-guard';
import { WebCredentialVault } from '@glassreef/core/lib/security/credential-vault';
import {
  getCachedGatewayMedia,
  putCachedGatewayMedia,
} from '@glassreef/core/lib/security/media-cache';

describe('TenantGuard & 12-table IndexedDB RLS', () => {
  let db: HermesDatabase;
  let vault: WebCredentialVault;
  let guard: TenantGuard;
  let suffix: string;

  beforeEach(() => {
    suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    db = new HermesDatabase(`test_hermes_db_${suffix}`);
    vault = new WebCredentialVault(`test_keystore_${suffix}`, `test_vault_${suffix}`);
    guard = new TenantGuard(db, vault);
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
  });

  afterEach(async () => {
    await db.delete();
  });

  it('generates random local UUIDs for SavedServer.id (never derived from install_id)', async () => {
    const installId = 'install-abc-123';
    const { server: s1 } = await guard.createServer({
      name: 'Home Box',
      baseUrl: 'https://home.example.com',
      isDemo: false,
      authRequired: true,
      authType: 'pkce',
      useRelay: false,
      pinnedInstallId: installId,
    });
    const { server: s2 } = await guard.createServer({
      name: 'Home Box 2',
      baseUrl: 'https://home2.example.com',
      isDemo: false,
      authRequired: true,
      authType: 'pkce',
      useRelay: false,
      pinnedInstallId: installId,
    });

    expect(s1.id).not.toBe(installId);
    expect(s2.id).not.toBe(installId);
    expect(s1.id).not.toBe(s2.id);
    expect(s1.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it('rejects cross-server writes with RlsTenantViolationError', async () => {
    const { server: serverA, context: ctxA } = await guard.createServer({
      name: 'Server A',
      baseUrl: 'https://a.example.com',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
      activate: true,
    });
    const { server: serverB } = await guard.createServer({
      name: 'Server B',
      baseUrl: 'https://b.example.com',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
    });

    expect(ctxA).not.toBeNull();
    if (!ctxA) return;

    // Writing a row belonging to Server B while Server A is active must fail
    await expect(
      guard.putRow(ctxA, 'companions', {
        serverId: serverB.id,
        profileName: 'hermes',
        displayName: 'Hermes',
        active: true,
        hasAvatar: false,
        skillCount: 0,
        updatedAt: Date.now(),
      }),
    ).rejects.toThrow(RlsTenantViolationError);

    // Writing a row belonging to Server A succeeds
    await guard.putRow(ctxA, 'companions', {
      serverId: serverA.id,
      profileName: 'hermes',
      displayName: 'Hermes',
      active: true,
      hasAvatar: false,
      skillCount: 2,
      updatedAt: Date.now(),
    });

    const companions = await guard.listRows(ctxA, 'companions');
    expect(companions).toHaveLength(1);
  });

  it('fences stale workspace generations after switching servers', async () => {
    const { server: serverA, context: ctxA } = await guard.createServer({
      name: 'Server A',
      baseUrl: 'https://a.example.com',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
      activate: true,
    });
    const { server: serverB } = await guard.createServer({
      name: 'Server B',
      baseUrl: 'https://b.example.com',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
    });

    expect(ctxA).not.toBeNull();
    if (!ctxA) return;

    const ctxB = await guard.activateServer(serverB.id);
    expect(ctxB.generation).toBeGreaterThan(ctxA.generation);

    // Stale context from Server A must be rejected
    await expect(
      guard.putRow(ctxA, 'drafts', {
        serverId: serverA.id,
        profileName: 'hermes',
        conversationKey: 's1',
        text: 'stale draft',
        updatedAt: Date.now(),
      }),
    ).rejects.toThrow(StaleWorkspaceGenerationError);
  });

  it('purgeServerTenant clears all 12 tables, encrypted vault credentials, and scoped localStorage keys', async () => {
    const { server: serverA, context: ctxA } = await guard.createServer({
      name: 'Server A',
      baseUrl: 'https://a.example.com',
      isDemo: false,
      authRequired: true,
      authType: 'pkce',
      useRelay: false,
      activate: true,
    });
    const { server: serverB } = await guard.createServer({
      name: 'Server B',
      baseUrl: 'https://b.example.com',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
    });

    expect(ctxA).not.toBeNull();
    if (!ctxA) return;

    const now = Date.now();
    await guard.putRow(ctxA, 'companions', {
      serverId: serverA.id,
      profileName: 'hermes',
      displayName: 'Hermes',
      active: true,
      hasAvatar: false,
      skillCount: 1,
      updatedAt: now,
    });
    await guard.putRow(ctxA, 'conversations', {
      serverId: serverA.id,
      profileName: 'hermes',
      sessionKey: 'sess-1',
      title: 'Hello',
      isRoom: false,
      pinned: false,
      archived: false,
      running: false,
      unread: false,
      updatedAt: now,
    });
    await guard.putRow(ctxA, 'messages', {
      serverId: serverA.id,
      profileName: 'hermes',
      conversationKey: 'sess-1',
      rowId: 'm1',
      role: 'user',
      content: 'hi',
      createdAt: now,
    });
    await guard.putRow(ctxA, 'drafts', {
      serverId: serverA.id,
      profileName: 'hermes',
      conversationKey: 'sess-1',
      text: 'draft',
      updatedAt: now,
    });
    await guard.putRow(ctxA, 'kanbanTasks', {
      serverId: serverA.id,
      boardSlug: 'default',
      taskId: 't1',
      title: 'Task',
      status: 'ready',
      commentCount: 0,
      updatedAt: now,
    });

    await vault.saveCredentials(serverA.id, {
      accessToken: 'secret-token-a',
      refreshToken: 'refresh-a',
    });

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`glassreef.search.recent.${serverA.id}`, '["foo"]');
      localStorage.setItem(`glassreef.search.recent.${serverB.id}`, '["bar"]');
    }

    await guard.purgeServerTenant(serverA.id);

    expect(await db.servers.get(serverA.id)).toBeUndefined();
    expect(await db.servers.get(serverB.id)).toBeDefined();
    expect(await db.companions.where('serverId').equals(serverA.id).count()).toBe(0);
    expect(await db.conversations.where('serverId').equals(serverA.id).count()).toBe(0);
    expect(await db.messages.where('serverId').equals(serverA.id).count()).toBe(0);
    expect(await db.drafts.where('serverId').equals(serverA.id).count()).toBe(0);
    expect(await db.kanbanTasks.where('serverId').equals(serverA.id).count()).toBe(0);
    expect(await vault.loadCredentials(serverA.id)).toBeNull();

    if (typeof localStorage !== 'undefined') {
      expect(localStorage.getItem(`glassreef.search.recent.${serverA.id}`)).toBeNull();
      expect(localStorage.getItem(`glassreef.search.recent.${serverB.id}`)).toBe('["bar"]');
    }
  });

  it('isolates per-serverId cached gateway media blobs and purges them on purgeServerTenant', async () => {
    const { server: serverA, context: ctxA } = await guard.createServer({
      name: 'Server A',
      baseUrl: 'https://a.example.com',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
      activate: true,
    });
    const { server: serverB } = await guard.createServer({
      name: 'Server B',
      baseUrl: 'https://b.example.com',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
    });

    expect(ctxA).not.toBeNull();
    if (!ctxA) return;

    await putCachedGatewayMedia(
      ctxA,
      'default',
      '/workspace/chart.png',
      'image/png',
      'data:image/png;base64,SERVER_A_IMAGE',
      { guard },
    );

    const hitA = await getCachedGatewayMedia(ctxA, 'default', '/workspace/chart.png', guard);
    expect(hitA?.dataUrlOrText).toBe('data:image/png;base64,SERVER_A_IMAGE');
    expect(hitA?.mimeType).toBe('image/png');

    // Switch to Server B: Server A's cached media must not be visible under Server B
    const ctxB = await guard.activateServer(serverB.id);
    const missOnB = await getCachedGatewayMedia(ctxB, 'default', '/workspace/chart.png', guard);
    expect(missOnB).toBeNull();

    // Store distinct media for Server B under the exact same path
    await putCachedGatewayMedia(
      ctxB,
      'default',
      '/workspace/chart.png',
      'image/png',
      'data:image/png;base64,SERVER_B_IMAGE',
      { guard },
    );
    const hitB = await getCachedGatewayMedia(ctxB, 'default', '/workspace/chart.png', guard);
    expect(hitB?.dataUrlOrText).toBe('data:image/png;base64,SERVER_B_IMAGE');

    // Purging Server A removes all Server A cached media while leaving Server B intact
    await guard.purgeServerTenant(serverA.id);
    expect(await db.companionBlobs.where('serverId').equals(serverA.id).count()).toBe(0);
    expect(await db.companionBlobs.where('serverId').equals(serverB.id).count()).toBe(1);

    const hitBAfterPurge = await getCachedGatewayMedia(
      ctxB,
      'default',
      '/workspace/chart.png',
      guard,
    );
    expect(hitBAfterPurge?.dataUrlOrText).toBe('data:image/png;base64,SERVER_B_IMAGE');
  });

  it('evicts oldest cached gateway media entries when exceeding per-serverId LRU byte cap', async () => {
    const { context: ctx } = await guard.createServer({
      name: 'LRU Server',
      baseUrl: 'https://lru.example.com',
      isDemo: false,
      authRequired: false,
      authType: 'none',
      useRelay: false,
      activate: true,
    });
    expect(ctx).not.toBeNull();
    if (!ctx) return;

    const payloadA = 'A'.repeat(40);
    const payloadB = 'B'.repeat(40);
    const payloadC = 'C'.repeat(40);

    await putCachedGatewayMedia(ctx, 'default', '/a.txt', 'text/plain', payloadA, {
      guard,
      maxBytes: 90,
    });
    await new Promise((r) => setTimeout(r, 5));
    await putCachedGatewayMedia(ctx, 'default', '/b.txt', 'text/plain', payloadB, {
      guard,
      maxBytes: 90,
    });
    await new Promise((r) => setTimeout(r, 5));
    await putCachedGatewayMedia(ctx, 'default', '/c.txt', 'text/plain', payloadC, {
      guard,
      maxBytes: 90,
    });

    // Oldest entry (/a.txt) must be evicted to stay within 90-byte cap, while /b.txt and /c.txt remain
    expect(await getCachedGatewayMedia(ctx, 'default', '/a.txt', guard)).toBeNull();
    expect((await getCachedGatewayMedia(ctx, 'default', '/b.txt', guard))?.dataUrlOrText).toBe(
      payloadB,
    );
    expect((await getCachedGatewayMedia(ctx, 'default', '/c.txt', guard))?.dataUrlOrText).toBe(
      payloadC,
    );
  });

  it('revokeObjectUrlsForServer revokes tracked URLs for a server on switch', () => {
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    try {
      guard.registerObjectUrl('server-a', 'blob:https://app.local/a-1');
      guard.registerObjectUrl('server-a', 'blob:https://app.local/a-2');
      guard.registerObjectUrl('server-b', 'blob:https://app.local/b-1');

      const revokedCount = guard.revokeObjectUrlsForServer('server-a');
      expect(revokedCount).toBe(2);
      expect(revokeSpy).toHaveBeenCalledTimes(2);
      expect(revokeSpy).toHaveBeenCalledWith('blob:https://app.local/a-1');
      expect(revokeSpy).toHaveBeenCalledWith('blob:https://app.local/a-2');
      expect(revokeSpy).not.toHaveBeenCalledWith('blob:https://app.local/b-1');

      // Calling again for server-a is a no-op
      expect(guard.revokeObjectUrlsForServer('server-a')).toBe(0);

      // Server B's tracked URL is still revoked when switching away from server-b
      expect(guard.revokeObjectUrlsForServer('server-b')).toBe(1);
      expect(revokeSpy).toHaveBeenCalledWith('blob:https://app.local/b-1');
    } finally {
      revokeSpy.mockRestore();
    }
  });
});
