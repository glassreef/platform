import {
  Bot,
  Check,
  Code2,
  Kanban,
  Layers,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import type {
  BlueprintInterviewMessage,
  StarterBlueprintPackDto,
  TenantBlueprintsResponse,
} from '@glassreef/core/lib/network/cloud-studio-client';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  applyTenantBlueprint,
  fetchTenantBlueprints,
  sendBlueprintArchitectTurn,
} from '@glassreef/core/store';

import type { WorkspaceMode } from './CommandPaletteModal';

export interface BlueprintStudioViewProps {
  onAppliedBlueprint?: (defaultMode: WorkspaceMode) => void;
}

type StudioTab = 'packs' | 'architect' | 'yaml';

const ARCHITECT_STARTERS = [
  'Design a Business & RevOps workspace with Deal Desk, Account Research, and human approval before sending proposals.',
  'Design a Legal Ops workspace for contract intake, redline review, and compliance sign-off.',
  'Design a Product & Design Studio for user research synthesis, PRD specs, and UX acceptance.',
];

export function BlueprintStudioView({ onAppliedBlueprint }: BlueprintStudioViewProps) {
  const [tab, setTab] = useState<StudioTab>('packs');
  const [data, setData] = useState<TenantBlueprintsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  // YAML editor state
  const [yamlDraft, setYamlDraft] = useState('');

  // AI Architect Interview state
  const [messages, setMessages] = useState<BlueprintInterviewMessage[]>([
    {
      role: 'assistant',
      content:
        "I'm your **GlassReef Blueprint Architect**. Tell me about the team or vertical use case you want to run here (agents, board workflow, approval guardrails, and recurring routines), and I'll synthesize a validated `glassreef-blueprint.yaml` you can apply in 1 click.",
    },
  ]);
  const [input, setInput] = useState('');
  const [interviewBusy, setInterviewBusy] = useState(false);
  const [draftedBlueprint, setDraftedBlueprint] = useState<Record<string, unknown> | null>(null);
  const [draftedYaml, setDraftedYaml] = useState<string | null>(null);

  const loadBlueprints = useCallback(async () => {
    try {
      const res = await fetchTenantBlueprints();
      setData(res);
      setYamlDraft(res.active_yaml);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load blueprints.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchTenantBlueprints()
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setYamlDraft(res.active_yaml);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load blueprints.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleApply = async (
    label: string,
    payload: { preset_id?: string; yaml?: string; blueprint?: Record<string, unknown> },
  ) => {
    setApplyingId(label);
    setStatusBanner(null);
    setError(null);
    try {
      const res = await applyTenantBlueprint(payload);
      setStatusBanner(
        `Applied "${String(res.active_blueprint.name ?? label)}" — provisioned ${res.summary.profiles} agents, ${res.summary.boards} boards, ${res.summary.skills} skills, and ${res.summary.cron_jobs} routines.`,
      );
      setYamlDraft(res.active_yaml);
      await loadBlueprints();
      const mode =
        res.active_blueprint.default_workspace_mode === 'factory' ? 'factory' : 'cos';
      onAppliedBlueprint?.(mode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply blueprint.');
    } finally {
      setApplyingId(null);
    }
  };

  const handleSendInterview = async (textOverride?: string) => {
    const content = (textOverride ?? input).trim();
    if (!content || interviewBusy) return;
    const nextMessages: BlueprintInterviewMessage[] = [
      ...messages,
      { role: 'user', content },
    ];
    setMessages(nextMessages);
    setInput('');
    setInterviewBusy(true);
    setError(null);
    try {
      const res = await sendBlueprintArchitectTurn(nextMessages);
      setMessages([...nextMessages, { role: 'assistant', content: res.reply }]);
      if (res.ready && res.blueprint && res.yaml) {
        setDraftedBlueprint(res.blueprint);
        setDraftedYaml(res.yaml);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Architect interview request failed.');
    } finally {
      setInterviewBusy(false);
    }
  };

  const activeId = String(data?.active_blueprint?.id ?? '');

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Studio Sub-Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--glassreef-glass-border)] bg-[var(--muse-surface)]/45 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] text-[var(--brand-violet-500)]">
            <Wand2 className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-bold tracking-tight text-[var(--muse-text-primary)]">
              Blueprint Studio
            </h2>
            <p className="text-[11px] text-[var(--muse-text-muted)]">
              Bootstrap a vertical starter pack or interview the AI Architect to generate a custom{' '}
              <code className="font-mono">glassreef-blueprint.yaml</code>.
            </p>
          </div>
        </div>

        <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-[var(--glassreef-glass-border)] bg-[var(--muse-pill)]/65 p-0.5">
          <StudioTabButton
            active={tab === 'packs'}
            icon={<Layers className="h-3.5 w-3.5" />}
            label="Starter Packs"
            onClick={() => setTab('packs')}
          />
          <StudioTabButton
            active={tab === 'architect'}
            icon={<Sparkles className="h-3.5 w-3.5" />}
            label="AI Architect Interview"
            onClick={() => setTab('architect')}
          />
          <StudioTabButton
            active={tab === 'yaml'}
            icon={<Code2 className="h-3.5 w-3.5" />}
            label="Active YAML"
            onClick={() => setTab('yaml')}
          />
        </div>
      </div>

      {statusBanner ? (
        <div className="flex items-center gap-2 border-b border-[var(--status-green-500)]/30 bg-[var(--status-green-500)]/10 px-4 py-2 text-xs text-[var(--status-green-500)]">
          <Check className="h-3.5 w-3.5 shrink-0" />
          <span>{statusBanner}</span>
        </div>
      ) : null}

      {error ? (
        <div className="border-b border-[var(--reef-coral-border)] bg-[var(--reef-coral-soft)] px-4 py-2 text-xs text-[var(--reef-coral)]">
          {error}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
        {loading ? (
          <div className="flex h-40 items-center justify-center gap-2 text-xs text-[var(--muse-text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading tenant blueprints…
          </div>
        ) : null}

        {!loading && tab === 'packs' && data ? (
          <div className="mx-auto grid max-w-5xl gap-4 md:grid-cols-3">
            {data.starter_packs.map((pack: StarterBlueprintPackDto) => {
              const isActive = pack.id === activeId;
              const isBusy = applyingId === pack.id;
              return (
                <div
                  key={pack.id}
                  className={cn(
                    'reef-glass-card flex flex-col border-t-2 p-5 hover:-translate-y-0.5',
                    isActive
                      ? 'border-t-[var(--brand-violet-500)] border-[var(--glassreef-glass-border-strong)] shadow-[0_0_28px_rgba(45,212,191,0.16)]'
                      : 'border-t-[var(--reef-cyan,#38bdf8)]/40',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-[var(--muse-text-primary)]">
                        {pack.name}
                      </h3>
                      <p className="mt-1 text-xs text-[var(--muse-text-secondary)]">
                        {pack.tagline}
                      </p>
                    </div>
                    {isActive ? (
                      <span className="shrink-0 rounded-full bg-[var(--brand-violet-600)]/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--brand-violet-300)]">
                        ACTIVE
                      </span>
                    ) : null}
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5 text-[10px]">
                    <span className="inline-flex items-center gap-1 rounded border border-[var(--muse-border)] bg-[var(--muse-card)] px-2 py-0.5 font-mono text-[var(--muse-text-secondary)]">
                      {pack.default_workspace_mode === 'factory' ? (
                        <Kanban className="h-3 w-3" />
                      ) : (
                        <MessageSquare className="h-3 w-3" />
                      )}
                      {pack.default_workspace_mode === 'factory' ? 'Factory UI' : 'Chief of Staff UI'}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded border border-[var(--muse-border)] bg-[var(--muse-card)] px-2 py-0.5 font-mono text-[var(--muse-text-secondary)]">
                      <ShieldCheck className="h-3 w-3" />
                      {pack.gate_policy.mode === 'strict_software_factory'
                        ? 'Strict QA Gates'
                        : 'Flexible COS Gates'}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-md bg-[var(--muse-bg)] p-2.5 text-[11px] text-[var(--muse-text-secondary)]">
                    <div>
                      <strong className="text-[var(--muse-text-primary)]">{pack.profile_count}</strong>{' '}
                      Agents
                    </div>
                    <div>
                      <strong className="text-[var(--muse-text-primary)]">{pack.board_count}</strong>{' '}
                      Boards
                    </div>
                    <div>
                      <strong className="text-[var(--muse-text-primary)]">{pack.skill_count}</strong>{' '}
                      Skills
                    </div>
                    <div>
                      <strong className="text-[var(--muse-text-primary)]">{pack.cron_count}</strong>{' '}
                      Routines
                    </div>
                  </div>

                  <div className="mt-3 flex-1 space-y-1">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--muse-text-muted)]">
                      Agent Roster
                    </div>
                    {pack.profiles.map((p) => (
                      <div
                        key={p.name}
                        className="flex items-center gap-1.5 text-[11px] text-[var(--muse-text-secondary)]"
                      >
                        <Bot className="h-3 w-3 shrink-0 text-[var(--brand-violet-400)]" />
                        <span className="truncate font-medium text-[var(--muse-text-primary)]">
                          {p.display_name}
                        </span>
                      </div>
                    ))}
                  </div>

                  <Button
                    variant={isActive ? 'secondary' : 'primary'}
                    size="sm"
                    disabled={Boolean(applyingId)}
                    onClick={() => void handleApply(pack.id, { preset_id: pack.id })}
                    className="mt-4 h-auto min-h-9 w-full whitespace-normal py-2 text-center leading-snug"
                  >
                    {isBusy ? (
                      <>
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        Provisioning…
                      </>
                    ) : isActive ? (
                      'Re-apply Blueprint'
                    ) : (
                      `Apply ${pack.name}`
                    )}
                  </Button>
                </div>
              );
            })}
          </div>
        ) : null}

        {!loading && tab === 'architect' ? (
          <div className="mx-auto grid max-w-5xl gap-4 lg:grid-cols-5">
            {/* Interactive Architect Interview Chat */}
            <div className="flex min-h-[440px] flex-col rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] lg:col-span-3">
              <div className="flex items-center justify-between border-b border-[var(--muse-border)] px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--muse-text-primary)]">
                  <Sparkles className="h-3.5 w-3.5 text-[var(--brand-violet-400)]" />
                  Blueprint Architect Interview
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setMessages((prev) => prev.slice(0, 1));
                    setDraftedBlueprint(null);
                    setDraftedYaml(null);
                  }}
                  className="h-7 text-[11px]"
                >
                  <RefreshCw className="mr-1 h-3 w-3" />
                  Reset
                </Button>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
                {messages.map((m, idx) => (
                  <div
                    key={idx}
                    className={cn(
                      'rounded-lg px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap',
                      m.role === 'user'
                        ? 'ml-8 bg-[var(--brand-violet-600)]/20 text-[var(--muse-text-primary)]'
                        : 'mr-8 border border-[var(--muse-border)] bg-[var(--muse-bg)] text-[var(--muse-text-secondary)]',
                    )}
                  >
                    <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-[var(--muse-text-muted)]">
                      {m.role === 'user' ? 'You' : 'Blueprint Architect'}
                    </div>
                    {m.content}
                  </div>
                ))}
                {interviewBusy ? (
                  <div className="flex items-center gap-2 text-xs text-[var(--muse-text-muted)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Architect is thinking…
                  </div>
                ) : null}
              </div>

              {messages.length <= 1 ? (
                <div className="flex flex-wrap gap-1.5 border-t border-[var(--muse-border)] px-3.5 py-2">
                  {ARCHITECT_STARTERS.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      onClick={() => void handleSendInterview(starter)}
                      className="cursor-pointer rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] px-2.5 py-1 text-left text-[11px] text-[var(--muse-text-secondary)] hover:border-[var(--brand-violet-500)]/50 hover:text-[var(--muse-text-primary)]"
                    >
                      {starter.slice(0, 56)}…
                    </button>
                  ))}
                </div>
              ) : null}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendInterview();
                }}
                className="flex items-center gap-2 border-t border-[var(--muse-border)] p-2.5"
              >
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Describe your vertical, agents, guardrails, or say 'draft blueprint'…"
                  className="min-w-0 flex-1 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 py-2 text-xs text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                />
                <Button type="submit" size="sm" variant="primary" disabled={interviewBusy || !input.trim()}>
                  <Send className="h-3.5 w-3.5" />
                </Button>
              </form>
            </div>

            {/* Live Blueprint Preview Pane */}
            <div className="flex flex-col rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3.5 lg:col-span-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[var(--muse-text-primary)]">
                  Synthesized Blueprint Preview
                </h3>
                {draftedBlueprint ? (
                  <span className="rounded-full bg-[var(--status-green-500)]/15 px-2 py-0.5 font-mono text-[10px] text-[var(--status-green-400)]">
                    VALID YAML
                  </span>
                ) : null}
              </div>

              {draftedBlueprint && draftedYaml ? (
                <div className="mt-3 flex flex-1 flex-col gap-3">
                  <div className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3 text-xs">
                    <div className="font-semibold text-[var(--muse-text-primary)]">
                      {String(draftedBlueprint.name ?? 'Custom Blueprint')}
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--muse-text-muted)]">
                      {String(draftedBlueprint.tagline ?? '')}
                    </p>
                  </div>

                  <pre className="max-h-72 flex-1 overflow-auto rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 font-mono text-[11px] text-[var(--muse-text-secondary)]">
                    {draftedYaml}
                  </pre>

                  <Button
                    variant="primary"
                    size="sm"
                    disabled={Boolean(applyingId)}
                    onClick={() =>
                      void handleApply('custom-architect', { blueprint: draftedBlueprint })
                    }
                  >
                    {applyingId === 'custom-architect' ? (
                      <>
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        Applying Blueprint…
                      </>
                    ) : (
                      'Apply Custom Blueprint to Workspace'
                    )}
                  </Button>
                </div>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-[var(--muse-text-muted)]">
                  <Wand2 className="mb-2 h-6 w-6 opacity-40" />
                  Answer the Architect&apos;s questions to synthesize a custom{' '}
                  <code className="mt-1 font-mono">glassreef-blueprint.yaml</code> preview here.
                </div>
              )}
            </div>
          </div>
        ) : null}

        {!loading && tab === 'yaml' ? (
          <div className="mx-auto flex max-w-4xl flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs text-[var(--muse-text-muted)]">
                glassreef-blueprint.yaml (glassreef.dev/v1)
              </span>
              <Button
                variant="primary"
                size="sm"
                disabled={Boolean(applyingId) || !yamlDraft.trim()}
                onClick={() => void handleApply('yaml-editor', { yaml: yamlDraft })}
              >
                {applyingId === 'yaml-editor' ? (
                  <>
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Applying YAML…
                  </>
                ) : (
                  'Save & Apply YAML'
                )}
              </Button>
            </div>
            <textarea
              value={yamlDraft}
              onChange={(e) => setYamlDraft(e.target.value)}
              spellCheck={false}
              rows={24}
              className="w-full rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3.5 font-mono text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function StudioTabButton({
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
        'inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors',
        active
          ? 'bg-[var(--muse-card)] text-[var(--muse-text-primary)] shadow-xs'
          : 'text-[var(--muse-text-muted)] hover:text-[var(--muse-text-primary)]',
      )}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
