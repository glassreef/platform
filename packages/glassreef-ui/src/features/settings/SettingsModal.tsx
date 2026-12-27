import { useStore } from '@nanostores/react';
import {
  BarChart3,
  Bell,
  Check,
  Database,
  EyeOff,
  Fingerprint,
  HardDrive,
  Info,
  KeyRound,
  Lock,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  Palette,
  Play,
  Plug,
  Plus,
  RotateCcw,
  Server,
  Shield,
  Sparkles,
  Sun,
  Trash2,
  Users,
  Volume2,
} from 'lucide-react';
import { useEffect, useState } from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  StatusIndicator,
  Switch,
  showToast,
} from '@glassreef/ui/components/ui';
import { CompanionUsageModal, ConnectorsModal } from '@glassreef/ui/features/companions';
import { WorkspaceMembersModal } from './WorkspaceMembersModal';
import { hermesDb } from '@glassreef/core/lib/db/database';
import type { SavedServerRow } from '@glassreef/core/lib/db/schema';
import { listVisibleDemoPresets } from '@glassreef/core/lib/demo/demo-catalog';
import { validateCustomHeaders } from '@glassreef/core/lib/protocol/address-parser';
import { appLockService, type AppLockState, type AppLockTimeoutMs } from '@glassreef/core/lib/security/app-lock';
import { credentialVault } from '@glassreef/core/lib/security/credential-vault';
import { cn } from '@glassreef/core/lib/utils/cn';
import { SPEECH_RATE_OPTIONS, type SpeechRate } from '@glassreef/core/lib/voice/speech-controller';
import {
  $activeServer,
  $companions,
  $edgeUser,
  $edgeWorkspaceRoles,
  $preferences,
  $savedServers,
  activateServer,
  launchDemoWorld,
  removeServer,
  resetActiveDemoWorld,
  signOutOfEdge,
  signOutOfServer,
  setProfileVoiceOverride,
  speakMessage,
  updatePreferences,
  type ChatStyle,
  type DarkCanvas,
  type FontStyle,
  type LightCanvas,
  type ThemeMode,
} from '@glassreef/core/store';

export interface SettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Brand display name shown in notifications and footer (defaults to "GlassReef Workspace"). */
  appName?: string;
  allowedDemoIds?: readonly string[];
  onConnectOwnServer?: () => void;
  onAddDemoServer?: () => void;
}

const TIMEOUT_OPTIONS: readonly { ms: AppLockTimeoutMs; label: string }[] = [
  { ms: 0, label: 'Immediate' },
  { ms: 60_000, label: '1m' },
  { ms: 300_000, label: '5m' },
  { ms: 900_000, label: '15m' },
];

