import { useStore } from '@nanostores/react';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Layers,
  Plug,
  QrCode,
  Rocket,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { GlassReefBlueprint } from '@glassreef/core/lib/blueprint/blueprint';
import {
  cloudStudioClient,
  type RemoteMcpServerDto,
  type RemoteMcpToolDto,
} from '@glassreef/core/lib/network/cloud-studio-client';
import { ConnectorClient } from '@glassreef/core/lib/network/connectors-client';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $activeServer,
  $connectors,
  $connectorsAvailable,
  $connectorsSandboxMode,
  $cronJobs,
  $kanbanBoards,
  $rooms,
  disconnectConnector,
  loadConnectors,
  loadRooms,
  loadWorkData,
  provisionBlueprintBoards,
  provisionBlueprintRooms,
  startConnectorOAuth,
} from '@glassreef/core/store';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  showToast,
} from '@glassreef/ui/components/ui';
import { ConnectorsModal } from '@glassreef/ui/features/companions';

export interface GoLiveSetupWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  blueprint: GlassReefBlueprint;
  /** Default business IANA timezone (e.g. "America/Los_Angeles"). */
  defaultTimezone?: string;
  /** Opens the server onboarding/connect flow when still in Demo Mode. */
  onConnectServer?: () => void;
  /** Opens the Mobile QR pairing modal. */
  onOpenMobileQr?: () => void;
}

type ProviderPreset = 'anthropic' | 'google' | 'openai' | 'openrouter' | 'gateway';

const PROVIDER_DEFAULTS: Readonly<
  Record<
    ProviderPreset,
    { label: string; envKey: string; defaultModel: string; providerValue: string; needsBaseUrl: boolean }
  >
> = {
  anthropic: {
    label: 'Anthropic',
    envKey: 'ANTHROPIC_API_KEY',
    defaultModel: 'claude-sonnet-5-5',
    providerValue: 'anthropic',
    needsBaseUrl: false,
  },
  google: {
    label: 'Google Gemini',
    envKey: 'GEMINI_API_KEY',
    defaultModel: 'gemini-2.5-pro',
    providerValue: 'google',
    needsBaseUrl: false,
  },
  openai: {
    label: 'OpenAI',
    envKey: 'OPENAI_API_KEY',
    defaultModel: 'gpt-5',
    providerValue: 'openai',
    needsBaseUrl: false,
  },
  openrouter: {
    label: 'OpenRouter',
    envKey: 'OPENROUTER_API_KEY',
    defaultModel: 'anthropic/claude-sonnet-5.5',
    providerValue: 'openrouter',
    needsBaseUrl: false,
  },
  gateway: {
    label: 'LLM / Tool Gateway',
    envKey: 'OPENAI_API_KEY',
    defaultModel: 'claude-sonnet-5-5',
    providerValue: 'openai',
    needsBaseUrl: true,
  },
};

const STEPS = [
  { id: 0, label: 'Server', icon: Server },
  { id: 1, label: 'LLM / Gateway', icon: KeyRound },
  { id: 2, label: 'Security & TZ', icon: ShieldCheck },
  { id: 3, label: 'Topology', icon: Layers },
  { id: 4, label: 'Connectors', icon: Plug },
] as const;

