/**
 * Server lifecycle, active tenant switching, workspace generation fencing,
 * TOFU identity conflict state, relay capability detection, and App Lock state.
 */

import { atom } from 'nanostores';
import { hermesDb } from '../lib/db/database';
import { migrateLegacyWebStorageIfNeeded } from '../lib/db/legacy-migration';
import type { SavedServerRow, ServerAuthType } from '../lib/db/schema';
import {
  tenantGuard,
  type DemoServerId,
  type ScopedTenantContext,
} from '../lib/db/tenant-guard';
import { getDefaultDemoPresetId } from '../lib/demo/demo-catalog';
import { resetDemoServer, seedDemoWorld } from '../lib/demo/demo-seeder';
import { gatewaySocketPool } from '../lib/network/gateway-socket-pool';
import {
  HttpStatusError,
  TofuIdentityConflictError,
  detectRelayCapabilities,
  fetchStatusAnonymously,
  hermesRestClient,
  isEdgeManagedServer,
  verifyTofuInstallId,
  type RelayCapabilities,
} from '../lib/network/rest-client';
import { edgeSession, type EdgeWorkspaceSummary } from '../lib/network/edge-session';
import { registerConnectorAuthResolver } from '../lib/network/connectors-client';
import { normalizeServerUrl, validateCustomHeaders } from '../lib/protocol/address-parser';
import { appQueryClient } from '../lib/query-client';
import { appLockService } from '../lib/security/app-lock';
import {
  credentialVault,
  type ServerCredentials,
  type ServerTlsCredentials,
} from '../lib/security/credential-vault';
import { syncPreferencesToDom } from './preferences-store';

export type ConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline'
  | 'session_expired';

export interface TofuConflictState {
  readonly serverId: string;
  readonly serverName: string;
  readonly baseUrl: string;
  readonly expectedInstallId: string;
  readonly actualInstallId: string;
}

export interface AddLiveServerInput {
  readonly name?: string;
  readonly rawUrl: string;
  readonly authType: ServerAuthType;
  readonly credentials?: ServerCredentials;
  readonly customHeaders?: Record<string, string>;
  readonly tls?: ServerTlsCredentials;
  readonly useRelay?: boolean;
  readonly relayCookieSourceId?: string;
}

export interface TenantLifecycleHooks {
  readonly hydrate: (server: SavedServerRow, ctx: ScopedTenantContext) => Promise<void> | void;
  readonly reset: () => void;
}

export const $savedServers = atom<SavedServerRow[]>([]);
export const $activeServer = atom<SavedServerRow | null>(null);
export const $connectionState = atom<ConnectionState>('idle');
export const $relayAvailable = atom<boolean>(false);
export const $relayCapabilities = atom<RelayCapabilities>({ relay: false, pkceLoopback: false });
export const $tofuConflict = atom<TofuConflictState | null>(null);
export const $workspaceGeneration = atom<number>(0);
export const $appLocked = atom<boolean>(appLockService.getState().locked);
export const $bootstrapped = atom<boolean>(false);

const lifecycleHooks = new Set<TenantLifecycleHooks>();

export function registerTenantLifecycle(hooks: TenantLifecycleHooks): () => void {
  lifecycleHooks.add(hooks);
  return () => {
    lifecycleHooks.delete(hooks);
  };
}

appLockService.subscribe((state) => {
  $appLocked.set(state.locked);
});

hermesRestClient.setOnUnauthorizedHandler((serverId) => {
  const active = $activeServer.get();
  if (!active || active.isDemo || active.id !== serverId) {
    return;
  }
  gatewaySocketPool.pauseAuthRetries(serverId);
  $connectionState.set('session_expired');
});

async function refreshSavedServersAtom(): Promise<SavedServerRow[]> {
  const rows = await hermesDb.servers.toArray();
  const sorted = rows.toSorted((a, b) => b.createdAt - a.createdAt);
  $savedServers.set(sorted);
  return sorted;
}

function resetAllFeatureStores(): void {
  for (const hook of lifecycleHooks) {
    hook.reset();
  }
}

async function hydrateAllFeatureStores(
  server: SavedServerRow,
  ctx: ScopedTenantContext,
): Promise<void> {
  const tasks: Promise<void>[] = [];
  for (const hook of lifecycleHooks) {
    tasks.push(Promise.resolve(hook.hydrate(server, ctx)));
  }
  await Promise.allSettled(tasks);
}