export function SettingsModal({
  open,
  onOpenChange,
  appName = 'GlassReef',
  allowedDemoIds,
  onConnectOwnServer,
  onAddDemoServer,
}: SettingsModalProps) {
  const visibleDemoPresets = listVisibleDemoPresets().filter((w) =>
    allowedDemoIds ? allowedDemoIds.includes(w.id) : true,
  );
  const activeServer = useStore($activeServer);
  const edgeUser = useStore($edgeUser);
  const edgeRoles = useStore($edgeWorkspaceRoles);
  const [membersServer, setMembersServer] = useState<SavedServerRow | null>(null);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const savedServers = useStore($savedServers);
  const companions = useStore($companions);
  const prefs = useStore($preferences);

  const [usageOpen, setUsageOpen] = useState(false);
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const [appLockState, setAppLockState] = useState<AppLockState>(() => appLockService.getState());
  const [pinInput, setPinInput] = useState('');
  const [privacyVeilEnabled, setPrivacyVeilEnabled] = useState(true);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [storageStats, setStorageStats] = useState<{
    conversations: number;
    messages: number;
    blobs: number;
  }>({ conversations: 0, messages: 0, blobs: 0 });
  const [resettingDemo, setResettingDemo] = useState(false);
  const [resettingCache, setResettingCache] = useState(false);

  // Per-server headers editor modal
  const [headersServer, setHeadersServer] = useState<SavedServerRow | null>(null);
  const [headersRaw, setHeadersRaw] = useState('');
  const [savingHeaders, setSavingHeaders] = useState(false);

  // Demo picker fallback dialog if no external handler provided
  const [demoPickerOpen, setDemoPickerOpen] = useState(false);

  useEffect(() => {
    const unsub = appLockService.subscribe(setAppLockState);
    return unsub;
  }, []);

  useEffect(() => {
    if (!open) return;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const loadVoices = () => setAvailableVoices(window.speechSynthesis.getVoices());
      loadVoices();
      window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
      return () => {
        window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
      };
    }
    return undefined;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    void Promise.all([
      hermesDb.conversations.count(),
      hermesDb.messages.count(),
      hermesDb.companionBlobs.count(),
    ]).then(([conversations, messages, blobs]) => {
      setStorageStats({ conversations, messages, blobs });
    });
  }, [open, activeServer?.id]);

  const handleOpenServerHeaders = async (srv: SavedServerRow) => {
    setHeadersServer(srv);
    try {
      const creds = await credentialVault.loadCredentials(srv.id);
      const lines = Object.entries(creds?.customHeaders ?? {}).map(([k, v]) => `${k}: ${v}`);
      setHeadersRaw(lines.join('\n'));
    } catch {
      setHeadersRaw('');
    }
  };

  const handleSaveServerHeaders = async () => {
    if (!headersServer) return;
    setSavingHeaders(true);
    try {
      const parsed: Record<string, string> = {};
      for (const line of headersRaw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const idx = trimmed.indexOf(':');
        if (idx <= 0) continue;
        const key = trimmed.slice(0, idx).trim();
        const val = trimmed.slice(idx + 1).trim();
        if (key && val) parsed[key] = val;
      }
      const check = validateCustomHeaders(parsed);
      if (!check.valid) {
        showToast({
          title: 'Invalid header(s)',
          description: check.errors.join(' '),
          variant: 'danger',
        });
        return;
      }
      await credentialVault.patchCredentials(headersServer.id, {
        customHeaders: check.sanitized,
      });
      showToast({ title: 'Proxy headers saved', variant: 'success' });
      setHeadersServer(null);
    } catch (err: unknown) {
      showToast({
        title: 'Could not save headers',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setSavingHeaders(false);
    }
  };

  const handleRequestNotifications = async (enabled: boolean) => {
    if (!enabled) {
      updatePreferences({ notificationsEnabled: false });
      return;
    }
    if (typeof Notification === 'undefined') {
      showToast({ title: 'Browser notifications are not supported', variant: 'warning' });
      return;
    }
    const perm =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
    if (perm === 'granted') {
      updatePreferences({ notificationsEnabled: true });
      showToast({ title: 'Notifications enabled', variant: 'success' });
    } else {
      updatePreferences({ notificationsEnabled: false });
      showToast({ title: 'Notification permission denied', variant: 'warning' });
    }
  };

  const handleTestNotification = () => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(appName, {
        body: 'Test notification — live approvals and replies will appear here.',
      });
    } else {
      showToast({
        title: 'Test Notification',
        description: 'Enable browser notifications above to receive OS alerts.',
        variant: 'default',
      });
    }
  };

  const handleSetPin = async () => {
    try {
      await appLockService.setPin(pinInput.trim());
      setPinInput('');
      showToast({ title: '6-digit App Lock PIN configured', variant: 'success' });
    } catch (err: unknown) {
      showToast({
        title: 'Invalid PIN',
        description: err instanceof Error ? err.message : 'Enter exactly 6 digits.',
        variant: 'danger',
      });
    }
  };

  const handleRegisterPasskey = async () => {
    try {
      const ok = await appLockService.registerPasskey();
      showToast({
        title: ok ? 'Passkey registered' : 'Passkey registration cancelled',
        variant: ok ? 'success' : 'default',
      });
    } catch (err: unknown) {
      showToast({
        title: 'Passkey unavailable',
        description: err instanceof Error ? err.message : undefined,
        variant: 'warning',
      });
    }
  };

  const handleResetDemo = async () => {
    setResettingDemo(true);
    try {
      await resetActiveDemoWorld();
      showToast({ title: 'Demo world reset to factory seed', variant: 'success' });
    } finally {
      setResettingDemo(false);
    }
  };

  const handleResetCache = async () => {
    setResettingCache(true);
    try {
      await hermesDb.companionBlobs.clear();
      if (typeof caches !== 'undefined') {
        const names = await caches.keys();
        await Promise.all(names.map((n) => caches.delete(n)));
      }
      setStorageStats((prev) => ({ ...prev, blobs: 0 }));
      showToast({ title: 'Local media cache cleared', variant: 'success' });
    } finally {
      setResettingCache(false);
    }
  };

  const previewVoice = (profile: string) => {
    const label = companions.find((c) => c.profileName === profile)?.displayName ?? 'Hermes';
    speakMessage(
      `settings-preview-${profile}`,
      `Hello from ${label}. Speaking at ${prefs.speechRate}x speed.`,
      profile,
    );
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent size="xl" className="space-y-6">
          <DialogHeader>
            <DialogTitle>Settings</DialogTitle>
            <DialogDescription>
              Servers, appearance, chat behavior, and storage.
            </DialogDescription>
          </DialogHeader>

          {/* 2. Servers Section */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                <Server className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Servers ({savedServers.length})</span>
              </h2>
              {onConnectOwnServer ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onOpenChange(false);
                    onConnectOwnServer();
                  }}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Add Server</span>
                </Button>
              ) : null}
            </div>
            {savedServers.some((srv) => srv.authType === 'cloud') ? (
              <div
                data-testid="cloud-account-row"
                className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)]/70 p-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">Signed in</div>
                  <div className="truncate text-xs text-[var(--muse-text-muted)]">
                    {edgeUser?.email ?? 'Organisation account'}
                  </div>
                </div>
                {confirmSignOut ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-[var(--muse-text-secondary)]">
                      Removes your workspaces and their cached data from this browser.
                    </span>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={signingOut}
                      onClick={() => {
                        setSigningOut(true);
                        void signOutOfEdge().finally(() => {
                          setSigningOut(false);
                          setConfirmSignOut(false);
                          onOpenChange(false);
                        });
                      }}
                    >
                      Confirm sign out
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirmSignOut(false)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => setConfirmSignOut(true)}>
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Sign out</span>
                  </Button>
                )}
              </div>
            ) : null}
            <div className="space-y-2">
              {savedServers.map((srv) => {
                const isActive = srv.id === activeServer?.id;
                const isCloud = srv.authType === 'cloud';
                const cloudRole = edgeRoles[srv.id];
                return (
                  <div
                    key={srv.id}
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-3 rounded-[var(--muse-radius-lg)] border p-3.5',
                      isActive
                        ? 'border-[var(--brand-violet-500)] bg-[var(--muse-card)]'
                        : 'border-[var(--muse-border)] bg-[var(--muse-card)]/70',
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold">{srv.name}</span>
                        {isActive ? (
                          <StatusIndicator kind="connected" label="Active" showLabel />
                        ) : null}
                      </div>
                      <div className="truncate font-mono text-xs text-[var(--muse-text-muted)]">
                        {isCloud ? `Cloud workspace${cloudRole ? ` · ${cloudRole}` : ''}` : srv.baseUrl}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {!isActive ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void activateServer(srv.id)}
                        >
                          Switch
                        </Button>
                      ) : null}
                      {isCloud ? (
                        <Button variant="outline" size="sm" onClick={() => setMembersServer(srv)}>
                          <Users className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Members</span>
                        </Button>
                      ) : null}
                      {/* A cloud workspace follows membership: leave it from Members, or sign out. */}
                      {!isCloud && !srv.isDemo ? (
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={`Sign out of ${srv.name}`}
                          onClick={() => {
                            void signOutOfServer(srv.id).finally(() => {
                              onOpenChange(false);
                            });
                          }}
                        >
                          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Sign out</span>
                        </Button>
                      ) : null}
                      {!isCloud ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove server ${srv.name}`}
                          onClick={() => void removeServer(srv.id)}
                          className="text-[var(--status-red-500)] hover:bg-[var(--status-red-500)]/15 hover:text-[var(--status-red-500)]"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 3. Usage & Budgets + Connected Apps & MCP */}
          <section className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setUsageOpen(true)}
              className="flex min-h-14 items-center justify-between gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4 text-left hover:bg-[var(--muse-pill-solid)] cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <BarChart3 className="h-5 w-5 text-[var(--brand-violet-500)]" aria-hidden="true" />
                <div>
                  <div className="text-sm font-semibold">Usage & Budgets</div>
                  <div className="text-xs text-[var(--muse-text-secondary)]">
                    Tokens, cache hit rate & spend limits
                  </div>
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setConnectorsOpen(true)}
              className="flex min-h-14 items-center justify-between gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4 text-left hover:bg-[var(--muse-pill-solid)] cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <Plug className="h-5 w-5 text-[var(--accent-amber-500)]" aria-hidden="true" />
                <div>
                  <div className="text-sm font-semibold">Connected Apps & MCP</div>
                  <div className="text-xs text-[var(--muse-text-secondary)]">
                    Hosted connectors & MCP tool servers
                  </div>
                </div>
              </div>
            </button>
          </section>

          {/* 4. Trust & Privacy */}
          <section className="space-y-3 rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              <Shield className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Trust & Privacy</span>
            </h2>

            {/* Web Notifications */}
            <div className="space-y-2.5 border-b border-[var(--muse-border)] pb-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Bell className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
                  <div>
                    <div className="text-sm font-medium">Web Notifications</div>
                    <div className="text-xs text-[var(--muse-text-secondary)]">
                      Alert when approvals or long turns finish
                    </div>
                  </div>
                </div>
                <Switch
                  label="Enable web notifications"
                  checked={prefs.notificationsEnabled}
                  onCheckedChange={(checked) => void handleRequestNotifications(checked)}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pl-6">
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-2 text-xs text-[var(--muse-text-secondary)]">
                    <Switch
                      label="Notify on replies"
                      checked={prefs.notifyReplies}
                      onCheckedChange={(checked) => updatePreferences({ notifyReplies: checked })}
                    />
                    <span>Replies</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-[var(--muse-text-secondary)]">
                    <Switch
                      label="Notify on approvals"
                      checked={prefs.notifyApprovals}
                      onCheckedChange={(checked) => updatePreferences({ notifyApprovals: checked })}
                    />
                    <span>Approvals</span>
                  </label>
                </div>
                <Button variant="outline" size="sm" onClick={handleTestNotification}>
                  Test Notification
                </Button>
              </div>
            </div>

          </section>

          {/* 5. Look & Feel */}
          <section className="space-y-4 rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              <Palette className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Look & Feel</span>
            </h2>

            {/* Appearance Tiles */}
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'system', label: 'System', Icon: Monitor },
                  { id: 'light', label: 'Light', Icon: Sun },
                  { id: 'dark', label: 'Dark', Icon: Moon },
                ] as const satisfies readonly { id: ThemeMode; label: string; Icon: typeof Sun }[]
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => updatePreferences({ themeMode: id })}
                  className={cn(
                    'flex min-h-12 flex-col items-center justify-center gap-1 rounded-[var(--muse-radius-md)] border p-3 text-xs font-semibold transition-colors cursor-pointer',
                    prefs.themeMode === id
                      ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)]/15 text-[var(--muse-text-primary)]'
                      : 'border-[var(--muse-border)] bg-[var(--muse-surface)] text-[var(--muse-text-secondary)]',
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {/* Light & Dark Canvas Pickers */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[var(--muse-text-secondary)]">
                  Light Canvas
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'warm-paper', label: 'Warm Paper', swatch: '#fafaf9' },
                      { id: 'white', label: 'White', swatch: '#ffffff' },
                    ] as const satisfies readonly {
                      id: LightCanvas;
                      label: string;
                      swatch: string;
                    }[]
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => updatePreferences({ lightCanvas: c.id })}
                      className={cn(
                        'flex min-h-11 items-center gap-2 rounded-[var(--muse-radius-md)] border px-3 text-xs font-medium cursor-pointer',
                        prefs.lightCanvas === c.id
                          ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)]/15'
                          : 'border-[var(--muse-border)] bg-[var(--muse-surface)]',
                      )}
                    >
                      <span
                        className="h-4 w-4 rounded-full border border-black/20"
                        style={{ backgroundColor: c.swatch }}
                      />
                      <span>{c.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[var(--muse-text-secondary)]">
                  Dark Canvas
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'oled', label: 'OLED Black', swatch: '#000000' },
                      { id: 'midnight', label: 'Midnight', swatch: '#07091a' },
                      { id: 'graphite', label: 'Graphite', swatch: '#121214' },
                    ] as const satisfies readonly {
                      id: DarkCanvas;
                      label: string;
                      swatch: string;
                    }[]
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => updatePreferences({ darkCanvas: c.id })}
                      className={cn(
                        'flex min-h-11 items-center gap-1.5 rounded-[var(--muse-radius-md)] border px-2.5 text-xs font-medium cursor-pointer',
                        prefs.darkCanvas === c.id
                          ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)]/15'
                          : 'border-[var(--muse-border)] bg-[var(--muse-surface)]',
                      )}
                    >
                      <span
                        className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/25"
                        style={{ backgroundColor: c.swatch }}
                      />
                      <span className="truncate">{c.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Font Picker with Live Preview */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-[var(--muse-text-secondary)]">Typography</div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'default', label: 'Default', family: 'var(--muse-font-sans)' },
                    { id: 'friendly', label: 'Friendly', family: 'var(--muse-font-display)' },
                    {
                      id: 'editorial',
                      label: 'Editorial',
                      family: '"Newsreader", Georgia, serif',
                    },
                  ] as const satisfies readonly {
                    id: FontStyle;
                    label: string;
                    family: string;
                  }[]
                ).map((font) => (
                  <button
                    key={font.id}
                    type="button"
                    onClick={() => updatePreferences({ fontStyle: font.id })}
                    className={cn(
                      'flex min-h-14 flex-col items-start justify-center rounded-[var(--muse-radius-md)] border px-3 py-2 text-left cursor-pointer',
                      prefs.fontStyle === font.id
                        ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)]/15'
                        : 'border-[var(--muse-border)] bg-[var(--muse-surface)]',
                    )}
                  >
                    <span className="text-xs font-semibold">{font.label}</span>
                    <span
                      style={{ fontFamily: font.family }}
                      className="text-xs text-[var(--muse-text-secondary)]"
                    >
                      Aa Bb Calm signal
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Look & Feel Toggles */}
            <div className="divide-y divide-[var(--muse-border)]">
              <div className="flex items-center justify-between py-2">
                <span className="text-sm">Message Previews</span>
                <Switch
                  label="Message Previews"
                  checked={prefs.showMessagePreviews}
                  onCheckedChange={(checked) => updatePreferences({ showMessagePreviews: checked })}
                />
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-sm">Animate Agent Presence</span>
                <Switch
                  label="Animate Agent Presence"
                  checked={prefs.animateCompanionPresence}
                  onCheckedChange={(checked) =>
                    updatePreferences({ animateCompanionPresence: checked })
                  }
                />
              </div>
              {typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' ? (
                <div className="flex items-center justify-between py-2">
                  <span className="text-sm">Haptics</span>
                  <Switch
                    label="Haptics"
                    checked={prefs.hapticsEnabled}
                    onCheckedChange={(checked) => updatePreferences({ hapticsEnabled: checked })}
                  />
                </div>
              ) : null}
            </div>
          </section>

          {/* 6. Chat Preferences */}
          <section className="space-y-4 rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Chat</span>
            </h2>

            {/* Standard vs Bubbles Visual Preview Cards */}
            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  {
                    id: 'standard',
                    label: 'Standard',
                    desc: 'Editorial document flow',
                  },
                  {
                    id: 'bubbles',
                    label: 'Bubbles',
                    desc: 'Classic messenger cards',
                  },
                ] as const satisfies readonly { id: ChatStyle; label: string; desc: string }[]
              ).map((style) => (
                <button
                  key={style.id}
                  type="button"
                  onClick={() => updatePreferences({ chatStyle: style.id })}
                  className={cn(
                    'flex flex-col gap-2 rounded-[var(--muse-radius-lg)] border p-3 text-left cursor-pointer',
                    prefs.chatStyle === style.id
                      ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)]/15'
                      : 'border-[var(--muse-border)] bg-[var(--muse-surface)]',
                  )}
                >
                  <div className="space-y-1.5">
                    <div className="ml-auto h-2.5 w-16 rounded-full bg-[var(--brand-violet-600)]/70" />
                    <div
                      className={cn(
                        'h-3 w-24 rounded-md',
                        style.id === 'bubbles'
                          ? 'bg-[var(--muse-pill-solid)]'
                          : 'border-l-2 border-[var(--brand-violet-500)] bg-transparent',
                      )}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold">{style.label}</div>
                      <div className="text-[11px] text-[var(--muse-text-muted)]">{style.desc}</div>
                    </div>
                    {prefs.chatStyle === style.id ? (
                      <Check className="h-4 w-4 text-[var(--brand-violet-500)]" />
                    ) : null}
                  </div>
                </button>
              ))}
            </div>

            <div className="divide-y divide-[var(--muse-border)]">
              <div className="flex items-center justify-between py-2">
                <span className="text-sm">Stream Replies</span>
                <Switch
                  label="Stream Replies"
                  checked={prefs.streamReplies}
                  onCheckedChange={(checked) => updatePreferences({ streamReplies: checked })}
                />
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-sm">Expand Tool Calls</span>
                <Switch
                  label="Expand Tool Calls"
                  checked={prefs.showToolCallsDefault}
                  onCheckedChange={(checked) =>
                    updatePreferences({ showToolCallsDefault: checked })
                  }
                />
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-sm">Fold Finished Turns</span>
                <Switch
                  label="Fold Finished Turns"
                  checked={prefs.foldFinishedTurns}
                  onCheckedChange={(checked) => updatePreferences({ foldFinishedTurns: checked })}
                />
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-sm">Memory & Skill Updates</span>
                <Switch
                  label="Memory & Skill Updates"
                  checked={prefs.showMemoryUpdates}
                  onCheckedChange={(checked) => updatePreferences({ showMemoryUpdates: checked })}
                />
              </div>
            </div>
          </section>

          {/* 7. Audio Defaults */}
          <section className="space-y-4 rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Audio Defaults</span>
            </h2>

            <div className="divide-y divide-[var(--muse-border)]">
              <div className="flex items-center justify-between py-2">
                <div>
                  <div className="text-sm font-medium">Read Replies Aloud</div>
                  <div className="text-xs text-[var(--muse-text-secondary)]">
                    Stream spoken sentences as replies arrive
                  </div>
                </div>
                <Switch
                  label="Read Replies Aloud"
                  checked={prefs.readRepliesAloud}
                  onCheckedChange={(checked) => updatePreferences({ readRepliesAloud: checked })}
                />
              </div>

              <div className="flex items-center justify-between py-2">
                <div>
                  <div className="text-sm font-medium">Use Server Voice</div>
                  <div className="text-xs text-[var(--muse-text-secondary)]">
                    Synthesize audio via POST /api/audio/speak with automatic on-device fallback
                  </div>
                </div>
                <Switch
                  label="Use Server Voice"
                  checked={prefs.useServerVoice}
                  onCheckedChange={(checked) => updatePreferences({ useServerVoice: checked })}
                />
              </div>
            </div>

            {/* Speech Speed Chips */}
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-[var(--muse-text-secondary)]">
                Speech Speed
              </div>
              <div className="flex flex-wrap gap-2">
                {SPEECH_RATE_OPTIONS.map((rate: SpeechRate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => updatePreferences({ speechRate: rate })}
                    className={cn(
                      'min-h-11 rounded-full border px-4 text-xs font-semibold tabular-nums cursor-pointer',
                      prefs.speechRate === rate
                        ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)] text-white'
                        : 'border-[var(--muse-border)] bg-[var(--muse-surface)] text-[var(--muse-text-secondary)]',
                    )}
                  >
                    {rate.toFixed(rate === 1 || rate === 1.3 ? 1 : 2)}×
                  </button>
                ))}
              </div>
            </div>

            {/* Default & Per-Agent Voice Pickers with Preview */}
            <div className="space-y-2.5">
              <div className="text-xs font-medium text-[var(--muse-text-secondary)]">
                Agent Voices
              </div>
              {[
                { profileName: 'default', displayName: 'Default Voice' },
                ...companions.filter((c) => c.profileName !== 'default'),
              ].map((entry) => (
                <div key={entry.profileName} className="flex items-center gap-2">
                  <span className="w-28 truncate text-xs font-medium text-[var(--muse-text-primary)]">
                    {entry.displayName}
                  </span>
                  <select
                    aria-label={`Voice for ${entry.displayName}`}
                    value={prefs.voiceByProfile[entry.profileName] ?? ''}
                    onChange={(e) =>
                      setProfileVoiceOverride(entry.profileName, e.target.value || null)
                    }
                    className="min-h-11 min-w-0 flex-1 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-surface)] px-3 text-xs text-[var(--muse-text-primary)]"
                  >
                    <option value="">Auto (Collision-Free Cohort)</option>
                    {availableVoices.map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.name} ({v.lang})
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={`Preview voice for ${entry.displayName}`}
                    onClick={() => previewVoice(entry.profileName)}
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
          </section>

          {/* 8. Storage & Cache + Opt-In Crash Reports + Build Info */}
          <section className="space-y-4 rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <HardDrive className="h-4 w-4 text-[var(--muse-text-secondary)]" aria-hidden="true" />
                <div>
                  <div className="text-sm font-semibold">Storage & Cache</div>
                  <div className="text-xs tabular-nums text-[var(--muse-text-secondary)]">
                    {storageStats.conversations} chats · {storageStats.messages} messages ·{' '}
                    {storageStats.blobs} cached blobs
                  </div>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={resettingCache}
                onClick={() => void handleResetCache()}
              >
                <Database className="h-4 w-4" aria-hidden="true" />
                <span>{resettingCache ? 'Clearing…' : 'Reset Cache'}</span>
              </Button>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-[var(--muse-border)] pt-3">
              <div>
                <div className="text-sm font-medium">Send Anonymous Crash Reports</div>
                <div className="text-xs text-[var(--muse-text-secondary)]">
                  Strictly opt-in (off by default). Never includes chat content or credentials.
                </div>
              </div>
              <Switch
                label="Send Anonymous Crash Reports"
                checked={prefs.crashReportingEnabled}
                onCheckedChange={(checked) =>
                  updatePreferences({ crashReportingEnabled: checked })
                }
              />
            </div>

            <div className="flex items-center justify-between border-t border-[var(--muse-border)] pt-3 text-xs text-[var(--muse-text-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5" aria-hidden="true" />
                {appName}
              </span>
              <span className="font-mono tabular-nums">GlassReef Platform SDK</span>
            </div>
          </section>
        </DialogContent>
      </Dialog>

      {/* Nested Modals */}
      <CompanionUsageModal open={usageOpen} onOpenChange={setUsageOpen} />
      <ConnectorsModal open={connectorsOpen} onOpenChange={setConnectorsOpen} />

      {/* Per-Server Proxy Headers Dialog */}
      <Dialog
        open={Boolean(headersServer)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setHeadersServer(null);
        }}
      >
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Security & Proxy Headers</DialogTitle>
            <DialogDescription>
              Custom HTTP headers sent with requests to {headersServer?.name} (e.g., Cloudflare
              Access). One <code>Header-Name: value</code> per line.
            </DialogDescription>
          </DialogHeader>
          <textarea
            value={headersRaw}
            onChange={(e) => setHeadersRaw(e.target.value)}
            rows={5}
            spellCheck={false}
            aria-label="Custom proxy headers"
            placeholder="CF-Access-Client-Id: your-id&#10;CF-Access-Client-Secret: your-secret"
            className="w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3 font-mono text-xs text-[var(--muse-text-primary)]"
          />
          <DialogFooter>
            <Button variant="secondary" onClick={() => setHeadersServer(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={savingHeaders}
              onClick={() => void handleSaveServerHeaders()}
            >
              {savingHeaders ? 'Saving…' : 'Save Headers'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Built-in Demo World Picker Fallback */}
      <Dialog open={demoPickerOpen} onOpenChange={setDemoPickerOpen}>
        <DialogContent size="sm" className="space-y-3">
          <DialogHeader>
            <DialogTitle>Add Demo World</DialogTitle>
            <DialogDescription>
              Launch an isolated offline demo workspace in IndexedDB.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {visibleDemoPresets.map((world) => (
              <Button
                key={world.id}
                variant="secondary"
                className="w-full justify-start"
                onClick={() => {
                  void launchDemoWorld(world.id).then(() => {
                    setDemoPickerOpen(false);
                    onOpenChange(false);
                  });
                }}
              >
                <Sparkles className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
                <span>{world.name}</span>
              </Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <WorkspaceMembersModal
        server={membersServer}
        onOpenChange={(next) => {
          if (!next) setMembersServer(null);
        }}
      />
    </>
  );
}
