import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PkceLoopbackBroker, createPkceLoopbackMiddleware } from './pkce-loopback.js';
import { createGlassReefConnectProxyMiddleware } from './connect-proxy.js';
import { createEdge, getEdgeConnectUpstream } from './edge/middleware.js';
import { createEdgeRuntimeFromEnv, type EdgeRuntime } from './edge/runtime.js';
import {
  RelayTargetRegistry,
  attachRelayUpgradeHandler,
  createRelayMiddleware,
  sendJson,
  type RelayMiddleware,
} from './relay.js';

export * from './relay.js';
export * from './pkce-loopback.js';
export * from './connect-proxy.js';
export * from './edge/index.js';

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function resolveSafeStaticPath(distDir: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const relative = decoded.replace(/^\/+/, '');
  const resolved = path.resolve(distDir, relative);
  const rootWithSep = distDir.endsWith(path.sep) ? distDir : `${distDir}${path.sep}`;
  if (resolved !== distDir && !resolved.startsWith(rootWithSep)) {
    return null;
  }
  return resolved;
}

async function serveFile(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  cacheControl: string,
): Promise<boolean> {
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) {
      return false;
    }
    const headers: Record<string, string> = {
      'Content-Type': getMimeType(filePath),
      'Content-Length': String(stat.size),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': cacheControl,
    };
    res.writeHead(200, headers);
    if ((req.method ?? 'GET').toUpperCase() === 'HEAD') {
      res.end();
      return true;
    }
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.writableEnded) {
        res.destroy();
      }
    });
    stream.pipe(res);
    return true;
  } catch {
    return false;
  }
}

export interface RelayServerOptions {
  readonly distDir?: string;
  readonly pkceTtlMs?: number;
  /**
   * Authenticating edge. Omit to read `GLASSREEF_EDGE_*` from the environment (off when the issuer is
   * unset); pass `null` to force it off, or a runtime to supply one directly.
   */
  readonly edge?: EdgeRuntime | null;
}

export interface RelayServerInstance {
  readonly server: http.Server;
  readonly registry: RelayTargetRegistry;
  readonly pkceBroker: PkceLoopbackBroker;
  /** The authenticating edge, or `null` when it is off. */
  readonly edge: EdgeRuntime | null;
  close(): Promise<void>;
}

function resolveDefaultDistDir(currentDir: string): string {
  const explicit = process.env.GLASSREEF_DIST_DIR ?? process.env.HERMES_DIST_DIR;
  if (explicit && explicit.trim().length > 0) {
    return path.resolve(explicit.trim());
  }
  const appName = (process.env.GLASSREEF_APP ?? 'companion').trim().toLowerCase();
  if (appName === 'glassreef-web' || appName === 'glassreef' || appName === 'glassreef') {
    return path.resolve(currentDir, '../dist-glassreef');
  }
  return path.resolve(currentDir, '../dist');
}

export interface AttachedRelayHandle {
  readonly registry: RelayTargetRegistry;
  readonly pkceBroker: PkceLoopbackBroker;
  readonly middleware: RelayMiddleware;
  /** The authenticating edge, or `null` when it is off. */
  readonly edge: EdgeRuntime | null;
  detach(): Promise<void>;
}

/**
 * Attaches the GlassReef HTTP/WS relay + RFC 8252 PKCE loopback broker onto an
 * existing Node `http.Server` / `https.Server`.
 */
