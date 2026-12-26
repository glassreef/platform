import { useStore } from '@nanostores/react';
import {
  Bot,
  Clock,
  FileCode2,
  Kanban,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Terminal,
  Users,
  Wand2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { Button, CompanionArtwork, StatusIndicator } from '@glassreef/ui/components/ui';
import { DirectChatView } from '@glassreef/ui/features/chats';
import { RoomConversationView } from '@glassreef/ui/features/rooms';
import { GlobalSearchView } from '@glassreef/ui/features/search';
import { KanbanBoardView, RoutineInboxView, SchedulesView } from '@glassreef/ui/features/work';
import {
  resolveBlueprintOrchestratorProfile,
  resolveBlueprintRoom,
  type GlassReefBlueprint,
} from '@glassreef/core/lib/blueprint/blueprint';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $companions,
  $conversations,
  $rooms,
  openCompanionMainChat,
  sendMessage,
} from '@glassreef/core/store';

import { BlueprintStudioView } from './BlueprintStudioView';
import type { WorkspaceMode } from './CommandPaletteModal';
import { FactoryArtifactsView } from './FactoryArtifactsView';
import { GovernanceCenterView } from './GovernanceCenterView';

export type CosSection =
  | 'chat'
  | 'board'
  | 'rooms'
  | 'retro'
  | 'routines'
  | 'artifacts'
  | 'search'
  | 'blueprints'
  | 'governance';

export interface ChiefOfStaffWorkspaceProps {
  blueprint: GlassReefBlueprint;
  activeSection: CosSection;
  selectedChatTarget: { profileName: string; sessionKey: string } | null;
  totalCardsCount: number;
  onSectionChange: (section: CosSection) => void;
  onSelectChatTarget: (profileName: string, sessionKey: string) => void;
  onAppliedBlueprint?: (defaultMode: WorkspaceMode) => void;
  onOpenConnectors: () => void;
  onOpenSettings: () => void;
}

const QUICK_CHIPS: ReadonlyArray<{
  readonly label: string;
  readonly command: string;
  readonly icon: typeof Sparkles;
}> = [
  { label: 'Skills', command: '/skills', icon: Sparkles },
  { label: 'Proposals', command: '/factory', icon: Layers },
  { label: 'Memory', command: '/memory', icon: Search },
  { label: 'Self-Review', command: '/refine', icon: RefreshCw },
  { label: 'Sandbox', command: '/run-sandbox python3 --version && pytest --version', icon: Terminal },
];

