import { useStore } from '@nanostores/react';
import { Bot, MessageSquare, RefreshCw, Users, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import {
  Button,
  CompanionArtwork,
  StatusIndicator,
} from '@glassreef/ui/components/ui';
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
} from '@glassreef/core/store';

export type OperationsDrawerTab = 'glassreef' | 'war-room' | 'retro' | 'roster';

export interface OperationsDrawerProps {
  blueprint: GlassReefBlueprint;
  open: boolean;
  activeTab: OperationsDrawerTab;
  selectedChatTarget: { profileName: string; sessionKey: string } | null;
  onTabChange: (tab: OperationsDrawerTab) => void;
  onSelectChatTarget: (profileName: string, sessionKey: string) => void;
  onClose: () => void;
}

function resolveOrchestratorTabLabel(blueprint: GlassReefBlueprint): string {
  const orch =
    blueprint.hermesBackend.profiles.find((p) => p.role === 'orchestrator') ??
    blueprint.hermesBackend.profiles[0];
  const display = orch?.displayName?.trim() ?? '';
  if (display.toLowerCase() === 'glassreef') return 'GlassReef';
  if (display.toLowerCase().includes('director')) return 'Director';
  if (display) return display.split(/\s+/)[0] ?? 'Chat';
  return 'Chat';
}

const DRAWER_TABS: ReadonlyArray<{
  readonly id: OperationsDrawerTab;
  readonly label: string;
  readonly icon: typeof Bot;
}> = [
  { id: 'glassreef', label: 'Chat', icon: Bot },
  { id: 'war-room', label: 'Rooms', icon: Users },
  { id: 'retro', label: 'Retro', icon: RefreshCw },
  { id: 'roster', label: 'Roster', icon: MessageSquare },
];

