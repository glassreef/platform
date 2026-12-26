import { useStore } from '@nanostores/react';
import { Code2, Eye, FileText, Image as ImageIcon } from 'lucide-react';
import { useMemo, useState } from 'react';

import { EditorialMarkdown } from '@glassreef/ui/features/chats';
import { MediaLibraryView } from '@glassreef/ui/features/library';
import { cn } from '@glassreef/core/lib/utils/cn';
import { $activeServer, $inboxItems } from '@glassreef/core/store';

export interface FactoryArtifactsViewProps {
  onGoToChat?: (profileName: string, sessionKey: string) => void;
}

export interface ReportDocument {
  readonly id: string;
  readonly filename: string;
  readonly title: string;
  readonly source: string;
  readonly timestampLabel: string;
  readonly markdown: string;
}

const DEMO_FALLBACK_REPORTS: readonly ReportDocument[] = [
  {
    id: 'factory-retro-report',
    filename: 'factory-retro-report.md',
    title: 'Daily Factory Retro Report',
    source: 'retro-panel · 08:00 daily',
    timestampLabel: 'Latest cycle',
    markdown: [
      '# Daily Factory Retro Report',
      '',
      '- **First-Pass QA Rate:** `71.4%` (5/7 builds merged without rework)',
      '- **Skill Patch Applied:** Updated `factory-runner` worktree verification checklist to run strict `typecheck` before opening QA review.',
      '- **Staged Follow-Ups:** `RETRO-104` (enforce cross-vendor QA diff check), `RETRO-105` (tighten scout deduplication window).',
    ].join('\n'),
  },
  {
    id: 'rd-scout-daily-brief',
    filename: 'rd-scout-daily-brief.md',
    title: 'R&D Scout Daily Brief',
    source: 'rd-scout · 07:00 daily',
    timestampLabel: 'Today 07:00',
    markdown: [
      '# R&D Scout Daily Brief',
      '',
      '1. **Structured Trajectory Compression** — Candidates staged on `R&D Lab Candidates` (`Triage`).',
      '2. **Deterministic Tool-Call Replay** — Reduces flaky QA reruns by caching mocked tool outputs per fixture.',
      '3. **Cross-Vendor Review Routing** — Pairs independent model families for adversarial spec vs diff verification.',
    ].join('\n'),
  },
  {
    id: 'rd-traj-findings',
    filename: 'rd-traj-findings.md',
    title: 'Trajectory & Prompt Findings',
    source: 'research-analysis',
    timestampLabel: 'This week',
    markdown: [
      '# Trajectory & Prompt Findings',
      '',
      '- Breaking large build cards into `< 300 LOC` slices cut median Runner wall-clock time by **38%**.',
      '- Prompt caching hit-rate stayed above **91%** when system prompts remained immutable mid-session.',
    ].join('\n'),
  },
];

export function resolveFactoryReports(
  inboxItems: ReadonlyArray<{
    readonly itemId: string;
    readonly jobName: string;
    readonly profileName: string;
    readonly deliveredAt: number;
    readonly preview: string;
  }>,
  isDemoServer: boolean,
): readonly ReportDocument[] {
  const derived: ReportDocument[] = inboxItems.slice(0, 12).map((item, idx) => {
    const slug = item.jobName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    return {
      id: item.itemId,
      filename: `${slug || `report-${idx + 1}`}.md`,
      title: item.jobName,
      source: item.profileName,
      timestampLabel: new Date(item.deliveredAt).toLocaleString(),
      markdown: `# ${item.jobName}\n\n${item.preview}`,
    };
  });

  if (!isDemoServer) {
    return derived;
  }

  if (derived.length === 0) {
    return DEMO_FALLBACK_REPORTS;
  }
  return [...derived, ...DEMO_FALLBACK_REPORTS.slice(0, Math.max(0, 3 - derived.length))];
}

