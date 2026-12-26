import { useStore } from '@nanostores/react';
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  DollarSign,
  Info,
  Loader2,
  Sparkles,
  TrendingDown,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  showToast,
} from '@glassreef/ui/components/ui';
import type { UsageDailyEntryDto } from '@glassreef/core/lib/protocol/dtos';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $activeServer,
  $companions,
  $usageAnalytics,
  evaluateBudgetInsights,
  loadBudgetPreferences,
  loadUsageAnalytics,
  saveBudgetPreferences,
  setReasoningEffort,
  type BudgetPreferences,
} from '@glassreef/core/store';

export interface CompanionUsageModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialProfileName?: string;
}

type UsagePeriod = 7 | 30 | 90;

const PERIOD_OPTIONS: readonly UsagePeriod[] = [7, 30, 90];

function formatCompactTokens(value: number | undefined | null): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(2)}M`;
  if (safe >= 1_000) return `${(safe / 1_000).toFixed(1)}k`;
  return safe.toLocaleString();
}

function formatUsd(value: number | undefined | null): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  if (safe < 0.01 && safe > 0) return `$${safe.toFixed(4)}`;
  return `$${safe.toFixed(2)}`;
}

export function CompanionUsageModal({
  open,
  onOpenChange,
  initialProfileName,
}: CompanionUsageModalProps) {
  const activeServer = useStore($activeServer);
  const companions = useStore($companions);
  const usage = useStore($usageAnalytics);

  const [period, setPeriod] = useState<UsagePeriod>(30);
  const [profileFilter, setProfileFilter] = useState<string>(initialProfileName ?? 'all');
  const [loading, setLoading] = useState(false);
  const [selectedDay, setSelectedDay] = useState<UsageDailyEntryDto | null>(null);

  const [budget, setBudget] = useState<BudgetPreferences>({});
  const [monthlyInput, setMonthlyInput] = useState('');
  const [dailyInput, setDailyInput] = useState('');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      if (initialProfileName) {
        setProfileFilter(initialProfileName);
      }
      if (activeServer) {
        const loaded = loadBudgetPreferences(activeServer.id);
        setBudget(loaded);
        setMonthlyInput(loaded.monthlyLimitUsd ? String(loaded.monthlyLimitUsd) : '');
        setDailyInput(loaded.dailyLimitUsd ? String(loaded.dailyLimitUsd) : '');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, initialProfileName, activeServer]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.resolve()
      .then(() => {
        if (cancelled) return;
        setLoading(true);
        setSelectedDay(null);
        return loadUsageAnalytics(period, profileFilter === 'all' ? undefined : profileFilter);
      })
      .catch(() => {
        // Keep last loaded analytics
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, period, profileFilter]);

  const metrics = useMemo(() => {
    if (!usage) {
      return {
        chats: 0,
        cacheHitPct: 0,
        estCost: 0,
        avgPerDay: 0,
        perChat: 0,
        per1MTok: 0,
        cacheRead: 0,
        input: 0,
        output: 0,
        think: 0,
        totalTokens: 0,
        projectedMonthly: 0,
      };
    }
    const cacheRead = usage.totals.total_cache_read ?? 0;
    const input = usage.totals.total_input ?? 0;
    const output = usage.totals.total_output ?? 0;
    const think = usage.totals.total_reasoning ?? 0;
    const totalTokens = cacheRead + input + output + think;
    const promptTokens = cacheRead + input;
    const cacheHitPct = promptTokens > 0 ? Math.round((cacheRead / promptTokens) * 100) : 0;
    const estCost = usage.totals.total_actual_cost || usage.totals.total_estimated_cost;
    const chats = usage.totals.total_sessions;
    const daysCount = Math.max(1, usage.period_days || usage.daily.length || period);
    const avgPerDay = estCost / daysCount;
    const perChat = chats > 0 ? estCost / chats : 0;
    const per1MTok = totalTokens > 0 ? (estCost / totalTokens) * 1_000_000 : 0;

    return {
      chats,
      cacheHitPct,
      estCost,
      avgPerDay,
      perChat,
      per1MTok,
      cacheRead,
      input,
      output,
      think,
      totalTokens,
      projectedMonthly: avgPerDay * 30,
    };
  }, [usage, period]);

  const insights = useMemo(() => evaluateBudgetInsights(usage, budget), [usage, budget]);

  const maxDailyTokens = useMemo(() => {
    if (!usage) return 1;
    let max = 1;
    for (const day of usage.daily) {
      const total =
        day.cache_read_tokens + day.input_tokens + day.output_tokens + day.reasoning_tokens;
      if (total > max) max = total;
    }
    return max;
  }, [usage]);

  const handleSaveBudget = () => {
    if (!activeServer) return;
    const monthly = Number(monthlyInput);
    const daily = Number(dailyInput);
    const next: BudgetPreferences = {
      monthlyLimitUsd: Number.isFinite(monthly) && monthly > 0 ? monthly : undefined,
      dailyLimitUsd: Number.isFinite(daily) && daily > 0 ? daily : undefined,
    };
    saveBudgetPreferences(activeServer.id, next);
    setBudget(next);
    showToast({ title: 'Budget preferences saved', variant: 'success' });
  };

  const handleLowerThinkingEffort = async () => {
    const targetProfile = profileFilter === 'all' ? 'default' : profileFilter;
    try {
      await setReasoningEffort(targetProfile, 'low');
      showToast({
        title: 'Thinking effort lowered',
        description: `Set reasoning effort for @${targetProfile} to Low.`,
        variant: 'success',
      });
    } catch (err: unknown) {
      showToast({
        title: 'Could not update reasoning effort',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const monthlyBudgetPct =
    budget.monthlyLimitUsd && budget.monthlyLimitUsd > 0
      ? Math.min(100, Math.round((metrics.projectedMonthly / budget.monthlyLimitUsd) * 100))
      : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" className="space-y-5">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-[var(--brand-violet-500)]" aria-hidden="true" />
            <span>Usage & Cost</span>
          </DialogTitle>
          <DialogDescription>
            Token efficiency, prompt cache hit rate, daily spend, and budget guardrails.
          </DialogDescription>
        </DialogHeader>

        {/* Period & Companion Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="Time range"
            className="inline-flex rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] p-1"
          >
            {PERIOD_OPTIONS.map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => setPeriod(days)}
                className={cn(
                  'min-h-11 rounded-full px-4 text-sm font-medium transition-colors cursor-pointer',
                  period === days
                    ? 'bg-[var(--brand-violet-600)] text-white'
                    : 'text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
                )}
              >
                {days}d
              </button>
            ))}
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Filter by agent"
                className="inline-flex h-11 min-h-11 max-w-[240px] items-center justify-between gap-2 rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] px-4 text-sm font-medium text-[var(--muse-text-primary)] transition-colors hover:bg-[var(--muse-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)] cursor-pointer"
              >
                <span className="truncate">
                  {profileFilter === 'all'
                    ? 'All Agents'
                    : (() => {
                        const match = companions.find((c) => c.profileName === profileFilter);
                        return match ? `${match.displayName} (@${match.profileName})` : profileFilter;
                      })()}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-[var(--muse-text-muted)]" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Filter by Agent</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => setProfileFilter('all')}>
                All Agents
              </DropdownMenuItem>
              {companions.map((c) => (
                <DropdownMenuItem
                  key={c.profileName}
                  onSelect={() => setProfileFilter(c.profileName)}
                >
                  {c.displayName} (@{c.profileName})
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {loading && !usage ? (
          <div className="flex min-h-[260px] items-center justify-center gap-2 text-sm text-[var(--muse-text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Loading usage analytics…</span>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Row 1 KPIs */}
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  CHATS
                </div>
                <div className="mt-1.5 text-2xl font-bold tabular-nums text-[var(--muse-text-primary)]">
                  {metrics.chats.toLocaleString()}
                </div>
              </div>
              <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  CACHE HIT
                </div>
                <div className="mt-1.5 text-2xl font-bold tabular-nums text-[var(--brand-violet-500)]">
                  {metrics.cacheHitPct}%
                </div>
              </div>
              <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  EST. COST
                </div>
                <div className="mt-1.5 text-2xl font-bold tabular-nums text-[var(--muse-text-primary)]">
                  {formatUsd(metrics.estCost)}
                </div>
              </div>
            </div>

            {/* 4-Segment Horizontal Token Bar */}
            <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--muse-text-primary)]">Token Breakdown</span>
                <span className="tabular-nums text-[var(--muse-text-secondary)]">
                  {formatCompactTokens(metrics.totalTokens)} total
                </span>
              </div>
              <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-[var(--muse-pill-solid)]">
                {metrics.totalTokens > 0 ? (
                  <>
                    <div
                      style={{
                        width: `${(metrics.cacheRead / metrics.totalTokens) * 100}%`,
                        backgroundColor: '#8B5CF6',
                      }}
                      title={`Cache Read: ${formatCompactTokens(metrics.cacheRead)}`}
                    />
                    <div
                      style={{
                        width: `${(metrics.input / metrics.totalTokens) * 100}%`,
                        backgroundColor: '#5B5FC7',
                      }}
                      title={`Input: ${formatCompactTokens(metrics.input)}`}
                    />
                    <div
                      style={{
                        width: `${(metrics.output / metrics.totalTokens) * 100}%`,
                        backgroundColor: '#10B981',
                      }}
                      title={`Output: ${formatCompactTokens(metrics.output)}`}
                    />
                    <div
                      style={{
                        width: `${(metrics.think / metrics.totalTokens) * 100}%`,
                        backgroundColor: '#F59E0B',
                      }}
                      title={`Think: ${formatCompactTokens(metrics.think)}`}
                    />
                  </>
                ) : null}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: '#8B5CF6' }} />
                  <span className="text-[var(--muse-text-secondary)]">Cache Read</span>
                  <span className="ml-auto font-medium tabular-nums">
                    {formatCompactTokens(metrics.cacheRead)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: '#5B5FC7' }} />
                  <span className="text-[var(--muse-text-secondary)]">Input</span>
                  <span className="ml-auto font-medium tabular-nums">
                    {formatCompactTokens(metrics.input)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: '#10B981' }} />
                  <span className="text-[var(--muse-text-secondary)]">Output</span>
                  <span className="ml-auto font-medium tabular-nums">
                    {formatCompactTokens(metrics.output)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: '#F59E0B' }} />
                  <span className="text-[var(--muse-text-secondary)]">Think</span>
                  <span className="ml-auto font-medium tabular-nums">
                    {formatCompactTokens(metrics.think)}
                  </span>
                </div>
              </div>
            </div>

            {/* Row 2 KPIs */}
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  AVG / DAY
                </div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-[var(--muse-text-primary)]">
                  {formatUsd(metrics.avgPerDay)}
                </div>
              </div>
              <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  PER CHAT
                </div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-[var(--muse-text-primary)]">
                  {formatUsd(metrics.perChat)}
                </div>
              </div>
              <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  PER 1M TOK
                </div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-[var(--muse-text-primary)]">
                  {formatUsd(metrics.per1MTok)}
                </div>
              </div>
            </div>

            {/* Interactive Clickable Daily Tokens Stacked Bar Chart */}
            <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[var(--muse-text-primary)]">
                  Daily Tokens ({period}d)
                </h3>
                {selectedDay ? (
                  <div className="flex items-center gap-2 rounded-full bg-[var(--muse-pill-solid)] px-3 py-1 text-xs tabular-nums text-[var(--muse-text-primary)]">
                    <span className="font-semibold">{selectedDay.day}</span>
                    <span>·</span>
                    <span>
                      {formatCompactTokens(
                        selectedDay.cache_read_tokens +
                          selectedDay.input_tokens +
                          selectedDay.output_tokens +
                          selectedDay.reasoning_tokens,
                      )}{' '}
                      tok
                    </span>
                    <span>·</span>
                    <span>{formatUsd(selectedDay.actual_cost || selectedDay.estimated_cost)}</span>
                  </div>
                ) : (
                  <span className="text-xs text-[var(--muse-text-muted)]">
                    Click any bar for day details
                  </span>
                )}
              </div>

              <div className="flex h-36 items-end gap-1 overflow-x-auto pb-1">
                {(usage?.daily ?? []).map((entry) => {
                  const total =
                    entry.cache_read_tokens +
                    entry.input_tokens +
                    entry.output_tokens +
                    entry.reasoning_tokens;
                  const heightPct = Math.max(4, Math.round((total / maxDailyTokens) * 100));
                  const isSelected = selectedDay?.day === entry.day;

                  return (
                    <button
                      key={entry.day}
                      type="button"
                      onClick={() => setSelectedDay(entry)}
                      aria-label={`${entry.day}: ${formatCompactTokens(total)} tokens, ${formatUsd(entry.actual_cost || entry.estimated_cost)}`}
                      className={cn(
                        'group relative flex h-full min-w-[10px] flex-1 flex-col justify-end rounded-t-sm transition-opacity cursor-pointer',
                        isSelected ? 'ring-2 ring-[var(--brand-violet-500)]' : 'opacity-85 hover:opacity-100',
                      )}
                    >
                      <div
                        className="flex w-full flex-col overflow-hidden rounded-t-sm"
                        style={{ height: `${heightPct}%` }}
                      >
                        <div
                          style={{
                            flex: entry.reasoning_tokens,
                            backgroundColor: '#F59E0B',
                          }}
                        />
                        <div
                          style={{
                            flex: entry.output_tokens,
                            backgroundColor: '#10B981',
                          }}
                        />
                        <div
                          style={{
                            flex: entry.input_tokens,
                            backgroundColor: '#5B5FC7',
                          }}
                        />
                        <div
                          style={{
                            flex: entry.cache_read_tokens,
                            backgroundColor: '#8B5CF6',
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* BudgetPreferences Card + EfficiencyInsights */}
            <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--muse-text-primary)]">
                  <DollarSign className="h-4 w-4 text-[var(--accent-amber-500)]" aria-hidden="true" />
                  <span>Budget Preferences</span>
                </h3>
                <span className="text-xs tabular-nums text-[var(--muse-text-secondary)]">
                  Projected 30d: {formatUsd(metrics.projectedMonthly)}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1 text-xs text-[var(--muse-text-secondary)]">
                  <span>Monthly Limit (USD)</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={monthlyInput}
                    onChange={(e) => setMonthlyInput(e.target.value)}
                    placeholder="e.g. 50"
                    className="min-h-11 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 text-sm tabular-nums text-[var(--muse-text-primary)]"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs text-[var(--muse-text-secondary)]">
                  <span>Daily Target (USD)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={dailyInput}
                    onChange={(e) => setDailyInput(e.target.value)}
                    placeholder="e.g. 2.50"
                    className="min-h-11 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 text-sm tabular-nums text-[var(--muse-text-primary)]"
                  />
                </label>
                <div className="flex items-end">
                  <Button variant="secondary" onClick={handleSaveBudget} className="w-full">
                    Save Budget
                  </Button>
                </div>
              </div>

              {budget.monthlyLimitUsd ? (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs tabular-nums">
                    <span className="text-[var(--muse-text-secondary)]">
                      Monthly Budget Pace
                    </span>
                    <span className="font-semibold text-[var(--muse-text-primary)]">
                      {monthlyBudgetPct}% of {formatUsd(budget.monthlyLimitUsd)}
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--muse-pill-solid)]">
                    <div
                      className={cn(
                        'h-full rounded-full transition-all',
                        monthlyBudgetPct >= 100
                          ? 'bg-[var(--status-red-500)]'
                          : monthlyBudgetPct >= 80
                            ? 'bg-[var(--status-amber-500)]'
                            : 'bg-[var(--status-green-500)]',
                      )}
                      style={{ width: `${monthlyBudgetPct}%` }}
                    />
                  </div>
                </div>
              ) : null}

              {insights.length > 0 ? (
                <div className="space-y-2.5 border-t border-[var(--muse-border)] pt-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                    Efficiency Insights
                  </h4>
                  {insights.map((insight) => (
                    <div
                      key={insight.id}
                      className="flex flex-wrap items-start justify-between gap-3 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        {insight.severity === 'critical' || insight.severity === 'warning' ? (
                          <AlertTriangle
                            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-amber-500)]"
                            aria-hidden="true"
                          />
                        ) : (
                          <Info
                            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-violet-500)]"
                            aria-hidden="true"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[var(--muse-text-primary)]">
                            {insight.title}
                          </div>
                          <p className="mt-0.5 text-xs text-[var(--muse-text-secondary)]">
                            {insight.description}
                          </p>
                        </div>
                      </div>
                      {insight.actionable === 'lower-thinking-effort' ? (
                        <Button
                          variant="pill"
                          size="sm"
                          onClick={() => void handleLowerThinkingEffort()}
                        >
                          <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Lower Thinking Effort</span>
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            {/* Top Models & Top Skills */}
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
                <h3 className="mb-3 text-sm font-semibold text-[var(--muse-text-primary)]">
                  Top Models
                </h3>
                <div className="space-y-2.5">
                  {(usage?.by_model ?? []).slice(0, 6).map((m) => (
                    <div
                      key={m.model}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="truncate font-medium text-[var(--muse-text-primary)]">
                        {m.model}
                      </span>
                      <span className="shrink-0 tabular-nums text-[var(--muse-text-secondary)]">
                        {m.sessions} chats · {formatUsd(m.estimated_cost)}
                      </span>
                    </div>
                  ))}
                  {(usage?.by_model ?? []).length === 0 ? (
                    <p className="text-xs text-[var(--muse-text-muted)]">No model usage yet.</p>
                  ) : null}
                </div>
              </div>

              <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
                <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-[var(--muse-text-primary)]">
                  <Sparkles className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
                  <span>Top Skills</span>
                </h3>
                <div className="space-y-2.5">
                  {(usage?.skills.top_skills ?? []).slice(0, 6).map((s) => (
                    <div key={s.skill} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[var(--muse-text-primary)]">
                          {s.skill}
                        </span>
                        <span className="tabular-nums text-[var(--muse-text-secondary)]">
                          {s.total_count} uses ({s.percentage}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--muse-pill-solid)]">
                        <div
                          className="h-full rounded-full bg-[var(--brand-violet-500)]"
                          style={{ width: `${Math.min(100, s.percentage)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                  {(usage?.skills.top_skills ?? []).length === 0 ? (
                    <p className="text-xs text-[var(--muse-text-muted)]">No skill usage recorded.</p>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