export function ChiefOfStaffWorkspace({
  blueprint,
  activeSection,
  selectedChatTarget,
  totalCardsCount,
  onSectionChange,
  onSelectChatTarget,
  onAppliedBlueprint,
  onOpenConnectors,
  onOpenSettings,
}: ChiefOfStaffWorkspaceProps) {
  const companions = useStore($companions);
  const conversations = useStore($conversations);
  const rooms = useStore($rooms);

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [routinesTab, setRoutinesTab] = useState<'schedules' | 'inbox'>('schedules');
  const [runningChip, setRunningChip] = useState<string | null>(null);

  const defaultProfile = useMemo(
    () => resolveBlueprintOrchestratorProfile(blueprint, companions),
    [blueprint, companions],
  );

  const resolvedChatTarget = useMemo(() => {
    if (selectedChatTarget) return selectedChatTarget;
    const existing = conversations.find((c) => !c.isRoom && c.profileName === defaultProfile);
    if (existing) {
      return { profileName: existing.profileName, sessionKey: existing.sessionKey };
    }
    return null;
  }, [conversations, defaultProfile, selectedChatTarget]);

  const activeCompanion = useMemo(() => {
    const pName = resolvedChatTarget?.profileName ?? defaultProfile;
    return companions.find((c) => c.profileName === pName) ?? companions[0] ?? null;
  }, [companions, defaultProfile, resolvedChatTarget?.profileName]);

  const warRoom = useMemo(
    () => resolveBlueprintRoom(blueprint, 'war-room', rooms) ?? rooms[0] ?? null,
    [blueprint, rooms],
  );

  const retroRoom = useMemo(() => {
    const matched = resolveBlueprintRoom(blueprint, 'daily-retro', rooms);
    if (matched) return matched;
    return rooms.find((r) => r.room_id !== warRoom?.room_id) ?? null;
  }, [blueprint, rooms, warRoom?.room_id]);

  // Ensure the Chief of Staff chat thread is hydrated automatically on launch
  useEffect(() => {
    if (activeSection !== 'chat' || resolvedChatTarget) return;
    void openCompanionMainChat(defaultProfile).then((sessionKey) => {
      if (sessionKey) {
        onSelectChatTarget(defaultProfile, sessionKey);
      }
    });
  }, [activeSection, defaultProfile, onSelectChatTarget, resolvedChatTarget]);

  const closeSidebarOnMobile = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setSidebarOpen(false);
    }
  };

  const handleSelectSection = (section: CosSection) => {
    onSectionChange(section);
    closeSidebarOnMobile();
  };

  const handleOpenAgent = async (profileName: string) => {
    const sessionKey = await openCompanionMainChat(profileName);
    if (sessionKey) {
      onSelectChatTarget(profileName, sessionKey);
      onSectionChange('chat');
      closeSidebarOnMobile();
    }
  };

  const handleQuickChip = async (command: string) => {
    const target = resolvedChatTarget;
    if (!target) return;
    setRunningChip(command);
    try {
      await sendMessage(target.profileName, target.sessionKey, command);
    } finally {
      setRunningChip(null);
    }
  };

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      {/* Mobile/Tablet Backdrop when Sidebar Drawer is Open */}
      {sidebarOpen ? (
        <div
          aria-hidden="true"
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-black/55 backdrop-blur-[1px] lg:hidden"
        />
      ) : null}

      {/* Collapsible Minimalist Left Sidebar (Slide-over Drawer on Phone/Tablet, Rail on Desktop) */}
      {sidebarOpen ? (
        <aside
          aria-label="Chief of Staff navigation"
          className="fixed inset-y-0 left-0 z-40 flex w-72 max-w-[85vw] shrink-0 flex-col border-r border-[var(--muse-border)] bg-[var(--muse-surface)] shadow-2xl lg:static lg:z-auto lg:w-60 lg:bg-[var(--muse-surface)]/80 lg:shadow-none"
        >
          <div className="flex items-center justify-between px-3 py-2.5">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              Workspace
            </span>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Collapse sidebar"
              onClick={() => setSidebarOpen(false)}
              className="h-7 w-7"
            >
              <PanelLeftClose className="h-3.5 w-3.5" />
            </Button>
          </div>

          <nav className="flex-1 space-y-4 overflow-y-auto px-2 pb-3">
            {/* Primary Surfaces */}
            <div className="space-y-0.5">
              <SidebarItem
                active={activeSection === 'chat' && (resolvedChatTarget?.profileName ?? defaultProfile) === defaultProfile}
                icon={<Bot className="h-3.5 w-3.5" />}
                label="Chief of Staff"
                onClick={() => void handleOpenAgent(defaultProfile)}
              />
              <SidebarItem
                active={activeSection === 'board'}
                icon={<Kanban className="h-3.5 w-3.5" />}
                label="Kanban Board"
                badge={totalCardsCount > 0 ? String(totalCardsCount) : undefined}
                onClick={() => handleSelectSection('board')}
              />
              <SidebarItem
                active={activeSection === 'rooms'}
                icon={<Users className="h-3.5 w-3.5" />}
                label="War Room"
                onClick={() => handleSelectSection('rooms')}
              />
              <SidebarItem
                active={activeSection === 'retro'}
                icon={<RefreshCw className="h-3.5 w-3.5" />}
                label="Daily Retro"
                onClick={() => handleSelectSection('retro')}
              />
              <SidebarItem
                active={activeSection === 'routines'}
                icon={<Clock className="h-3.5 w-3.5" />}
                label="Routines"
                onClick={() => handleSelectSection('routines')}
              />
              <SidebarItem
                active={activeSection === 'artifacts'}
                icon={<FileCode2 className="h-3.5 w-3.5" />}
                label="Artifacts"
                onClick={() => handleSelectSection('artifacts')}
              />
              <SidebarItem
                active={activeSection === 'search'}
                icon={<Search className="h-3.5 w-3.5" />}
                label="Search"
                onClick={() => handleSelectSection('search')}
              />
              <SidebarItem
                active={activeSection === 'blueprints'}
                icon={<Wand2 className="h-3.5 w-3.5" />}
                label="Blueprint Studio"
                onClick={() => handleSelectSection('blueprints')}
              />
              <SidebarItem
                active={activeSection === 'governance'}
                icon={<Shield className="h-3.5 w-3.5" />}
                label="Governance & Ops"
                onClick={() => handleSelectSection('governance')}
              />
            </div>

            {/* Specialist Agents Roster */}
            <div>
              <div className="px-2 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                Specialist Agents ({companions.length})
              </div>
              <div className="space-y-0.5">
                {companions.map((comp) => {
                  const isActive =
                    activeSection === 'chat' && resolvedChatTarget?.profileName === comp.profileName;
                  return (
                    <button
                      key={comp.profileName}
                      type="button"
                      onClick={() => void handleOpenAgent(comp.profileName)}
                      className={cn(
                        'flex w-full cursor-pointer items-center gap-2 rounded-[var(--muse-radius-sm)] px-2 py-1.5 text-left text-xs transition-colors',
                        isActive
                          ? 'bg-[var(--brand-violet-600)]/18 text-[var(--muse-text-primary)] font-medium'
                          : 'text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)]',
                      )}
                    >
                      <CompanionArtwork
                        name={comp.displayName || comp.profileName}
                        seed={comp.profileName}
                        src={comp.avatarDataUrl}
                        size="sm"
                      />
                      <span className="min-w-0 flex-1 truncate">{comp.displayName || comp.profileName}</span>
                      <StatusIndicator kind={comp.active ? 'active' : 'neutral'} />
                    </button>
                  );
                })}
              </div>
            </div>
          </nav>

          {/* Bottom Utility Links */}
          <div className="space-y-0.5 border-t border-[var(--muse-border)] p-2">
            <SidebarItem
              active={false}
              icon={<Plug className="h-3.5 w-3.5" />}
              label="Connected Apps & MCP"
              onClick={onOpenConnectors}
            />
            <SidebarItem
              active={false}
              icon={<Settings className="h-3.5 w-3.5" />}
              label="Settings"
              onClick={onOpenSettings}
            />
          </div>
        </aside>
      ) : (
        <div className="flex flex-col border-r border-[var(--muse-border)] bg-[var(--muse-surface)]/60 p-1.5">
          <Button
            size="icon"
            variant="ghost"
            aria-label="Expand sidebar"
            onClick={() => setSidebarOpen(true)}
            className="h-8 w-8"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Center Canvas */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--muse-bg)]">
        {activeSection === 'chat' ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Compact Cloud Control Plane Quick Action Bar */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--muse-border)] bg-[var(--muse-surface)]/40 px-3 py-2 sm:px-4">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
                {QUICK_CHIPS.map((chip) => {
                  const Icon = chip.icon;
                  const busy = runningChip === chip.command;
                  return (
                    <button
                      key={chip.command}
                      type="button"
                      disabled={!resolvedChatTarget || Boolean(runningChip)}
                      onClick={() => void handleQuickChip(chip.command)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--muse-text-secondary)] transition-colors hover:border-[var(--brand-violet-500)]/50 hover:text-[var(--muse-text-primary)] disabled:opacity-50"
                    >
                      <Icon className="h-3 w-3 text-[var(--brand-violet-400)]" aria-hidden="true" />
                      <span>{busy ? 'Running…' : chip.label}</span>
                    </button>
                  );
                })}
              </div>
              {activeCompanion?.model ? (
                <span className="hidden rounded border border-[var(--muse-border)] bg-[var(--muse-card)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-muted)] sm:inline">
                  {activeCompanion.model}
                </span>
              ) : null}
            </div>

            {/* Centered Full-Height Chief-of-Staff Conversation */}
            <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col overflow-hidden">
              {resolvedChatTarget ? (
                <DirectChatView
                  key={`${resolvedChatTarget.profileName}:${resolvedChatTarget.sessionKey}`}
                  profileName={resolvedChatTarget.profileName}
                  sessionKey={resolvedChatTarget.sessionKey}
                  onSelectChat={(p, s) => onSelectChatTarget(p, s)}
                />
              ) : (
                <div className="flex flex-1 items-center justify-center text-xs text-[var(--muse-text-muted)]">
                  Connecting to Chief of Staff…
                </div>
              )}
            </div>
          </div>
        ) : null}

        {activeSection === 'board' ? (
          <div data-testid="cos-kanban-viewport" className="min-h-0 flex-1 overflow-hidden">
            <KanbanBoardView
              onOpenChat={(profileName, sessionKey) => {
                onSelectChatTarget(profileName, sessionKey);
                onSectionChange('chat');
              }}
            />
          </div>
        ) : null}

        {activeSection === 'rooms' ? (
          <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col overflow-hidden">
            {warRoom ? (
              <RoomConversationView key={warRoom.room_id} roomId={warRoom.room_id} />
            ) : (
              <div className="flex flex-1 items-center justify-center text-xs text-[var(--muse-text-muted)]">
                No War Room configured yet.
              </div>
            )}
          </div>
        ) : null}

        {activeSection === 'retro' ? (
          <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col overflow-hidden">
            {retroRoom ? (
              <RoomConversationView key={retroRoom.room_id} roomId={retroRoom.room_id} />
            ) : (
              <div className="flex flex-1 items-center justify-center text-xs text-[var(--muse-text-muted)]">
                No Daily Retro room configured yet.
              </div>
            )}
          </div>
        ) : null}

        {activeSection === 'routines' ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex items-center gap-2 border-b border-[var(--muse-border)] bg-[var(--muse-surface)] px-4 py-2">
              <button
                type="button"
                onClick={() => setRoutinesTab('schedules')}
                className={cn(
                  'rounded-[var(--muse-radius-sm)] px-2.5 py-1.5 text-xs font-medium',
                  routinesTab === 'schedules'
                    ? 'bg-[var(--brand-violet-600)]/20 text-[var(--muse-text-primary)]'
                    : 'text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)]',
                )}
              >
                Cron Schedules
              </button>
              <button
                type="button"
                onClick={() => setRoutinesTab('inbox')}
                className={cn(
                  'rounded-[var(--muse-radius-sm)] px-2.5 py-1.5 text-xs font-medium',
                  routinesTab === 'inbox'
                    ? 'bg-[var(--brand-violet-600)]/20 text-[var(--muse-text-primary)]'
                    : 'text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)]',
                )}
              >
                Routine Inbox
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {routinesTab === 'schedules' ? (
                <SchedulesView
                  onOpenChat={(p, s) => {
                    onSelectChatTarget(p, s);
                    onSectionChange('chat');
                  }}
                />
              ) : (
                <RoutineInboxView
                  onOpenSession={(p, s) => {
                    onSelectChatTarget(p, s);
                    onSectionChange('chat');
                  }}
                />
              )}
            </div>
          </div>
        ) : null}

        {activeSection === 'artifacts' ? (
          <FactoryArtifactsView
            onGoToChat={(p, s) => {
              onSelectChatTarget(p, s);
              onSectionChange('chat');
            }}
          />
        ) : null}

        {activeSection === 'search' ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <GlobalSearchView
              onOpenChat={(p, s) => {
                onSelectChatTarget(p, s);
                onSectionChange('chat');
              }}
            />
          </div>
        ) : null}

        {activeSection === 'blueprints' ? (
          <BlueprintStudioView onAppliedBlueprint={onAppliedBlueprint} />
        ) : null}

        {activeSection === 'governance' ? <GovernanceCenterView /> : null}
      </main>
    </div>
  );
}

function SidebarItem({
  active,
  icon,
  label,
  badge,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full cursor-pointer items-center gap-2 rounded-[var(--muse-radius-sm)] px-2.5 py-1.5 text-left text-xs font-medium transition-colors',
        active
          ? 'bg-[var(--brand-violet-600)]/18 text-[var(--muse-text-primary)]'
          : 'text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)]',
      )}
    >
      <span className={cn(active ? 'text-[var(--brand-violet-400)]' : 'text-[var(--muse-text-muted)]')}>
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge ? (
        <span className="rounded-full bg-[var(--muse-card)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-muted)]">
          {badge}
        </span>
      ) : null}
    </button>
  );
}
