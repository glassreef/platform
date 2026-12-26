import { useStore } from '@nanostores/react';
import {
  Archive,
  Brain,
  Clock,
  FileCode2,
  Loader2,
  Lock,
  Pencil,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  showToast,
} from '@glassreef/ui/components/ui';
import type { CompanionSkillRow } from '@glassreef/core/lib/db/schema';
import type { LearningMemoryCardDto } from '@glassreef/core/lib/protocol/dtos';
import {
  $companionSkills,
  $curatorStatus,
  $learningGraph,
  deleteLearningNode,
  editLearningNode,
  loadCompanionMind,
  runCuratorNow,
  toggleCuratorPaused,
  toggleSkill,
} from '@glassreef/core/store';

export interface CompanionMindModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profileName: string;
  displayName?: string;
}

interface MemoryItemView {
  readonly id: string;
  readonly source: 'user' | 'memory';
  readonly title: string;
  readonly body: string;
  readonly linkedSkills: readonly string[];
  readonly timestamp?: number;
}

function isUserMemorySource(source?: string): boolean {
  const normalized = (source ?? '').toLowerCase();
  return normalized === 'user' || normalized === 'user.md' || normalized === 'about_you';
}

function formatLastRun(value?: number | string | null): string {
  if (!value) return 'Never run';
  const ms = typeof value === 'number' ? (value < 1_000_000_000_000 ? value * 1000 : value) : Date.parse(value);
  if (!Number.isFinite(ms)) return String(value);
  return new Date(ms).toLocaleString();
}

