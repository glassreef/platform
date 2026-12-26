import { useStore } from '@nanostores/react';
import {
  Bell,
  Briefcase,
  ChevronDown,
  FolderOpen,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useState, useSyncExternalStore } from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Sheet,
  SheetContent,
  StatusIndicator,
  type StatusKind,
} from '@glassreef/ui/components/ui';
import { AttentionSheet } from '@glassreef/ui/features/attention';
import { ChatsHubView, DirectChatView } from '@glassreef/ui/features/chats';
import { CompanionProfileView, ModelPickerModal } from '@glassreef/ui/features/companions';
import { MediaLibraryView } from '@glassreef/ui/features/library';
import { DemoServerPickerModal, OnboardingScreen } from '@glassreef/ui/features/onboarding';
import { CreateRoomModal, RoomConversationView } from '@glassreef/ui/features/rooms';
import { GlobalSearchView } from '@glassreef/ui/features/search';
import { SettingsModal } from '@glassreef/ui/features/settings';
import { AmbientVoiceOverlay } from '@glassreef/ui/features/voice';
import { WorkHubView } from '@glassreef/ui/features/work';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $activeServer,
  $attentionBadgeCount,
  $attentionSummary,
  $companions,
  $connectionState,
  $savedServers,
  activateServer,
  conversationMapKey,
  openAmbientVoice,
  openCompanionMainChat,
  openConversation,
  openRoom,
  sendMessage,
  type ConnectionState,
} from '@glassreef/core/store';

import { DemoModeBanner } from '@glassreef/ui/shell/DemoModeBanner';

type PrimaryTab = 'chats' | 'work' | 'library' | 'search';

type ActiveWorkspaceDetail =
  | { kind: 'none' }
  | { kind: 'chat'; profileName: string; sessionKey: string }
  | { kind: 'room'; roomId: string };

interface NavItemConfig {
  id: PrimaryTab;
  label: string;
  Icon: typeof MessageSquare;
  badgeCount: number;
}

function mapConnectionStatus(state: ConnectionState, isDemo: boolean): StatusKind {
  if (isDemo) return 'active';
  switch (state) {
    case 'connected':
      return 'connected';
    case 'connecting':
    case 'reconnecting':
      return 'connecting';
    case 'offline':
    case 'session_expired':
      return 'failed';
    default:
      return 'neutral';
  }
}

const DESKTOP_XL_MEDIA_QUERY = '(min-width: 1280px)';

function subscribeDesktopXl(callback: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const media = window.matchMedia(DESKTOP_XL_MEDIA_QUERY);
  media.addEventListener('change', callback);
  return () => {
    media.removeEventListener('change', callback);
  };
}

function getDesktopXlSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(DESKTOP_XL_MEDIA_QUERY).matches;
}

