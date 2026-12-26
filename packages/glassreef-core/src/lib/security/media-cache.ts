/**
 * Per-`serverId` gateway media & file cache backed by `hermesDb.companionBlobs`.
 *
 * Every read and write goes strictly through `TenantGuard` under the compound
 * primary key `[ctx.serverId, profileName, 'media:' + pathKey]`, with a ~100 MiB
 * per-server LRU eviction cap.
 */

import type { Table } from 'dexie';
import type { CompanionBlobRow } from '../db/schema';
import {
  tenantGuard,
  type ScopedTenantContext,
  type TenantGuard,
} from '../db/tenant-guard';
import { isSandboxFilePath } from '../library/library-extractor';
import { hermesRestClient, type ServerConnectionTarget } from '../network/rest-client';
import { isSameOriginAsServer } from './remote-content-policy';

export const MAX_MEDIA_CACHE_BYTES = 100 * 1024 * 1024; // 100 MiB per serverId
export const MEDIA_BLOB_KEY_PREFIX = 'media:';

export interface CachedGatewayMedia {
  readonly mimeType: string;
  readonly dataUrlOrText: string;
  readonly updatedAt: number;
}

export interface GatewayMediaTarget {
  readonly path: string;
  readonly profile?: string;
}

export interface PutCachedGatewayMediaOptions {
  readonly guard?: TenantGuard;
  readonly maxBytes?: number;
}

const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function estimateStringBytes(value: string): number {
  if (textEncoder) {
    return textEncoder.encode(value).byteLength;
  }
  return value.length * 2;
}

function estimateRowBytes(row: CompanionBlobRow): number {
  let bytes = 0;
  if (typeof row.dataUrl === 'string') {
    bytes += estimateStringBytes(row.dataUrl);
  }
  if (row.blob) {
    bytes += row.blob.size;
  }
  if (typeof row.jsonPayload === 'string') {
    bytes += estimateStringBytes(row.jsonPayload);
  }
  return bytes;
}

function buildBlobKey(pathKey: string): string {
  return `${MEDIA_BLOB_KEY_PREFIX}${pathKey}`;
}

function parseMimeFromDataUrl(dataUrl: string, fallback = 'application/octet-stream'): string {
  const match = /^data:([^;,]+)/i.exec(dataUrl);
  return match?.[1]?.trim().toLowerCase() || fallback;
}

/**
 * Extracts a gateway filesystem `path` (and optional `profile`) when `rawSrc`
 * refers to a live server `/api/fs/download`, `/api/fs/read-data-url`, or
 * sandbox file path. Returns `null` for demo assets, data/blob URLs, or
 * off-origin URLs.
 */
export function extractGatewayMediaPath(
  rawSrc: string,
  serverBaseUrl?: string | null,
): GatewayMediaTarget | null {
  const trimmed = rawSrc.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('/demo/') ||
    trimmed.startsWith('/icons/')
  ) {
    return null;
  }

  if (
    trimmed.startsWith('/api/fs/download') ||
    trimmed.startsWith('/api/fs/read-data-url') ||
    trimmed.startsWith('/api/fs/read')
  ) {
    try {
      const parsed = new URL(trimmed, 'https://hermes.local');
      const path = parsed.searchParams.get('path')?.trim();
      if (!path) return null;
      const profile = parsed.searchParams.get('profile')?.trim() || undefined;
      return { path, profile };
    } catch {
      return null;
    }
  }

  if (/^https?:\/\//i.test(trimmed)) {
    if (!isSameOriginAsServer(trimmed, serverBaseUrl)) return null;
    try {
      const parsed = new URL(trimmed);
      if (
        parsed.pathname === '/api/fs/download' ||
        parsed.pathname === '/api/fs/read-data-url' ||
        parsed.pathname === '/api/fs/read'
      ) {
        const path = parsed.searchParams.get('path')?.trim();
        if (!path) return null;
        const profile = parsed.searchParams.get('profile')?.trim() || undefined;
        return { path, profile };
      }
      return null;
    } catch {
      return null;
    }
  }

  if (isSandboxFilePath(trimmed)) {
    return { path: trimmed };
  }

  return null;
}

/**
 * Retrieves a cached gateway media/document payload for `[ctx.serverId, profileName, 'media:' + pathKey]`
 * strictly through `TenantGuard`.
 */
export async function getCachedGatewayMedia(
  ctx: ScopedTenantContext,
  profileName: string,
  pathKey: string,
  guard: TenantGuard = tenantGuard,
): Promise<CachedGatewayMedia | null> {
  const blobKey = buildBlobKey(pathKey);
  const row = await guard.withTenantRead(ctx, 'companionBlobs', async (rawTable) => {
    const table = rawTable as Table<CompanionBlobRow, [string, string, string]>;
    return table.get([ctx.serverId, profileName, blobKey]);
  });

  if (!row || row.serverId !== ctx.serverId || typeof row.dataUrl !== 'string') {
    return null;
  }

  return {
    mimeType: row.mimeType,
    dataUrlOrText: row.dataUrl,
    updatedAt: row.updatedAt,
  };
}