export function CompanionMindModal({
  open,
  onOpenChange,
  profileName,
  displayName,
}: CompanionMindModalProps) {
  const graph = useStore($learningGraph);
  const skills = useStore($companionSkills);
  const curator = useStore($curatorStatus);

  const [activeTab, setActiveTab] = useState<'memories' | 'skills' | 'curator'>('memories');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [showRawFallback, setShowRawFallback] = useState(false);
  const [tidying, setTidying] = useState(false);

  // Memory edit / delete dialog state
  const [editingMemory, setEditingMemory] = useState<MemoryItemView | null>(null);
  const [editMemoryText, setEditMemoryText] = useState('');
  const [deletingMemory, setDeletingMemory] = useState<MemoryItemView | null>(null);
  const [savingMemory, setSavingMemory] = useState(false);

  // Learned skill edit / archive state
  const [editingSkill, setEditingSkill] = useState<CompanionSkillRow | null>(null);
  const [editSkillText, setEditSkillText] = useState('');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.resolve()
      .then(() => {
        if (cancelled) return;
        setLoading(true);
        return loadCompanionMind(profileName);
      })
      .catch(() => {
        // Store preserves last known state
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, profileName]);

  const memoryItems = useMemo<MemoryItemView[]>(() => {
    if (!graph) return [];
    const nodeLabelById = new Map(graph.nodes.map((n) => [n.id, n.label]));
    const edgesBySource = new Map<string, string[]>();
    for (const edge of graph.edges) {
      const targetLabel = nodeLabelById.get(edge.target) ?? edge.target;
      const list = edgesBySource.get(edge.source) ?? [];
      list.push(targetLabel);
      edgesBySource.set(edge.source, list);
    }

    const fromCards: MemoryItemView[] = graph.memory.map((card: LearningMemoryCardDto) => ({
      id: card.fingerprint,
      source: isUserMemorySource(card.source) ? 'user' : 'memory',
      title: card.title,
      body: card.body,
      linkedSkills: edgesBySource.get(card.fingerprint) ?? [],
      timestamp: card.timestamp,
    }));

    if (fromCards.length > 0) return fromCards;

    return graph.nodes
      .filter((n) => n.kind === 'memory')
      .map((n) => ({
        id: n.id,
        source: isUserMemorySource(n.memorySource) ? 'user' : 'memory',
        title: n.label,
        body: n.label,
        linkedSkills: edgesBySource.get(n.id) ?? [],
        timestamp: n.timestamp,
      }));
  }, [graph]);

  const normalizedQuery = query.trim().toLowerCase();

  const filteredMemories = useMemo(() => {
    if (!normalizedQuery) return memoryItems;
    return memoryItems.filter(
      (m) =>
        m.title.toLowerCase().includes(normalizedQuery) ||
        m.body.toLowerCase().includes(normalizedQuery) ||
        m.linkedSkills.some((s) => s.toLowerCase().includes(normalizedQuery)),
    );
  }, [memoryItems, normalizedQuery]);

  const aboutYouMemories = useMemo(
    () => filteredMemories.filter((m) => m.source === 'user'),
    [filteredMemories],
  );
  const companionNotesMemories = useMemo(
    () => filteredMemories.filter((m) => m.source === 'memory'),
    [filteredMemories],
  );

  const groupedSkills = useMemo(() => {
    const filtered = normalizedQuery
      ? skills.filter(
          (s) =>
            s.skillName.toLowerCase().includes(normalizedQuery) ||
            (s.description ?? '').toLowerCase().includes(normalizedQuery) ||
            (s.category ?? '').toLowerCase().includes(normalizedQuery),
        )
      : skills;

    const groups = new Map<string, CompanionSkillRow[]>();
    for (const skill of filtered) {
      const cat = skill.category?.trim() || 'General';
      const bucket = groups.get(cat);
      if (bucket) {
        bucket.push(skill);
      } else {
        groups.set(cat, [skill]);
      }
    }
    return Array.from(groups.entries()).toSorted(([a], [b]) => a.localeCompare(b));
  }, [skills, normalizedQuery]);

  const rawUserMd = useMemo(
    () =>
      memoryItems
        .filter((m) => m.source === 'user')
        .map((m) => `- **${m.title}:** ${m.body}`)
        .join('\n') || '# USER.md\n(No user notes recorded yet)',
    [memoryItems],
  );

  const rawMemoryMd = useMemo(
    () =>
      memoryItems
        .filter((m) => m.source === 'memory')
        .map((m) => `- **${m.title}:** ${m.body}`)
        .join('\n') || '# MEMORY.md\n(No companion notes recorded yet)',
    [memoryItems],
  );

  const handleSaveMemoryEdit = async () => {
    if (!editingMemory || !editMemoryText.trim()) return;
    setSavingMemory(true);
    try {
      await editLearningNode(profileName, editingMemory.id, editMemoryText.trim());
      showToast({ title: 'Memory updated', variant: 'success' });
      setEditingMemory(null);
    } catch (err: unknown) {
      showToast({
        title: 'Could not update memory',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setSavingMemory(false);
    }
  };

  const handleConfirmDeleteMemory = async () => {
    if (!deletingMemory) return;
    setSavingMemory(true);
    try {
      await deleteLearningNode(profileName, deletingMemory.id);
      showToast({ title: 'Memory removed', variant: 'default' });
      setDeletingMemory(null);
    } catch (err: unknown) {
      showToast({
        title: 'Could not delete memory',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setSavingMemory(false);
    }
  };

  const handleToggleSkill = async (skill: CompanionSkillRow, nextEnabled: boolean) => {
    try {
      await toggleSkill(profileName, skill.skillName, nextEnabled);
      showToast({
        title: nextEnabled ? `Enabled ${skill.skillName}` : `Disabled ${skill.skillName}`,
        variant: 'default',
      });
    } catch (err: unknown) {
      showToast({
        title: 'Failed to update skill',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const handleSaveSkillEdit = async () => {
    if (!editingSkill || !editSkillText.trim()) return;
    setSavingMemory(true);
    try {
      await editLearningNode(profileName, editingSkill.skillName, editSkillText.trim());
      showToast({ title: `Updated ${editingSkill.skillName}`, variant: 'success' });
      setEditingSkill(null);
    } catch (err: unknown) {
      showToast({
        title: 'Failed to update learned skill',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setSavingMemory(false);
    }
  };

  const handleArchiveLearnedSkill = async (skill: CompanionSkillRow) => {
    try {
      await deleteLearningNode(profileName, skill.skillName);
      showToast({ title: `Archived ${skill.skillName}`, variant: 'default' });
    } catch (err: unknown) {
      showToast({
        title: 'Failed to archive skill',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const handleTidyNow = async () => {
    setTidying(true);
    try {
      await runCuratorNow(profileName);
      showToast({
        title: 'Curator run complete',
        description: 'Memories and learned skills have been tidied.',
        variant: 'success',
      });
    } catch (err: unknown) {
      showToast({
        title: 'Curator run failed',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setTidying(false);
    }
  };

  const renderMemoryCard = (item: MemoryItemView, accentColor: 'amber' | 'violet') => (
    <div
      key={item.id}
      className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            aria-hidden="true"
            className={
              accentColor === 'amber'
                ? 'mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--accent-amber-500)]'
                : 'mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--brand-violet-500)]'
            }
          />
          <div className="min-w-0">
            <h4 className="text-sm font-semibold text-[var(--muse-text-primary)]">{item.title}</h4>
            <p className="mt-1 text-sm leading-relaxed text-[var(--muse-text-secondary)] whitespace-pre-wrap">
              {item.body}
            </p>
            {item.linkedSkills.length > 0 ? (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {item.linkedSkills.map((skillLabel) => (
                  <span
                    key={skillLabel}
                    className="inline-flex items-center rounded-full border border-[var(--muse-border)] bg-[var(--muse-pill-solid)] px-2.5 py-0.5 text-xs font-medium text-[var(--muse-text-secondary)]"
                  >
                    {skillLabel}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Edit memory ${item.title}`}
            onClick={() => {
              setEditingMemory(item);
              setEditMemoryText(item.body);
            }}
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete memory ${item.title}`}
            onClick={() => setDeletingMemory(item)}
            className="text-[var(--status-red-500)] hover:bg-[var(--status-red-500)]/15 hover:text-[var(--status-red-500)]"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent size="xl" className="flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2.5">
              <span
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white muse-memory-gradient"
                aria-hidden="true"
              >
                <Brain className="h-4 w-4" />
              </span>
              <span>{displayName ?? profileName}’s Mind</span>
            </DialogTitle>
            <DialogDescription>
              Inspect and curate memories, skills, and automatic memory maintenance.
            </DialogDescription>
          </DialogHeader>

          <Tabs
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as 'memories' | 'skills' | 'curator')}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <TabsList>
                <TabsTrigger value="memories">
                  Memories ({memoryItems.length})
                </TabsTrigger>
                <TabsTrigger value="skills">Skills ({skills.length})</TabsTrigger>
                <TabsTrigger value="curator">Curator</TabsTrigger>
              </TabsList>

              {activeTab !== 'curator' ? (
                <div className="relative flex-1 sm:max-w-xs">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muse-text-muted)]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={`Search ${activeTab}…`}
                    aria-label={`Search ${activeTab}`}
                    className="min-h-11 w-full rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] pl-10 pr-4 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)]"
                  />
                </div>
              ) : null}
            </div>

            {loading ? (
              <div className="flex min-h-[240px] items-center justify-center gap-2 text-sm text-[var(--muse-text-secondary)]">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Loading companion mind…</span>
              </div>
            ) : (
              <>
                <TabsContent value="memories" className="space-y-5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-[var(--muse-text-secondary)]">
                      Structured learning nodes synced from USER.md and MEMORY.md
                    </p>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowRawFallback((prev) => !prev)}
                    >
                      <FileCode2 className="h-4 w-4" aria-hidden="true" />
                      <span>{showRawFallback ? 'Card View' : 'Raw MEMORY.md / USER.md'}</span>
                    </Button>
                  </div>

                  {showRawFallback ? (
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-4">
                        <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent-amber-500)]">
                          <span className="h-2 w-2 rounded-full bg-[var(--accent-amber-500)]" />
                          USER.md
                        </div>
                        <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-[var(--muse-text-primary)]">
                          {rawUserMd}
                        </pre>
                      </div>
                      <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-4">
                        <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--brand-violet-500)]">
                          <span className="h-2 w-2 rounded-full bg-[var(--brand-violet-500)]" />
                          MEMORY.md
                        </div>
                        <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-[var(--muse-text-primary)]">
                          {rawMemoryMd}
                        </pre>
                      </div>
                    </div>
                  ) : filteredMemories.length === 0 ? (
                    <div className="rounded-[var(--muse-radius-lg)] border border-dashed border-[var(--muse-border)] p-8 text-center text-sm text-[var(--muse-text-secondary)]">
                      No matching memories found.
                    </div>
                  ) : (
                    <div className="space-y-5">
                      <section aria-label="About You">
                        <h3 className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-secondary)]">
                          <span className="h-2.5 w-2.5 rounded-full bg-[var(--accent-amber-500)]" />
                          <span>About You ({aboutYouMemories.length})</span>
                        </h3>
                        {aboutYouMemories.length > 0 ? (
                          <div className="space-y-2.5">
                            {aboutYouMemories.map((item) => renderMemoryCard(item, 'amber'))}
                          </div>
                        ) : (
                          <p className="text-xs text-[var(--muse-text-muted)]">
                            No user-preference notes in this filter.
                          </p>
                        )}
                      </section>

                      <section aria-label="Companion Notes">
                        <h3 className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-secondary)]">
                          <span className="h-2.5 w-2.5 rounded-full bg-[var(--brand-violet-500)]" />
                          <span>Companion Notes ({companionNotesMemories.length})</span>
                        </h3>
                        {companionNotesMemories.length > 0 ? (
                          <div className="space-y-2.5">
                            {companionNotesMemories.map((item) => renderMemoryCard(item, 'violet'))}
                          </div>
                        ) : (
                          <p className="text-xs text-[var(--muse-text-muted)]">
                            No companion notes in this filter.
                          </p>
                        )}
                      </section>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="skills" className="space-y-5">
                  {groupedSkills.length === 0 ? (
                    <div className="rounded-[var(--muse-radius-lg)] border border-dashed border-[var(--muse-border)] p-8 text-center text-sm text-[var(--muse-text-secondary)]">
                      No matching skills found.
                    </div>
                  ) : (
                    groupedSkills.map(([category, items]) => (
                      <section key={category}>
                        <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-secondary)]">
                          {category} ({items.length})
                        </h3>
                        <div className="space-y-2.5">
                          {items.map((skill) => {
                            const isLearned =
                              !skill.locked &&
                              (skill.provenance?.toLowerCase().includes('learned') ||
                                skill.provenance?.toLowerCase().includes('agent'));
                            return (
                              <div
                                key={skill.skillName}
                                className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold text-sm text-[var(--muse-text-primary)]">
                                      {skill.skillName}
                                    </span>
                                    {skill.locked ? (
                                      <Lock
                                        className="h-3.5 w-3.5 text-[var(--muse-text-muted)]"
                                        aria-label="Locked skill"
                                      />
                                    ) : null}
                                  </div>
                                  {skill.description ? (
                                    <p className="mt-1 text-xs leading-relaxed text-[var(--muse-text-secondary)]">
                                      {skill.description}
                                    </p>
                                  ) : null}
                                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--muse-text-muted)] tabular-nums">
                                    <span>{skill.usage} uses</span>
                                    {skill.provenance ? (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>{skill.provenance}</span>
                                      </>
                                    ) : null}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5">
                                  {isLearned ? (
                                    <>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        aria-label={`Edit skill ${skill.skillName}`}
                                        onClick={() => {
                                          setEditingSkill(skill);
                                          setEditSkillText(skill.description ?? '');
                                        }}
                                      >
                                        <Pencil className="h-4 w-4" aria-hidden="true" />
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        aria-label={`Archive skill ${skill.skillName}`}
                                        onClick={() => void handleArchiveLearnedSkill(skill)}
                                      >
                                        <Archive className="h-4 w-4" aria-hidden="true" />
                                      </Button>
                                    </>
                                  ) : null}
                                  <Switch
                                    label={`Toggle skill ${skill.skillName}`}
                                    checked={skill.enabled}
                                    disabled={skill.locked}
                                    onCheckedChange={(checked) =>
                                      void handleToggleSkill(skill, checked)
                                    }
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    ))
                  )}
                </TabsContent>

                <TabsContent value="curator" className="space-y-4">
                  <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-5">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <h3 className="text-base font-semibold text-[var(--muse-text-primary)]">
                          Automatic Curator
                        </h3>
                        <p className="mt-1 text-sm text-[var(--muse-text-secondary)]">
                          Periodically consolidates duplicate memories, prunes stale notes, and
                          refines learned skills while idle.
                        </p>
                      </div>
                      <Switch
                        label="Automatic Curator"
                        checked={Boolean(curator && !curator.paused && curator.enabled)}
                        onCheckedChange={(checked) =>
                          void toggleCuratorPaused(profileName, !checked)
                        }
                      />
                    </div>

                    <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-[var(--muse-border)] pt-4 sm:grid-cols-3">
                      <div className="rounded-[var(--muse-radius-md)] bg-[var(--muse-surface)] p-3">
                        <dt className="text-xs text-[var(--muse-text-muted)]">Interval</dt>
                        <dd className="mt-1 text-sm font-semibold tabular-nums text-[var(--muse-text-primary)]">
                          Every {curator?.interval_hours ?? 24}h
                        </dd>
                      </div>
                      <div className="rounded-[var(--muse-radius-md)] bg-[var(--muse-surface)] p-3">
                        <dt className="text-xs text-[var(--muse-text-muted)]">Last Run</dt>
                        <dd className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-[var(--muse-text-primary)]">
                          <Clock className="h-3.5 w-3.5 text-[var(--muse-text-muted)]" />
                          <span className="truncate">{formatLastRun(curator?.last_run_at)}</span>
                        </dd>
                      </div>
                      <div className="rounded-[var(--muse-radius-md)] bg-[var(--muse-surface)] p-3">
                        <dt className="text-xs text-[var(--muse-text-muted)]">Stale Threshold</dt>
                        <dd className="mt-1 text-sm font-semibold tabular-nums text-[var(--muse-text-primary)]">
                          {curator?.stale_after_days ?? 30} days
                        </dd>
                      </div>
                    </dl>

                    <div className="mt-5">
                      <Button
                        variant="primary"
                        onClick={() => void handleTidyNow()}
                        disabled={tidying}
                        className="w-full sm:w-auto"
                      >
                        {tidying ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Sparkles className="h-4 w-4" aria-hidden="true" />
                        )}
                        <span>{tidying ? 'Tidying Memories…' : '✨ Tidy Up Memories Now'}</span>
                      </Button>
                    </div>
                  </div>
                </TabsContent>
              </>
            )}
          </Tabs>
        </DialogContent>
      </Dialog>

      {/* Edit Memory Dialog */}
      <Dialog
        open={Boolean(editingMemory)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setEditingMemory(null);
        }}
      >
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Edit Memory</DialogTitle>
            <DialogDescription>{editingMemory?.title}</DialogDescription>
          </DialogHeader>
          <textarea
            value={editMemoryText}
            onChange={(e) => setEditMemoryText(e.target.value)}
            rows={5}
            aria-label="Memory content"
            className="w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3 text-sm text-[var(--muse-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)]"
          />
          <DialogFooter>
            <Button variant="secondary" onClick={() => setEditingMemory(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={savingMemory || !editMemoryText.trim()}
              onClick={() => void handleSaveMemoryEdit()}
            >
              {savingMemory ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Memory Confirmation */}
      <Dialog
        open={Boolean(deletingMemory)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setDeletingMemory(null);
        }}
      >
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Delete Memory?</DialogTitle>
            <DialogDescription>
              Remove “{deletingMemory?.title}” from {displayName ?? profileName}’s memory. This
              cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setDeletingMemory(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={savingMemory}
              onClick={() => void handleConfirmDeleteMemory()}
            >
              {savingMemory ? 'Deleting…' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Learned Skill Dialog */}
      <Dialog
        open={Boolean(editingSkill)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setEditingSkill(null);
        }}
      >
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Edit Learned Skill</DialogTitle>
            <DialogDescription>{editingSkill?.skillName}</DialogDescription>
          </DialogHeader>
          <textarea
            value={editSkillText}
            onChange={(e) => setEditSkillText(e.target.value)}
            rows={4}
            aria-label="Skill description"
            className="w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3 text-sm text-[var(--muse-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)]"
          />
          <DialogFooter>
            <Button variant="secondary" onClick={() => setEditingSkill(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={savingMemory || !editSkillText.trim()}
              onClick={() => void handleSaveSkillEdit()}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
