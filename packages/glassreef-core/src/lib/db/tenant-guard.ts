/**
 * Browser-side Row-Level Security (RLS) guard for `glassreef_workspace_v1`.
 * Enforces single-active-server isolation and workspace generation fencing on
 * every read and write, plus atomic full-tenant purge.
 */

import type { Table } from 'dexie';
import { hermesDb, type HermesDatabase } from './database';
import { TENANT_TABLE_NAMES, type SavedServerRow, type TenantTableName } from './schema';
import { credentialVault, type WebCredentialVault } from '../security/credential-vault';

export const BUILTIN_DEMO_SERVER_IDS = [
  'demo',
  'demo-strategy',
  'demo-muses',
  'demo-circle',
  'demo-glassreef',
] as const;

export const DEMO_SERVER_IDS = BUILTIN_DEMO_SERVER_IDS;

export type BuiltinDemoServerId = (typeof BUILTIN_DEMO_SERVER_IDS)[number];

export type DemoServerId = BuiltinDemoServerId | `demo-${string}`;

export class RlsTenantViolationError extends Error {
  readonly table: string;
  readonly attemptedServerId: string;
  readonly activeServerId: string | null;

  constructor(table: string, attemptedServerId: string, activeServerId: string | null) {
    super(
      `RLS_TENANT_VIOLATION on ${table}: write for ${attemptedServerId} rejected (active=${activeServerId})`,
    );
    this.name = 'RlsTenantViolationError';
    this.table = table;
    this.attemptedServerId = attemptedServerId;
    this.activeServerId = activeServerId;
  }
}

export class StaleWorkspaceGenerationError extends Error {
  readonly attemptedGeneration: number;
  readonly currentGeneration: number;

  constructor(attemptedGeneration: number, currentGeneration: number) {
    super(
      `STALE_WORKSPACE_GENERATION: operation generation ${attemptedGeneration} != current ${currentGeneration}`,
    );
    this.name = 'StaleWorkspaceGenerationError';
    this.attemptedGeneration = attemptedGeneration;
    this.currentGeneration = currentGeneration;
  }
}

export interface ScopedTenantContext {
  readonly serverId: string;
  readonly generation: number;
}

/**
 * Generates a fresh random local UUID for a saved server.
 * `SavedServer.id` is strictly local and MUST NEVER be derived from `install_id`.
 */
export function createLocalServerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isDemoServerId(serverId: string): serverId is DemoServerId {
  const clean = serverId.trim().toLowerCase();
  return clean === 'demo' || (clean.startsWith('demo-') && clean.length > 5);
}

export function toDemoServerId(
  rawId?: string | null,
  fallbackSlug = 'vertical',
): DemoServerId {
  const cleaned = (rawId?.trim() || fallbackSlug.trim() || 'vertical')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!cleaned || cleaned === 'demo') {
    return 'demo';
  }
  return cleaned.startsWith('demo-') ? (cleaned as DemoServerId) : (`demo-${cleaned}` as DemoServerId);
}

/**
 * Removes all `localStorage` keys scoped to a specific server (`glassreef.*.<serverId>`,
 * plus any legacy `hermes.*.<serverId>` keys).
 */
export function clearScopedLocalStorage(serverId: string): number {
  if (typeof localStorage === 'undefined' || typeof localStorage.key !== 'function') return 0;
  const suffix = `.${serverId}`;
  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key && (key.startsWith('glassreef.') || key.startsWith('hermes.')) && key.endsWith(suffix)) {
      keysToRemove.push(key);
    }
  }
  for (const key of keysToRemove) {
    localStorage.removeItem(key);
  }
  return keysToRemove.length;
}

export class TenantGuard {
  private readonly db: HermesDatabase;
  private readonly vault: WebCredentialVault;
  private currentGeneration = 0;
  private activeServerId: string | null = null;
  private readonly objectUrlsByServer = new Map<string, Set<string>>();

  constructor(db: HermesDatabase = hermesDb, vault: WebCredentialVault = credentialVault) {
    this.db = db;
    this.vault = vault;
  }

  getGeneration(): number {
    return this.currentGeneration;
  }

  getActiveServerId(): string | null {
    return this.activeServerId;
  }

  getCurrentContext(): ScopedTenantContext | null {
    if (!this.activeServerId) return null;
    return {
      serverId: this.activeServerId,
      generation: this.currentGeneration,
    };
  }

  /**
   * Synchronizes in-memory active server state from the `servers` table
   * (e.g. on initial app boot).
   */
  async hydrateFromDatabase(): Promise<ScopedTenantContext | null> {
    const allServers = await this.db.servers.toArray();
    const active = allServers.find((row) => row.isActive);
    if (!active) {
      this.activeServerId = null;
      return null;
    }
    this.activeServerId = active.id;
    this.currentGeneration += 1;
    return {
      serverId: active.id,
      generation: this.currentGeneration,
    };
  }

