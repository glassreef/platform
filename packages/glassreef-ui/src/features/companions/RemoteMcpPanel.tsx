import { useStore } from '@nanostores/react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  cloudStudioClient,
  type RemoteMcpAuthMode,
  type RemoteMcpCatalogEntryDto,
  type RemoteMcpServerDto,
  type RemoteMcpTestResultDto,
  type RemoteMcpToolDto,
} from '@glassreef/core/lib/network/cloud-studio-client';
import { $activeServer } from '@glassreef/core/store';
import { Button, showToast } from '@glassreef/ui/components/ui';

const FALLBACK_CATALOG: readonly RemoteMcpCatalogEntryDto[] = [
  {
    name: 'notion',
    label: 'Notion',
    category: 'Knowledge & Docs',
    description: 'Pages, databases & workspace search',
    url: 'https://mcp.notion.com/mcp',
    authMode: 'oauth2',
    requiresOAuth: true,
  },
  {
    name: 'atlassian',
    label: 'Atlassian',
    category: 'Knowledge & Docs',
    description: 'Jira issues & Confluence pages',
    url: 'https://mcp.atlassian.com/v1/mcp',
    authMode: 'oauth2',
    requiresOAuth: true,
  },
  {
    name: 'context7',
    label: 'Context7 Docs',
    category: 'Knowledge & Docs',
    description: 'Up-to-date library & SDK documentation (Public)',
    url: 'https://mcp.context7.com/mcp',
    authMode: 'none',
    requiresOAuth: false,
  },
  {
    name: 'deepwiki',
    label: 'DeepWiki',
    category: 'Knowledge & Docs',
    description: 'GitHub repository wiki & architecture Q&A (Public)',
    url: 'https://mcp.deepwiki.com/mcp',
    authMode: 'none',
    requiresOAuth: false,
  },
  {
    name: 'linear',
    label: 'Linear',
    category: 'Issue Tracking & Code',
    description: 'Issues, cycles, projects & roadmaps',
    url: 'https://mcp.linear.app/mcp',
    authMode: 'oauth2',
    requiresOAuth: true,
  },
  {
    name: 'github',
    label: 'GitHub',
    category: 'Issue Tracking & Code',
    description: 'Repositories, pull requests, issues & workflows',
    url: 'https://api.githubcopilot.com/mcp/',
    authMode: 'oauth2',
    requiresOAuth: true,
  },
  {
    name: 'sentry',
    label: 'Sentry',
    category: 'Issue Tracking & Code',
    description: 'Production errors, stack traces & releases',
    url: 'https://mcp.sentry.dev/mcp',
    authMode: 'oauth2',
    requiresOAuth: true,
  },
  {
    name: 'cloudflare',
    label: 'Cloudflare',
    category: 'Cloud & Infrastructure',
    description: 'Workers, D1, R2, KV & edge bindings',
    url: 'https://bindings.mcp.cloudflare.com/mcp',
    authMode: 'oauth2',
    requiresOAuth: true,
  },
  {
    name: 'vercel',
    label: 'Vercel',
    category: 'Cloud & Infrastructure',
    description: 'Deployments, build logs & projects',
    url: 'https://mcp.vercel.com',
    authMode: 'oauth2',
    requiresOAuth: true,
  },
  {
    name: 'supabase',
    label: 'Supabase',
    category: 'Cloud & Infrastructure',
    description: 'Postgres, Auth, Storage & Edge Functions',
    url: 'https://mcp.supabase.com/mcp',
    authMode: 'oauth2',
    requiresOAuth: true,
  },
  {
    name: 'neon',
    label: 'Neon',
    category: 'Cloud & Infrastructure',
    description: 'Serverless Postgres databases & branches',
    url: 'https://mcp.neon.tech/mcp',
    authMode: 'oauth2',
    requiresOAuth: true,
  },
  {
    name: 'figma',
    label: 'Figma',
    category: 'Design & Business',
    description: 'Design files, components & variables',
    url: 'https://mcp.figma.com/mcp',
    authMode: 'oauth2',
    requiresOAuth: true,
  },
  {
    name: 'stripe',
    label: 'Stripe',
    category: 'Design & Business',
    description: 'Payments, customers, invoices & billing',
    url: 'https://mcp.stripe.com',
    authMode: 'oauth2',
    requiresOAuth: true,
  },
];