export function attachRelayToServer(
  server: http.Server | https.Server,
  options?: { readonly pkceTtlMs?: number; readonly edge?: EdgeRuntime | null },
): AttachedRelayHandle {
  // Resolved first: a partly configured edge must stop startup before anything is attached.
  const edgeRuntime = options?.edge !== undefined ? options.edge : createEdgeRuntimeFromEnv();
  const registry = new RelayTargetRegistry();
  const edge = edgeRuntime ? createEdge(edgeRuntime, registry) : null;
  const pkceBroker = new PkceLoopbackBroker(
    options?.pkceTtlMs !== undefined ? { ttlMs: options.pkceTtlMs } : undefined,
  );
  const pkceMiddleware = createPkceLoopbackMiddleware(pkceBroker);
  const connectMiddleware = createGlassReefConnectProxyMiddleware(
    edge ? { resolveUpstream: getEdgeConnectUpstream } : {},
  );
  const relayMiddleware = createRelayMiddleware(registry, {
    isEdgeEnabled: Boolean(edgeRuntime),
  });
  const openMiddleware: RelayMiddleware = (req, res, next) => {
    pkceMiddleware(req, res, () => {
      connectMiddleware(req, res, () => {
        relayMiddleware(req, res, next);
      });
    });
  };
  // With the edge on it runs first, so no later middleware sees an unauthenticated API request.
  const middleware: RelayMiddleware = edge
    ? (req, res, next) => {
        edge.middleware(req, res, () => {
          connectMiddleware(req, res, () => {
            relayMiddleware(req, res, next);
          });
        });
      }
    : openMiddleware;
  const detachUpgrade = attachRelayUpgradeHandler(
    server,
    registry,
    edge ? { authorizeUpgrade: edge.authorizeUpgrade } : undefined,
  );
  const detach = async (): Promise<void> => {
    detachUpgrade();
    registry.clear();
    await pkceBroker.closeAll();
    edgeRuntime?.close();
  };
  return { registry, pkceBroker, middleware, edge: edgeRuntime, detach };
}

export function createRelayServer(options?: RelayServerOptions): RelayServerInstance {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const distDir = path.resolve(options?.distDir ?? resolveDefaultDistDir(currentDir));
  let relayHandle: AttachedRelayHandle | null = null;

  const server = http.createServer((req, res) => {
    if (!relayHandle) {
      void handleStaticRequest(req, res, distDir);
      return;
    }
    relayHandle.middleware(req, res, () => {
      void handleStaticRequest(req, res, distDir);
    });
  });

  relayHandle = attachRelayToServer(server, {
    pkceTtlMs: options?.pkceTtlMs,
    ...(options?.edge !== undefined ? { edge: options.edge } : {}),
  });

  const close = async (): Promise<void> => {
    if (relayHandle) {
      await relayHandle.detach();
    }
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
    });
  };

  return {
    server,
    registry: relayHandle.registry,
    pkceBroker: relayHandle.pkceBroker,
    edge: relayHandle.edge,
    close,
  };
}

async function handleStaticRequest(
  req: IncomingMessage,
  res: ServerResponse,
  distDir: string,
): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase();
  const rawUrl = req.url ?? '/';
  const pathname = rawUrl.split('?', 1)[0] ?? '/';

  if (pathname.startsWith('/api/')) {
    sendJson(res, 404, { error: 'not_found', detail: 'Unknown API route' });
    return;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, {
      Allow: 'GET, HEAD',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end('Method Not Allowed');
    return;
  }

  const candidate = resolveSafeStaticPath(distDir, pathname);
  if (candidate && pathname !== '/') {
    const isImmutableAsset = pathname.startsWith('/assets/');
    const cacheControl = isImmutableAsset
      ? 'public, max-age=31536000, immutable'
      : 'no-cache';
    const served = await serveFile(req, res, candidate, cacheControl);
    if (served) {
      return;
    }
  }

  const indexPath = path.join(distDir, 'index.html');
  const servedIndex = await serveFile(req, res, indexPath, 'no-cache');
  if (!servedIndex) {
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end('dist/index.html not found. Run `npm run build` first.');
  }
}

export async function startRelayServer(
  options?: RelayServerOptions,
): Promise<RelayServerInstance> {
  const rawPort = process.env.PORT;
  const parsedPort = rawPort ? Number.parseInt(rawPort, 10) : 4173;
  const port = Number.isFinite(parsedPort) && parsedPort >= 0 ? parsedPort : 4173;
  const host = process.env.HOST ?? '127.0.0.1';

  const instance = createRelayServer(options);

  await new Promise<void>((resolve, reject) => {
    instance.server.once('error', reject);
    instance.server.listen(port, host, () => {
      instance.server.off('error', reject);
      resolve();
    });
  });

  const shutdown = (): void => {
    void instance.close().finally(() => {
      process.exit(0);
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  return instance;
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  void startRelayServer().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Failed to start Hermes relay server: ${message}\n`);
    process.exit(1);
  });
}