  /**
   * Creates a new server entry with a strictly local random UUID (unless a
   * built-in demo preset ID is explicitly provided for demo seeding).
   */
  async createServer(
    input: Omit<SavedServerRow, 'id' | 'createdAt' | 'isActive'> & {
      demoId?: DemoServerId;
      activate?: boolean;
    },
  ): Promise<{ server: SavedServerRow; context: ScopedTenantContext | null }> {
    const id = input.isDemo && input.demoId ? input.demoId : createLocalServerId();
    const now = Date.now();
    const row: SavedServerRow = {
      id,
      name: input.name,
      baseUrl: input.baseUrl,
      isActive: false,
      isDemo: input.isDemo,
      authRequired: input.authRequired,
      authType: input.authType,
      useRelay: input.useRelay,
      ...(input.edgeWorkspaceId ? { edgeWorkspaceId: input.edgeWorkspaceId } : {}),
      pinnedInstallId: input.pinnedInstallId,
      lastSeenVersion: input.lastSeenVersion,
      createdAt: now,
      lastConnectedAt: input.lastConnectedAt,
    };

    await this.db.servers.put(row);
    if (input.activate) {
      const context = await this.activateServer(id);
      return { server: { ...row, isActive: true }, context };
    }
    return { server: row, context: this.getCurrentContext() };
  }

  /**
   * Atomically switches the active tenant in IndexedDB and increments the
   * workspace generation fence so in-flight operations for the previous server
   * cannot commit stale writes.
   */
  async activateServer(serverId: string): Promise<ScopedTenantContext> {
    const target = await this.db.servers.get(serverId);
    if (!target) {
      throw new Error(`Cannot activate unknown server: ${serverId}`);
    }

    await this.db.transaction('rw', this.db.servers, async () => {
      const all = await this.db.servers.toArray();
      for (const row of all) {
        const shouldBeActive = row.id === serverId;
        if (row.isActive !== shouldBeActive) {
          await this.db.servers.update(row.id, { isActive: shouldBeActive });
        }
      }
    });

    this.activeServerId = serverId;
    this.currentGeneration += 1;
    return {
      serverId,
      generation: this.currentGeneration,
    };
  }

  /**
   * Tracks a `URL.createObjectURL(...)` created for a server's cached media so
   * `purgeServerTenant` revokes it cleanly.
   */
  registerObjectUrl(serverId: string, objectUrl: string): void {
    let bucket = this.objectUrlsByServer.get(serverId);
    if (!bucket) {
      bucket = new Set<string>();
      this.objectUrlsByServer.set(serverId, bucket);
    }
    bucket.add(objectUrl);
  }