let relayDetectPromise: Promise<RelayCapabilities> | null = null;
let relayDetectedOnce = false;

/**
 * Ensures `/api/relay-capabilities` has been probed at least once even if a
 * thin Layer-3 vertical shell mounts `<OnboardingScreen />` before calling `bootstrapApp()`.
 */
export async function ensureRelayCapabilitiesDetected(): Promise<RelayCapabilities> {
  if (relayDetectedOnce) {
    return $relayCapabilities.get();
  }
  if (relayDetectPromise) {
    return relayDetectPromise;
  }
  relayDetectPromise = detectRelayCapabilities()
    .then((caps) => {
      relayDetectedOnce = true;
      $relayCapabilities.set(caps);
      $relayAvailable.set(caps.relay);
      return caps;
    })
    .finally(() => {
      relayDetectPromise = null;
    });
  return relayDetectPromise;
}

/**
 * Bootstraps the application: syncs theme DOM attributes, detects local relay
 * capabilities, loads saved servers from Dexie, and activates the active server.
 */
export async function bootstrapApp(): Promise<void> {
  await migrateLegacyWebStorageIfNeeded();
  syncPreferencesToDom();

  const caps = await detectRelayCapabilities();
  relayDetectedOnce = true;
  $relayCapabilities.set(caps);
  $relayAvailable.set(caps.relay);

  // Returning from the identity provider: finish cloud sign-in before anything is activated.
  // A failure is kept for the sign-in screen to show; the app still starts.
  let handledSignIn = false;
  try {
    handledSignIn = (await completeEdgeSignInIfPending()) === 'signed_in';
  } catch (err) {
    $edgeSignInError.set(err instanceof Error ? err.message : 'Sign-in could not be completed.');
  }

  const servers = await refreshSavedServersAtom();
  const active = servers.find((s) => s.isActive) ?? null;

  if (handledSignIn) {
    // completeEdgeSignInIfPending already activated a workspace.
  } else if (active) {
    await activateServer(active.id);
    if (servers.some(isEdgeManagedServer)) {
      // Pick up role changes and removed memberships since the last visit, without holding up start.
      void syncEdgeWorkspaces().catch(() => undefined);
    }
  } else {
    $activeServer.set(null);
    $connectionState.set('idle');
  }

  $bootstrapped.set(true);
}

/**
 * Switches to `serverId`: bumps workspace generation, disconnects previous
 * sockets, clears transient feature stores, activates tenant in `TenantGuard`,
 * and hydrates all stores for the new tenant.
 */
export async function activateServer(serverId: string): Promise<ScopedTenantContext> {
  const prevServerId = $activeServer.get()?.id ?? tenantGuard.getActiveServerId();
  gatewaySocketPool.disconnectAll();
  appQueryClient.clear();
  if (prevServerId) {
    tenantGuard.revokeObjectUrlsForServer(prevServerId);
  }
  resetAllFeatureStores();
  $tofuConflict.set(null);

  const ctx = await tenantGuard.activateServer(serverId);
  $workspaceGeneration.set(ctx.generation);

  const servers = await refreshSavedServersAtom();
  const active = servers.find((s) => s.id === serverId) ?? null;
  $activeServer.set(active);

  if (!active) {
    $connectionState.set('idle');
    return ctx;
  }

  if (active.isDemo) {
    $connectionState.set('connected');
    await hydrateAllFeatureStores(active, ctx);
    return ctx;
  }

  $connectionState.set('connecting');
  if (typeof window !== 'undefined' && window.location.search.includes('demo=')) {
    try {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.delete('demo');
      window.history.replaceState(window.history.state, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
    } catch {
      // Ignore history replace failures in non-browser test runners
    }
  }
  try {
    if (active.useRelay && $relayAvailable.get() && !isEdgeManagedServer(active)) {
      const creds = await credentialVault.loadCredentials(active.id);
      await hermesRestClient.registerRelayTarget(
        active.id,
        active.baseUrl,
        creds?.customHeaders ?? {},
        undefined,
        creds?.tls,
      );
    }

    // Phase 2 TOFU install_id check on authenticated status
    const status = await hermesRestClient.fetchAuthenticatedStatus(active);
    const verifiedInstallId = verifyTofuInstallId(active, status.install_id, servers);
    if (verifiedInstallId && verifiedInstallId !== active.pinnedInstallId) {
      await hermesDb.servers.update(active.id, {
        pinnedInstallId: verifiedInstallId,
        lastSeenVersion: status.version ?? active.lastSeenVersion,
        lastConnectedAt: Date.now(),
      });
      await refreshSavedServersAtom();
    }

    // Bound initial WebSocket handshake to 10s so REST-authenticated workspaces open promptly
    // even if a proxy or cold gateway delays the WS upgrade (socket continues reconnecting).
    await Promise.race([
      gatewaySocketPool.ensureSocket(active),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Initial WebSocket handshake timed out')), 10_000),
      ),
    ]);
    $connectionState.set('connected');
  } catch (err) {
    if (err instanceof TofuIdentityConflictError) {
      $tofuConflict.set({
        serverId: active.id,
        serverName: active.name,
        baseUrl: active.baseUrl,
        expectedInstallId: err.expectedInstallId,
        actualInstallId: err.actualInstallId,
      });
      $connectionState.set('offline');
      return ctx;
    }
    if (
      (err instanceof HttpStatusError && err.status === 401) ||
      $connectionState.get() === 'session_expired'
    ) {
      gatewaySocketPool.pauseAuthRetries(active.id);
      $connectionState.set('session_expired');
      return ctx;
    }
    $connectionState.set('offline');
  }

  await hydrateAllFeatureStores(active, ctx);
  return ctx;
}

