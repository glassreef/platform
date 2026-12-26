/**
 * Reactive Nanostores state for `glassreef-connect` OAuth connectors & `needs_reauth` alerts.
 */

import { atom, computed } from 'nanostores';
import { tenantGuard } from '../lib/db/tenant-guard';
import {
  ConnectorClient,
  type ConnectorSummaryDto,
} from '../lib/network/connectors-client';
import { $activeServer, registerTenantLifecycle } from './servers-store';

export const $connectors = atom<readonly ConnectorSummaryDto[]>([]);
export const $connectorsLoading = atom<boolean>(false);
export const $connectorsAvailable = atom<boolean>(false);
export const $connectorsSandboxMode = atom<boolean>(false);

export const $needsReauthConnectors = computed($connectors, (list) =>
  list.filter((c) => c.status === 'needs_reauth'),
);

export function resetConnectorsStore(): void {
  $connectors.set([]);
  $connectorsLoading.set(false);
  $connectorsAvailable.set(false);
  $connectorsSandboxMode.set(false);
}

registerTenantLifecycle({
  reset: resetConnectorsStore,
  hydrate: () => {
    // Loaded on demand by Settings / Go-Live Wizard / ReconnectBanner for live servers only
  },
});

export async function loadConnectors(client = new ConnectorClient()): Promise<void> {
  const server = $activeServer.get();
  const startGen = tenantGuard.getCurrentContext()?.generation;
  if (server?.isDemo) {
    resetConnectorsStore();
    return;
  }

  $connectorsLoading.set(true);
  try {
    const data = await client.listConnectors();
    if (
      startGen !== undefined &&
      tenantGuard.getCurrentContext()?.generation !== startGen
    ) {
      return;
    }
    $connectors.set(data.connectors);
    $connectorsSandboxMode.set(data.sandboxMode);
    $connectorsAvailable.set(true);
  } catch {
    if (
      startGen !== undefined &&
      tenantGuard.getCurrentContext()?.generation !== startGen
    ) {
      return;
    }
    $connectorsAvailable.set(false);
  } finally {
    if (
      startGen === undefined ||
      tenantGuard.getCurrentContext()?.generation === startGen
    ) {
      $connectorsLoading.set(false);
    }
  }
}

export async function startConnectorOAuth(
  provider: string,
  options: { readonly returnUrl?: string; readonly scopes?: readonly string[] } = {},
  client = new ConnectorClient(),
): Promise<string> {
  const res = await client.startOAuth(provider, options);
  return res.authorizeUrl;
}

export async function disconnectConnector(
  connectionId: string,
  client = new ConnectorClient(),
): Promise<boolean> {
  const ok = await client.disconnect(connectionId);
  if (ok) {
    await loadConnectors(client);
  }
  return ok;
}
