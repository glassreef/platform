import { useStore } from '@nanostores/react';
import {
  BadgeCheck,
  BrainCircuit,
  Check,
  Search,
  Server,
  Star,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Slider,
  showToast,
} from '@glassreef/ui/components/ui';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $companions,
  $modelOptions,
  $preferences,
  setCompanionModel,
  setReasoningEffort,
  toggleFavoriteModel,
} from '@glassreef/core/store';

export interface ModelPickerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profileName: string;
  /** When true, prompts confirmation before switching mid-conversation to protect prompt cache. */
  hasActiveConversation?: boolean;
}

const EFFORT_STOPS = ['auto', 'low', 'medium', 'high', 'ultra'] as const;
type EffortStop = (typeof EFFORT_STOPS)[number];

const EFFORT_LABELS: Record<EffortStop, string> = {
  auto: 'Auto',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  ultra: 'Ultra',
};

interface FlattenedModel {
  readonly id: string;
  readonly providerSlug: string;
  readonly providerName: string;
  readonly authenticated: boolean;
  readonly featured: boolean;
}

export function ModelPickerModal({
  open,
  onOpenChange,
  profileName,
  hasActiveConversation = false,
}: ModelPickerModalProps) {
  const companions = useStore($companions);
  const modelOptions = useStore($modelOptions);
  const prefs = useStore($preferences);

  const companion = companions.find((c) => c.profileName === profileName);
  const currentModel = companion?.model ?? modelOptions.model ?? '';
  const currentEffortRaw = (companion?.reasoningEffort ?? 'auto').toLowerCase();

  const [effortOff, setEffortOff] = useState(currentEffortRaw === 'none' || currentEffortRaw === 'off');
  const [effortIndex, setEffortIndex] = useState<number>(() => {
    const idx = EFFORT_STOPS.indexOf(currentEffortRaw as EffortStop);
    return idx >= 0 ? idx : 0;
  });
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [pendingSwitch, setPendingSwitch] = useState<FlattenedModel | null>(null);
  const [saving, setSaving] = useState(false);

  const allModels = useMemo<FlattenedModel[]>(() => {
    const list: FlattenedModel[] = [];
    for (const provider of modelOptions.providers) {
      const featuredSet = new Set(provider.featured_models);
      for (const modelId of provider.models) {
        list.push({
          id: modelId,
          providerSlug: provider.slug,
          providerName: provider.name,
          authenticated: provider.authenticated === true,
          featured: featuredSet.has(modelId),
        });
      }
    }
    return list;
  }, [modelOptions.providers]);

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allModels.filter((item) => {
      if (providerFilter === 'favorites' && !prefs.favoriteModels.includes(item.id)) {
        return false;
      }
      if (
        providerFilter !== 'all' &&
        providerFilter !== 'favorites' &&
        item.providerSlug !== providerFilter
      ) {
        return false;
      }
      if (q && !item.id.toLowerCase().includes(q) && !item.providerName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [allModels, providerFilter, search, prefs.favoriteModels]);

  const applyEffort = async (nextOff: boolean, nextIndex: number) => {
    setEffortOff(nextOff);
    setEffortIndex(nextIndex);
    const value = nextOff ? null : EFFORT_STOPS[nextIndex] ?? 'auto';
    try {
      await setReasoningEffort(profileName, value);
      showToast({
        title: `Thinking effort: ${nextOff ? 'Off' : EFFORT_LABELS[EFFORT_STOPS[nextIndex] ?? 'auto']}`,
        variant: 'default',
      });
    } catch (err: unknown) {
      showToast({
        title: 'Failed to update thinking effort',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const commitModelSwitch = async (item: FlattenedModel) => {
    setSaving(true);
    try {
      await setCompanionModel(profileName, item.id, item.providerSlug);
      showToast({
        title: 'Model updated',
        description: `${companion?.displayName ?? profileName} now uses ${item.id}.`,
        variant: 'success',
      });
      setPendingSwitch(null);
      onOpenChange(false);
    } catch (err: unknown) {
      showToast({
        title: 'Could not switch model',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSelectModel = (item: FlattenedModel) => {
    if (item.id === currentModel) {
      onOpenChange(false);
      return;
    }
    if (hasActiveConversation) {
      setPendingSwitch(item);
      return;
    }
    void commitModelSwitch(item);
  };

  const handleServerDefault = async () => {
    const defaultModel = modelOptions.providers[0]?.featured_models[0] ?? allModels[0]?.id;
    const defaultProvider = modelOptions.providers[0]?.slug ?? 'anthropic';
    if (!defaultModel) return;
    await commitModelSwitch({
      id: defaultModel,
      providerSlug: defaultProvider,
      providerName: modelOptions.providers[0]?.name ?? defaultProvider,
      authenticated: true,
      featured: true,
    });
  };

  const activeStop = EFFORT_STOPS[effortIndex] ?? 'auto';

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent size="lg" className="space-y-5">
          <DialogHeader>
            <DialogTitle>Model & Reasoning</DialogTitle>
            <DialogDescription>
              Configure model selection and thinking effort for {companion?.displayName ?? profileName}.
            </DialogDescription>
          </DialogHeader>

          {/* 5-Stop Thinking Effort Slider + Off option */}
          <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BrainCircuit
                  className="h-4 w-4 text-[var(--brand-violet-500)]"
                  aria-hidden="true"
                />
                <span className="text-sm font-semibold text-[var(--muse-text-primary)]">
                  Thinking Effort
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-[var(--brand-violet-500)]">
                  {effortOff ? 'Off' : EFFORT_LABELS[activeStop]}
                </span>
                <button
                  type="button"
                  onClick={() => void applyEffort(!effortOff, effortIndex)}
                  className={cn(
                    'min-h-11 rounded-full border px-3 text-xs font-medium transition-colors cursor-pointer',
                    effortOff
                      ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)] text-white'
                      : 'border-[var(--muse-border)] bg-[var(--muse-surface)] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
                  )}
                >
                  Off
                </button>
              </div>
            </div>

            <Slider
              aria-label="Thinking effort"
              min={0}
              max={EFFORT_STOPS.length - 1}
              step={1}
              disabled={effortOff}
              value={[effortIndex]}
              onValueChange={(vals) => {
                const nextIdx = vals[0] ?? 0;
                setEffortIndex(nextIdx);
              }}
              onValueCommit={(vals) => {
                const nextIdx = vals[0] ?? 0;
                void applyEffort(false, nextIdx);
              }}
            />

            <div className="grid grid-cols-5 text-center text-[11px] font-medium text-[var(--muse-text-muted)]">
              {EFFORT_STOPS.map((stop, idx) => (
                <button
                  key={stop}
                  type="button"
                  onClick={() => void applyEffort(false, idx)}
                  className={cn(
                    'min-h-11 cursor-pointer rounded-md transition-colors',
                    !effortOff && idx === effortIndex
                      ? 'font-semibold text-[var(--brand-violet-500)]'
                      : 'hover:text-[var(--muse-text-primary)]',
                  )}
                >
                  {EFFORT_LABELS[stop]}
                </button>
              ))}
            </div>
          </div>

          {/* Quick Tiles: Thinking & Server Default */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => void applyEffort(false, 3)}
              className={cn(
                'flex min-h-12 items-center gap-3 rounded-[var(--muse-radius-lg)] border p-3.5 text-left transition-colors cursor-pointer',
                !effortOff && effortIndex >= 3
                  ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)]/15'
                  : 'border-[var(--muse-border)] bg-[var(--muse-card)] hover:bg-[var(--muse-pill-solid)]',
              )}
            >
              <BrainCircuit className="h-5 w-5 text-[var(--brand-violet-500)]" aria-hidden="true" />
              <div>
                <div className="text-sm font-semibold text-[var(--muse-text-primary)]">Thinking</div>
                <div className="text-xs text-[var(--muse-text-secondary)]">High reasoning depth</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => void handleServerDefault()}
              className="flex min-h-12 items-center gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3.5 text-left transition-colors hover:bg-[var(--muse-pill-solid)] cursor-pointer"
            >
              <Server className="h-5 w-5 text-[var(--muse-text-secondary)]" aria-hidden="true" />
              <div>
                <div className="text-sm font-semibold text-[var(--muse-text-primary)]">
                  Server Default
                </div>
                <div className="text-xs text-[var(--muse-text-secondary)]">
                  Use host-recommended model
                </div>
              </div>
            </button>
          </div>

          {/* Provider Filter Strip */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setProviderFilter('all')}
              className={cn(
                'min-h-11 shrink-0 rounded-full border px-3.5 text-xs font-medium transition-colors cursor-pointer',
                providerFilter === 'all'
                  ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)] text-white'
                  : 'border-[var(--muse-border)] bg-[var(--muse-card)] text-[var(--muse-text-secondary)]',
              )}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setProviderFilter('favorites')}
              className={cn(
                'inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full border px-3.5 text-xs font-medium transition-colors cursor-pointer',
                providerFilter === 'favorites'
                  ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)] text-white'
                  : 'border-[var(--muse-border)] bg-[var(--muse-card)] text-[var(--muse-text-secondary)]',
              )}
            >
              <span>★ Favorites</span>
            </button>
            {modelOptions.providers.map((provider) => (
              <button
                key={provider.slug}
                type="button"
                onClick={() => setProviderFilter(provider.slug)}
                className={cn(
                  'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors cursor-pointer',
                  providerFilter === provider.slug
                    ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)] text-white'
                    : 'border-[var(--muse-border)] bg-[var(--muse-card)] text-[var(--muse-text-secondary)]',
                )}
              >
                <span>{provider.name}</span>
                {provider.authenticated ? (
                  <BadgeCheck
                    className="h-3.5 w-3.5 text-[var(--status-green-500)]"
                    aria-label="Verified provider"
                  />
                ) : null}
              </button>
            ))}
          </div>

          {/* Search */}
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muse-text-muted)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search models…"
              aria-label="Search models"
              className="min-h-11 w-full rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] pl-10 pr-4 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)]"
            />
          </div>

          {/* Model List */}
          <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
            {filteredModels.map((item) => {
              const isSelected = item.id === currentModel;
              const isFav = prefs.favoriteModels.includes(item.id);
              return (
                <div
                  key={item.id}
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-[var(--muse-radius-md)] border px-3 py-2 transition-colors',
                    isSelected
                      ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)]/15'
                      : 'border-[var(--muse-border)] bg-[var(--muse-card)]',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectModel(item)}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-[var(--muse-text-primary)]">
                        {item.id}
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-[var(--muse-text-secondary)]">
                        <span>{item.providerName}</span>
                        {item.featured ? (
                          <span className="rounded-full bg-[var(--muse-pill-solid)] px-2 py-0.5 text-[10px] font-medium">
                            Featured
                          </span>
                        ) : null}
                      </div>
                    </div>
                    {isSelected ? (
                      <Check
                        className="h-4 w-4 shrink-0 text-[var(--brand-violet-500)]"
                        aria-label="Current model"
                      />
                    ) : null}
                  </button>

                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={isFav ? `Remove ${item.id} from favorites` : `Favorite ${item.id}`}
                    onClick={() => toggleFavoriteModel(item.id)}
                  >
                    <Star
                      className={cn(
                        'h-4 w-4',
                        isFav
                          ? 'fill-[var(--accent-amber-500)] text-[var(--accent-amber-500)]'
                          : 'text-[var(--muse-text-muted)]',
                      )}
                      aria-hidden="true"
                    />
                  </Button>
                </div>
              );
            })}
            {filteredModels.length === 0 ? (
              <p className="py-6 text-center text-sm text-[var(--muse-text-muted)]">
                No models match your filter.
              </p>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      {/* Mid-Conversation Prompt-Cache Switch Confirmation */}
      <Dialog
        open={Boolean(pendingSwitch)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setPendingSwitch(null);
        }}
      >
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Switch Model Mid-Conversation?</DialogTitle>
            <DialogDescription>
              Switching to <span className="font-mono">{pendingSwitch?.id}</span> invalidates the
              current prompt cache prefix and may increase token cost on the next turn.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setPendingSwitch(null)}>
              Keep Current
            </Button>
            <Button
              variant="primary"
              disabled={saving}
              onClick={() => {
                if (pendingSwitch) void commitModelSwitch(pendingSwitch);
              }}
            >
              {saving ? 'Switching…' : 'Switch Model'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