/**
 * Seeds (if needed) and activates a Built-In or custom registered Demo World.
 */
export async function launchDemoWorld(
  presetId: DemoServerId = getDefaultDemoPresetId(),
): Promise<void> {
  const prevServerId = $activeServer.get()?.id ?? tenantGuard.getActiveServerId();
  gatewaySocketPool.disconnectAll();
  appQueryClient.clear();
  if (prevServerId) {
    tenantGuard.revokeObjectUrlsForServer(prevServerId);
  }
  resetAllFeatureStores();
  const { server, context } = await seedDemoWorld(presetId);
  $workspaceGeneration.set(context.generation);
  await refreshSavedServersAtom();
  $activeServer.set(server);
  $connectionState.set('connected');
  await hydrateAllFeatureStores(server, context);
}

/**
 * Resets the currently active Demo World back to its factory seed data.
 */
export async function resetActiveDemoWorld(): Promise<void> {
  const active = $activeServer.get();
  if (!active?.isDemo) return;
  gatewaySocketPool.disconnectAll();
  appQueryClient.clear();
  tenantGuard.revokeObjectUrlsForServer(active.id);
  resetAllFeatureStores();
  const { server, context } = await resetDemoServer(active.id as DemoServerId);
  $workspaceGeneration.set(context.generation);
  await refreshSavedServersAtom();
  $activeServer.set(server);
  $connectionState.set('connected');
  await hydrateAllFeatureStores(server, context);
}

/**
 * Adds a live Hermes server:
 * 1. Normalizes URL and validates custom proxy headers
 * 2. Phase 1 anonymous `/api/status` probe (no auth headers, `credentials: 'omit'`)
 * 3. Creates a local random UUID server record & saves encrypted credentials
 * 4. Registers relay target if local relay is enabled
 * 5. Activates server (which runs Phase 2 TOFU `install_id` verification & connects WS)
 */
export async function addLiveServer(input: AddLiveServerInput): Promise<SavedServerRow> {
  const parsed = normalizeServerUrl(input.rawUrl);
  if (!parsed.ok) {
    throw parsed.error;
  }

  const headerCheck = validateCustomHeaders(input.customHeaders ?? {});
  if (!headerCheck.valid) {
    throw new Error(headerCheck.errors.join(' '));
  }

  const useRelay = input.useRelay ?? $relayAvailable.get();
  const effectiveTls = input.tls ?? input.credentials?.tls;
  const anonStatus = await fetchStatusAnonymously(parsed.url, {
    customHeaders: headerCheck.sanitized,
    tls: effectiveTls,
    useRelay,
  }).catch(() => null);

  const hostname = new URL(parsed.url).hostname;
  const created = await tenantGuard.createServer({
    name: input.name?.trim() || hostname,
    baseUrl: parsed.url,
    isDemo: false,
    authRequired: anonStatus?.auth_required ?? input.authType !== 'none',
    authType: input.authType,
    useRelay,
    lastSeenVersion: anonStatus?.version,
    activate: false,
  });

  if (
    input.credentials ||
    Object.keys(headerCheck.sanitized).length > 0 ||
    effectiveTls !== undefined
  ) {
    await credentialVault.saveCredentials(created.server.id, {
      ...input.credentials,
      customHeaders: headerCheck.sanitized,
      ...(effectiveTls ? { tls: effectiveTls } : {}),
    });
  }

  if (useRelay && $relayAvailable.get() && (input.relayCookieSourceId || effectiveTls)) {
    await hermesRestClient.registerRelayTarget(
      created.server.id,
      parsed.url,
      headerCheck.sanitized,
      input.relayCookieSourceId,
      effectiveTls,
    );
  }

  await activateServer(created.server.id);
  const updated = (await hermesDb.servers.get(created.server.id)) ?? created.server;
  return updated;
}