  revokeServerObjectUrls(serverId: string): number {
    const bucket = this.objectUrlsByServer.get(serverId);
    if (!bucket) return 0;
    let count = 0;
    for (const url of bucket) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
      count += 1;
    }
    this.objectUrlsByServer.delete(serverId);
    return count;
  }

  /**
   * Alias for `revokeServerObjectUrls`, used on server switches and tenant purges.
   */
  revokeObjectUrlsForServer(serverId: string): number {
    return this.revokeServerObjectUrls(serverId);
  }

  /**
   * Verifies both the in-memory generation fence and the persisted active
   * server row in IndexedDB.
   */
  async verifyContext(
    ctx: ScopedTenantContext,
    tableName: string,
    attemptedServerId: string = ctx.serverId,
  ): Promise<void> {
    if (ctx.generation !== this.currentGeneration) {
      throw new StaleWorkspaceGenerationError(ctx.generation, this.currentGeneration);
    }

    const activeServers = await this.db.servers.filter((s) => s.isActive).toArray();
    const persistedActiveId = activeServers[0]?.id ?? null;

    if (
      persistedActiveId === null ||
      persistedActiveId !== ctx.serverId ||
      attemptedServerId !== ctx.serverId
    ) {
      throw new RlsTenantViolationError(tableName, attemptedServerId, persistedActiveId);
    }
  }

  /**
   * Executes a tenant-scoped read against a table after verifying the active
   * tenant and generation fence.
   */
  async withTenantRead<T>(
    ctx: ScopedTenantContext,
    tableName: TenantTableName,
    fn: (table: Table<unknown, unknown>) => Promise<T>,
  ): Promise<T> {
    await this.verifyContext(ctx, tableName);
    const table = this.db[tableName] as unknown as Table<unknown, unknown>;
    const result = await fn(table);
    if (ctx.generation !== this.currentGeneration) {
      throw new StaleWorkspaceGenerationError(ctx.generation, this.currentGeneration);
    }
    return result;
  }

  /**
   * Executes a tenant-scoped write transaction after verifying active server
   * isolation and generation fencing.
   */
  async withTenantWrite<T>(
    ctx: ScopedTenantContext,
    tableName: TenantTableName,
    fn: (table: Table<unknown, unknown>) => Promise<T>,
  ): Promise<T> {
    await this.verifyContext(ctx, tableName);
    const table = this.db[tableName] as unknown as Table<unknown, unknown>;
    return this.db.transaction('rw', [this.db.servers, table], async () => {
      await this.verifyContext(ctx, tableName);
      return fn(table);
    });
  }

  /**
   * Safely upserts a single tenant-owned row, throwing `RlsTenantViolationError`
   * if `row.serverId` does not match the active tenant context.
   */
  async putRow<K extends TenantTableName, Row extends { serverId: string }>(
    ctx: ScopedTenantContext,
    tableName: K,
    row: Row,
  ): Promise<void> {
    await this.verifyContext(ctx, tableName, row.serverId);
    const table = this.db[tableName] as unknown as Table<Row, unknown>;
    await this.db.transaction('rw', [this.db.servers, table], async () => {
      await this.verifyContext(ctx, tableName, row.serverId);
      await table.put(row);
    });
  }

  /**
   * Safely bulk-upserts tenant-owned rows, rejecting the entire batch if any
   * row belongs to a different serverId.
   */
  async bulkPutRows<K extends TenantTableName, Row extends { serverId: string }>(
    ctx: ScopedTenantContext,
    tableName: K,
    rows: readonly Row[],
  ): Promise<void> {
    for (const row of rows) {
      if (row.serverId !== ctx.serverId) {
        throw new RlsTenantViolationError(tableName, row.serverId, this.activeServerId);
      }
    }
    await this.verifyContext(ctx, tableName);
    if (rows.length === 0) return;

    const table = this.db[tableName] as unknown as Table<Row, unknown>;
    await this.db.transaction('rw', [this.db.servers, table], async () => {
      await this.verifyContext(ctx, tableName);
      await table.bulkPut([...rows]);
    });
  }

  /**
   * Queries all rows for the active tenant from the specified table.
   */
  async listRows<K extends TenantTableName, Row extends { serverId: string }>(
    ctx: ScopedTenantContext,
    tableName: K,
  ): Promise<Row[]> {
    await this.verifyContext(ctx, tableName);
    const table = this.db[tableName] as unknown as Table<Row, unknown>;
    const rows = await table.where('serverId').equals(ctx.serverId).toArray();
    if (ctx.generation !== this.currentGeneration) {
      throw new StaleWorkspaceGenerationError(ctx.generation, this.currentGeneration);
    }
    return rows;
  }

  /**
   * Clears cached tenant workspace rows in IndexedDB (conversations, messages,
   * companions, work, rooms, etc.) while preserving the saved server row and
   * encrypted credentials. Used when switching logical departments on the same server.
   */
  async clearServerWorkspaceCache(serverId: string): Promise<void> {
    const tables = TENANT_TABLE_NAMES.map((name) => this.db[name]);
    await this.db.transaction('rw', tables, async () => {
      for (const tableName of TENANT_TABLE_NAMES) {
        await this.db[tableName].where('serverId').equals(serverId).delete();
      }
    });
    this.revokeServerObjectUrls(serverId);
  }

  /**
   * Atomically purges all data belonging to `serverId`:
   * 1. Deletes rows across all 12 IndexedDB tables (`servers` + 11 tenant tables)
   * 2. Deletes encrypted credentials from `WebCredentialVault`
   * 3. Revokes tracked Object URLs and deletes scoped Cache Storage buckets
   * 4. Removes all `glassreef.*.<serverId>` (and legacy `hermes.*.<serverId>`) `localStorage` keys
   */
  async purgeServerTenant(
    serverId: string,
    options: { readonly keepServerRow?: boolean } = {},
  ): Promise<void> {
    const allTables = [
      this.db.servers,
      ...TENANT_TABLE_NAMES.map((name) => this.db[name]),
    ];

    await this.db.transaction('rw', allTables, async () => {
      for (const tableName of TENANT_TABLE_NAMES) {
        await this.db[tableName].where('serverId').equals(serverId).delete();
      }
      if (!options.keepServerRow) {
        await this.db.servers.delete(serverId);
      }
    });

    if (!options.keepServerRow && this.activeServerId === serverId) {
      this.activeServerId = null;
      this.currentGeneration += 1;
    }

    await this.vault.deleteCredentials(serverId);
    this.revokeServerObjectUrls(serverId);

    if (typeof caches !== 'undefined' && typeof caches.delete === 'function') {
      await caches.delete(`glassreef-media-${serverId}`).catch(() => false);
      await caches.delete(`hermes-media-${serverId}`).catch(() => false);
    }

    clearScopedLocalStorage(serverId);
  }
}

export const tenantGuard = new TenantGuard();

export async function purgeServerTenant(
  serverId: string,
  options?: { readonly keepServerRow?: boolean },
): Promise<void> {
  return tenantGuard.purgeServerTenant(serverId, options);
}