export function GoLiveSetupWizard({
  open,
  onOpenChange,
  blueprint,
  defaultTimezone,
  onConnectServer,
  onOpenMobileQr,
}: GoLiveSetupWizardProps) {
  const activeServer = useStore($activeServer);
  const boards = useStore($kanbanBoards);
  const rooms = useStore($rooms);
  const cronJobs = useStore($cronJobs);
  const connectors = useStore($connectors);
  const connectorsAvailable = useStore($connectorsAvailable);
  const connectorsSandbox = useStore($connectorsSandboxMode);
  const [connectingProvider, setConnectingProvider] = useState<string | null>(null);
  const [tokenPromptProvider, setTokenPromptProvider] = useState<string | null>(null);
  const [connectorTokenInput, setConnectorTokenInput] = useState('');
  const [llmApiKey, setLlmApiKey] = useState('');
  const [savingLlmKey, setSavingLlmKey] = useState(false);
  const [remoteMcps, setRemoteMcps] = useState<readonly RemoteMcpServerDto[]>([]);
  const [remoteTools, setRemoteTools] = useState<readonly RemoteMcpToolDto[]>([]);
  const [mcpNameInput, setMcpNameInput] = useState('');
  const [mcpUrlInput, setMcpUrlInput] = useState('');
  const [mcpBusy, setMcpBusy] = useState(false);

  const isLive = Boolean(activeServer && !activeServer.isDemo);

  const refreshRemoteMcps = useCallback(async () => {
    if (!activeServer || activeServer.isDemo) return;
    try {
      const [srvs, tools] = await Promise.all([
        cloudStudioClient.listRemoteMcpServers(activeServer),
        cloudStudioClient.listRemoteMcpTools(activeServer),
      ]);
      setRemoteMcps(srvs);
      setRemoteTools(tools);
    } catch {
      // ignore if server does not expose remote MCP endpoints
    }
  }, [activeServer]);

  useEffect(() => {
    if (!open || !isLive) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void refreshRemoteMcps();
    });
    return () => {
      cancelled = true;
    };
  }, [open, isLive, refreshRemoteMcps]);

  const handleRegisterRemoteMcp = async () => {
    if (!activeServer || activeServer.isDemo) return;
    const name = mcpNameInput.trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
    const url = mcpUrlInput.trim();
    if (!name || !url.startsWith('http')) {
      showToast({ title: 'Enter a valid server name and https:// MCP URL', variant: 'danger' });
      return;
    }
    setMcpBusy(true);
    try {
      await cloudStudioClient.registerRemoteMcpServer(activeServer, { name, url });
      setMcpNameInput('');
      setMcpUrlInput('');
      showToast({ title: `Registered remote MCP "${name}" — discovering tools…`, variant: 'success' });
      await refreshRemoteMcps();
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : 'Failed to register remote MCP server',
        variant: 'danger',
      });
    } finally {
      setMcpBusy(false);
    }
  };

  const handleQuickConnectMcpPreset = async (preset: {
    name: string;
    url: string;
    requiresOAuth: boolean;
  }) => {
    if (!activeServer || activeServer.isDemo) return;
    setMcpBusy(true);
    try {
      await cloudStudioClient.registerRemoteMcpServer(activeServer, {
        name: preset.name,
        url: preset.url,
      });
      if (preset.requiresOAuth) {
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
        title: `Connected remote MCP "${preset.name}" — tools discovered`,
        variant: 'success',
      });
      await refreshRemoteMcps();
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : `Failed to connect "${preset.name}"`,
        variant: 'danger',
      });
    } finally {
      setMcpBusy(false);
    }
  };

  const handleAuthorizeRemoteMcp = async (serverName: string) => {
    if (!activeServer || activeServer.isDemo) return;
    setMcpBusy(true);
    try {
      const returnUrl = window.location.href;
      const res = await cloudStudioClient.startRemoteMcpOAuth(activeServer, serverName, returnUrl);
      const authUrl = res.authorizeUrl ?? res.authorize_url;
      if (authUrl) {
        window.location.assign(authUrl);
      } else {
        showToast({ title: `No OAuth URL returned for "${serverName}" (may be public / unauthenticated)` });
      }
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : `OAuth 2.1 discovery failed for "${serverName}"`,
        variant: 'danger',
      });
    } finally {
      setMcpBusy(false);
    }
  };

  const handleHotReloadLlmKey = async () => {
    const trimmed = llmApiKey.trim();
    if (!trimmed) return;
    setSavingLlmKey(true);
    try {
      const client = new ConnectorClient();
      await client.saveCredentials(preset.providerValue, {
        apiKey: trimmed,
        ...(preset.needsBaseUrl && gatewayBaseUrl.trim() ? { baseUrl: gatewayBaseUrl.trim() } : {}),
      });
      setLlmApiKey('');
      showToast({
        title: `${preset.label} key hot-reloaded via glassreef-connect`,
        variant: 'success',
      });
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : 'Unable to save key via glassreef-connect',
        variant: 'danger',
      });
    } finally {
      setSavingLlmKey(false);
    }
  };

  const handleSaveConnectorToken = async (provider: string) => {
    const trimmed = connectorTokenInput.trim();
    if (!trimmed) return;
    setConnectingProvider(provider);
    try {
      const client = new ConnectorClient();
      await client.saveCredentials(provider, { apiKey: trimmed });
      setConnectorTokenInput('');
      setTokenPromptProvider(null);
      await loadConnectors();
      showToast({ title: `Connected ${provider} via API token`, variant: 'success' });
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : 'Unable to save API token',
        variant: 'danger',
      });
    } finally {
      setConnectingProvider(null);
    }
  };

  const handleConnectOAuth = async (provider: string) => {
    setConnectingProvider(provider);
    try {
      const returnUrl = typeof window !== 'undefined' ? window.location.href : '/';
      const authorizeUrl = await startConnectorOAuth(provider, { returnUrl });
      window.open(authorizeUrl, '_blank', 'noopener,noreferrer');
      showToast({ title: `Opened OAuth authorization for ${provider}` });
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : 'Unable to start OAuth flow',
        variant: 'danger',
      });
    } finally {
      setConnectingProvider(null);
    }
  };
  const [step, setStep] = useState<number>(isLive ? 1 : 0);
  useEffect(() => {
    if (open && (step === 1 || step === 4)) {
      void loadConnectors();
    }
  }, [open, step]);
  const [provider, setProvider] = useState<ProviderPreset>('anthropic');
  const [modelName, setModelName] = useState<string>(PROVIDER_DEFAULTS.anthropic.defaultModel);
  const [gatewayBaseUrl, setGatewayBaseUrl] = useState<string>('http://host.docker.internal:4000/v1');
  const [timezone, setTimezone] = useState<string>(
    () => defaultTimezone ?? (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'America/Los_Angeles'),
  );
  const [passwordRotated, setPasswordRotated] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<'env' | 'fly' | null>(null);
  const [provisioningBoards, setProvisioningBoards] = useState(false);
  const [provisioningRooms, setProvisioningRooms] = useState(false);
  const [refreshingTopology, setRefreshingTopology] = useState(false);
  const [connectorsOpen, setConnectorsOpen] = useState(false);

  const declaredMcpServers = useMemo(() => {
    const unique = new Set<string>();
    for (const p of blueprint.hermesBackend.profiles) {
      for (const m of p.mcpServers ?? []) unique.add(m);
    }
    return Array.from(unique);
  }, [blueprint]);

  const preset = PROVIDER_DEFAULTS[provider];
  const envSnippet = useMemo(() => {
    const lines = [
      `HERMES_MODEL_PROVIDER=${preset.providerValue}`,
      `HERMES_MODEL_DEFAULT=${modelName.trim() || preset.defaultModel}`,
      ...(preset.needsBaseUrl ? [`HERMES_MODEL_BASE_URL=${gatewayBaseUrl.trim()}`] : []),
      `${preset.envKey}=<your-key-here>`,
    ];
    return lines.join('\n');
  }, [preset, modelName, gatewayBaseUrl]);

  const flySnippet = useMemo(() => {
    const parts = [
      `HERMES_MODEL_PROVIDER=${preset.providerValue}`,
      `HERMES_MODEL_DEFAULT=${modelName.trim() || preset.defaultModel}`,
      ...(preset.needsBaseUrl ? [`HERMES_MODEL_BASE_URL=${gatewayBaseUrl.trim()}`] : []),
      `${preset.envKey}=<your-key-here>`,
    ];
    return `fly secrets set ${parts.join(' ')}`;
  }, [preset, modelName, gatewayBaseUrl]);

  const handleCopy = async (text: string, which: 'env' | 'fly') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(which);
      showToast({ title: which === 'fly' ? 'Copied Fly.io command' : 'Copied .env snippet', variant: 'success' });
      setTimeout(() => setCopiedTarget(null), 2000);
    } catch {
      showToast({ title: 'Copy failed', variant: 'danger' });
    }
  };

  const handleProvisionBoards = async () => {
    setProvisioningBoards(true);
    try {
      const res = await provisionBlueprintBoards(blueprint);
      if (res.errors.length > 0) {
        showToast({ title: `Board provisioning had ${res.errors.length} error(s)`, variant: 'danger' });
      } else if (res.created.length > 0) {
        showToast({ title: `Provisioned ${res.created.length} board(s)`, variant: 'success' });
      } else {
        showToast({ title: 'All Blueprint boards already exist' });
      }
    } finally {
      setProvisioningBoards(false);
    }
  };

  const handleProvisionRooms = async () => {
    setProvisioningRooms(true);
    try {
      await provisionBlueprintRooms(blueprint);
    } finally {
      setProvisioningRooms(false);
    }
  };

  const handleRefreshTopology = async () => {
    setRefreshingTopology(true);
    try {
      await Promise.all([loadWorkData(), loadRooms()]);
      showToast({ title: 'Refreshed live boards, rooms & routines', variant: 'success' });
    } finally {
      setRefreshingTopology(false);
    }
  };

  const blueprintBoardsCount = blueprint.hermesBackend.boards?.length ?? 0;
  const blueprintRoomsCount = blueprint.hermesBackend.rooms?.length ?? 0;
  const blueprintRoutinesCount = blueprint.hermesBackend.routines?.length ?? 0;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Rocket className="h-5 w-5 text-[var(--glassreef-accent-text)]" aria-hidden="true" />
              <span>Go Live Setup — {blueprint.metadata.name}</span>
            </DialogTitle>
            <DialogDescription>
              Checklist to connect your GlassReef Control Plane or self-hosted server and configure connectors.
            </DialogDescription>
          </DialogHeader>

          {/* Stepper Pills */}
          <div className="flex items-center gap-1 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {STEPS.map(({ id, label, icon: Icon }) => {
              const active = step === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStep(id)}
                  className={cn(
                    'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors cursor-pointer',
                    active
                      ? 'bg-[var(--glassreef-accent-soft)] text-[var(--glassreef-accent-text)]'
                      : 'text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)]',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{id + 1}. {label}</span>
                </button>
              );
            })}
          </div>

          {/* Step Body */}
          <div className="min-h-[240px] space-y-4 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)]/60 p-4">
            {step === 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">1. Connect Live Hermes Backend</h3>
                  {isLive ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-green-500)]/15 px-2.5 py-0.5 text-xs font-semibold text-[var(--status-green-500)]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Connected
                    </span>
                  ) : (
                    <span className="rounded-full bg-[var(--accent-amber-500)]/15 px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-amber-500)]">
                      Currently in Demo Mode
                    </span>
                  )}
                </div>
                <p className="text-xs text-[var(--muse-text-secondary)]">
                  {isLive
                    ? `Connected to ${activeServer?.name} (${activeServer?.baseUrl}). You're ready to configure your LLM provider and provision Blueprint topology.`
                    : 'Connect your GlassReef Control Plane or self-hosted HTTPS URL to leave offline Demo Mode.'}
                </p>
                {onConnectServer && (
                  <Button
                    variant={isLive ? 'outline' : 'primary'}
                    size="sm"
                    onClick={() => {
                      onOpenChange(false);
                      onConnectServer();
                    }}
                  >
                    <Server className="mr-1.5 h-4 w-4" />
                    {isLive ? 'Switch or Add Server' : 'Connect Live Hermes Server'}
                  </Button>
                )}
              </div>
            )}

            {step === 1 && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold">2. LLM Provider / Gateway &amp; API Key</h3>
                <div className="flex flex-wrap gap-1.5">
                  {(Object.keys(PROVIDER_DEFAULTS) as ProviderPreset[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setProvider(key);
                        setModelName(PROVIDER_DEFAULTS[key].defaultModel);
                      }}
                      className={cn(
                        'rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                        provider === key
                          ? 'border-[var(--brand-violet-500)] bg-[var(--glassreef-accent-soft)] text-[var(--glassreef-accent-text)]'
                          : 'border-[var(--muse-border)] bg-[var(--muse-bg)] text-[var(--muse-text-secondary)]',
                      )}
                    >
                      {PROVIDER_DEFAULTS[key].label}
                    </button>
                  ))}
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-[var(--muse-text-secondary)]">Default Model</span>
                    <input
                      type="text"
                      value={modelName}
                      onChange={(e) => setModelName(e.target.value)}
                      className="h-9 w-full rounded-lg border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 font-mono text-xs text-[var(--muse-text-primary)]"
                    />
                  </label>
                  {preset.needsBaseUrl && (
                    <label className="space-y-1 text-xs">
                      <span className="font-medium text-[var(--muse-text-secondary)]">Gateway Base URL</span>
                      <input
                        type="url"
                        value={gatewayBaseUrl}
                        onChange={(e) => setGatewayBaseUrl(e.target.value)}
                        className="h-9 w-full rounded-lg border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 font-mono text-xs text-[var(--muse-text-primary)]"
                      />
                    </label>
                  )}
                </div>

                {connectorsAvailable && (
                  <div className="space-y-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3">
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                      Zero-Restart Gateway Hot-Reload (`glassreef-connect`)
                    </span>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="password"
                        autoComplete="off"
                        placeholder={`Paste ${preset.envKey} to hot-reload agentgateway`}
                        value={llmApiKey}
                        onChange={(e) => setLlmApiKey(e.target.value)}
                        className="h-9 flex-1 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-card)] px-2.5 font-mono text-xs text-[var(--muse-text-primary)]"
                      />
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={savingLlmKey || !llmApiKey.trim()}
                        onClick={() => void handleHotReloadLlmKey()}
                      >
                        {savingLlmKey ? 'Saving…' : 'Save & Hot-Reload'}
                      </Button>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                      Local Docker `.env` (then run `HERMES_RESET_CONFIG=1 docker compose up -d`)
                    </span>
                    <Button variant="ghost" size="sm" onClick={() => void handleCopy(envSnippet, 'env')}>
                      {copiedTarget === 'env' ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
                      Copy `.env`
                    </Button>
                  </div>
                  <pre className="overflow-x-auto rounded-lg border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 font-mono text-[11px] text-[var(--muse-text-secondary)]">
                    {envSnippet}
                  </pre>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                      Fly.io Production Secret Command
                    </span>
                    <Button variant="ghost" size="sm" onClick={() => void handleCopy(flySnippet, 'fly')}>
                      {copiedTarget === 'fly' ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
                      Copy `fly` cmd
                    </Button>
                  </div>
                  <pre className="overflow-x-auto rounded-lg border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 font-mono text-[11px] text-[var(--muse-text-secondary)]">
                    {flySnippet}
                  </pre>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold">3. Security Hardening &amp; Business Timezone</h3>
                <label className="flex items-start gap-2.5 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={passwordRotated}
                    onChange={(e) => setPasswordRotated(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[var(--brand-violet-600)]"
                  />
                  <span>
                    <strong className="block text-[var(--muse-text-primary)]">
                      Verify OIDC SSO &amp; Secret Manager credentials before external exposure
                    </strong>
                    <span className="text-[var(--muse-text-secondary)]">
                      Ensure Keycloak/OIDC SSO is active and provider keys are stored in your cloud Secret Manager.
                    </span>
                  </span>
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[var(--muse-text-secondary)]">
                    <Globe className="h-3.5 w-3.5" />
                    Business IANA Timezone (for scheduled routines)
                  </span>
                  <input
                    type="text"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 font-mono text-xs text-[var(--muse-text-primary)]"
                  />
                </label>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">4. Blueprint Topology Provisioning</h3>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!isLive || refreshingTopology}
                    onClick={() => void handleRefreshTopology()}
                  >
                    {refreshingTopology ? 'Refreshing…' : 'Refresh Live Status'}
                  </Button>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-3">
                  <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3">
                    <div className="text-[11px] font-semibold uppercase text-[var(--muse-text-muted)]">Boards</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums">
                      {boards.length} / {blueprintBoardsCount}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3">
                    <div className="text-[11px] font-semibold uppercase text-[var(--muse-text-muted)]">Rooms</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums">
                      {rooms.length} / {blueprintRoomsCount}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3">
                    <div className="text-[11px] font-semibold uppercase text-[var(--muse-text-muted)]">Routines</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums">
                      {cronJobs.length} / {blueprintRoutinesCount}
                    </div>
                  </div>
                </div>

                {isLive && (blueprintBoardsCount > 0 || blueprintRoomsCount > 0) && (
                  <div className="flex flex-wrap gap-2">
                    {blueprintBoardsCount > 0 && (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={provisioningBoards}
                        onClick={() => void handleProvisionBoards()}
                      >
                        {provisioningBoards ? 'Provisioning Boards…' : '1-Click Provision Blueprint Boards'}
                      </Button>
                    )}
                    {blueprintRoomsCount > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={provisioningRooms}
                        onClick={() => void handleProvisionRooms()}
                      >
                        {provisioningRooms ? 'Provisioning Rooms…' : '1-Click Provision Blueprint Rooms'}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}

            {step === 4 && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold">5. Domain Connectors &amp; Mobile Pairing</h3>
                <p className="text-xs text-[var(--muse-text-secondary)]">
                  Connect external integrations progressively and pair your iPhone or Android app via zero-secret `glassreef://connect?...` QR code.
                </p>
                {connectorsAvailable && connectors.length > 0 && (
                  <div className="space-y-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium">
                        OAuth Connectors {connectorsSandbox ? '(Dev Sandbox)' : '(Live)'}
                      </span>
                      <Button variant="ghost" size="sm" onClick={() => void loadConnectors()}>
                        Refresh
                      </Button>
                    </div>
                    <div className="space-y-1.5">
                      {connectors.map((conn) => {
                        const isApiKey = conn.authType === 'api_key' || conn.authType === 'bearer';
                        const isTokenOpen = tokenPromptProvider === conn.provider;
                        const isUnconfiguredOAuth =
                          !isApiKey && conn.oauthConfigured === false && conn.status !== 'connected';
                        return (
                          <div
                            key={conn.provider}
                            data-testid={`connector-row-${conn.provider}`}
                            className={cn(
                              'space-y-2 rounded-md border border-[var(--muse-border)] px-2.5 py-2 text-xs',
                              isUnconfiguredOAuth && 'opacity-55',
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-medium">{conn.displayName}</div>
                                <div className="truncate text-[11px] text-[var(--muse-text-secondary)]">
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
                              <div className="flex shrink-0 items-center gap-1.5">
                                {conn.status === 'connected' && conn.connectionId ? (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => void disconnectConnector(conn.connectionId!)}
                                  >
                                    Disconnect
                                  </Button>
                                ) : isApiKey ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      setTokenPromptProvider(isTokenOpen ? null : conn.provider);
                                      setConnectorTokenInput('');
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
                                    disabled={connectingProvider === conn.provider}
                                    onClick={() => void handleConnectOAuth(conn.provider)}
                                  >
                                    {connectingProvider === conn.provider
                                      ? 'Opening…'
                                      : conn.status === 'needs_reauth'
                                        ? 'Reconnect'
                                        : 'Connect'}
                                  </Button>
                                )}
                              </div>
                            </div>
                            {isApiKey && isTokenOpen && (
                              <div className="flex flex-col gap-1.5 pt-1 sm:flex-row">
                                <input
                                  type="password"
                                  autoComplete="off"
                                  placeholder={`Paste ${conn.displayName} API token`}
                                  value={connectorTokenInput}
                                  onChange={(e) => setConnectorTokenInput(e.target.value)}
                                  className="h-8 flex-1 rounded-md border border-[var(--muse-border)] bg-[var(--muse-card)] px-2 font-mono text-xs text-[var(--muse-text-primary)]"
                                />
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={
                                    connectingProvider === conn.provider || !connectorTokenInput.trim()
                                  }
                                  onClick={() => void handleSaveConnectorToken(conn.provider)}
                                >
                                  {connectingProvider === conn.provider ? 'Saving…' : 'Save Token'}
                                </Button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                {isLive && (
                  <div className="space-y-2.5 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-[var(--muse-text-primary)]">
                          Connect Any Remote MCP Server (OAuth 2.1 Discovery)
                        </div>
                        <div className="text-[11px] text-[var(--muse-text-secondary)]">
                          Paste any Streamable HTTP MCP URL — GlassReef runs RFC 9728/8414/7591 discovery and binds its tools automatically.
                        </div>
                      </div>
                      <Button variant="ghost" size="sm" disabled={mcpBusy} onClick={() => void refreshRemoteMcps()}>
                        Refresh
                      </Button>
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {[
                        { label: 'Notion', desc: 'Pages & Databases (OAuth 2.1)', name: 'notion', url: 'https://mcp.notion.com/mcp', requiresOAuth: true },
                        { label: 'Linear', desc: 'Issues & Projects (OAuth 2.1)', name: 'linear', url: 'https://mcp.linear.app/mcp', requiresOAuth: true },
                        { label: 'Atlassian', desc: 'Jira & Confluence (OAuth 2.1)', name: 'atlassian', url: 'https://mcp.atlassian.com/v1/mcp', requiresOAuth: true },
                        { label: 'Sentry', desc: 'Errors & Traces (OAuth 2.1)', name: 'sentry', url: 'https://mcp.sentry.dev/mcp', requiresOAuth: true },
                        { label: 'Context7 Docs', desc: 'Live Library Docs (Public)', name: 'context7', url: 'https://mcp.context7.com/mcp', requiresOAuth: false },
                        { label: 'DeepWiki', desc: 'GitHub Repo Wiki (Public)', name: 'deepwiki', url: 'https://mcp.deepwiki.com/mcp', requiresOAuth: false },
                      ].map((p) => {
                        const existing = remoteMcps.find((m) => m.name === p.name);
                        return (
                          <div
                            key={p.name}
                            className="flex items-center justify-between gap-2 rounded-md border border-[var(--muse-border)] bg-[var(--muse-card)] px-2.5 py-1.5 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-medium">{p.label}</div>
                              <div className="truncate text-[10px] text-[var(--muse-text-secondary)]">
                                {p.desc}
                              </div>
                            </div>
                            <Button
                              variant={existing ? 'ghost' : 'outline'}
                              size="sm"
                              disabled={mcpBusy}
                              onClick={() => void handleQuickConnectMcpPreset(p)}
                            >
                              {existing ? (p.requiresOAuth ? 'Reconnect' : 'Added') : 'Connect'}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex flex-col gap-1.5 sm:flex-row">
                      <input
                        type="text"
                        placeholder="name (e.g. notion)"
                        value={mcpNameInput}
                        onChange={(e) => setMcpNameInput(e.target.value)}
                        className="h-8 w-full rounded-md border border-[var(--muse-border)] bg-[var(--muse-card)] px-2 font-mono text-xs text-[var(--muse-text-primary)] sm:w-36"
                      />
                      <input
                        type="url"
                        placeholder="https://mcp.notion.com/mcp"
                        value={mcpUrlInput}
                        onChange={(e) => setMcpUrlInput(e.target.value)}
                        className="h-8 flex-1 rounded-md border border-[var(--muse-border)] bg-[var(--muse-card)] px-2 font-mono text-xs text-[var(--muse-text-primary)]"
                      />
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={mcpBusy || !mcpNameInput.trim() || !mcpUrlInput.trim()}
                        onClick={() => void handleRegisterRemoteMcp()}
                      >
                        {mcpBusy ? 'Discovering…' : 'Register'}
                      </Button>
                    </div>
                    {remoteMcps.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        {remoteMcps.map((srv) => {
                          const srvTools = remoteTools.filter((t) => t.server_name === srv.name);
                          return (
                            <div
                              key={srv.name}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--muse-border)] bg-[var(--muse-card)] px-2.5 py-1.5 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 font-medium">
                                  <span>{srv.name}</span>
                                  <span className="rounded bg-[var(--muse-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-secondary)]">
                                    {srvTools.length} tools
                                  </span>
                                  {srv.connected && (
                                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-400">
                                      OAuth connected
                                    </span>
                                  )}
                                </div>
                                <div className="truncate font-mono text-[10px] text-[var(--muse-text-secondary)]">
                                  {srv.url}
                                </div>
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
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={mcpBusy}
                                onClick={() => void handleAuthorizeRemoteMcp(srv.name)}
                              >
                                {srv.connected ? 'Re-authorize OAuth' : 'Authorize OAuth 2.1'}
                              </Button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                {declaredMcpServers.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {declaredMcpServers.map((srv) => (
                      <span
                        key={srv}
                        className="rounded-full border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 py-1 font-mono text-xs"
                      >
                        mcp:{srv}
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {!connectorsAvailable && (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!isLive}
                      onClick={() => setConnectorsOpen(true)}
                    >
                      <Plug className="mr-1.5 h-4 w-4" />
                      Configure Connectors &amp; MCP
                    </Button>
                  )}
                  {onOpenMobileQr && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        onOpenChange(false);
                        onOpenMobileQr();
                      }}
                    >
                      <QrCode className="mr-1.5 h-4 w-4" />
                      Pair Mobile App (QR)
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Footer Navigation */}
          <div className="flex items-center justify-between pt-1">
            <Button
              variant="ghost"
              size="sm"
              disabled={step === 0}
              onClick={() => setStep((s) => Math.max(0, s - 1))}
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              Back
            </Button>
            {step < STEPS.length - 1 ? (
              <Button variant="primary" size="sm" onClick={() => setStep((s) => s + 1)}>
                Next
                <ChevronRight className="ml-1 h-4 w-4" />
              </Button>
            ) : (
              <Button variant="primary" size="sm" onClick={() => onOpenChange(false)}>
                Done
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ConnectorsModal open={connectorsOpen} onOpenChange={setConnectorsOpen} />
    </>
  );
}
