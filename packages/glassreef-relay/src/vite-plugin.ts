import http from 'node:http';
import https from 'node:https';
import type { Plugin } from 'vite';
import { createGlassReefConnectProxyMiddleware } from './connect-proxy.js';
import { PkceLoopbackBroker, createPkceLoopbackMiddleware } from './pkce-loopback.js';
import {
  RelayTargetRegistry,
  attachRelayUpgradeHandler,
  createRelayMiddleware,
} from './relay.js';

function isNodeHttpServer(value: unknown): value is http.Server | https.Server {
  return value instanceof http.Server || value instanceof https.Server;
}

function canShareIpv4LoopbackPort(httpServer: unknown): boolean {
  if (!isNodeHttpServer(httpServer)) {
    return false;
  }
  const addr = httpServer.address();
  if (!addr || typeof addr === 'string') {
    return false;
  }
  // `127.0.0.1` and `0.0.0.0` explicitly accept IPv4 loopback; `::` accepts dual-stack IPv4-mapped
  // loopback on dual-stack kernels, whereas `::1` (Vite's default `localhost` bind on macOS) only
  // listens on IPv6 and would reject `http://127.0.0.1:<port>/auth/callback` with ECONNREFUSED!
  return addr.address === '127.0.0.1' || addr.address === '0.0.0.0';
}

export function glassreefRelayVitePlugin(): Plugin {
  return {
    name: 'glassreef-relay-vite-plugin',
    configureServer(server) {
      const registry = new RelayTargetRegistry();
      const pkceBroker = new PkceLoopbackBroker();
      const relayMiddleware = createRelayMiddleware(registry);
      const connectProxyMiddleware = createGlassReefConnectProxyMiddleware();
      const pkceMiddleware = createPkceLoopbackMiddleware(pkceBroker, {
        canShareServerPort: () => canShareIpv4LoopbackPort(server.httpServer),
      });

      server.middlewares.use(pkceMiddleware);
      server.middlewares.use(connectProxyMiddleware);
      server.middlewares.use(relayMiddleware);

      if (isNodeHttpServer(server.httpServer)) {
        const detachUpgrade = attachRelayUpgradeHandler(server.httpServer, registry);
        server.httpServer.once('close', () => {
          detachUpgrade();
          registry.clear();
          void pkceBroker.closeAll();
        });
      }
    },
    configurePreviewServer(server) {
      const registry = new RelayTargetRegistry();
      const pkceBroker = new PkceLoopbackBroker();
      const relayMiddleware = createRelayMiddleware(registry);
      const connectProxyMiddleware = createGlassReefConnectProxyMiddleware();
      const pkceMiddleware = createPkceLoopbackMiddleware(pkceBroker, {
        canShareServerPort: () => canShareIpv4LoopbackPort(server.httpServer),
      });

      server.middlewares.use(pkceMiddleware);
      server.middlewares.use(connectProxyMiddleware);
      server.middlewares.use(relayMiddleware);

      if (isNodeHttpServer(server.httpServer)) {
        const detachUpgrade = attachRelayUpgradeHandler(server.httpServer, registry);
        server.httpServer.once('close', () => {
          detachUpgrade();
          registry.clear();
          void pkceBroker.closeAll();
        });
      }
    },
  };
}

export const hermesRelayVitePlugin = glassreefRelayVitePlugin;
