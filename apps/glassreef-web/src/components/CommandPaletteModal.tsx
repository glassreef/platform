import {
  Bot,
  Clock,
  Command,
  FileCode2,
  Kanban,
  Layers,
  MessageSquare,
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
import { useMemo, useState } from 'react';

import { Dialog, DialogContent } from '@glassreef/ui/components/ui';
import type { CompanionRow } from '@glassreef/core/lib/db/schema';
import { cn } from '@glassreef/core/lib/utils/cn';

export type WorkspaceMode = 'cos' | 'factory';

export interface CommandPaletteItem {
  readonly id: string;
  readonly group: 'Workspace' | 'Navigation' | 'Cloud Commands' | 'Agents';
  readonly label: string;
  readonly hint?: string;
  readonly icon: typeof Command;
  readonly onSelect: () => void;
}

export interface CommandPaletteModalProps {
  open: boolean;
  workspaceMode: WorkspaceMode;
  companions: readonly CompanionRow[];
  onClose: () => void;
  onSetWorkspaceMode: (mode: WorkspaceMode) => void;
  onNavigate: (
    target:
      | 'chat'
      | 'board'
      | 'rooms'
      | 'retro'
      | 'routines'
      | 'artifacts'
      | 'search'
      | 'blueprints'
      | 'governance',
  ) => void;
  onRunSlashCommand: (command: string) => void;
  onOpenAgentChat: (profileName: string) => void;
  onOpenConnectors: () => void;
  onOpenSettings: () => void;
}

export function CommandPaletteModal({
  open,
  workspaceMode,
  companions,
  onClose,
  onSetWorkspaceMode,
  onNavigate,
  onRunSlashCommand,
  onOpenAgentChat,
  onOpenConnectors,
  onOpenSettings,
}: CommandPaletteModalProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const handleClose = () => {
    setQuery('');
    setSelectedIndex(0);
    onClose();
  };

  const items = useMemo<CommandPaletteItem[]>(() => {
    const base: CommandPaletteItem[] = [
      {
        id: 'mode-cos',
        group: 'Workspace',
        label: 'Switch to Chief of Staff Mode (Chat-First)',
        hint: workspaceMode === 'cos' ? 'Active' : '⌘⇧M',
        icon: MessageSquare,
        onSelect: () => onSetWorkspaceMode('cos'),
      },
      {
        id: 'mode-factory',
        group: 'Workspace',
        label: 'Switch to Software Factory Mode (Board-First)',
        hint: workspaceMode === 'factory' ? 'Active' : '⌘⇧M',
        icon: Kanban,
        onSelect: () => onSetWorkspaceMode('factory'),
      },
      {
        id: 'nav-chat',
        group: 'Navigation',
        label: 'Chief of Staff Chat',
        icon: Bot,
        onSelect: () => onNavigate('chat'),
      },
      {
        id: 'nav-board',
        group: 'Navigation',
        label: 'Kanban Board',
        icon: Kanban,
        onSelect: () => onNavigate('board'),
      },
      {
        id: 'nav-rooms',
        group: 'Navigation',
        label: 'Factory War Room',
        icon: Users,
        onSelect: () => onNavigate('rooms'),
      },
      {
        id: 'nav-retro',
        group: 'Navigation',
        label: 'Daily Factory Retro',
        icon: RefreshCw,
        onSelect: () => onNavigate('retro'),
      },
      {
        id: 'nav-routines',
        group: 'Navigation',
        label: 'Cron Schedules & Routines',
        icon: Clock,
        onSelect: () => onNavigate('routines'),
      },
      {
        id: 'nav-artifacts',
        group: 'Navigation',
        label: 'Artifacts & Proof Bundles',
        icon: FileCode2,
        onSelect: () => onNavigate('artifacts'),
      },
      {
        id: 'nav-blueprints',
        group: 'Navigation',
        label: 'Blueprint Studio — Starter Packs & AI Architect Interview',
        hint: 'glassreef-blueprint.yaml',
        icon: Wand2,
        onSelect: () => onNavigate('blueprints'),
      },
      {
        id: 'nav-governance',
        group: 'Navigation',
        label: 'Governance & Reef Ops — Skills, Audit Ledger, Memory, Sandbox & Federation',
        hint: 'Governance',
        icon: Shield,
        onSelect: () => onNavigate('governance'),
      },
      {
        id: 'nav-connectors',
        group: 'Navigation',
        label: 'Connected Apps & MCP Vault',
        icon: Plug,
        onSelect: onOpenConnectors,
      },
      {
        id: 'nav-settings',
        group: 'Navigation',
        label: 'Workspace Settings',
        icon: Settings,
        onSelect: onOpenSettings,
      },
      {
        id: 'cmd-skills',
        group: 'Cloud Commands',
        label: '/skills — Inspect Skills Registry (Active & Drafts)',
        hint: 'Neon Postgres',
        icon: Sparkles,
        onSelect: () => onRunSlashCommand('/skills'),
      },
      {
        id: 'cmd-factory',
        group: 'Cloud Commands',
        label: '/factory — Inspect Incidents & Learning Proposals',
        hint: 'factory.learning',
        icon: Layers,
        onSelect: () => onRunSlashCommand('/factory'),
      },
      {
        id: 'cmd-memory',
        group: 'Cloud Commands',
        label: '/memory — Recall 3-Tier Shared Memory',
        hint: 'pgvector',
        icon: Search,
        onSelect: () => onRunSlashCommand('/memory'),
      },
      {
        id: 'cmd-refine',
        group: 'Cloud Commands',
        label: '/refine — Run LangGraph Self-Review Curator Now',
        hint: 'Self-Learning',
        icon: RefreshCw,
        onSelect: () => onRunSlashCommand('/refine'),
      },
      {
        id: 'cmd-sandbox',
        group: 'Cloud Commands',
        label: '/run-sandbox — Run Ephemeral Cloud Run Pytest Sandbox',
        hint: 'Cloud Run Job',
        icon: Terminal,
        onSelect: () => onRunSlashCommand('/run-sandbox python3 --version && pytest --version'),
      },
    ];

    for (const c of companions) {
      base.push({
        id: `agent-${c.profileName}`,
        group: 'Agents',
        label: `Chat with ${c.displayName || c.profileName}`,
        hint: c.profileName,
        icon: Bot,
        onSelect: () => onOpenAgentChat(c.profileName),
      });
    }
    return base;
  }, [
    companions,
    onNavigate,
    onOpenAgentChat,
    onOpenConnectors,
    onOpenSettings,
    onRunSlashCommand,
    onSetWorkspaceMode,
    workspaceMode,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q) ||
        (i.hint?.toLowerCase().includes(q) ?? false),
    );
  }, [items, query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((idx) => (filtered.length === 0 ? 0 : (idx + 1) % filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((idx) =>
        filtered.length === 0 ? 0 : (idx - 1 + filtered.length) % filtered.length,
      );
    } else if (e.key === 'Enter' && filtered[selectedIndex]) {
      e.preventDefault();
      filtered[selectedIndex].onSelect();
      handleClose();
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
      <DialogContent className="max-w-lg gap-0 overflow-hidden p-0">
        <div className="flex items-center gap-2.5 border-b border-[var(--glassreef-glass-border)] py-3.5 pl-4 pr-11">
          <Search className="h-4 w-4 shrink-0 text-[var(--brand-violet-500)]" aria-hidden="true" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Jump to a Reef view, agent, or slash command…"
            className="w-full bg-transparent text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:outline-none"
          />
        </div>

        <div className="max-h-[360px] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-[var(--muse-text-muted)]">
              No matching commands or views.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === selectedIndex;
              const prevGroup = idx > 0 ? filtered[idx - 1]?.group : null;
              return (
                <div key={item.id}>
                  {item.group !== prevGroup ? (
                    <div className="px-2.5 pb-1 pt-2 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--muse-text-muted)]">
                      {item.group}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => {
                      item.onSelect();
                      handleClose();
                    }}
                    className={cn(
                      'flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition-all',
                      isSelected
                        ? 'border border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] text-[var(--muse-text-primary)]'
                        : 'border border-transparent text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)]/70',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--brand-violet-500)]" />
                    <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                    {item.hint ? (
                      <span className="shrink-0 rounded-md bg-[var(--muse-pill)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-muted)]">
                        {item.hint}
                      </span>
                    ) : null}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