interface HeaderDraftRow {
  readonly id: string;
  readonly key: string;
  readonly value: string;
}

export interface RemoteMcpPanelProps {
  /** Whether the parent container is visible/open; triggers refresh when true. */
  readonly active?: boolean;
  /** Optional title override. */
  readonly title?: string;
  /** Optional description override. */
  readonly description?: string;
}

const AUTH_MODE_LABELS: Record<RemoteMcpAuthMode, string> = {
  oauth2: 'OAuth 2.1 Discovery',
  bearer: 'Bearer Token / API Key',
  headers: 'Custom HTTP Headers',
  none: 'No Auth (Public)',
};

export function RemoteMcpPanel({
  active = true,
  title = 'Remote MCP Servers (Catalog & Custom URL)',
  description = 'Connect curated MCP servers in 1 click or register any Streamable HTTP MCP URL with OAuth 2.1, Bearer Token, Custom Headers, or Public access.',
}: RemoteMcpPanelProps) {
  const activeServer = useStore($activeServer);
  const [catalog, setCatalog] = useState<readonly RemoteMcpCatalogEntryDto[]>(FALLBACK_CATALOG);
  const [remoteMcps, setRemoteMcps] = useState<readonly RemoteMcpServerDto[]>([]);
  const [remoteTools, setRemoteTools] = useState<readonly RemoteMcpToolDto[]>([]);
  const [testResults, setTestResults] = useState<Record<string, RemoteMcpTestResultDto>>({});
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [busy, setBusy] = useState(false);
  const [testingName, setTestingName] = useState<string | null>(null);

  // Custom MCP form state
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [authMode, setAuthMode] = useState<RemoteMcpAuthMode>('oauth2');
  const [clientId, setClientId] = useState('');
  const [bearerToken, setBearerToken] = useState('');
  const [headerRows, setHeaderRows] = useState<readonly HeaderDraftRow[]>([
    { id: 'hdr-1', key: 'X-API-Key', value: '' },
  ]);

  const refresh = useCallback(async () => {
    const srv = $activeServer.get();
    if (!srv || srv.isDemo) return;
    try {
      const [catRes, srvs, tools] = await Promise.all([
        cloudStudioClient.listRemoteMcpCatalog(srv).catch(() => FALLBACK_CATALOG),
        cloudStudioClient.listRemoteMcpServers(srv),
        cloudStudioClient.listRemoteMcpTools(srv),
      ]);
      if (catRes.length > 0) setCatalog(catRes);
      setRemoteMcps(srvs);
      setRemoteTools(tools);
    } catch {
      // Ignore if server does not expose remote MCP endpoints
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void refresh();
    });
    return () => {
      cancelled = true;
    };
  }, [active, refresh]);

  const categories = useMemo(() => {
    const unique = Array.from(new Set(catalog.map((c) => c.category)));
    return ['All', ...unique];
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    if (selectedCategory === 'All') return catalog;
    return catalog.filter((c) => c.category === selectedCategory);
  }, [catalog, selectedCategory]);

  const handleQuickConnectPreset = async (preset: RemoteMcpCatalogEntryDto) => {
    if (!activeServer || activeServer.isDemo) return;
    setBusy(true);
    try {
      await cloudStudioClient.registerRemoteMcpServer(activeServer, {
        name: preset.name,
        url: preset.url,
        authMode: preset.authMode,
      });
      if (preset.requiresOAuth || preset.authMode === 'oauth2') {
        const res = await cloudStudioClient.startRemoteMcpOAuth(
          activeServer,
          preset.name,
          window.location.href,
        );
        const authUrl = res.authorizeUrl ?? res.authorize_url;
        if (authUrl) {
          window.location.assign(authUrl);
          return;
        }
      }
      showToast({
        title: `Connected remote MCP "${preset.label}" — tools discovered`,
        variant: 'success',
      });
      await refresh();
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : `Failed to connect "${preset.label}"`,
        variant: 'danger',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterCustom = async () => {
    if (!activeServer || activeServer.isDemo) return;
    const slug = mcpName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-');
    const url = mcpUrl.trim();
    if (!slug || !url.startsWith('http')) {
      showToast({ title: 'Enter a valid server name and https:// MCP URL', variant: 'danger' });
      return;
    }

    const customHeaders: Record<string, string> = {};
    if (authMode === 'headers') {
      for (const row of headerRows) {
        const k = row.key.trim();
        const v = row.value.trim();
        if (k && v) customHeaders[k] = v;
      }
      if (Object.keys(customHeaders).length === 0) {
        showToast({ title: 'Add at least one header name and value', variant: 'danger' });
        return;
      }
    }
    if (authMode === 'bearer' && !bearerToken.trim()) {
      showToast({ title: 'Paste a Bearer token or API key', variant: 'danger' });
      return;
    }

    setBusy(true);
    try {
      await cloudStudioClient.registerRemoteMcpServer(activeServer, {
        name: slug,
        url,
        authMode,
        ...(authMode === 'oauth2' && clientId.trim() ? { clientId: clientId.trim() } : {}),
        ...(authMode === 'bearer' ? { bearerToken: bearerToken.trim() } : {}),
        ...(authMode === 'headers' ? { customHeaders } : {}),
      });
      setMcpName('');
      setMcpUrl('');
      setClientId('');
      setBearerToken('');
      setHeaderRows([{ id: 'hdr-1', key: 'X-API-Key', value: '' }]);

      try {
        const probe = await cloudStudioClient.testRemoteMcpServer(activeServer, slug);
        setTestResults((prev) => ({ ...prev, [slug]: probe }));
        if (probe.ok) {
          showToast({
            title: `Connected "${slug}" — ${probe.toolCount} tools discovered`,
            variant: 'success',
          });
        } else if (probe.authRequired && authMode === 'oauth2') {
          showToast({
            title: `Registered "${slug}" — click Authorize OAuth 2.1 to complete login`,
            variant: 'default',
          });
        } else {
          showToast({
            title: `Registered "${slug}", probe returned: ${probe.error ?? 'error'}`,
            variant: 'danger',
          });
        }
      } catch {
        showToast({ title: `Registered remote MCP "${slug}"`, variant: 'success' });
      }
      await refresh();
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : 'Failed to register remote MCP server',
        variant: 'danger',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAuthorizeOAuth = async (serverName: string) => {
    if (!activeServer || activeServer.isDemo) return;
    setBusy(true);
    try {
      const res = await cloudStudioClient.startRemoteMcpOAuth(
        activeServer,
        serverName,
        window.location.href,
      );
      const authUrl = res.authorizeUrl ?? res.authorize_url;
      if (authUrl) {
        window.location.assign(authUrl);
      } else {
        showToast({ title: `No OAuth URL returned for "${serverName}"` });
      }
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : `OAuth 2.1 discovery failed for "${serverName}"`,
        variant: 'danger',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTestServer = async (serverName: string) => {
    if (!activeServer || activeServer.isDemo) return;
    setTestingName(serverName);
    try {
      const probe = await cloudStudioClient.testRemoteMcpServer(activeServer, serverName);
      setTestResults((prev) => ({ ...prev, [serverName]: probe }));
      showToast({
        title: probe.ok
          ? `${serverName}: OK · ${probe.toolCount} tools (${probe.latencyMs}ms)`
          : `${serverName}: ${probe.error ?? 'Probe failed'}`,
        variant: probe.ok ? 'success' : 'danger',
      });
      await refresh();
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : `Test failed for "${serverName}"`,
        variant: 'danger',
      });
    } finally {
      setTestingName((curr) => (curr === serverName ? null : curr));
    }
  };

  const handleToggleEnabled = async (srv: RemoteMcpServerDto) => {
    if (!activeServer || activeServer.isDemo) return;
    setBusy(true);
    try {
      const nextEnabled = srv.enabled === false;
      await cloudStudioClient.updateRemoteMcpServer(activeServer, srv.name, {
        enabled: nextEnabled,
      });
      showToast({
        title: `${srv.name} ${nextEnabled ? 'enabled' : 'disabled'}`,
        variant: 'default',
      });
      await refresh();
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : `Failed to update "${srv.name}"`,
        variant: 'danger',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteServer = async (serverName: string) => {
    if (!activeServer || activeServer.isDemo) return;
    setBusy(true);
    try {
      await cloudStudioClient.deleteRemoteMcpServer(activeServer, serverName);
      setTestResults((prev) => {
        const next = { ...prev };
        delete next[serverName];
        return next;
      });
      showToast({ title: `Removed remote MCP "${serverName}"`, variant: 'default' });
      await refresh();
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : `Failed to remove "${serverName}"`,
        variant: 'danger',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-[var(--muse-text-primary)]">{title}</div>
          <div className="text-[11px] text-[var(--muse-text-secondary)]">{description}</div>
        </div>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void refresh()}>
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          Refresh
        </Button>
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        {categories.map((cat) => {
          const activeCat = selectedCategory === cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                activeCat
                  ? 'bg-[var(--brand-violet-500)] text-white'
                  : 'border border-[var(--muse-border)] bg-[var(--muse-surface)] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]'
              }`}
            >
              {cat}
            </button>
          );
        })}
      </div>

      {/* Curated Catalog Grid */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {filteredCatalog.map((preset) => {
          const existing = remoteMcps.find((m) => m.name === preset.name);
          return (
            <div
              key={preset.name}
              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] px-2.5 py-2 text-xs"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-medium text-[var(--muse-text-primary)]">
                  <span>{preset.label}</span>
                  <span className="rounded bg-[var(--muse-bg)] px-1 py-0.5 text-[9px] uppercase text-[var(--muse-text-secondary)]">
                    {preset.authMode === 'none' ? 'Public' : 'OAuth 2.1'}
                  </span>
                </div>
                <div className="truncate text-[10px] text-[var(--muse-text-secondary)]">
                  {preset.description}
                </div>
              </div>
              <Button
                variant={existing ? 'ghost' : 'outline'}
                size="sm"
                disabled={busy}
                onClick={() => void handleQuickConnectPreset(preset)}
              >
                {existing ? (preset.requiresOAuth ? 'Reconnect' : 'Added') : 'Connect'}
              </Button>
            </div>
          );
        })}
      </div>

      {/* Generic Custom MCP URL Registration Form */}
      <div className="space-y-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-2.5">
        <div className="text-[11px] font-semibold text-[var(--muse-text-primary)]">
          Add Custom Streamable HTTP MCP Server
        </div>
        <div className="flex flex-col gap-1.5 sm:flex-row">
          <input
            type="text"
            aria-label="Custom MCP server name"
            placeholder="server name (e.g. my-k8s-mcp)"
            value={mcpName}
            onChange={(e) => setMcpName(e.target.value)}
            className="h-8 w-full rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2 font-mono text-xs text-[var(--muse-text-primary)] sm:w-40"
          />
          <input
            type="url"
            aria-label="Custom MCP server URL"
            placeholder="https://your-mcp-server.example.com/mcp"
            value={mcpUrl}
            onChange={(e) => setMcpUrl(e.target.value)}
            className="h-8 flex-1 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2 font-mono text-xs text-[var(--muse-text-primary)]"
          />
        </div>
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
          <select
            aria-label="Custom MCP auth mode"
            value={authMode}
            onChange={(e) => setAuthMode(e.target.value as RemoteMcpAuthMode)}
            className="h-8 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2 text-xs text-[var(--muse-text-primary)]"
          >
            {(Object.keys(AUTH_MODE_LABELS) as RemoteMcpAuthMode[]).map((mode) => (
              <option key={mode} value={mode}>
                {AUTH_MODE_LABELS[mode]}
              </option>
            ))}
          </select>

          {authMode === 'oauth2' && (
            <input
              type="text"
              aria-label="Optional OAuth client_id"
              placeholder="optional client_id (leave blank for RFC 7591 DCR)"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className="h-8 flex-1 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2 font-mono text-xs text-[var(--muse-text-primary)]"
            />
          )}

          {authMode === 'bearer' && (
            <input
              type="password"
              autoComplete="off"
              aria-label="Bearer token or API key"
              placeholder="Paste Bearer token / API key (stored encrypted)"
              value={bearerToken}
              onChange={(e) => setBearerToken(e.target.value)}
              className="h-8 flex-1 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2 font-mono text-xs text-[var(--muse-text-primary)]"
            />
          )}

          {authMode === 'none' && (
            <span className="flex-1 text-[11px] text-[var(--muse-text-secondary)]">
              No Authorization header will be sent.
            </span>
          )}

          <Button
            variant="primary"
            size="sm"
            disabled={busy || !mcpName.trim() || !mcpUrl.trim()}
            onClick={() => void handleRegisterCustom()}
          >
            {busy ? 'Registering…' : 'Register & Test'}
          </Button>
        </div>

        {authMode === 'headers' && (
          <div className="space-y-1.5 pt-1">
            {headerRows.map((row, idx) => (
              <div key={row.id} className="flex gap-1.5">
                <input
                  type="text"
                  aria-label={`Header name ${idx + 1}`}
                  placeholder="Header name (e.g. X-API-Key)"
                  value={row.key}
                  onChange={(e) =>
                    setHeaderRows((prev) =>
                      prev.map((r) => (r.id === row.id ? { ...r, key: e.target.value } : r)),
                    )
                  }
                  className="h-8 w-44 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2 font-mono text-xs text-[var(--muse-text-primary)]"
                />
                <input
                  type="password"
                  autoComplete="off"
                  aria-label={`Header value ${idx + 1}`}
                  placeholder="Header value (stored encrypted)"
                  value={row.value}
                  onChange={(e) =>
                    setHeaderRows((prev) =>
                      prev.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r)),
                    )
                  }
                  className="h-8 flex-1 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2 font-mono text-xs text-[var(--muse-text-primary)]"
                />
                {headerRows.length > 1 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setHeaderRows((prev) => prev.filter((r) => r.id !== row.id))
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                )}
              </div>
            ))}
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                setHeaderRows((prev) => [
                  ...prev,
                  { id: `hdr-${Date.now()}`, key: '', value: '' },
                ])
              }
            >
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Add Header
            </Button>
          </div>
        )}
      </div>

      {/* Registered Remote MCP Servers */}
      {remoteMcps.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="text-[11px] font-medium text-[var(--muse-text-secondary)]">
            Registered Remote MCP Servers ({remoteMcps.length})
          </div>
          {remoteMcps.map((srv) => {
            const srvTools = remoteTools.filter((t) => t.server_name === srv.name);
            const srvAuthMode: RemoteMcpAuthMode = srv.authMode ?? srv.auth_mode ?? 'oauth2';
            const isEnabled = srv.enabled !== false;
            const probe = testResults[srv.name];
            return (
              <div
                key={srv.name}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] px-2.5 py-2 text-xs ${
                  !isEnabled ? 'opacity-60' : ''
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 font-medium">
                    <span>{srv.name}</span>
                    <span className="rounded bg-[var(--muse-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-secondary)]">
                      {srvAuthMode}
                    </span>
                    <span className="rounded bg-[var(--muse-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-secondary)]">
                      {srvTools.length} tools
                    </span>
                    {!isEnabled ? (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-400">
                        Disabled
                      </span>
                    ) : srv.connected ? (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-400">
                        {srvAuthMode === 'none'
                          ? 'Public'
                          : srvAuthMode === 'oauth2'
                            ? 'OAuth connected'
                            : 'Credentials saved'}
                      </span>
                    ) : (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-400">
                        Needs auth
                      </span>
                    )}
                  </div>
                  <div className="truncate font-mono text-[10px] text-[var(--muse-text-secondary)]">
                    {srv.url}
                  </div>
                  {probe && (
                    <div
                      className={`mt-0.5 text-[10px] ${
                        probe.ok ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {probe.ok
                        ? `Last test OK · ${probe.toolCount} tools (${probe.latencyMs}ms)`
                        : probe.error ?? 'Probe failed'}
                    </div>
                  )}
                  {srvTools.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {srvTools.slice(0, 5).map((t) => (
                        <span
                          key={t.prefixed_name}
                          className="rounded border border-[var(--muse-border)] px-1.5 py-0.5 font-mono text-[10px]"
                        >
                          {t.prefixed_name}
                        </span>
                      ))}
                      {srvTools.length > 5 && (
                        <span className="text-[10px] text-[var(--muse-text-secondary)]">
                          +{srvTools.length - 5} more
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy || testingName === srv.name}
                    onClick={() => void handleTestServer(srv.name)}
                  >
                    {testingName === srv.name ? 'Testing…' : 'Test'}
                  </Button>
                  {srvAuthMode === 'oauth2' && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleAuthorizeOAuth(srv.name)}
                    >
                      {srv.connected ? 'Re-authorize' : 'Authorize OAuth 2.1'}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleToggleEnabled(srv)}
                  >
                    {isEnabled ? 'Disable' : 'Enable'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={`Remove ${srv.name}`}
                    onClick={() => void handleDeleteServer(srv.name)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
