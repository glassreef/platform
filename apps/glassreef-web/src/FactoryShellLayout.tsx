import { useStore } from '@nanostores/react';
import {
  Building2,
  ChevronDown,
  Clock,
  Command,
  Cpu,
  FileCode2,
  Kanban,
  MessageSquare,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Plug,
  Plus,
  Search,
  Settings,
  Shield,
  Sun,
  Wand2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@glassreef/ui/components/ui';
import { ConnectorsModal } from '@glassreef/ui/features/companions';
import { OnboardingScreen } from '@glassreef/ui/features/onboarding';
import { GlobalSearchView } from '@glassreef/ui/features/search';
import { SettingsModal } from '@glassreef/ui/features/settings';
import { KanbanBoardView, RoutineInboxView, SchedulesView } from '@glassreef/ui/features/work';
import { ConnectionStatusPill } from '@glassreef/ui/shell/ConnectionStatusPill';
import { ReconnectBanner } from '@glassreef/ui/shell/ReconnectBanner';
import { SessionExpiredBanner } from '@glassreef/ui/shell/SessionExpiredBanner';
import {
  getServerBoardOverrides,
  setServerBoardOverride,
} from '@glassreef/core/lib/blueprint/blueprint';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $activeServer,
  $companions,
  $kanbanTasks,
  $pendingDecisions,
  $preferences,
  $savedServers,
  $workspaceGeneration,
  activateServer,
  loadConnectors,
  openCompanionMainChat,
  selectBoard,
  sendMessage,
  updatePreferences,
} from '@glassreef/core/store';

import { GLASSREEF_FACTORY_BLUEPRINT } from './blueprint';
import { BlueprintStudioView } from './components/BlueprintStudioView';
import {
  ChiefOfStaffWorkspace,
  type CosSection,
} from './components/ChiefOfStaffWorkspace';
import {
  CommandPaletteModal,
  type WorkspaceMode,
} from './components/CommandPaletteModal';
import { FactoryArtifactsView } from './components/FactoryArtifactsView';
import { FactoryTelemetryStrip } from './components/FactoryTelemetryStrip';
import { GovernanceCenterView } from './components/GovernanceCenterView';
import { InlineDecisionBar } from './components/InlineDecisionBar';
import {
  OperationsDrawer,
  type OperationsDrawerTab,
} from './components/OperationsDrawer';
import { type LoopStageId, useFactoryMetrics } from './hooks/useFactoryMetrics';

type FactoryPrimaryView =
  | 'command'
  | 'routines'
  | 'artifacts'
  | 'search'
  | 'blueprints'
  | 'governance';

const WORKSPACE_MODE_STORAGE_KEY = 'glassreef.workspaceMode.v1';

function readInitialWorkspaceMode(): WorkspaceMode {
  try {
    const saved = window.localStorage.getItem(WORKSPACE_MODE_STORAGE_KEY);
    if (saved === 'cos' || saved === 'factory') return saved;
  } catch {
    // ignore storage errors
  }
  return 'cos';
}

function formatServerDisplayName(name: string | undefined): string {
  if (!name) return 'Select server';
  if (name.includes('glassreef-cloud-control-plane') && name.endsWith('.run.app')) {
    return 'GlassReef';
  }
  return name;
}

