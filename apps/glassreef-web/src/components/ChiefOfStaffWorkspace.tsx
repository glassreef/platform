import { useStore } from '@nanostores/react';
import {
  Layers,
  RefreshCw,
  Search,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { CompanionArtwork } from '@glassreef/ui/components/ui';
import { DirectChatView } from '@glassreef/ui/features/chats';
import { RoomConversationView } from '@glassreef/ui/features/rooms';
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

import type { WorkspaceMode } from './CommandPaletteModal';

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
  onSectionChange,
  onSelectChatTarget,
}: ChiefOfStaffWorkspaceProps) {
  const companions = useStore($companions);
  const conversations = useStore($conversations);
  const rooms = useStore($rooms);

  const [runningChip, setRunningChip] = useState<string | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);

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

  // Ensure the primary agent chat thread is hydrated automatically on launch
  useEffect(() => {
    if (activeSection !== 'chat' || resolvedChatTarget) return;
    void openCompanionMainChat(defaultProfile).then((sessionKey) => {
      if (sessionKey) {
        onSelectChatTarget(defaultProfile, sessionKey);
      }
    });
  }, [activeSection, defaultProfile, onSelectChatTarget, resolvedChatTarget]);

  const handleOpenAgent = async (profileName: string) => {
    const sessionKey = await openCompanionMainChat(profileName);
    if (sessionKey) {
      onSelectChatTarget(profileName, sessionKey);
      onSectionChange('chat');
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
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Unified Command Desk: Agent Chat */}
      {activeSection === 'chat' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Frosted Horizontal Agent Roster + Quick Command Strip */}
          <div className="flex flex-col gap-2 border-b border-[var(--glassreef-glass-border)] bg-[var(--muse-surface)]/45 px-3.5 py-2.5 sm:px-5">
            {/* Agent Roster Pills */}
            <div className="flex items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Reef agent roster"
                className="flex min-w-0 items-center gap-1.5 overflow-x-auto pb-0.5"
              >
                {companions.map((agent) => {
                  const isActive =
                    (resolvedChatTarget?.profileName ?? defaultProfile) === agent.profileName;
                  return (
                    <button
                      key={agent.profileName}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => void handleOpenAgent(agent.profileName)}
                      className={cn(
                        'inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-all',
                        isActive
                          ? 'border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] text-[var(--muse-text-primary)] shadow-[0_0_16px_rgba(45,212,191,0.14)]'
                          : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/55 text-[var(--muse-text-secondary)] hover:border-[var(--brand-violet-500)]/40 hover:text-[var(--muse-text-primary)]',
                      )}
                    >
                      <CompanionArtwork
                        name={agent.displayName || agent.profileName}
                        seed={agent.profileName}
                        src={agent.avatarDataUrl}
                        size="xs"
                      />
                      <span className="max-w-[120px] truncate">
                        {agent.displayName || agent.profileName}
                      </span>
                      {agent.active ? (
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-green-500)]" />
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {activeCompanion?.model ? (
                <span className="hidden shrink-0 rounded-lg border border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)]/75 px-2.5 py-1 font-mono text-[10px] font-medium text-[var(--muse-text-secondary)] md:inline-flex">
                  {activeCompanion.model}
                </span>
              ) : null}
            </div>

            {/* Quick Slash Command Chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto">
              <span className="mr-1 hidden font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muse-text-muted)] sm:inline">
                Quick Run
              </span>
              {QUICK_CHIPS.map((chip) => {
                const Icon = chip.icon;
                return (
                  <button
                    key={chip.command}
                    type="button"
                    disabled={!resolvedChatTarget || runningChip !== null}
                    onClick={() => void handleQuickChip(chip.command)}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/65 px-2.5 py-1 text-[11px] font-medium text-[var(--muse-text-secondary)] transition-all hover:border-[var(--brand-violet-500)]/50 hover:bg-[var(--glassreef-accent-soft)] hover:text-[var(--muse-text-primary)] disabled:opacity-45"
                  >
                    <Icon className="h-3 w-3 text-[var(--brand-violet-500)]" aria-hidden="true" />
                    <span>{chip.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {resolvedChatTarget ? (
              <DirectChatView
                profileName={resolvedChatTarget.profileName}
                sessionKey={resolvedChatTarget.sessionKey}
                onSelectChat={(profileName, sessionKey) =>
                  onSelectChatTarget(profileName, sessionKey)
                }
              />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-xs text-[var(--muse-text-secondary)]">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-[var(--brand-violet-500)] border-t-transparent" />
                <span>Connecting to Reef agent thread…</span>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* War Room */}
      {activeSection === 'rooms' ? (
        rooms.length > 0 ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {rooms.length > 1 ? (
              <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--glassreef-glass-border)] bg-[var(--muse-surface)]/45 px-4 py-2">
                {rooms.map((room) => {
                  const activeRoomId = selectedRoomId ?? warRoom?.room_id ?? rooms[0]?.room_id;
                  const isSelected = room.room_id === activeRoomId;
                  return (
                    <button
                      key={room.room_id}
                      type="button"
                      onClick={() => setSelectedRoomId(room.room_id)}
                      className={cn(
                        'shrink-0 cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition-all',
                        isSelected
                          ? 'border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] text-[var(--glassreef-accent-text)]'
                          : 'border-[var(--glassreef-glass-border)] bg-[var(--muse-card)]/60 text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
                      )}
                    >
                      {room.name}
                    </button>
                  );
                })}
              </div>
            ) : null}
            <RoomConversationView
              roomId={selectedRoomId ?? warRoom?.room_id ?? rooms[0]!.room_id}
            />
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center p-8 text-center text-xs text-[var(--muse-text-secondary)]">
            No War Room configured yet. Apply a blueprint in Blueprint Studio to provision group rooms.
          </div>
        )
      ) : null}

      {/* Daily Retro */}
      {activeSection === 'retro' ? (
        retroRoom ? (
          <RoomConversationView roomId={retroRoom.room_id} />
        ) : (
          <div className="flex flex-1 items-center justify-center p-8 text-center text-xs text-[var(--muse-text-secondary)]">
            No Daily Retro room configured yet. Apply a blueprint in Blueprint Studio to provision rooms.
          </div>
        )
      ) : null}
    </div>
  );
}