/**
 * Resolves a blocking TOFU `"Server Identity Changed"` modal.
 */
export async function resolveTofuConflict(trustNewIdentity: boolean): Promise<void> {
  const conflict = $tofuConflict.get();
  if (!conflict) return;
  $tofuConflict.set(null);

  if (!trustNewIdentity) {
    gatewaySocketPool.disconnectAll();
    $connectionState.set('offline');
    return;
  }

  await hermesDb.servers.update(conflict.serverId, {
    pinnedInstallId: conflict.actualInstallId,
  });
  await activateServer(conflict.serverId);
}

/**
 * Removes a server and atomically purges all 12 tables, encrypted credentials,
 * object URLs, and scoped localStorage keys via `purgeServerTenant`.
 */
export async function removeServer(serverId: string): Promise<void> {
  const wasActive = $activeServer.get()?.id === serverId;
  appQueryClient.clear();
  tenantGuard.revokeObjectUrlsForServer(serverId);
  if (wasActive) {
    gatewaySocketPool.disconnectAll();
    resetAllFeatureStores();
  }

  const removed = $savedServers.get().find((s) => s.id === serverId);
  if (!removed || !isEdgeManagedServer(removed)) {
    await hermesRestClient.unregisterRelayTarget(serverId);
  }
  await tenantGuard.purgeServerTenant(serverId);

  const remaining = await refreshSavedServersAtom();
  if (wasActive) {
    const next = remaining[0];
    if (next) {
      await activateServer(next.id);
    } else {
      $activeServer.set(null);
      $connectionState.set('idle');
    }
  }
}

export async function reconnectActiveServer(): Promise<void> {
  const active = $activeServer.get();
  if (!active) return;
  await activateServer(active.id);
}

/**
 * Signs out of a self-hosted server WITHOUT removing the saved server entry:
 * clears stored OIDC/password/token credentials (preserving customHeaders & TLS),
 * calls `POST /auth/logout` best-effort, closes the WebSocket, resets cached stores,
 * and opens the in-place re-sign-in flow so the user can sign back in or switch accounts.
 */
export async function signOutOfServer(
  serverId: string,
): Promise<{ readonly endSessionUrl: string | null }> {
  const server = $savedServers.get().find((s) => s.id === serverId);
  if (!server || server.isDemo || isEdgeManagedServer(server)) {
    return { endSessionUrl: null };
  }

  const wasActive = $activeServer.get()?.id === serverId;
  const redirectUri =
    typeof window !== 'undefined' && window.location?.origin
      ? `${window.location.origin}/`
      : undefined;

  const logoutRes = await hermesRestClient.logoutServer(server, redirectUri);

  // Clear auth credentials while preserving customHeaders & TLS config
  const existing = (await credentialVault.loadCredentials(server.id)) ?? {};
  await credentialVault.saveCredentials(server.id, {
    customHeaders: existing.customHeaders,
    tls: existing.tls,
  });

  if (wasActive) {
    gatewaySocketPool.pauseAuthRetries(server.id);
    gatewaySocketPool.disconnectAll();
    appQueryClient.clear();
    tenantGuard.revokeObjectUrlsForServer(server.id);
    resetAllFeatureStores();
    $connectionState.set('session_expired');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('glassreef:open-reauth-modal'));
    }
  }

  return { endSessionUrl: logoutRes.end_session_url ?? null };
}

/**
 * Updates credentials in-place for the currently active live server (preserving
 * its local `server.id`, Blueprint board overrides, and cached history) and
 * immediately reconnects + re-hydrates all live stores.
 */