export function FactoryShellLayout() {
  const activeServer = useStore($activeServer);
  const workspaceGeneration = useStore($workspaceGeneration);
  const servers = useStore($savedServers);
  const kanbanTasks = useStore($kanbanTasks);
  const preferences = useStore($preferences);
  const companions = useStore($companions);
  const pendingDecisions = useStore($pendingDecisions);

  const activeServerId = activeServer?.id;
  const workspaceKey = `${activeServerId ?? 'none'}:${workspaceGeneration}`;

  const [workspaceMode, setWorkspaceModeState] = useState<WorkspaceMode>(readInitialWorkspaceMode);
  const [cosSection, setCosSection] = useState<CosSection>('chat');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [primaryView, setPrimaryView] = useState<FactoryPrimaryView>('command');
  const [routinesTab, setRoutinesTab] = useState<'schedules' | 'inbox'>('schedules');
  const [drawerOpen, setDrawerOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true,
  );
  const [drawerTab, setDrawerTab] = useState<OperationsDrawerTab>('glassreef');
  const [selectedChatTargetState, setSelectedChatTargetState] = useState<{
    workspaceKey: string;
    profileName: string;
    sessionKey: string;
  } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const [addServerOpen, setAddServerOpen] = useState(false);

  const setWorkspaceMode = useCallback((mode: WorkspaceMode) => {
    setWorkspaceModeState(mode);
    try {
      window.localStorage.setItem(WORKSPACE_MODE_STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    void loadConnectors();
  }, [activeServer, workspaceKey]);

  // Global keyboard shortcuts: ⌘K / Ctrl+K (Command Palette) and ⌘⇧M / Ctrl+Shift+M (Toggle COS ↔ Factory)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setWorkspaceMode(workspaceMode === 'cos' ? 'factory' : 'cos');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setWorkspaceMode, workspaceMode]);
  const [overridesByServer, setOverridesByServer] = useState<
    Record<string, Record<string, string>>
  >({});

  const selectedChatTarget = useMemo(
    () =>
      selectedChatTargetState && selectedChatTargetState.workspaceKey === workspaceKey
        ? {
            profileName: selectedChatTargetState.profileName,
            sessionKey: selectedChatTargetState.sessionKey,
          }
        : null,
    [selectedChatTargetState, workspaceKey],
  );

  const boardOverrides = useMemo(() => {
    if (!activeServerId) return {};
    return overridesByServer[activeServerId] ?? getServerBoardOverrides(activeServerId);
  }, [activeServerId, overridesByServer]);

  const metrics = useFactoryMetrics(
    GLASSREEF_FACTORY_BLUEPRINT,
    drawerOpen && drawerTab === 'retro',
    boardOverrides,
  );

  const handleSelectLoopStage = useCallback(
    (stage: LoopStageId) => {
      setPrimaryView('command');
      const stageSpec = GLASSREEF_FACTORY_BLUEPRINT.uiComposition.topStrip?.loopStages.find(
        (s) => s.id === stage,
      );
      if (stageSpec?.drawerTab === 'retro' || stage === 'retro') {
        setDrawerTab('retro');
        setDrawerOpen(true);
        return;
      }
      const logicalSlug = stageSpec?.boardSlug ?? 'software-factory';
      const resolvedLiveSlug = metrics.boardMap[logicalSlug] ?? logicalSlug;
      void selectBoard(resolvedLiveSlug);
    },
    [metrics.boardMap],
  );

  const handleOpenChatInDrawer = useCallback(
    (profileName: string, sessionKey: string) => {
      setSelectedChatTargetState({ workspaceKey, profileName, sessionKey });
      setDrawerTab('glassreef');
      setDrawerOpen(true);
    },
    [workspaceKey],
  );

  const handleBoardOverrideChange = (blueprintSlug: string, liveSlug: string) => {
    if (!activeServerId) return;
    const updated = setServerBoardOverride(
      activeServerId,
      blueprintSlug,
      liveSlug === '__auto__' ? null : liveSlug,
    );
    setOverridesByServer((prev) => ({
      ...prev,
      [activeServerId]: updated,
    }));
  };

  const toggleTheme = () => {
    const nextMode = preferences.themeMode === 'light' ? 'dark' : 'light';
    updatePreferences({ themeMode: nextMode });
  };

  if (addServerOpen) {
    return (
      <OnboardingScreen
        mode="add"
        appTitle="GlassReef"
        appSubtitle="Connect an GlassReef Control Plane or self-hosted GlassReef server."
        logoUrl="/icons/glassreef-icon-192.png"
        showDemoButton={false}
        onCancel={() => setAddServerOpen(false)}
        onComplete={() => setAddServerOpen(false)}
      />
    );
  }

  const handlePaletteNavigate = useCallback(
    (target: CosSection) => {
      if (workspaceMode === 'cos') {
        setCosSection(target);
        return;
      }
      if (target === 'board') {
        setPrimaryView('command');
      } else if (
        target === 'routines' ||
        target === 'artifacts' ||
        target === 'search' ||
        target === 'blueprints' ||
        target === 'governance'
      ) {
        setPrimaryView(target);
      } else if (target === 'chat') {
        setDrawerTab('glassreef');
        setDrawerOpen(true);
      } else if (target === 'rooms') {
        setDrawerTab('war-room');
        setDrawerOpen(true);
      } else if (target === 'retro') {
        setDrawerTab('retro');
        setDrawerOpen(true);
      }
    },
    [workspaceMode],
  );

  const handleOpenAgentByName = useCallback(
    async (profileName: string) => {
      const sessionKey = await openCompanionMainChat(profileName);
      if (sessionKey) {
        setSelectedChatTargetState({ workspaceKey, profileName, sessionKey });
        if (workspaceMode === 'cos') {
          setCosSection('chat');
        } else {
          setDrawerTab('glassreef');
          setDrawerOpen(true);
        }
      }
    },
    [workspaceKey, workspaceMode],
  );

  const handleRunSlashCommand = useCallback(
    async (command: string) => {
      const profileName = selectedChatTarget?.profileName ?? 'glassreef';
      let sessionKey = selectedChatTarget?.sessionKey;
      if (!sessionKey) {
        sessionKey = (await openCompanionMainChat(profileName)) ?? undefined;
        if (sessionKey) {
          setSelectedChatTargetState({ workspaceKey, profileName, sessionKey });
        }
      }
      if (workspaceMode === 'cos') {
        setCosSection('chat');
      } else {
        setDrawerTab('glassreef');
        setDrawerOpen(true);
      }
      if (sessionKey) {
        await sendMessage(profileName, sessionKey, command);
      }
    },
    [selectedChatTarget, workspaceKey, workspaceMode],
  );

  const totalBoardCards = kanbanTasks.length;

  const primaryFactorySlug =
    metrics.boardMap['software-factory'] ?? 'software-factory';

  const serverButtonLabel = formatServerDisplayName(activeServer?.name);

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-[var(--muse-bg)] pt-[env(safe-area-inset-top)] text-[var(--muse-text-primary)]">
      <SessionExpiredBanner />
      <ReconnectBanner />

      {/* Top Minimalist Studio Header */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--muse-border)] bg-[var(--muse-surface)] px-3 sm:px-4">
        {/* Left: GlassReef Brand + Friendly Server Switcher */}
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex shrink-0 items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--brand-violet-600)]/18 text-[var(--brand-violet-300)] ring-1 ring-[var(--brand-violet-500)]/30">
              <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <span className="hidden whitespace-nowrap text-sm font-semibold tracking-tight text-[var(--muse-text-primary)] lg:inline">
              GlassReef
            </span>
          </div>

          <span className="hidden text-[var(--muse-border)] lg:inline">/</span>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Switch factory server"
                title={activeServer?.baseUrl ?? activeServer?.name}
                className="inline-flex h-8 min-w-0 max-w-[130px] cursor-pointer items-center gap-1.5 rounded-md border border-[var(--muse-border)] bg-[var(--muse-card)]/80 px-2 text-xs font-medium text-[var(--muse-text-primary)] transition-colors hover:border-[var(--brand-violet-500)]/50 md:max-w-[150px] lg:max-w-[190px] sm:px-2.5"
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-green-500)]" />
                <span className="truncate">{serverButtonLabel}</span>
                <ChevronDown className="h-3 w-3 shrink-0 text-[var(--muse-text-muted)]" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuLabel>Servers</DropdownMenuLabel>
              {servers.filter((srv) => !srv.isDemo).map((srv) => (
                <DropdownMenuItem
                  key={srv.id}
                  onSelect={() => void activateServer(srv.id)}
                >
                  <span className="truncate font-medium">{formatServerDisplayName(srv.name)}</span>
                  {srv.id === activeServer?.id ? (
                    <span className="ml-auto font-mono text-[10px] text-[var(--brand-violet-500)]">
                      ACTIVE
                    </span>
                  ) : null}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  if (workspaceMode === 'cos') setCosSection('blueprints');
                  else setPrimaryView('blueprints');
                }}
              >
                <Wand2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Blueprint Studio…
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setConnectorsOpen(true)}>
                <Plug className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Connected Apps &amp; MCP…
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setAddServerOpen(true)}>
                <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Connect Live Server…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <ConnectionStatusPill className="hidden shrink-0 lg:inline-flex" />
        </div>

        {/* Center: 1-Click Workspace Mode Switcher */}
        <div className="flex shrink-0 items-center">
          <div
            role="group"
            aria-label="Workspace mode"
            className="inline-flex items-center rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-0.5"
          >
            <button
              type="button"
              onClick={() => setWorkspaceMode('cos')}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors',
                workspaceMode === 'cos'
                  ? 'bg-[var(--muse-card)] text-[var(--muse-text-primary)] shadow-xs'
                  : 'text-[var(--muse-text-muted)] hover:text-[var(--muse-text-primary)]',
              )}
            >
              <MessageSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="sm:hidden">COS</span>
              <span className="hidden sm:inline">Chief of Staff</span>
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceMode('factory')}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors',
                workspaceMode === 'factory'
                  ? 'bg-[var(--muse-card)] text-[var(--muse-text-primary)] shadow-xs'
                  : 'text-[var(--muse-text-muted)] hover:text-[var(--muse-text-primary)]',
              )}
            >
              <Kanban className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Factory</span>
            </button>
          </div>
        </div>

        {/* Right: ⌘K Command Palette, Theme, Settings, Ops Drawer (Factory Mode) */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Open command palette"
            onClick={() => setCommandPaletteOpen(true)}
            className="hidden h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2 text-xs text-[var(--muse-text-muted)] transition-colors hover:border-[var(--brand-violet-500)]/50 hover:text-[var(--muse-text-primary)] sm:inline-flex"
          >
            <Command className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="font-mono text-[10px]">⌘K</span>
          </button>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Toggle color theme"
            onClick={toggleTheme}
          >
            {preferences.themeMode === 'light' ? (
              <Moon className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Sun className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Factory settings"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
          </Button>
          {workspaceMode === 'factory' ? (
            <Button
              size="sm"
              variant={drawerOpen ? 'primary' : 'secondary'}
              aria-label="Toggle Operations Drawer"
              onClick={() => setDrawerOpen((prev) => !prev)}
            >
              {drawerOpen ? (
                <PanelRightClose className="mr-1.5 h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelRightOpen className="mr-1.5 h-4 w-4" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">Ops</span>
              <span className="ml-1 rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10px]">
                {companions.length}
              </span>
            </Button>
          ) : null}
        </div>
      </header>

      {/* Dedicated Factory Sub-Navigation Bar (prevents top header overlap at all widths) */}
      {workspaceMode === 'factory' ? (
        <nav
          aria-label="Primary factory views"
          className="hidden h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--muse-border)] bg-[var(--muse-surface)]/60 px-3 sm:px-4 md:flex"
        >
          <NavPill
            active={primaryView === 'command'}
            icon={<Kanban className="h-3.5 w-3.5" />}
            label="Board"
            onClick={() => setPrimaryView('command')}
          />
          <NavPill
            active={primaryView === 'routines'}
            icon={<Clock className="h-3.5 w-3.5" />}
            label="Routines"
            onClick={() => setPrimaryView('routines')}
          />
          <NavPill
            active={primaryView === 'artifacts'}
            icon={<FileCode2 className="h-3.5 w-3.5" />}
            label="Artifacts"
            onClick={() => setPrimaryView('artifacts')}
          />
          <NavPill
            active={primaryView === 'blueprints'}
            icon={<Wand2 className="h-3.5 w-3.5" />}
            label="Blueprints"
            onClick={() => setPrimaryView('blueprints')}
          />
          <NavPill
            active={primaryView === 'governance'}
            icon={<Shield className="h-3.5 w-3.5" />}
            label="Governance"
            onClick={() => setPrimaryView('governance')}
          />
          <NavPill
            active={primaryView === 'search'}
            icon={<Search className="h-3.5 w-3.5" />}
            label="Search"
            onClick={() => setPrimaryView('search')}
          />
        </nav>
      ) : null}

      {/* Main Workspace Surface (keyed by serverId:generation) */}
      {workspaceMode === 'cos' ? (
        <div key={workspaceKey} className="flex min-h-0 flex-1 overflow-hidden">
          <ChiefOfStaffWorkspace
            blueprint={GLASSREEF_FACTORY_BLUEPRINT}
            activeSection={cosSection}
            selectedChatTarget={selectedChatTarget}
            totalCardsCount={totalBoardCards}
            onSectionChange={setCosSection}
            onSelectChatTarget={(profileName, sessionKey) =>
              setSelectedChatTargetState({ workspaceKey, profileName, sessionKey })
            }
            onAppliedBlueprint={(mode) => {
              setWorkspaceMode(mode);
              if (mode === 'factory') setPrimaryView('command');
              else setCosSection('chat');
            }}
            onOpenConnectors={() => setConnectorsOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        </div>
      ) : (
      <div key={workspaceKey} className="flex min-h-0 flex-1 overflow-hidden">
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {primaryView === 'command' ? (
            <>
              <FactoryTelemetryStrip
                blueprint={GLASSREEF_FACTORY_BLUEPRINT}
                metrics={metrics}
                onSelectLoopStage={handleSelectLoopStage}
              />
              <InlineDecisionBar
                onFocusBlockedBoard={() => {
                  void selectBoard(primaryFactorySlug);
                }}
              />
              <div data-testid="factory-kanban-viewport" className="min-h-0 flex-1 overflow-hidden">
                <KanbanBoardView onOpenChat={handleOpenChatInDrawer} />
              </div>
            </>
          ) : null}

          {primaryView === 'routines' ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="flex items-center gap-2 border-b border-[var(--muse-border)] bg-[var(--muse-surface)] px-4 py-2">
                <NavPill
                  active={routinesTab === 'schedules'}
                  icon={<Clock className="h-3.5 w-3.5" />}
                  label="Cron Schedules"
                  onClick={() => setRoutinesTab('schedules')}
                />
                <NavPill
                  active={routinesTab === 'inbox'}
                  icon={<FileCode2 className="h-3.5 w-3.5" />}
                  label="Routine Inbox"
                  onClick={() => setRoutinesTab('inbox')}
                />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {routinesTab === 'schedules' ? (
                  <SchedulesView onOpenChat={handleOpenChatInDrawer} />
                ) : (
                  <RoutineInboxView onOpenSession={handleOpenChatInDrawer} />
                )}
              </div>
            </div>
          ) : null}

          {primaryView === 'artifacts' ? (
            <FactoryArtifactsView onGoToChat={handleOpenChatInDrawer} />
          ) : null}

          {primaryView === 'search' ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <GlobalSearchView onOpenChat={handleOpenChatInDrawer} />
            </div>
          ) : null}

          {primaryView === 'blueprints' ? (
            <BlueprintStudioView
              onAppliedBlueprint={(mode) => {
                setWorkspaceMode(mode);
                if (mode === 'factory') setPrimaryView('command');
                else setCosSection('chat');
              }}
            />
          ) : null}

          {primaryView === 'governance' ? <GovernanceCenterView /> : null}
        </main>

        <OperationsDrawer
          blueprint={GLASSREEF_FACTORY_BLUEPRINT}
          open={drawerOpen}
          activeTab={drawerTab}
          selectedChatTarget={selectedChatTarget}
          onTabChange={setDrawerTab}
          onSelectChatTarget={(profileName, sessionKey) =>
            setSelectedChatTargetState({ workspaceKey, profileName, sessionKey })
          }
          onClose={() => setDrawerOpen(false)}
        />
      </div>
      )}

      <CommandPaletteModal
        open={commandPaletteOpen}
        workspaceMode={workspaceMode}
        companions={companions}
        onClose={() => setCommandPaletteOpen(false)}
        onSetWorkspaceMode={setWorkspaceMode}
        onNavigate={handlePaletteNavigate}
        onRunSlashCommand={(cmd) => void handleRunSlashCommand(cmd)}
        onOpenAgentChat={(name) => void handleOpenAgentByName(name)}
        onOpenConnectors={() => setConnectorsOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {/* Mobile Bottom Nav (PWA safe-area aware) */}
      {workspaceMode === 'factory' ? (
        <nav
          aria-label="Mobile factory navigation"
          className="flex shrink-0 items-center justify-around border-t border-[var(--muse-border)] bg-[var(--muse-surface)] px-2 pb-[calc(0.25rem+env(safe-area-inset-bottom))] pt-1 md:hidden"
        >
          <MobileTab
            active={primaryView === 'command'}
            icon={<Kanban className="h-4 w-4" />}
            label="Board"
            badge={pendingDecisions.length > 0 ? pendingDecisions.length : undefined}
            onClick={() => setPrimaryView('command')}
          />
          <MobileTab
            active={primaryView === 'blueprints'}
            icon={<Wand2 className="h-4 w-4" />}
            label="Blueprints"
            onClick={() => setPrimaryView('blueprints')}
          />
          <MobileTab
            active={primaryView === 'governance'}
            icon={<Shield className="h-4 w-4" />}
            label="Gov"
            onClick={() => setPrimaryView('governance')}
          />
          <MobileTab
            active={drawerOpen}
            icon={<PanelRightOpen className="h-4 w-4" />}
            label="Ops"
            onClick={() => setDrawerOpen((prev) => !prev)}
          />
        </nav>
      ) : (
        <nav
          aria-label="Mobile chief of staff navigation"
          className="flex shrink-0 items-center justify-around border-t border-[var(--muse-border)] bg-[var(--muse-surface)] px-2 pb-[calc(0.25rem+env(safe-area-inset-bottom))] pt-1 md:hidden"
        >
          <MobileTab
            active={cosSection === 'chat'}
            icon={<MessageSquare className="h-4 w-4" />}
            label="Chat"
            onClick={() => setCosSection('chat')}
          />
          <MobileTab
            active={cosSection === 'board'}
            icon={<Kanban className="h-4 w-4" />}
            label="Board"
            badge={pendingDecisions.length > 0 ? pendingDecisions.length : undefined}
            onClick={() => setCosSection('board')}
          />
          <MobileTab
            active={cosSection === 'blueprints'}
            icon={<Wand2 className="h-4 w-4" />}
            label="Blueprints"
            onClick={() => setCosSection('blueprints')}
          />
          <MobileTab
            active={cosSection === 'governance'}
            icon={<Shield className="h-4 w-4" />}
            label="Gov"
            onClick={() => setCosSection('governance')}
          />
        </nav>
      )}

      <SettingsModal
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        appName="GlassReef"
        allowedDemoIds={['demo-glassreef']}
        onConnectOwnServer={() => {
          setSettingsOpen(false);
          setAddServerOpen(true);
        }}
      />

      <ConnectorsModal open={connectorsOpen} onOpenChange={setConnectorsOpen} />
    </div>
  );
}

function NavPill({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-[var(--muse-radius-sm)] px-3 text-xs font-medium transition-colors',
        active
          ? 'bg-[var(--brand-violet-600)]/20 text-[var(--brand-violet-200)]'
          : 'text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)]',
      )}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function MobileTab({
  active,
  icon,
  label,
  badge,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'relative flex min-h-11 min-w-14 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-[var(--muse-radius-sm)] px-2 text-[11px] font-medium',
        active ? 'text-[var(--brand-violet-200)]' : 'text-[var(--muse-text-secondary)]',
      )}
    >
      {icon}
      <span>{label}</span>
      {badge ? (
        <span className="absolute right-1.5 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--status-amber-500)] px-1 font-mono text-[10px] font-bold text-slate-950">
          {badge}
        </span>
      ) : null}
    </button>
  );
}