export function MuseShellLayout() {
  const isDesktopXl = useSyncExternalStore(
    subscribeDesktopXl,
    getDesktopXlSnapshot,
    () => false,
  );
  const activeServer = useStore($activeServer);
  const savedServers = useStore($savedServers);
  const connectionState = useStore($connectionState);
  const attentionSummary = useStore($attentionSummary);
  const attentionBadgeCount = useStore($attentionBadgeCount);
  const companions = useStore($companions);

  const [activeTab, setActiveTab] = useState<PrimaryTab>('chats');
  const [workInitialTab, setWorkInitialTab] = useState<'board' | 'inbox' | 'schedules'>('board');
  const [detail, setDetail] = useState<ActiveWorkspaceDetail>({ kind: 'none' });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  // Right inspector (desktop docked drawer / mobile-tablet Sheet)
  const [inspectorProfileName, setInspectorProfileName] = useState<string | null>(null);

  // Top-level modals & sheets
  const [attentionOpen, setAttentionOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [createRoomOpen, setCreateRoomOpen] = useState(false);
  const [demoPickerOpen, setDemoPickerOpen] = useState(false);
  const [addServerOpen, setAddServerOpen] = useState(false);
  const [modelPickerProfile, setModelPickerProfile] = useState<string | null>(null);
  const [voiceProfileName, setVoiceProfileName] = useState<string | undefined>(undefined);

  const handleOpenChat = useCallback((profileName: string, sessionKey?: string) => {
    setActiveTab('chats');
    if (sessionKey) {
      setDetail({ kind: 'chat', profileName, sessionKey });
      void openConversation(profileName, sessionKey);
    } else {
      void openCompanionMainChat(profileName).then((resolvedKey) => {
        if (resolvedKey) {
          setDetail({ kind: 'chat', profileName, sessionKey: resolvedKey });
        }
      });
    }
  }, []);

  const handleOpenRoom = useCallback((roomId: string) => {
    setActiveTab('chats');
    setDetail({ kind: 'room', roomId });
    void openRoom(roomId);
  }, []);

  const handleOpenCompanionProfile = useCallback((profileName: string) => {
    setInspectorProfileName(profileName);
  }, []);

  const handleOpenVoice = useCallback((profileName?: string) => {
    setVoiceProfileName(profileName);
    void openAmbientVoice();
  }, []);

  const handleVoiceSendTranscript = useCallback(
    (transcript: string) => {
      const trimmed = transcript.trim();
      if (!trimmed) return;
      if (detail.kind === 'chat') {
        void sendMessage(detail.profileName, detail.sessionKey, trimmed);
        return;
      }
      const targetProfile = voiceProfileName ?? companions[0]?.profileName ?? 'default';
      void openCompanionMainChat(targetProfile).then((sessionKey) => {
        if (sessionKey) {
          setActiveTab('chats');
          setDetail({ kind: 'chat', profileName: targetProfile, sessionKey });
          void sendMessage(targetProfile, sessionKey, trimmed);
        }
      });
    },
    [companions, detail, voiceProfileName],
  );

  const selectedConversationKey =
    detail.kind === 'chat'
      ? conversationMapKey(detail.profileName, detail.sessionKey)
      : detail.kind === 'room'
        ? `room:${detail.roomId}`
        : null;

  const navItems: readonly NavItemConfig[] = [
    {
      id: 'chats',
      label: 'Chats',
      Icon: MessageSquare,
      badgeCount: attentionSummary.pendingDecisions.length,
    },
    {
      id: 'work',
      label: 'Work',
      Icon: Briefcase,
      badgeCount: attentionSummary.unreadInbox.length,
    },
    {
      id: 'library',
      label: 'Library',
      Icon: FolderOpen,
      badgeCount: 0,
    },
    {
      id: 'search',
      label: 'Search',
      Icon: Search,
      badgeCount: 0,
    },
  ];

  const isMobileDetailActive = activeTab === 'chats' && detail.kind !== 'none';
  const statusKind = mapConnectionStatus(connectionState, activeServer?.isDemo ?? false);

  function renderServerSwitcher(compact: boolean) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Switch server"
            className={cn(
              'flex min-h-11 items-center gap-2 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-2.5 text-left transition-colors hover:bg-[var(--muse-pill-solid)] cursor-pointer',
              compact ? 'w-11 justify-center px-0' : 'w-full justify-between',
            )}
          >
            <div className="flex min-w-0 items-center gap-2">
              <img
                src="/icons/hermes-icon.png"
                alt=""
                className="h-6 w-6 shrink-0 rounded-md object-cover"
              />
              {!compact ? (
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-[var(--muse-text-primary)]">
                    {activeServer?.name ?? 'Hermes'}
                  </div>
                  <div className="flex items-center gap-1 text-[11px] text-[var(--muse-text-secondary)]">
                    <StatusIndicator kind={statusKind} />
                    <span className="truncate">
                      {activeServer?.isDemo ? 'Demo World' : connectionState}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>
            {!compact ? (
              <ChevronDown className="h-4 w-4 shrink-0 text-[var(--muse-text-muted)]" aria-hidden="true" />
            ) : null}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>Servers</DropdownMenuLabel>
          {savedServers.map((server) => (
            <DropdownMenuItem
              key={server.id}
              onSelect={() => {
                if (server.id !== activeServer?.id) {
                  void activateServer(server.id);
                }
              }}
              className="justify-between"
            >
              <span className="truncate">{server.name}</span>
              {server.id === activeServer?.id ? (
                <span className="text-xs font-semibold text-[var(--brand-violet-500)]">Active</span>
              ) : null}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setDemoPickerOpen(true)}>
            <Sparkles className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
            Switch Demo World
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setAddServerOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Server
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  function renderChatsDetailPane() {
    if (detail.kind === 'chat') {
      return (
        <DirectChatView
          key={`${detail.profileName}:${detail.sessionKey}`}
          profileName={detail.profileName}
          sessionKey={detail.sessionKey}
          onBack={() => setDetail({ kind: 'none' })}
          onOpenCompanionProfile={handleOpenCompanionProfile}
          onOpenModelPicker={(profile) => setModelPickerProfile(profile)}
          onOpenVoice={handleOpenVoice}
          onSelectChat={(profile, key) => handleOpenChat(profile, key)}
        />
      );
    }

    if (detail.kind === 'room') {
      return (
        <RoomConversationView
          key={detail.roomId}
          roomId={detail.roomId}
          onBack={() => setDetail({ kind: 'none' })}
          onDeleted={() => setDetail({ kind: 'none' })}
        />
      );
    }

    return (
      <div className="flex h-full flex-col items-center justify-center p-8 text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-[var(--muse-border)] bg-[var(--muse-card)]">
          <img
            src="/icons/hermes-icon.png"
            alt="Eidolon for Hermes"
            className="h-10 w-10 rounded-xl object-cover"
          />
        </div>
        <h2 className="mb-1 text-lg font-semibold text-[var(--muse-text-primary)]">
          Select a conversation
        </h2>
        <p className="mb-6 max-w-sm text-sm text-[var(--muse-text-secondary)]">
          Pick a companion or recent thread from the list, or start a multi-agent Group Room.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          {companions[0] ? (
            <Button
              variant="primary"
              onClick={() => handleOpenChat(companions[0]!.profileName)}
            >
              Chat with {companions[0]!.displayName}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => setCreateRoomOpen(true)}>
            New Group Room
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-[var(--muse-bg)] text-[var(--muse-text-primary)]">
      <DemoModeBanner
        onSwitchDemo={() => setDemoPickerOpen(true)}
        onConnectServer={() => setAddServerOpen(true)}
      />

      {/* Mobile Top Bar (< 768px) — hidden while inside active detail view */}
      {!isMobileDetailActive ? (
        <header className="flex items-center justify-between gap-2 border-b border-[var(--muse-border)] bg-[var(--muse-surface)] px-3 py-2 md:hidden">
          <div className="min-w-0 max-w-[210px] flex-1">{renderServerSwitcher(false)}</div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Activity and Attention"
              onClick={() => setAttentionOpen(true)}
              className="relative"
            >
              <Bell className="h-5 w-5" aria-hidden="true" />
              {attentionBadgeCount > 0 ? (
                <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--brand-violet-600)] px-1 text-[10px] font-bold text-white tabular-nums">
                  {attentionBadgeCount > 99 ? '99+' : attentionBadgeCount}
                </span>
              ) : null}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Settings"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings className="h-5 w-5" aria-hidden="true" />
            </Button>
          </div>
        </header>
      ) : null}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Tablet Nav Rail (768px–1199px) & Desktop Collapsible Sidebar (>= 1200px) */}
        <aside
          aria-label="Primary navigation"
          className={cn(
            'hidden shrink-0 flex-col border-r border-[var(--muse-border)] bg-[var(--muse-surface)] md:flex',
            sidebarCollapsed ? 'w-20' : 'w-20 xl:w-64',
          )}
        >
          <div className="flex items-center gap-2 border-b border-[var(--muse-border)] p-3">
            <div className="hidden min-w-0 flex-1 xl:block">
              {renderServerSwitcher(sidebarCollapsed)}
            </div>
            <div className="mx-auto xl:hidden">{renderServerSwitcher(true)}</div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => setSidebarCollapsed((prev) => !prev)}
              className="hidden shrink-0 xl:inline-flex"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </div>

          <nav className="flex flex-1 flex-col gap-1 p-2">
            {navItems.map(({ id, label, Icon, badgeCount }) => {
              const isActive = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => setActiveTab(id)}
                  className={cn(
                    'relative flex min-h-11 items-center gap-3 rounded-[var(--muse-radius-md)] px-3 text-sm font-medium transition-colors cursor-pointer',
                    sidebarCollapsed ? 'justify-center px-0' : 'justify-center xl:justify-start',
                    isActive
                      ? 'bg-[var(--brand-violet-600)]/18 text-[var(--brand-violet-200)]'
                      : 'text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)]',
                  )}
                >
                  <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                  {!sidebarCollapsed ? (
                    <span className="hidden flex-1 text-left xl:inline">{label}</span>
                  ) : null}
                  {badgeCount > 0 ? (
                    <span
                      className={cn(
                        'flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--brand-violet-600)] px-1.5 text-[11px] font-semibold text-white tabular-nums',
                        sidebarCollapsed ? 'absolute right-2 top-1.5 h-4 min-w-4 px-1 text-[10px]' : '',
                      )}
                    >
                      {badgeCount > 99 ? '99+' : badgeCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="flex flex-col gap-1 border-t border-[var(--muse-border)] p-2">
            <button
              type="button"
              onClick={() => setAttentionOpen(true)}
              className={cn(
                'relative flex min-h-11 items-center gap-3 rounded-[var(--muse-radius-md)] px-3 text-sm font-medium text-[var(--muse-text-secondary)] transition-colors hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)] cursor-pointer',
                sidebarCollapsed ? 'justify-center px-0' : 'justify-center xl:justify-start',
              )}
            >
              <Bell className="h-5 w-5 shrink-0" aria-hidden="true" />
              {!sidebarCollapsed ? (
                <span className="hidden flex-1 text-left xl:inline">Activity</span>
              ) : null}
              {attentionBadgeCount > 0 ? (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--accent-amber-500)] px-1.5 text-[11px] font-semibold text-black tabular-nums">
                  {attentionBadgeCount > 99 ? '99+' : attentionBadgeCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className={cn(
                'flex min-h-11 items-center gap-3 rounded-[var(--muse-radius-md)] px-3 text-sm font-medium text-[var(--muse-text-secondary)] transition-colors hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)] cursor-pointer',
                sidebarCollapsed ? 'justify-center px-0' : 'justify-center xl:justify-start',
              )}
            >
              <Settings className="h-5 w-5 shrink-0" aria-hidden="true" />
              {!sidebarCollapsed ? (
                <span className="hidden flex-1 text-left xl:inline">Settings</span>
              ) : null}
            </button>
          </div>
        </aside>

        {/* Main Workspace Area */}
        <main className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {activeTab === 'chats' ? (
            <>
              {/* Context Column (full-width on mobile when no detail; 360px column on md+) */}
              <section
                aria-label="Chats and companions"
                className={cn(
                  'h-full overflow-y-auto border-r border-[var(--muse-border)] bg-[var(--muse-bg)]',
                  isMobileDetailActive
                    ? 'hidden md:block md:w-[340px] lg:w-[360px] shrink-0'
                    : 'w-full md:w-[340px] lg:w-[360px] shrink-0',
                )}
              >
                <ChatsHubView
                  selectedConversationKey={selectedConversationKey}
                  onOpenChat={(profile, key) => handleOpenChat(profile, key)}
                  onOpenRoom={handleOpenRoom}
                  onOpenCompanionProfile={handleOpenCompanionProfile}
                  onOpenVoice={handleOpenVoice}
                  onCreateRoom={() => setCreateRoomOpen(true)}
                />
              </section>

              {/* Primary Chat / Room Detail Pane */}
              <section
                aria-label="Active conversation"
                className={cn(
                  'min-h-0 min-w-0 flex-1 flex-col bg-[var(--muse-bg)]',
                  isMobileDetailActive ? 'flex' : 'hidden md:flex',
                )}
              >
                {renderChatsDetailPane()}
              </section>
            </>
          ) : null}

          {activeTab === 'work' ? (
            <section className="h-full min-w-0 flex-1 overflow-y-auto">
              <WorkHubView
                initialTab={workInitialTab}
                onOpenChat={(profile, key) => handleOpenChat(profile, key)}
              />
            </section>
          ) : null}

          {activeTab === 'library' ? (
            <section className="h-full min-w-0 flex-1 overflow-y-auto">
              <MediaLibraryView
                onGoToChat={(profile, key) => handleOpenChat(profile, key)}
              />
            </section>
          ) : null}

          {activeTab === 'search' ? (
            <section className="h-full min-w-0 flex-1 overflow-y-auto">
              <GlobalSearchView
                onOpenChat={(profile, key) => handleOpenChat(profile, key)}
                onOpenCompanion={handleOpenCompanionProfile}
                onOpenLibrary={() => setActiveTab('library')}
              />
            </section>
          ) : null}

          {/* Docked Right Inspector Drawer on Expanded Desktop (>= 1280px) */}
          {inspectorProfileName && isDesktopXl ? (
            <aside
              aria-label="Companion profile inspector"
              className="flex h-full w-[380px] shrink-0 flex-col border-l border-[var(--muse-border)] bg-[var(--muse-surface)]"
            >
              <div className="flex items-center justify-between border-b border-[var(--muse-border)] px-4 py-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  Companion Profile
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Close companion profile"
                  onClick={() => setInspectorProfileName(null)}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <CompanionProfileView
                  profileName={inspectorProfileName}
                  onOpenChat={(profile, key) => {
                    handleOpenChat(profile, key);
                  }}
                  onOpenVoice={handleOpenVoice}
                  onOpenSettingsVoice={() => setSettingsOpen(true)}
                />
              </div>
            </aside>
          ) : null}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (< 768px) — hidden while inside active detail view */}
      {!isMobileDetailActive ? (
        <nav
          aria-label="Bottom navigation"
          className="grid grid-cols-4 border-t border-[var(--muse-border)] bg-[var(--muse-surface)] px-1 py-1 md:hidden"
        >
          {navItems.map(({ id, label, Icon, badgeCount }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => setActiveTab(id)}
                className={cn(
                  'relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-[var(--muse-radius-md)] text-[11px] font-medium transition-colors cursor-pointer',
                  isActive
                    ? 'text-[var(--brand-violet-500)]'
                    : 'text-[var(--muse-text-secondary)]',
                )}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span>{label}</span>
                {badgeCount > 0 ? (
                  <span className="absolute right-4 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--brand-violet-600)] px-1 text-[10px] font-bold text-white tabular-nums">
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      ) : null}

      {/* Mobile / Tablet Slide-Over Sheet for CompanionProfileView (< 1280px) */}
      <Sheet
        open={Boolean(inspectorProfileName) && !isDesktopXl}
        onOpenChange={(open) => {
          if (!open) setInspectorProfileName(null);
        }}
      >
        <SheetContent side="right" className="max-w-md p-0">
          {inspectorProfileName && !isDesktopXl ? (
            <CompanionProfileView
              profileName={inspectorProfileName}
              onOpenChat={(profile, key) => {
                setInspectorProfileName(null);
                handleOpenChat(profile, key);
              }}
              onOpenVoice={(profile) => {
                setInspectorProfileName(null);
                handleOpenVoice(profile);
              }}
              onOpenSettingsVoice={() => {
                setInspectorProfileName(null);
                setSettingsOpen(true);
              }}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Top-Level Coordinated Modals & Overlays */}
      <AttentionSheet
        open={attentionOpen}
        onOpenChange={setAttentionOpen}
        onOpenChat={(profile, key) => {
          setAttentionOpen(false);
          handleOpenChat(profile, key);
        }}
        onOpenBoard={() => {
          setAttentionOpen(false);
          setWorkInitialTab('board');
          setActiveTab('work');
        }}
      />

      <SettingsModal
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        onConnectOwnServer={() => {
          setSettingsOpen(false);
          setAddServerOpen(true);
        }}
        onAddDemoServer={() => {
          setSettingsOpen(false);
          setDemoPickerOpen(true);
        }}
      />

      <CreateRoomModal
        open={createRoomOpen}
        onOpenChange={setCreateRoomOpen}
        onCreated={(roomId) => {
          setCreateRoomOpen(false);
          handleOpenRoom(roomId);
        }}
      />

      <DemoServerPickerModal
        open={demoPickerOpen}
        onOpenChange={setDemoPickerOpen}
        onLaunched={() => {
          setDemoPickerOpen(false);
        }}
      />

      {modelPickerProfile ? (
        <ModelPickerModal
          open
          onOpenChange={(open) => {
            if (!open) setModelPickerProfile(null);
          }}
          profileName={modelPickerProfile}
          hasActiveConversation={detail.kind === 'chat'}
        />
      ) : null}

      <Dialog open={addServerOpen} onOpenChange={setAddServerOpen}>
        <DialogContent size="lg" className="p-0 overflow-hidden">
          <OnboardingScreen
            mode="add"
            onComplete={() => setAddServerOpen(false)}
            onCancel={() => setAddServerOpen(false)}
          />
        </DialogContent>
      </Dialog>

      <AmbientVoiceOverlay
        profileName={voiceProfileName}
        onSendTranscript={handleVoiceSendTranscript}
      />
    </div>
  );
}