export async function reauthenticateActiveServer(input: {
  readonly authType: ServerAuthType;
  readonly credentials?: ServerCredentials;
  readonly relayCookieSourceId?: string;
}): Promise<void> {
  const active = $activeServer.get();
  if (!active || active.isDemo) return;

  await hermesDb.servers.update(active.id, {
    authType: input.authType,
    authRequired: input.authType !== 'none',
  });

  const existing = (await credentialVault.loadCredentials(active.id)) ?? {};
  await credentialVault.saveCredentials(active.id, {
    customHeaders: existing.customHeaders,
    tls: existing.tls,
    ...input.credentials,
  });

  if (active.useRelay && $relayAvailable.get() && !isEdgeManagedServer(active)) {
    await hermesRestClient.registerRelayTarget(
      active.id,
      active.baseUrl,
      existing.customHeaders ?? {},
      input.relayCookieSourceId,
      existing.tls,
    );
  }

  await activateServer(active.id);
}

// ── Cloud sign-in (authenticating edge) ───────────────────────────────────────────────────────

/** Why the last cloud sign-in attempt failed, for the sign-in screen. Cleared on the next attempt. */
export const $edgeSignInError = atom<string | null>(null);

/** Who is signed in to the edge, once known. `null` when signed out or not yet checked. */
export const $edgeUser = atom<{ readonly id: string; readonly email: string | null } | null>(null);

/** Roles of the signed-in user, by local server id, for the workspaces synced from the edge. */
export const $edgeWorkspaceRoles = atom<Readonly<Record<string, EdgeWorkspaceSummary['role']>>>({});

const PENDING_INVITE_KEY = 'glassreef.edge.pendingInvite';
const INVITE_PARAM = 'invite';

/**
 * An invitation link is the app's own URL with `?invite=<token>`. The token has to survive the
 * round trip to the identity provider, so it waits in session storage (this tab only).
 */
function stashInvitationFromUrl(): void {
  try {
    const token = new URL(currentPageUrl()).searchParams.get(INVITE_PARAM);
    if (token && /^[A-Za-z0-9_-]{16,256}$/.test(token)) {
      sessionStorage.setItem(PENDING_INVITE_KEY, token);
    }
  } catch {
    // No URL or no session storage: nothing to carry over.
  }
}

async function acceptStashedInvitation(): Promise<void> {
  let token: string | null = null;
  try {
    token = sessionStorage.getItem(PENDING_INVITE_KEY);
    sessionStorage.removeItem(PENDING_INVITE_KEY);
  } catch {
    return;
  }
  if (!token) return;
  try {
    await edgeSession.acceptInvitation(token);
  } catch {
    $edgeSignInError.set(
      'You are signed in, but the invitation could not be used. It may have expired or been sent to a different address.',
    );
  }
}

function currentPageUrl(): string {
  return typeof window !== 'undefined' ? window.location.href : '';
}

/** Where the identity provider sends the user back: this app's own origin and path, no query. */
function defaultEdgeRedirectUri(): string {
  if (typeof window === 'undefined') return '';
  return `${window.location.origin}${window.location.pathname}`;
}

/**
 * Starts cloud sign-in by navigating to the identity provider. Resolves only if navigation is
 * handed to a custom `navigate` (tests); in a browser the page unloads.
 */
export async function startEdgeSignIn(options: {
  readonly redirectUri?: string;
  readonly navigate?: (url: string) => void;
} = {}): Promise<void> {
  $edgeSignInError.set(null);
  stashInvitationFromUrl();
  const authorizeUrl = await edgeSession.beginSignIn({
    redirectUri: options.redirectUri ?? defaultEdgeRedirectUri(),
  });
  if (options.navigate) {
    options.navigate(authorizeUrl);
  } else if (typeof window !== 'undefined') {
    window.location.assign(authorizeUrl);
  }
}

/**
 * Mirrors the user's edge workspaces into the saved-server list: one server per workspace, keyed
 * by `edgeWorkspaceId`. Workspaces the user no longer belongs to are removed together with their
 * local data. Returns the servers that now exist for the signed-in user.
 */
