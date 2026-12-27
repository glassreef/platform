import { useStore } from '@nanostores/react';
import {
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  Plug,
  RefreshCw,
  Unplug,
  Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  StatusIndicator,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  showToast,
} from '@glassreef/ui/components/ui';
import { ConnectorClient } from '@glassreef/core/lib/network/connectors-client';
import type { McpTestResult } from '@glassreef/core/lib/protocol/dtos';
import {
  $companions,
  $connectedApps,
  $connectors,
  $connectorsAvailable,
  $mcpServers,
  connectApp,
  disconnectApp,
  disconnectConnector,
  loadConnectedApps,
  loadConnectors,
  loadMcpServers,
  startConnectorOAuth,
  startMcpOAuth,
  testMcpServer,
} from '@glassreef/core/store';
import { RemoteMcpPanel } from './RemoteMcpPanel';

export interface ConnectorsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profileName?: string;
}

export function ConnectorsModal({
  open,
  onOpenChange,
  profileName = 'default',
}: ConnectorsModalProps) {
  const companions = useStore($companions);
  const connectedApps = useStore($connectedApps);
  const mcpServers = useStore($mcpServers);
  const governedConnectors = useStore($connectors);
  const governedAvailable = useStore($connectorsAvailable);

  const [tab, setTab] = useState<'apps' | 'mcp'>('apps');
  const [loading, setLoading] = useState(false);
  const [busyAppSlug, setBusyAppSlug] = useState<string | null>(null);
  const [busyGovernedProvider, setBusyGovernedProvider] = useState<string | null>(null);
  const [tokenPromptProvider, setTokenPromptProvider] = useState<string | null>(null);
  const [tokenInput, setTokenInput] = useState('');
  const [testResults, setTestResults] = useState<Record<string, McpTestResult>>({});
  const [testingServer, setTestingServer] = useState<string | null>(null);
  const [oauthServer, setOauthServer] = useState<string | null>(null);

  const runHealthCheck = useCallback(
    async (serverName: string) => {
      setTestingServer(serverName);
      try {
        const res = await testMcpServer(profileName, serverName);
        setTestResults((prev) => ({ ...prev, [serverName]: res }));
      } catch (err: unknown) {
        setTestResults((prev) => ({
          ...prev,
          [serverName]: {
            ok: false,
            toolCount: 0,
            error: err instanceof Error ? err.message : 'Test failed',
          },
        }));
      } finally {
        setTestingServer((curr) => (curr === serverName ? null : curr));
      }
    },
    [profileName],
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.resolve()
      .then(async () => {
        if (cancelled) return;
        setLoading(true);
        await loadConnectors();
        if (cancelled || $connectorsAvailable.get()) return null;
        return Promise.all([loadConnectedApps(profileName), loadMcpServers(profileName)]);
      })
      .then((res) => {
        if (cancelled || !res) return;
        const [, servers] = res;
        for (const srv of servers) {
          void testMcpServer(profileName, srv.name).then((testRes) => {
            if (!cancelled) {
              setTestResults((prev) => ({ ...prev, [srv.name]: testRes }));
            }
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, profileName]);

  const handleConnectApp = async (slug: string, appName: string) => {
    setBusyAppSlug(slug);
    try {
      const status = await connectApp(profileName, slug);
      showToast({
        title: status === 'connected' ? `Connected ${appName}` : `${appName}: ${status}`,
        variant: status === 'failed' ? 'danger' : 'success',
      });
    } catch (err: unknown) {
      showToast({
        title: `Failed to connect ${appName}`,
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setBusyAppSlug(null);
    }
  };

  const handleDisconnectApp = async (connectionId: string, appName: string) => {
    setBusyAppSlug(connectionId);
    try {
      await disconnectApp(profileName, connectionId);
      showToast({ title: `Disconnected ${appName}`, variant: 'default' });
    } catch (err: unknown) {
      showToast({
        title: `Failed to disconnect ${appName}`,
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setBusyAppSlug(null);
    }
  };

  const handleMcpOAuth = async (serverName: string) => {
    setOauthServer(serverName);
    try {
      const flow = await startMcpOAuth(profileName, serverName);
      if (flow.authorization_url && typeof window !== 'undefined') {
        window.open(flow.authorization_url, '_blank', 'noopener,noreferrer,width=560,height=720');
      }
      if (flow.status === 'complete') {
        showToast({ title: `${serverName} connected`, variant: 'success' });
        await runHealthCheck(serverName);
      } else if (flow.error) {
        showToast({ title: flow.error, variant: 'danger' });
      } else {
        showToast({
          title: `OAuth started for ${serverName}`,
          description: 'Complete authorization in the popup window, then click Test.',
          variant: 'default',
        });
      }
    } catch (err: unknown) {
      showToast({
        title: `OAuth failed for ${serverName}`,
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setOauthServer(null);
    }
  };

  const handleGovernedSaveToken = async (provider: string) => {
    const trimmed = tokenInput.trim();
    if (!trimmed) return;
    setBusyGovernedProvider(provider);
    try {
      const client = new ConnectorClient();
      await client.saveCredentials(provider, { apiKey: trimmed });
      setTokenInput('');
      setTokenPromptProvider(null);
      await loadConnectors();
      showToast({ title: `Connected ${provider} via API token`, variant: 'success' });
    } catch (err: unknown) {
      showToast({
        title: err instanceof Error ? err.message : 'Unable to save API token',
        variant: 'danger',
      });
    } finally {
      setBusyGovernedProvider(null);
    }
  };

  const handleGovernedConnect = async (provider: string) => {
    setBusyGovernedProvider(provider);
    try {
      const returnUrl = typeof window !== 'undefined' ? window.location.href : '/';
      const authorizeUrl = await startConnectorOAuth(provider, { returnUrl });
      window.open(authorizeUrl, '_blank', 'noopener,noreferrer');
      showToast({ title: `Opened OAuth authorization for ${provider}` });
    } catch (err: unknown) {
      showToast({
        title: err instanceof Error ? err.message : 'Unable to start OAuth flow',
        variant: 'danger',
      });
    } finally {
      setBusyGovernedProvider(null);
    }
  };

  const activeCompanionName =
    companions.find((c) => c.profileName === profileName)?.displayName ?? profileName;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="space-y-4">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plug className="h-5 w-5 text-[var(--brand-violet-500)]" aria-hidden="true" />
            <span>{governedAvailable ? 'Connected Apps & MCP' : 'Connectors & Apps'}</span>
          </DialogTitle>
          <DialogDescription>
            {governedAvailable
              ? 'Connect OAuth apps and Remote MCP servers (OAuth 2.1 Discovery) for your active department.'
              : `Manage hosted Connected Apps and local/remote MCP Servers for ${activeCompanionName}.`}
          </DialogDescription>
        </DialogHeader>

        {governedAvailable ? (
          <div className="max-h-[70vh] space-y-4 overflow-y-auto pr-1">
            {/* Remote MCP Servers (Curated Catalog + Generic Custom URL) */}
            <RemoteMcpPanel active={open} />

            {/* Curated Server OAuth Connectors */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--muse-text-secondary)]">
                  Server OAuth Connectors ({governedConnectors.length})
                </span>
                <Button variant="ghost" size="sm" onClick={() => void loadConnectors()}>
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Refresh
                </Button>
              </div>
              {loading && governedConnectors.length === 0 ? (
                <div className="flex min-h-[100px] items-center justify-center gap-2 text-sm text-[var(--muse-text-secondary)]">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Loading connectors…</span>
                </div>
              ) : (
                <div className="space-y-2">
                  {governedConnectors.map((conn) => {
                    const isApiKey = conn.authType === 'api_key' || conn.authType === 'bearer';
                    const isTokenOpen = tokenPromptProvider === conn.provider;
                    const isUnconfiguredOAuth =
                      !isApiKey && conn.oauthConfigured === false && conn.status !== 'connected';
                    return (
                      <div
                        key={conn.provider}
                        className={`space-y-2 rounded-xl border border-[var(--muse-border)] bg-[var(--muse-surface)] px-3.5 py-2.5 ${isUnconfiguredOAuth ? 'opacity-55' : ''}`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[var(--muse-text-primary)]">
                              {conn.displayName}
                            </div>
                            <div className="truncate text-xs text-[var(--muse-text-secondary)]">
                              {conn.status === 'connected'
                                ? conn.accountLabel ?? 'Connected'
                                : isUnconfiguredOAuth
                                  ? 'OAuth app not configured on server'
                                  : conn.status === 'needs_reauth'
                                    ? 'Expired — reconnect required'
                                    : isApiKey
                                      ? 'API token required'
                                      : 'Not connected'}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {conn.status === 'connected' && conn.connectionId ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => void disconnectConnector(conn.connectionId!)}
                              >
                                <Unplug className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                Disconnect
                              </Button>
                            ) : isApiKey ? (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setTokenPromptProvider(isTokenOpen ? null : conn.provider);
                                  setTokenInput('');
                                }}
                              >
                                {isTokenOpen ? 'Cancel' : 'Add Token'}
                              </Button>
                            ) : isUnconfiguredOAuth ? (
                              <Button variant="outline" size="sm" disabled>
                                Not configured
                              </Button>
                            ) : (
                              <Button
                                variant={conn.status === 'needs_reauth' ? 'primary' : 'outline'}
                                size="sm"
                                disabled={busyGovernedProvider === conn.provider}
                                onClick={() => void handleGovernedConnect(conn.provider)}
                              >
                                <Link2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                {busyGovernedProvider === conn.provider
                                  ? 'Opening…'
                                  : conn.status === 'needs_reauth'
                                    ? 'Reconnect'
                                    : 'Connect'}
                              </Button>
                            )}
                          </div>
                        </div>
                        {isApiKey && isTokenOpen && (
                          <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                            <input
                              type="password"
                              autoComplete="off"
                              placeholder={`Paste ${conn.displayName} API token`}
                              value={tokenInput}
                              onChange={(e) => setTokenInput(e.target.value)}
                              className="h-9 flex-1 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 font-mono text-xs text-[var(--muse-text-primary)]"
                            />
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={busyGovernedProvider === conn.provider || !tokenInput.trim()}
                              onClick={() => void handleGovernedSaveToken(conn.provider)}
                            >
                              {busyGovernedProvider === conn.provider ? 'Saving…' : 'Save Token'}
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
        <Tabs value={tab} onValueChange={(v) => setTab(v as 'apps' | 'mcp')}>
          <TabsList>
            <TabsTrigger value="apps">
              Connected Apps ({connectedApps.apps.length})
            </TabsTrigger>
            <TabsTrigger value="mcp">MCP Servers ({mcpServers.length})</TabsTrigger>
          </TabsList>

          {loading ? (
            <div className="flex min-h-[200px] items-center justify-center gap-2 text-sm text-[var(--muse-text-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Loading connectors…</span>
            </div>
          ) : (
            <>
              <TabsContent value="apps" className="space-y-3">
                {!connectedApps.available && connectedApps.apps.length === 0 ? (
                  <div className="rounded-[var(--muse-radius-lg)] border border-dashed border-[var(--muse-border)] p-6 text-center text-sm text-[var(--muse-text-secondary)]">
                    {connectedApps.error ??
                      'Hosted Connected Apps are not enabled on this Hermes server.'}
                  </div>
                ) : (
                  connectedApps.apps.map((app) => {
                    const isBusy = busyAppSlug === app.slug || busyAppSlug === app.connectionId;
                    return (
                      <div
                        key={app.slug}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-sm text-[var(--muse-text-primary)]">
                              {app.name}
                            </span>
                            {app.connected ? (
                              <StatusIndicator kind="connected" label="Connected" showLabel />
                            ) : (
                              <StatusIndicator kind="neutral" label="Not connected" showLabel />
                            )}
                          </div>
                          <p className="mt-1 text-xs text-[var(--muse-text-secondary)]">
                            {app.description}
                          </p>
                        </div>

                        {app.connected && app.connectionId ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => void handleDisconnectApp(app.connectionId!, app.name)}
                          >
                            <Unplug className="h-4 w-4" aria-hidden="true" />
                            <span>{isBusy ? 'Disconnecting…' : 'Disconnect'}</span>
                          </Button>
                        ) : (
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => void handleConnectApp(app.slug, app.name)}
                          >
                            <Link2 className="h-4 w-4" aria-hidden="true" />
                            <span>{isBusy ? 'Connecting…' : 'Connect'}</span>
                          </Button>
                        )}
                      </div>
                    );
                  })
                )}
              </TabsContent>

              <TabsContent value="mcp" className="space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  {activeCompanionName} (@{profileName})
                </div>

                {mcpServers.length === 0 ? (
                  <div className="rounded-[var(--muse-radius-lg)] border border-dashed border-[var(--muse-border)] p-6 text-center text-sm text-[var(--muse-text-secondary)]">
                    No MCP servers configured for this agent.
                  </div>
                ) : (
                  mcpServers.map((srv) => {
                    const result = testResults[srv.name];
                    const isTesting = testingServer === srv.name;
                    const isAuthBusy = oauthServer === srv.name;
                    return (
                      <div
                        key={srv.name}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-sm text-[var(--muse-text-primary)]">
                              {srv.name}
                            </span>
                            {srv.transport ? (
                              <span className="rounded-full bg-[var(--muse-pill-solid)] px-2 py-0.5 text-[10px] font-medium uppercase text-[var(--muse-text-secondary)]">
                                {srv.transport}
                              </span>
                            ) : null}
                            {result ? (
                              result.ok ? (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--status-green-500)] tabular-nums">
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  Connected · {result.toolCount} tools
                                </span>
                              ) : (
                                <StatusIndicator
                                  kind="failed"
                                  label={result.error ?? 'Health check failed'}
                                  showLabel
                                />
                              )
                            ) : (
                              <StatusIndicator kind="connecting" label="Checking…" showLabel />
                            )}
                          </div>
                          {srv.description ? (
                            <p className="mt-1 text-xs text-[var(--muse-text-secondary)]">
                              {srv.description}
                            </p>
                          ) : null}
                          {srv.url || srv.command ? (
                            <p className="mt-1 truncate font-mono text-[11px] text-[var(--muse-text-muted)]">
                              {srv.url ?? srv.command}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={isTesting}
                            onClick={() => void runHealthCheck(srv.name)}
                          >
                            {isTesting ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <RefreshCw className="h-4 w-4" aria-hidden="true" />
                            )}
                            <span>Test</span>
                          </Button>
                          {srv.auth ? (
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={isAuthBusy}
                              onClick={() => void handleMcpOAuth(srv.name)}
                            >
                              {isAuthBusy ? (
                                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                              ) : (
                                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                              )}
                              <span>{result?.ok ? 'Reconnect' : 'Connect'}</span>
                            </Button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs text-[var(--muse-text-muted)]">
                              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                              Local
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </TabsContent>
            </>
          )}
        </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}