export function OperationsDrawer({
  blueprint,
  open,
  activeTab,
  selectedChatTarget,
  onTabChange,
  onSelectChatTarget,
  onClose,
}: OperationsDrawerProps) {
  const companions = useStore($companions);
  const conversations = useStore($conversations);
  const rooms = useStore($rooms);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const orchestratorTabLabel = useMemo(
    () => resolveOrchestratorTabLabel(blueprint),
    [blueprint],
  );

  const defaultProfile = useMemo(
    () => resolveBlueprintOrchestratorProfile(blueprint, companions),
    [blueprint, companions],
  );

  const resolvedChatTarget = useMemo(() => {
    if (selectedChatTarget) return selectedChatTarget;
    const existing = conversations.find(
      (c) => !c.isRoom && c.profileName === defaultProfile,
    );
    if (existing) {
      return { profileName: existing.profileName, sessionKey: existing.sessionKey };
    }
    return null;
  }, [conversations, defaultProfile, selectedChatTarget]);

  const warRoom = useMemo(
    () => resolveBlueprintRoom(blueprint, 'war-room', rooms) ?? rooms[0] ?? null,
    [blueprint, rooms],
  );

  const retroRoom = useMemo(() => {
    const matched = resolveBlueprintRoom(blueprint, 'daily-retro', rooms);
    if (matched) return matched;
    return rooms.find((r) => r.room_id !== warRoom?.room_id) ?? null;
  }, [blueprint, rooms, warRoom?.room_id]);

  // Auto-open GlassReef main chat if GlassReef tab is active and no sessionKey is resolved yet
  useEffect(() => {
    if (!open || activeTab !== 'glassreef' || resolvedChatTarget) return;
    void openCompanionMainChat(defaultProfile).then((sessionKey) => {
      if (sessionKey) {
        onSelectChatTarget(defaultProfile, sessionKey);
      }
    });
  }, [activeTab, defaultProfile, onSelectChatTarget, open, resolvedChatTarget]);

  if (!open) {
    return null;
  }

  const handleOpenLaneChat = async (profileName: string) => {
    const sessionKey = await openCompanionMainChat(profileName);
    if (sessionKey) {
      onSelectChatTarget(profileName, sessionKey);
      onTabChange('glassreef');
    }
  };

  return (
    <aside
      aria-label="Operations Drawer"
      className="reef-glass-pane fixed inset-y-2 right-2 z-40 flex w-[calc(100vw-1rem)] max-w-[400px] flex-col rounded-2xl shadow-[var(--glassreef-shadow-float)] xl:static xl:z-auto xl:w-[388px] xl:shrink-0"
    >
      {/* Drawer Tab Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--glassreef-glass-border)] px-3 py-2">
        <div
          role="tablist"
          aria-label="Operations channels"
          className="inline-flex items-center gap-0.5 rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)]/65 p-0.5"
        >
          {DRAWER_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                className={cn(
                  'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[9px] px-2.5 text-xs font-semibold transition-all',
                  active
                    ? 'bg-gradient-to-r from-[var(--brand-violet-600)] to-[var(--reef-cyan,#0284c7)] text-[var(--glassreef-accent-fg,#031318)] shadow-xs'
                    : 'text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
                )}
              >
                <Icon className="h-3 w-3" aria-hidden="true" />
                <span>{tab.id === 'glassreef' ? orchestratorTabLabel : tab.label}</span>
              </button>
            );
          })}
        </div>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Close operations drawer"
          onClick={onClose}
          className="h-8 w-8 min-h-8 min-w-8"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      {/* Drawer Content */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === 'glassreef' ? (
          resolvedChatTarget ? (
            <DirectChatView
              profileName={resolvedChatTarget.profileName}
              sessionKey={resolvedChatTarget.sessionKey}
              onSelectChat={(profileName, sessionKey) =>
                onSelectChatTarget(profileName, sessionKey)
              }
            />
          ) : (
            <div className="flex flex-1 items-center justify-center p-6 text-xs text-[var(--muse-text-secondary)]">
              Connecting to orchestrator thread…
            </div>
          )
        ) : null}

        {activeTab === 'war-room' ? (
          rooms.length > 0 ? (
            <div className="flex min-h-0 flex-1 flex-col">
              {rooms.length > 1 ? (
                <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--muse-border)] px-3 py-2">
                  {rooms.map((room) => {
                    const activeRoomId = selectedRoomId ?? warRoom?.room_id ?? rooms[0]?.room_id;
                    const isSelected = room.room_id === activeRoomId;
                    return (
                      <button
                        key={room.room_id}
                        type="button"
                        onClick={() => setSelectedRoomId(room.room_id)}
                        className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          isSelected
                            ? 'bg-[var(--muse-accent)] text-[var(--muse-on-accent)]'
                            : 'bg-[var(--muse-surface)] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text)]'
                        }`}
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
            <EmptyRoomNotice label="No group rooms configured on this server. Apply a blueprint in Blueprint Studio to provision rooms." />
          )
        ) : null}

        {activeTab === 'retro' ? (
          retroRoom ? (
            <RoomConversationView roomId={retroRoom.room_id} />
          ) : (
            <EmptyRoomNotice label="No Daily Retro room configured on this server. Apply a blueprint in Blueprint Studio to provision rooms." />
          )
        ) : null}

        {activeTab === 'roster' ? (
          <div className="flex-1 overflow-y-auto p-3">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                Factory Lane Roster ({companions.length})
              </h2>
            </div>
            <div className="flex flex-col gap-2">
              {companions.map((agent) => (
                <div
                  key={agent.profileName}
                  className="flex items-center gap-3 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-2.5"
                >
                  <CompanionArtwork
                    name={agent.displayName}
                    seed={agent.profileName}
                    src={agent.avatarDataUrl}
                    size="md"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-[var(--muse-text-primary)]">
                        {agent.displayName}
                      </span>
                      <StatusIndicator kind={agent.active ? 'active' : 'neutral'} />
                    </div>
                    <p className="truncate text-xs text-[var(--muse-text-secondary)]">
                      {agent.description || agent.profileName}
                    </p>
                    {agent.model ? (
                      <p className="mt-0.5 truncate font-mono text-[10px] text-[var(--muse-text-muted)]">
                        {agent.model}
                      </p>
                    ) : null}
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleOpenLaneChat(agent.profileName)}
                  >
                    Chat
                  </Button>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );
}

function EmptyRoomNotice({ label }: { label: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-xs text-[var(--muse-text-secondary)]">
      <p>{label}</p>
    </div>
  );
}