export async function syncEdgeWorkspaces(): Promise<SavedServerRow[]> {
  const identity = await edgeSession.fetchIdentity();
  $edgeUser.set(identity.user);
  const existing = (await refreshSavedServersAtom()).filter(isEdgeManagedServer);
  const wanted = new Map(identity.workspaces.map((w) => [w.id, w]));

  for (const server of existing) {
    if (server.edgeWorkspaceId && !wanted.has(server.edgeWorkspaceId)) {
      await removeServer(server.id);
    }
  }

  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'https://edge.invalid';
  const roles: Record<string, EdgeWorkspaceSummary['role']> = {};
  for (const workspace of identity.workspaces) {
    const known = existing.find((s) => s.edgeWorkspaceId === workspace.id);
    if (known) {
      if (known.name !== workspace.name) {
        await hermesDb.servers.update(known.id, { name: workspace.name });
      }
      roles[known.id] = workspace.role;
      continue;
    }
    const created = await tenantGuard.createServer({
      name: workspace.name,
      baseUrl,
      isDemo: false,
      authRequired: true,
      authType: 'cloud',
      useRelay: true,
      edgeWorkspaceId: workspace.id,
      activate: false,
    });
    roles[created.server.id] = workspace.role;
  }
  $edgeWorkspaceRoles.set(roles);
  // Returned in the edge's own order, so "the first workspace" means the same thing every time.
  const order = new Map(identity.workspaces.map((w, index) => [w.id, index]));
  return (await refreshSavedServersAtom())
    .filter(isEdgeManagedServer)
    .sort((a, b) => (order.get(a.edgeWorkspaceId ?? '') ?? 0) - (order.get(b.edgeWorkspaceId ?? '') ?? 0));
}

/**
 * Call on app start (the onboarding screen does this). If the page was opened by the identity
 * provider's redirect, finishes the sign-in, strips the one-time code from the address bar, syncs
 * workspaces and activates the first one. Returns what happened so the caller can show it.
 */
export function completeEdgeSignInIfPending(): Promise<EdgeSignInOutcome> {
  // The authorization code is single-use, so concurrent callers share one attempt.
  pendingEdgeSignIn ??= runEdgeSignInCompletion().finally(() => {
    pendingEdgeSignIn = null;
  });
  return pendingEdgeSignIn;
}

export type EdgeSignInOutcome = 'not_a_callback' | 'signed_in' | 'no_workspace';
let pendingEdgeSignIn: Promise<EdgeSignInOutcome> | null = null;

async function runEdgeSignInCompletion(): Promise<EdgeSignInOutcome> {
  const url = currentPageUrl();
  if (!url || !edgeSession.isSignInCallback(url)) return 'not_a_callback';
  try {
    await edgeSession.completeSignIn(url);
  } finally {
    // The authorization code is single-use and must not linger in history or be re-submitted.
    try {
      const clean = new URL(url);
      for (const key of ['code', 'state', 'error', 'error_description', 'session_state', 'iss', 'scope', INVITE_PARAM]) {
        clean.searchParams.delete(key);
      }
      window.history.replaceState(window.history.state, '', `${clean.pathname}${clean.search}${clean.hash}`);
    } catch {
      // Non-browser test runners have no history to rewrite.
    }
  }
  await acceptStashedInvitation();
  const servers = await syncEdgeWorkspaces();
  // Signing in again after an expired session returns to the workspace that was open.
  const target = servers.find((s) => s.isActive) ?? servers[0];
  if (!target) {
    $edgeSignInError.set(
      $edgeSignInError.get() ??
        'You are signed in, but this account does not belong to a workspace yet. Ask a workspace owner for an invitation.',
    );
    return 'no_workspace';
  }
  await activateServer(target.id);
  return 'signed_in';
}

/** Signs out of the edge and removes every cloud workspace and its local data from this browser. */
export async function signOutOfEdge(): Promise<void> {
  const cloudServers = (await refreshSavedServersAtom()).filter(isEdgeManagedServer);
  for (const server of cloudServers) {
    await removeServer(server.id);
  }
  $edgeWorkspaceRoles.set({});
  $edgeUser.set(null);
  await edgeSession.signOut();
}

/** Builds the link an owner sends to an invited person: this app's address with `?invite=`. */
export function buildInvitationLink(token: string): string {
  const base = typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '/';
  return `${base}?${INVITE_PARAM}=${encodeURIComponent(token)}`;
}

// Connector calls go to the workspace of whichever cloud server is active.
registerConnectorAuthResolver(async (): Promise<Record<string, string>> => {
  const active = $activeServer.get();
  if (!active || !isEdgeManagedServer(active) || !active.edgeWorkspaceId) return {};
  return {
    Authorization: `Bearer ${await edgeSession.getIdToken()}`,
    'X-GlassReef-Workspace': active.edgeWorkspaceId,
  };
});
