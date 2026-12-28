import { useStore } from '@nanostores/react';
import {
  ChevronDown,
  Clock,
  Command,
  FileCode2,
  Kanban,
  MessageSquare,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sun,
  Users,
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

type ReefSection =
  | 'command'
  | 'board'
  | 'routines'
  | 'governance'
  | 'blueprints'
  | 'artifacts'
  | 'search';

type CommandSubView = 'chat' | 'rooms' | 'retro';

const SECTION_STORAGE_KEY = 'glassreef.activeSection.v2';

function readInitialSection(): ReefSection {
  try {
    const saved = window.localStorage.getItem(SECTION_STORAGE_KEY);
    if (
      saved === 'command' ||
      saved === 'board' ||
      saved === 'routines' ||
      saved === 'governance' ||
      saved === 'blueprints' ||
      saved === 'artifacts' ||
      saved === 'search'
    ) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'command';
}

function formatServerDisplayName(name: string | undefined): string {
  if (!name) return 'Select reef';
  if (name.includes('glassreef-cloud-control-plane') && name.endsWith('.run.app')) {
    return 'GlassReef Cloud';
  }
  return name;
}

const SECTION_META: Readonly<Record<ReefSection, { readonly title: string; readonly subtitle: string }>> = {
  command: { title: 'Command Desk', subtitle: 'Agents, War Room & Daily Retro' },
  board: { title: 'Reef Boards', subtitle: 'Autonomous flow & human gates' },
  routines: { title: 'Routines', subtitle: 'Scheduled runs & digest inbox' },
  governance: { title: 'Governance & Federation', subtitle: 'Skills, audit, DMZ & peering' },
  blueprints: { title: 'Blueprint Studio', subtitle: 'Starter packs & reef YAML' },
  artifacts: { title: 'Artifacts', subtitle: 'Proof bundles & media library' },
  search: { title: 'Global Search', subtitle: 'Messages, tasks & memory' },
};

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

  const [activeSection, setActiveSectionState] = useState<ReefSection>(readInitialSection);
  const [commandSubView, setCommandSubView] = useState<CommandSubView>('chat');
  const [routinesTab, setRoutinesTab] = useState<'schedules' | 'inbox'>('schedules');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [splitDrawerOpen, setSplitDrawerOpen] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<OperationsDrawerTab>('glassreef');
  const [selectedChatTargetState, setSelectedChatTargetState] = useState<{
    workspaceKey: string;
    profileName: string;
    sessionKey: string;
  } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const [addServerOpen, setAddServerOpen] = useState(false);

  const setActiveSection = useCallback((section: ReefSection) => {
    setActiveSectionState(section);
    try {
      window.localStorage.setItem(SECTION_STORAGE_KEY, section);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    void loadConnectors();
  }, [activeServer, workspaceKey]);

  // Global keyboard shortcuts: ⌘K / Ctrl+K (Command Palette) and ⌘⇧M / Ctrl+Shift+M (Toggle Split Ops Pane)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setSplitDrawerOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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

  const metrics = useFactoryMetrics(
    GLASSREEF_FACTORY_BLUEPRINT,
    splitDrawerOpen && drawerTab === 'retro',
    {},
  );

  const handleSelectLoopStage = useCallback(
    (stage: LoopStageId) => {
      setActiveSection('board');
      const stageSpec = GLASSREEF_FACTORY_BLUEPRINT.uiComposition.topStrip?.loopStages.find(
        (s) => s.id === stage,
      );
      if (stageSpec?.drawerTab === 'retro' || stage === 'retro') {
        setDrawerTab('retro');
        setSplitDrawerOpen(true);
        return;
      }
      const logicalSlug = stageSpec?.boardSlug ?? 'software-factory';
      const resolvedLiveSlug = metrics.boardMap[logicalSlug] ?? logicalSlug;
      void selectBoard(resolvedLiveSlug);
    },
    [metrics.boardMap, setActiveSection],
  );

  const handleOpenChatInSplit = useCallback(
    (profileName: string, sessionKey: string) => {
      setSelectedChatTargetState({ workspaceKey, profileName, sessionKey });
      if (activeSection === 'command') {
        setCommandSubView('chat');
      } else {
        setDrawerTab('glassreef');
        setSplitDrawerOpen(true);
      }
    },
    [activeSection, workspaceKey],
  );

  const toggleTheme = () => {
    const nextMode = preferences.themeMode === 'light' ? 'dark' : 'light';
    updatePreferences({ themeMode: nextMode });
  };

  const handlePaletteNavigate = useCallback(
    (target: CosSection) => {
      if (target === 'chat' || target === 'rooms' || target === 'retro') {
        setActiveSection('command');
        setCommandSubView(target);
        return;
      }
      setActiveSection(target);
    },
    [setActiveSection],
  );

  const handleSetWorkspaceMode = useCallback(
    (mode: WorkspaceMode) => {
      if (mode === 'factory') {
        setActiveSection('board');
        setSplitDrawerOpen(true);
      } else {
        setActiveSection('command');
        setCommandSubView('chat');
        setSplitDrawerOpen(false);
      }
    },
    [setActiveSection],
  );

  const handleOpenAgentByName = useCallback(
    async (profileName: string) => {
      const sessionKey = await openCompanionMainChat(profileName);
      if (sessionKey) {
        setSelectedChatTargetState({ workspaceKey, profileName, sessionKey });
        if (activeSection === 'command') {
          setCommandSubView('chat');
        } else {
          setDrawerTab('glassreef');
          setSplitDrawerOpen(true);
        }
      }
    },
    [activeSection, workspaceKey],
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
      setActiveSection('command');
      setCommandSubView('chat');
      if (sessionKey) {
        await sendMessage(profileName, sessionKey, command);
      }
    },
    [selectedChatTarget, setActiveSection, workspaceKey],
  );

  if (addServerOpen) {
    return (
      <OnboardingScreen
        mode="add"
        appTitle="GlassReef"
        appSubtitle="Connect a GlassReef Control Plane or self-hosted GlassReef server."
        logoUrl="/icons/glassreef-mark-192.png"
        showDemoButton={false}
        onCancel={() => setAddServerOpen(false)}
        onComplete={() => setAddServerOpen(false)}
      />
    );
  }

  const totalBoardCards = kanbanTasks.length;
  const primaryFactorySlug = metrics.boardMap['software-factory'] ?? 'software-factory';
  const serverButtonLabel = formatServerDisplayName(activeServer?.name);
  const currentMeta = SECTION_META[activeSection];
  const workspaceModeCompat: WorkspaceMode = activeSection === 'board' ? 'factory' : 'cos';

  return (
    <div className="reef-canvas flex h-dvh w-full flex-col overflow-hidden pt-[env(safe-area-inset-top)] text-[var(--muse-text-primary)]">
      <SessionExpiredBanner />
      <ReconnectBanner />

      <div className="flex min-h-0 flex-1 overflow-hidden md:gap-2.5 md:p-2.5">
        {/* Desktop Slim 64px Frosted Reef Icon Rail */}
        <aside
          aria-label="Reef navigation rail"
          className="reef-glass-pane hidden w-16 shrink-0 flex-col items-center justify-between rounded-2xl py-3 md:flex"
        >
          {/* Top: Coral-Lock Brand Mark + Reef Switcher */}
          <div className="flex flex-col items-center gap-3">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Switch reef server"
                  title={`${serverButtonLabel} — Click to switch reef`}
                  className="group relative flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-[var(--glassreef-glass-border-strong)] bg-[var(--muse-card)]/90 p-1.5 shadow-[0_0_24px_rgba(45,212,191,0.18)] transition-all hover:scale-[1.03] hover:border-[var(--brand-violet-500)]"
                >
                  <img
                    src="/icons/glassreef-mark-192.png"
                    alt="GlassReef"
                    className="h-full w-full rounded-lg object-contain"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--muse-bg)] bg-[var(--status-green-500)]"
                  />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="right" align="start" sideOffset={10}>
                <DropdownMenuLabel>Connected Reefs</DropdownMenuLabel>
                {servers
                  .filter((srv) => !srv.isDemo)
                  .map((srv) => (
                    <DropdownMenuItem
                      key={srv.id}
                      onSelect={() => void activateServer(srv.id)}
                    >
                      <span className="truncate font-medium">
                        {formatServerDisplayName(srv.name)}
                      </span>
                      {srv.id === activeServer?.id ? (
                        <span className="ml-auto font-mono text-[10px] font-semibold text-[var(--brand-violet-500)]">
                          ACTIVE
                        </span>
                      ) : null}
                    </DropdownMenuItem>
                  ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setActiveSection('blueprints')}>
                  <Wand2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Blueprint Studio…
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setConnectorsOpen(true)}>
                  <Plug className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Connected Apps &amp; MCP…
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setAddServerOpen(true)}>
                  <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Connect Live Reef…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <div className="h-px w-7 bg-[var(--glassreef-glass-border)]" />

            {/* Primary Navigation Icons */}
            <nav aria-label="Primary sections" className="flex flex-col items-center gap-1.5">
              <RailIconButton
                active={activeSection === 'command'}
                icon={<MessageSquare className="h-[18px] w-[18px]" />}
                label="Command Desk"
                onClick={() => setActiveSection('command')}
              />
              <RailIconButton
                active={activeSection === 'board'}
                icon={<Kanban className="h-[18px] w-[18px]" />}
                label="Reef Boards"
                badge={
                  pendingDecisions.length > 0
                    ? pendingDecisions.length
                    : totalBoardCards > 0
                      ? totalBoardCards
                      : undefined
                }
                badgeTone={pendingDecisions.length > 0 ? 'coral' : 'teal'}
                onClick={() => setActiveSection('board')}
              />
              <RailIconButton
                active={activeSection === 'routines'}
                icon={<Clock className="h-[18px] w-[18px]" />}
                label="Routines"
                onClick={() => setActiveSection('routines')}
              />
              <RailIconButton
                active={activeSection === 'governance'}
                icon={<Shield className="h-[18px] w-[18px]" />}
                label="Governance & Federation"
                onClick={() => setActiveSection('governance')}
              />
              <RailIconButton
                active={activeSection === 'blueprints'}
                icon={<Wand2 className="h-[18px] w-[18px]" />}
                label="Blueprint Studio"
                onClick={() => setActiveSection('blueprints')}
              />
              <RailIconButton
                active={activeSection === 'artifacts'}
                icon={<FileCode2 className="h-[18px] w-[18px]" />}
                label="Artifacts"
                onClick={() => setActiveSection('artifacts')}
              />
              <RailIconButton
                active={activeSection === 'search'}
                icon={<Search className="h-[18px] w-[18px]" />}
                label="Global Search"
                onClick={() => setActiveSection('search')}
              />
            </nav>
          </div>

          {/* Bottom Utility Icons */}
          <div className="flex flex-col items-center gap-1.5">
            <RailIconButton
              active={false}
              icon={<Plug className="h-[17px] w-[17px]" />}
              label="Connected Apps & MCP"
              onClick={() => setConnectorsOpen(true)}
            />
            <RailIconButton
              active={false}
              icon={
                preferences.themeMode === 'light' ? (
                  <Moon className="h-[17px] w-[17px]" />
                ) : (
                  <Sun className="h-[17px] w-[17px]" />
                )
              }
              label={
                preferences.themeMode === 'light'
                  ? 'Switch to Deep Reef Dark'
                  : 'Switch to Sea-Glass Light'
              }
              onClick={toggleTheme}
            />
            <RailIconButton
              active={false}
              icon={<Settings className="h-[17px] w-[17px]" />}
              label="Workspace Settings"
              onClick={() => setSettingsOpen(true)}
            />
          </div>
        </aside>

        {/* Main Floating Glass Column (Top Ribbon + Adaptive Canvas + Optional Split Pane) */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 md:gap-2.5">
          {/* Floating Contextual Glass Top Ribbon */}
          <header className="reef-glass-pane flex h-12 shrink-0 items-center justify-between gap-2 px-3 sm:px-4 md:rounded-2xl">
            {/* Left: Mobile Brand/Reef + Section Title + Contextual Sub-Tabs */}
            <div className="flex min-w-0 items-center gap-2.5">
              {/* Mobile-only Reef Switcher */}
              <div className="flex items-center gap-1.5 md:hidden">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="Switch reef server"
                      className="flex h-8 items-center gap-1.5 rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/80 px-2 text-xs font-semibold"
                    >
                      <img
                        src="/icons/glassreef-mark-192.png"
                        alt="GlassReef"
                        className="h-5 w-5 rounded-md object-contain"
                      />
                      <span className="max-w-[96px] truncate">{serverButtonLabel}</span>
                      <ChevronDown className="h-3 w-3 text-[var(--muse-text-muted)]" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuLabel>Connected Reefs</DropdownMenuLabel>
                    {servers
                      .filter((srv) => !srv.isDemo)
                      .map((srv) => (
                        <DropdownMenuItem
                          key={srv.id}
                          onSelect={() => void activateServer(srv.id)}
                        >
                          <span className="truncate font-medium">
                            {formatServerDisplayName(srv.name)}
                          </span>
                        </DropdownMenuItem>
                      ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setConnectorsOpen(true)}>
                      <Plug className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      Connected Apps &amp; MCP…
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setSettingsOpen(true)}>
                      <Settings className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      Settings…
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setAddServerOpen(true)}>
                      <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      Connect Live Reef…
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              {/* Desktop Section Heading */}
              <div className="hidden min-w-0 items-baseline gap-2.5 md:flex">
                <h1 className="truncate text-[15px] font-bold tracking-tight text-[var(--muse-text-primary)]">
                  {currentMeta.title}
                </h1>
                <span className="hidden truncate text-xs text-[var(--muse-text-muted)] xl:inline">
                  {currentMeta.subtitle}
                </span>
              </div>

              {/* Contextual Sub-View Pill Switcher */}
              {activeSection === 'command' ? (
                <div
                  role="tablist"
                  aria-label="Command desk channels"
                  className="ml-1 inline-flex items-center gap-0.5 rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)]/65 p-0.5"
                >
                  <RibbonTab
                    active={commandSubView === 'chat'}
                    icon={<MessageSquare className="h-3 w-3" />}
                    label="Agent Chat"
                    onClick={() => setCommandSubView('chat')}
                  />
                  <RibbonTab
                    active={commandSubView === 'rooms'}
                    icon={<Users className="h-3 w-3" />}
                    label="War Room"
                    onClick={() => setCommandSubView('rooms')}
                  />
                  <RibbonTab
                    active={commandSubView === 'retro'}
                    icon={<RefreshCw className="h-3 w-3" />}
                    label="Daily Retro"
                    onClick={() => setCommandSubView('retro')}
                  />
                </div>
              ) : null}

              {activeSection === 'routines' ? (
                <div
                  role="tablist"
                  aria-label="Routines views"
                  className="ml-1 inline-flex items-center gap-0.5 rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)]/65 p-0.5"
                >
                  <RibbonTab
                    active={routinesTab === 'schedules'}
                    icon={<Clock className="h-3 w-3" />}
                    label="Schedules"
                    onClick={() => setRoutinesTab('schedules')}
                  />
                  <RibbonTab
                    active={routinesTab === 'inbox'}
                    icon={<FileCode2 className="h-3 w-3" />}
                    label="Inbox"
                    onClick={() => setRoutinesTab('inbox')}
                  />
                </div>
              ) : null}
            </div>

            {/* Right: Reef Status, Command Palette, Theme (mobile), Split Ops Toggle */}
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <div className="hidden items-center gap-2 rounded-full border border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/60 px-2.5 py-1 lg:inline-flex">
                <span className="max-w-[140px] truncate font-mono text-[11px] font-medium text-[var(--muse-text-secondary)]">
                  {serverButtonLabel}
                </span>
                <ConnectionStatusPill className="min-h-6 border-0 bg-transparent px-0 py-0" />
              </div>

              <button
                type="button"
                aria-label="Open command palette"
                onClick={() => setCommandPaletteOpen(true)}
                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/70 px-2.5 text-xs text-[var(--muse-text-secondary)] transition-colors hover:border-[var(--brand-violet-500)]/50 hover:text-[var(--muse-text-primary)]"
              >
                <Command className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Jump…</span>
                <kbd className="rounded bg-[var(--muse-pill)] px-1 py-0.5 font-mono text-[10px] text-[var(--muse-text-muted)]">
                  ⌘K
                </kbd>
              </button>

              <Button
                size="icon"
                variant="ghost"
                aria-label="Toggle color theme"
                onClick={toggleTheme}
                className="h-8 w-8 min-h-8 min-w-8 md:hidden"
              >
                {preferences.themeMode === 'light' ? (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Sun className="h-4 w-4" aria-hidden="true" />
                )}
              </Button>

              <button
                type="button"
                aria-label="Toggle Split Ops Pane"
                onClick={() => setSplitDrawerOpen((prev) => !prev)}
                className={cn(
                  'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-all',
                  splitDrawerOpen
                    ? 'border-[var(--brand-violet-500)]/60 bg-[var(--glassreef-accent-soft)] text-[var(--glassreef-accent-text)]'
                    : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/70 text-[var(--muse-text-secondary)] hover:border-[var(--brand-violet-500)]/45 hover:text-[var(--muse-text-primary)]',
                )}
              >
                {splitDrawerOpen ? (
                  <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">Split</span>
                <span className="rounded-md bg-[var(--muse-pill)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-secondary)]">
                  {companions.length}
                </span>
              </button>
            </div>
          </header>

          {/* Main Floating Workspace Surface + Optional Contextual Split Pane */}
          <div
            key={workspaceKey}
            className="flex min-h-0 flex-1 overflow-hidden md:gap-2.5"
          >
            <main className="reef-glass-pane flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:rounded-2xl">
              {activeSection === 'command' ? (
                <ChiefOfStaffWorkspace
                  blueprint={GLASSREEF_FACTORY_BLUEPRINT}
                  activeSection={commandSubView}
                  selectedChatTarget={selectedChatTarget}
                  totalCardsCount={totalBoardCards}
                  onSectionChange={(sec) => {
                    if (sec === 'chat' || sec === 'rooms' || sec === 'retro') {
                      setCommandSubView(sec);
                    } else {
                      setActiveSection(sec);
                    }
                  }}
                  onSelectChatTarget={(profileName, sessionKey) =>
                    setSelectedChatTargetState({ workspaceKey, profileName, sessionKey })
                  }
                  onAppliedBlueprint={(mode) => handleSetWorkspaceMode(mode)}
                  onOpenConnectors={() => setConnectorsOpen(true)}
                  onOpenSettings={() => setSettingsOpen(true)}
                />
              ) : null}

              {activeSection === 'board' ? (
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
                  <div
                    data-testid="factory-kanban-viewport"
                    className="min-h-0 flex-1 overflow-hidden"
                  >
                    <KanbanBoardView onOpenChat={handleOpenChatInSplit} />
                  </div>
                </>
              ) : null}

              {activeSection === 'routines' ? (
                <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
                  {routinesTab === 'schedules' ? (
                    <SchedulesView onOpenChat={handleOpenChatInSplit} />
                  ) : (
                    <RoutineInboxView onOpenSession={handleOpenChatInSplit} />
                  )}
                </div>
              ) : null}

              {activeSection === 'governance' ? <GovernanceCenterView /> : null}

              {activeSection === 'blueprints' ? (
                <BlueprintStudioView
                  onAppliedBlueprint={(mode) => handleSetWorkspaceMode(mode)}
                />
              ) : null}

              {activeSection === 'artifacts' ? (
                <FactoryArtifactsView onGoToChat={handleOpenChatInSplit} />
              ) : null}

              {activeSection === 'search' ? (
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <GlobalSearchView onOpenChat={handleOpenChatInSplit} />
                </div>
              ) : null}
            </main>

            <OperationsDrawer
              blueprint={GLASSREEF_FACTORY_BLUEPRINT}
              open={splitDrawerOpen}
              activeTab={drawerTab}
              selectedChatTarget={selectedChatTarget}
              onTabChange={setDrawerTab}
              onSelectChatTarget={(profileName, sessionKey) =>
                setSelectedChatTargetState({ workspaceKey, profileName, sessionKey })
              }
              onClose={() => setSplitDrawerOpen(false)}
            />
          </div>
        </div>
      </div>

      {/* Mobile Floating Glass Bottom Dock */}
      <nav
        aria-label="Mobile reef navigation"
        className="px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-1.5 md:hidden"
      >
        <div className="reef-glass-pane mx-auto flex max-w-md items-center justify-around rounded-2xl px-1.5 py-1">
          <MobileDockItem
            active={activeSection === 'command'}
            icon={<MessageSquare className="h-4 w-4" />}
            label="Command"
            onClick={() => setActiveSection('command')}
          />
          <MobileDockItem
            active={activeSection === 'board'}
            icon={<Kanban className="h-4 w-4" />}
            label="Boards"
            badge={pendingDecisions.length > 0 ? pendingDecisions.length : undefined}
            onClick={() => setActiveSection('board')}
          />
          <MobileDockItem
            active={activeSection === 'governance'}
            icon={<Shield className="h-4 w-4" />}
            label="Gov"
            onClick={() => setActiveSection('governance')}
          />
          <MobileDockItem
            active={activeSection === 'blueprints'}
            icon={<Wand2 className="h-4 w-4" />}
            label="Blueprints"
            onClick={() => setActiveSection('blueprints')}
          />
          <MobileDockItem
            active={activeSection === 'routines'}
            icon={<Clock className="h-4 w-4" />}
            label="Routines"
            onClick={() => setActiveSection('routines')}
          />
        </div>
      </nav>

      <CommandPaletteModal
        open={commandPaletteOpen}
        workspaceMode={workspaceModeCompat}
        companions={companions}
        onClose={() => setCommandPaletteOpen(false)}
        onSetWorkspaceMode={handleSetWorkspaceMode}
        onNavigate={handlePaletteNavigate}
        onRunSlashCommand={(cmd) => void handleRunSlashCommand(cmd)}
        onOpenAgentChat={(name) => void handleOpenAgentByName(name)}
        onOpenConnectors={() => setConnectorsOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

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

function RailIconButton({
  active,
  icon,
  label,
  badge,
  badgeTone = 'teal',
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  badge?: number;
  badgeTone?: 'teal' | 'coral';
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'group relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl transition-all duration-150',
        active
          ? 'border border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] text-[var(--glassreef-accent-text)] shadow-[0_0_18px_rgba(45,212,191,0.18)]'
          : 'border border-transparent text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)]/80 hover:text-[var(--muse-text-primary)]',
      )}
    >
      {active ? (
        <span
          aria-hidden="true"
          className="absolute -left-[9px] h-5 w-1 rounded-r-full bg-gradient-to-b from-[var(--brand-violet-500)] to-[var(--reef-cyan,#38bdf8)]"
        />
      ) : null}
      {icon}
      {badge !== undefined ? (
        <span
          className={cn(
            'absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-[9px] font-bold',
            badgeTone === 'coral'
              ? 'bg-[var(--reef-coral-strong,#f43f5e)] text-white shadow-[0_0_10px_rgba(244,63,94,0.45)]'
              : 'bg-[var(--brand-violet-600)] text-[var(--glassreef-accent-fg,#031318)]',
          )}
        >
          {badge}
        </span>
      ) : null}
    </button>
  );
}

function RibbonTab({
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
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        'inline-flex h-7 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[9px] px-2.5 text-xs font-semibold transition-all',
        active
          ? 'bg-gradient-to-r from-[var(--brand-violet-600)] to-[var(--reef-cyan,#0284c7)] text-[var(--glassreef-accent-fg,#031318)] shadow-xs'
          : 'text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
      )}
    >
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

function MobileDockItem({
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
        'relative flex min-h-11 min-w-12 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-[10px] font-semibold transition-colors',
        active
          ? 'bg-[var(--glassreef-accent-soft)] text-[var(--glassreef-accent-text)]'
          : 'text-[var(--muse-text-secondary)]',
      )}
    >
      {icon}
      <span>{label}</span>
      {badge ? (
        <span className="absolute right-1.5 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--reef-coral-strong,#f43f5e)] px-1 font-mono text-[9px] font-bold text-white">
          {badge}
        </span>
      ) : null}
    </button>
  );
}
