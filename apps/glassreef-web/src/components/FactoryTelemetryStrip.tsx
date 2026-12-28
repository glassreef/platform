import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  FlaskConical,
  Radar,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import type { GlassReefBlueprint } from '@glassreef/core/lib/blueprint/blueprint';
import { cn } from '@glassreef/core/lib/utils/cn';
import type { FactoryMetrics, LoopStageId } from '../hooks/useFactoryMetrics';

export interface FactoryTelemetryStripProps {
  blueprint: GlassReefBlueprint;
  metrics: FactoryMetrics;
  onSelectLoopStage: (stage: LoopStageId) => void;
}

const STAGE_ICONS: Readonly<Record<string, typeof Radar>> = {
  scout: Radar,
  pick: FlaskConical,
  'build-qa': Cpu,
  retro: RefreshCw,
};

export function FactoryTelemetryStrip({
  blueprint,
  metrics,
  onSelectLoopStage,
}: FactoryTelemetryStripProps) {
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [desktopKpisExpanded, setDesktopKpisExpanded] = useState(false);

  const stages = useMemo(
    () => blueprint.uiComposition.topStrip?.loopStages ?? [],
    [blueprint],
  );

  const activeStageSpec =
    stages.find((s) => s.id === metrics.activeLoopStage) ?? stages[0];
  const blockedTotal = metrics.blockedTasks + metrics.pendingApprovals;

  return (
    <section
      aria-label="Factory telemetry and continuous loop"
      className="flex flex-col gap-2 border-b border-[var(--glassreef-glass-border)] bg-[var(--muse-surface)]/45 px-3.5 py-2 md:px-5"
    >
      {/* Compact Phone Summary Bar (< md) — preserves >75% viewport height for Kanban */}
      <div className="flex items-center justify-between gap-2 md:hidden">
        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          {activeStageSpec ? (
            <span className="inline-flex items-center gap-1 rounded-[var(--muse-radius-sm)] border border-[var(--brand-violet-500)]/40 bg-[var(--glassreef-accent-soft)] px-2 py-1 font-semibold text-[var(--muse-text-primary)]">
              <span className="font-mono text-[10px] text-[var(--glassreef-accent-text)]">
                {activeStageSpec.step}
              </span>
              <span className="truncate">{activeStageSpec.label}</span>
            </span>
          ) : null}
          <span className="font-mono text-[11px] tabular-nums text-[var(--muse-text-secondary)]">
            Run <strong className="text-[var(--muse-text-primary)]">{metrics.activeRuns}</strong> ·
            Rev <strong className="text-[var(--muse-text-primary)]">{metrics.inReview}</strong>
            {blockedTotal > 0 ? (
              <>
                {' '}
                ·{' '}
                <span className="text-[var(--status-amber-500)]">
                  Blk <strong>{blockedTotal}</strong>
                </span>
              </>
            ) : null}
          </span>
        </div>

        <button
          type="button"
          data-testid="mobile-telemetry-toggle"
          aria-expanded={mobileExpanded}
          aria-label={
            mobileExpanded ? 'Collapse factory telemetry' : 'Expand factory telemetry'
          }
          onClick={() => setMobileExpanded((prev) => !prev)}
          className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-[var(--muse-radius-sm)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-2.5 text-xs font-medium text-[var(--muse-text-primary)]"
        >
          <span>{mobileExpanded ? 'Hide Loop' : 'Loop & KPIs'}</span>
          {mobileExpanded ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Single-Row Desktop Loop Stepper + Inline Tabular KPI Summary (~44px tall) */}
      <div
        className={cn(
          'items-center justify-between gap-2',
          mobileExpanded ? 'flex flex-col lg:flex-row' : 'hidden md:flex',
        )}
      >
        <div
          role="tablist"
          aria-label="Continuous self-improvement loop stages"
          className="grid w-full grid-cols-2 gap-1.5 lg:flex lg:w-auto lg:flex-1 lg:items-center"
        >
          {stages.map((stage, idx) => {
            const Icon = STAGE_ICONS[stage.id] ?? Cpu;
            const active = metrics.activeLoopStage === stage.id;
            return (
              <div key={stage.id} className="flex min-w-0 flex-1 items-center gap-1">
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-loop-stage={stage.id}
                  onClick={() => onSelectLoopStage(stage.id as LoopStageId)}
                  className={cn(
                    'flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-[var(--muse-radius-sm)] border px-2.5 py-1 text-left transition-colors',
                    active
                      ? 'border-[var(--brand-violet-500)] bg-[var(--glassreef-accent-soft)] text-[var(--muse-text-primary)]'
                      : 'border-[var(--muse-border)] bg-[var(--muse-card)]/60 text-[var(--muse-text-secondary)] hover:border-[var(--brand-violet-500)]/40 hover:text-[var(--muse-text-primary)]',
                  )}
                >
                  <span
                    className={cn(
                      'flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[10px] font-semibold',
                      active
                        ? 'bg-[var(--brand-violet-500)] text-[var(--glassreef-accent-fg,#0b0b0d)]'
                        : 'bg-[var(--muse-pill-solid)] text-[var(--muse-text-muted)]',
                    )}
                  >
                    {stage.step ?? `0${idx + 1}`}
                  </span>
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate text-xs font-semibold">{stage.label}</span>
                </button>
                {idx < stages.length - 1 ? (
                  <ArrowRight
                    className="hidden h-3 w-3 shrink-0 text-[var(--muse-text-muted)] lg:block"
                    aria-hidden="true"
                  />
                ) : null}
              </div>
            );
          })}
        </div>

        {/* Inline Tabular KPI Readout + Expand Toggle */}
        <div className="hidden shrink-0 items-center gap-2 font-mono text-xs tabular-nums text-[var(--muse-text-secondary)] xl:flex">
          <span>
            Run <strong className="text-[var(--muse-text-primary)]">{metrics.activeRuns}</strong>
          </span>
          <span>·</span>
          <span>
            Rev <strong className="text-[var(--muse-text-primary)]">{metrics.inReview}</strong>
          </span>
          {blockedTotal > 0 ? (
            <>
              <span>·</span>
              <span className="text-[var(--status-amber-500)]">
                Blk <strong>{blockedTotal}</strong>
              </span>
            </>
          ) : null}
          <span>·</span>
          <span>
            QA <strong className="text-[var(--status-green-500)]">{metrics.firstPassQaLabel}</strong>
          </span>
          <span>·</span>
          <span>
            7d <strong className="text-[var(--muse-text-primary)]">{metrics.sevenDaySpendLabel}</strong>
          </span>
          <button
            type="button"
            data-testid="desktop-telemetry-toggle"
            aria-expanded={desktopKpisExpanded}
            onClick={() => setDesktopKpisExpanded((prev) => !prev)}
            className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-[var(--muse-radius-sm)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-2 text-[11px] font-sans font-medium text-[var(--muse-text-primary)] hover:border-[var(--brand-violet-500)]/40"
          >
            <span>KPIs</span>
            {desktopKpisExpanded ? (
              <ChevronUp className="h-3 w-3" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Optional Expanded KPI Telemetry Row */}
      {(mobileExpanded || desktopKpisExpanded) && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <TelemetryChip
            icon={<Activity className="h-3.5 w-3.5 text-[var(--brand-violet-500)]" />}
            label="Active Runs"
            value={String(metrics.activeRuns)}
            highlight={metrics.activeRuns > 0}
          />
          <TelemetryChip
            icon={<ShieldCheck className="h-3.5 w-3.5 text-sky-400" />}
            label="In Review"
            value={String(metrics.inReview)}
          />
          <TelemetryChip
            icon={<AlertTriangle className="h-3.5 w-3.5 text-[var(--status-amber-500)]" />}
            label="Blocked"
            value={String(blockedTotal)}
            warn={blockedTotal > 0}
          />
          <TelemetryChip
            icon={<FlaskConical className="h-3.5 w-3.5 text-emerald-400" />}
            label="R&D Candidates"
            value={String(metrics.rdCandidates)}
          />
          <TelemetryChip
            icon={<CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-green-500)]" />}
            label="First-Pass QA"
            value={metrics.firstPassQaLabel}
          />
          <TelemetryChip label="7d Spend" value={metrics.sevenDaySpendLabel} />
          <div className="ml-auto hidden items-center gap-2 text-xs font-mono text-[var(--muse-text-secondary)] lg:flex">
            <span className="inline-flex h-2 w-2 rounded-full bg-[var(--status-green-500)]" />
            <span>
              {metrics.workingLanes}/{metrics.totalLanes} lanes active · {metrics.activeRoutines}/
              {metrics.totalRoutines} routines live
            </span>
          </div>
        </div>
      )}
    </section>
  );
}

interface TelemetryChipProps {
  icon?: React.ReactNode;
  label: string;
  value: string;
  highlight?: boolean;
  warn?: boolean;
}

function TelemetryChip({ icon, label, value, highlight, warn }: TelemetryChipProps) {
  return (
    <div
      className={cn(
        'inline-flex items-center gap-1.5 rounded-[var(--muse-radius-sm)] border px-2.5 py-1 text-xs',
        warn
          ? 'border-[var(--status-amber-500)]/40 bg-[var(--status-amber-500)]/10 text-[var(--muse-text-primary)]'
          : highlight
            ? 'border-[var(--brand-violet-500)]/40 bg-[var(--brand-violet-500)]/10 text-[var(--muse-text-primary)]'
            : 'border-[var(--muse-border)] bg-[var(--muse-card)] text-[var(--muse-text-secondary)]',
      )}
    >
      {icon}
      <span className="text-[11px] uppercase tracking-wider text-[var(--muse-text-muted)]">
        {label}
      </span>
      <span className="font-mono font-semibold text-[var(--muse-text-primary)]">{value}</span>
    </div>
  );
}