/**
 * Stores a gateway media/document payload in `hermesDb.companionBlobs` under
 * `[ctx.serverId, profileName, 'media:' + pathKey]` strictly through `TenantGuard`,
 * enforcing a per-`serverId` LRU cap (default ~100 MiB).
 */
export async function putCachedGatewayMedia(
  ctx: ScopedTenantContext,
  profileName: string,
  pathKey: string,
  mimeType: string,
  dataUrlOrText: string,
  options: PutCachedGatewayMediaOptions = {},
): Promise<void> {
  const guard = options.guard ?? tenantGuard;
  const maxBytes = options.maxBytes ?? MAX_MEDIA_CACHE_BYTES;
  const incomingBytes = estimateStringBytes(dataUrlOrText);
  if (incomingBytes > maxBytes) {
    return;
  }

  const blobKey = buildBlobKey(pathKey);
  const now = Date.now();
  const row: CompanionBlobRow = {
    serverId: ctx.serverId,
    profileName,
    blobKey,
    mimeType,
    dataUrl: dataUrlOrText,
    updatedAt: now,
  };

  await guard.withTenantWrite(ctx, 'companionBlobs', async (rawTable) => {
    const table = rawTable as Table<CompanionBlobRow, [string, string, string]>;
    await table.put(row);

    const serverRows = await table.where('serverId').equals(ctx.serverId).toArray();
    const mediaRows = serverRows.filter((r) => r.blobKey.startsWith(MEDIA_BLOB_KEY_PREFIX));

    let totalBytes = 0;
    for (const item of mediaRows) {
      totalBytes += estimateRowBytes(item);
    }

    if (totalBytes <= maxBytes) return;

    // Sort oldest first so least-recently-updated entries are evicted first,
    // keeping the just-written entry protected from eviction.
    const candidates = mediaRows
      .filter((item) => !(item.profileName === profileName && item.blobKey === blobKey))
      .toSorted((a, b) => a.updatedAt - b.updatedAt);

    const keysToDelete: [string, string, string][] = [];
    for (const candidate of candidates) {
      if (totalBytes <= maxBytes) break;
      keysToDelete.push([candidate.serverId, candidate.profileName, candidate.blobKey]);
      totalBytes -= estimateRowBytes(candidate);
    }

    if (keysToDelete.length > 0) {
      await table.bulkDelete(keysToDelete);
    }
  });
}

/**
 * Checks the per-server IndexedDB media cache first; on miss, fetches a
 * live-server file as a data URL via `/api/fs/download` and caches it.
 */
export async function loadOrFetchGatewayMediaDataUrl(
  server: ServerConnectionTarget,
  ctx: ScopedTenantContext,
  profileName: string,
  filePath: string,
  guard: TenantGuard = tenantGuard,
): Promise<CachedGatewayMedia> {
  const cached = await getCachedGatewayMedia(ctx, profileName, filePath, guard);
  if (cached) {
    return cached;
  }

  const dataUrl = await hermesRestClient.fetchFileDataUrl(server, filePath, profileName);
  const mimeType = parseMimeFromDataUrl(dataUrl);
  if (guard.getCurrentContext()?.generation === ctx.generation) {
    await putCachedGatewayMedia(ctx, profileName, filePath, mimeType, dataUrl, { guard }).catch(
      () => undefined,
    );
  }
  return {
    mimeType,
    dataUrlOrText: dataUrl,
    updatedAt: Date.now(),
  };
}

/**
 * Checks the per-server IndexedDB media cache first; on miss, reads a
 * live-server text document via `/api/fs/read` and caches it.
 */
export async function loadOrFetchGatewayFileText(
  server: ServerConnectionTarget,
  ctx: ScopedTenantContext,
  profileName: string,
  filePath: string,
  mimeType = 'text/plain',
  guard: TenantGuard = tenantGuard,
): Promise<CachedGatewayMedia> {
  const cacheKey = `text:${filePath}`;
  const cached = await getCachedGatewayMedia(ctx, profileName, cacheKey, guard);
  if (cached) {
    return cached;
  }

  const text = await hermesRestClient.readFileText(server, filePath, profileName);
  if (guard.getCurrentContext()?.generation === ctx.generation) {
    await putCachedGatewayMedia(ctx, profileName, cacheKey, mimeType, text, { guard }).catch(
      () => undefined,
    );
  }
  return {
    mimeType,
    dataUrlOrText: text,
    updatedAt: Date.now(),
  };
}
