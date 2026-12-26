import { useStore } from '@nanostores/react';
import { Check, ChevronDown, ChevronUp, ShieldAlert, X } from 'lucide-react';
import { useState } from 'react';

import { Button, showToast } from '@glassreef/ui/components/ui';
import type { PendingDecisionDto } from '@glassreef/core/lib/protocol/dtos';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $kanbanTasks,
  $pendingDecisions,
  respondToDecision,
  type ApprovalTokenMinter,
} from '@glassreef/core/store';

export interface InlineDecisionBarProps {
  onFocusBlockedBoard?: () => void;
  onMintApprovalToken?: ApprovalTokenMinter;
}

export function InlineDecisionBar({
  onFocusBlockedBoard,
  onMintApprovalToken,
}: InlineDecisionBarProps) {
  const pendingDecisions = useStore($pendingDecisions);
  const kanbanTasks = useStore($kanbanTasks);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [mobileExpanded, setMobileExpanded] = useState(false);

  const blockedCards = kanbanTasks.filter((t) => t.status === 'blocked');

  if (pendingDecisions.length === 0 && blockedCards.length === 0) {
    return null;
  }

  const handleResolve = async (
    decision: PendingDecisionDto,
    choice: 'allow_once' | 'allow_always' | 'deny',
  ) => {
    setBusyId(decision.request_id);
    try {
      await respondToDecision(
        decision,
        choice,
        undefined,
        onMintApprovalToken ? { mintApprovalToken: onMintApprovalToken } : undefined,
      );
      showToast({
        title: choice === 'deny' ? 'Decision denied' : 'Decision approved',
        description: decision.title ?? decision.method ?? 'Factory gate updated',
        variant: choice === 'deny' ? 'warning' : 'success',
      });
    } catch (err) {
      showToast({
        title: 'Failed to submit decision',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'danger',
      });
    } finally {
      setBusyId(null);
    }
  };

  const compactSummaryLabel =
    pendingDecisions.length > 0
      ? `${pendingDecisions.length} Approval${pendingDecisions.length === 1 ? '' : 's'} Required`
      : `${blockedCards.length} Blocked Card${blockedCards.length === 1 ? '' : 's'}`;

  return (
    <section
      aria-label="Pending factory approvals and blocked cards"
      className="flex flex-col gap-2 border-b border-[var(--status-amber-500)]/30 bg-[var(--status-amber-500)]/8 px-3 py-1.5 md:px-4 md:py-2.5"
    >
      {/* Compact Phone Approval Banner (< md) */}
      <div className="flex items-center justify-between gap-2 md:hidden">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <ShieldAlert
            className="h-4 w-4 shrink-0 text-[var(--status-amber-500)]"
            aria-hidden="true"
          />
          <span className="font-semibold text-[var(--muse-text-primary)]">
            {compactSummaryLabel}
          </span>
        </div>
        <button
          type="button"
          data-testid="mobile-decision-toggle"
          aria-expanded={mobileExpanded}
          onClick={() => setMobileExpanded((prev) => !prev)}
          className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-[var(--muse-radius-sm)] border border-[var(--status-amber-500)]/40 bg-[var(--muse-surface)] px-2.5 text-xs font-semibold text-[var(--muse-text-primary)]"
        >
          <span>{mobileExpanded ? 'Hide' : 'Review'}</span>
          {mobileExpanded ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Detailed Approval Cards (always visible on md+, expandable on phone) */}
      <div
        className={cn(
          'flex-col gap-2',
          mobileExpanded ? 'flex' : 'hidden md:flex',
        )}
      >
        {pendingDecisions.map((decision) => {
          const isBusy = busyId === decision.request_id;
          return (
            <div
              key={decision.request_id}
              data-decision-id={decision.request_id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--muse-radius-md)] border border-[var(--status-amber-500)]/35 bg-[var(--muse-surface)] px-3 py-2"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <ShieldAlert
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-amber-500)]"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-[var(--status-amber-500)]/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-[var(--status-amber-500)]">
                      Approval Required
                    </span>
                    <span className="truncate text-xs font-semibold text-[var(--muse-text-primary)]">
                      {decision.title ?? decision.method ?? 'Factory Gate Approval'}
                    </span>
                  </div>
                  {decision.summary ? (
                    <p className="mt-0.5 line-clamp-2 text-xs text-[var(--muse-text-secondary)]">
                      {decision.summary}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="sm"
                  variant="primary"
                  disabled={isBusy}
                  onClick={() => void handleResolve(decision, 'allow_once')}
                >
                  <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  Approve
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={isBusy}
                  onClick={() => void handleResolve(decision, 'deny')}
                >
                  <X className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  Deny
                </Button>
              </div>
            </div>
          );
        })}

        {blockedCards.length > 0 && pendingDecisions.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-[var(--muse-text-primary)]">
              <ShieldAlert className="h-4 w-4 text-[var(--status-amber-500)]" aria-hidden="true" />
              <span className="font-medium">
                {blockedCards.length} blocked card{blockedCards.length === 1 ? '' : 's'} waiting on
                input:
              </span>
              <span className="truncate text-[var(--muse-text-secondary)]">
                {blockedCards[0]?.title}
              </span>
            </div>
            {onFocusBlockedBoard ? (
              <Button size="sm" variant="secondary" onClick={onFocusBlockedBoard}>
                Inspect Blocked
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