export function FactoryArtifactsView({ onGoToChat }: FactoryArtifactsViewProps) {
  const activeServer = useStore($activeServer);
  const inboxItems = useStore($inboxItems);
  const [section, setSection] = useState<'reports' | 'media'>('reports');
  const [renderMode, setRenderMode] = useState<'rendered' | 'source'>('rendered');

  const isDemo = Boolean(activeServer?.isDemo);
  const reports = useMemo(
    () => resolveFactoryReports(inboxItems, isDemo),
    [inboxItems, isDemo],
  );

  const [selectedId, setSelectedId] = useState<string>('');
  const activeReport = reports.find((r) => r.id === selectedId) ?? reports[0] ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--muse-border)] bg-[var(--muse-surface)] px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSection('reports')}
            className={cn(
              'inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-[var(--muse-radius-sm)] px-3 text-xs font-medium transition-colors',
              section === 'reports'
                ? 'bg-[var(--brand-violet-600)]/20 text-[var(--brand-violet-200)]'
                : 'text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)]',
            )}
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            Factory Reports ({reports.length})
          </button>
          <button
            type="button"
            onClick={() => setSection('media')}
            className={cn(
              'inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-[var(--muse-radius-sm)] px-3 text-xs font-medium transition-colors',
              section === 'media'
                ? 'bg-[var(--brand-violet-600)]/20 text-[var(--brand-violet-200)]'
                : 'text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)]',
            )}
          >
            <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
            Diagrams & Media
          </button>
        </div>

        {section === 'reports' && activeReport ? (
          <div className="inline-flex rounded-[var(--muse-radius-sm)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-0.5">
            <button
              type="button"
              onClick={() => setRenderMode('rendered')}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1 rounded px-2.5 py-1 text-xs font-medium',
                renderMode === 'rendered'
                  ? 'bg-[var(--brand-violet-600)] text-white'
                  : 'text-[var(--muse-text-secondary)]',
              )}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              Rendered
            </button>
            <button
              type="button"
              onClick={() => setRenderMode('source')}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1 rounded px-2.5 py-1 text-xs font-medium',
                renderMode === 'source'
                  ? 'bg-[var(--brand-violet-600)] text-white'
                  : 'text-[var(--muse-text-secondary)]',
              )}
            >
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
              Source
            </button>
          </div>
        ) : null}
      </div>

      {section === 'media' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <MediaLibraryView onGoToChat={onGoToChat} />
        </div>
      ) : reports.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <FileText className="h-8 w-8 text-[var(--muse-text-muted)]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[var(--muse-text-primary)]">
            No factory routine reports delivered yet
          </h2>
          <p className="max-w-md text-xs text-[var(--muse-text-secondary)]">
            Reports appear automatically as your Daily Scout, Weekly Pick, and Daily Factory Retro
            cron routines deliver summaries to the Routine Inbox.
          </p>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[280px_1fr]">
          {/* Report list */}
          <div className="overflow-y-auto border-b border-[var(--muse-border)] bg-[var(--muse-surface)]/50 p-2 md:border-b-0 md:border-r">
            {reports.map((doc) => {
              const selected = activeReport?.id === doc.id;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => setSelectedId(doc.id)}
                  className={cn(
                    'mb-1 flex w-full cursor-pointer flex-col gap-0.5 rounded-[var(--muse-radius-md)] border px-3 py-2 text-left transition-colors',
                    selected
                      ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)]/15'
                      : 'border-transparent hover:bg-[var(--muse-card)]',
                  )}
                >
                  <span className="truncate font-mono text-xs font-semibold text-[var(--muse-text-primary)]">
                    {doc.filename}
                  </span>
                  <span className="truncate text-[11px] text-[var(--muse-text-secondary)]">
                    {doc.source}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Active report viewer */}
          <div className="min-h-0 overflow-y-auto p-5">
            {activeReport ? (
              <div className="mx-auto max-w-3xl">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--muse-border)] pb-3">
                  <div>
                    <h2 className="font-mono text-sm font-semibold text-[var(--muse-text-primary)]">
                      {activeReport.filename}
                    </h2>
                    <p className="text-xs text-[var(--muse-text-secondary)]">
                      {activeReport.source} · {activeReport.timestampLabel}
                    </p>
                  </div>
                </div>
                {renderMode === 'rendered' ? (
                  <EditorialMarkdown content={activeReport.markdown} />
                ) : (
                  <pre className="overflow-x-auto rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4 font-mono text-xs leading-relaxed text-[var(--muse-text-primary)]">
                    <code>{activeReport.markdown}</code>
                  </pre>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
