import { Loader2, Sparkles } from 'lucide-react';
import { useState } from 'react';

import {
  CompanionArtwork,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@glassreef/ui/components/ui';
import type { DemoServerId } from '@glassreef/core/lib/db/tenant-guard';
import { listVisibleDemoPresets, type DemoServerPreset } from '@glassreef/core/lib/demo/demo-catalog';
import { launchDemoWorld } from '@glassreef/core/store';

export interface DemoServerPickerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLaunched?: (presetId: DemoServerId) => void;
}

export function DemoServerPickerModal({
  open,
  onOpenChange,
  onLaunched,
}: DemoServerPickerModalProps) {
  const [launchingId, setLaunchingId] = useState<DemoServerId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const LEGACY_NON_GLASSREEF_DEMO_IDS = new Set<string>(['demo', 'demo-strategy', 'demo-muses', 'demo-circle']);
  const visiblePresets = listVisibleDemoPresets().filter((p) => !LEGACY_NON_GLASSREEF_DEMO_IDS.has(p.id));

  const handleLaunch = async (preset: DemoServerPreset) => {
    setLaunchingId(preset.id);
    setError(null);
    try {
      await launchDemoWorld(preset.id);
      onOpenChange(false);
      onLaunched?.(preset.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start Demo Mode.');
    } finally {
      setLaunchingId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[var(--brand-violet-500)]" aria-hidden="true" />
            Explore Interactive Demo Worlds
          </DialogTitle>
          <DialogDescription>
            Choose a self-contained offline workspace. Every world includes live streaming chats,
            multi-agent rooms, approvals, Kanban boards, schedules, and memories.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div
            role="alert"
            className="mb-3 rounded-[var(--muse-radius-md)] border border-[var(--status-red-500)]/40 bg-[var(--status-red-500)]/10 px-3 py-2 text-xs text-[var(--status-red-500)]"
          >
            {error}
          </div>
        )}

        <div className={visiblePresets.length === 1 ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 gap-3 sm:grid-cols-2'}>
          {visiblePresets.map((preset) => {
            const isLaunching = launchingId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={launchingId !== null}
                onClick={() => void handleLaunch(preset)}
                className="group flex min-h-[140px] flex-col justify-between gap-3 rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4 text-left transition-colors hover:border-[var(--brand-violet-500)] hover:bg-[var(--muse-pill-solid)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-violet-500)] disabled:opacity-60 cursor-pointer"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--muse-text-primary)]">
                      {preset.name}
                    </span>
                    {isLaunching ? (
                      <Loader2
                        className="h-4 w-4 animate-spin text-[var(--brand-violet-500)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <span className="rounded-full bg-[var(--brand-violet-600)]/20 px-2 py-0.5 text-[11px] font-medium text-[var(--brand-violet-200)]">
                        Launch
                      </span>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--muse-text-secondary)]">
                    {preset.subtitle}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="flex -space-x-2">
                    {preset.companions.map((comp) => (
                      <CompanionArtwork
                        key={comp.profileName}
                        name={comp.displayName}
                        seed={comp.personaSlug}
                        src={comp.avatarUrl}
                        size="sm"
                        className="ring-2 ring-[var(--muse-card)]"
                      />
                    ))}
                  </div>
                  <span className="text-[11px] text-[var(--muse-text-muted)]">
                    {preset.companions.map((c) => c.displayName).join(', ')}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
