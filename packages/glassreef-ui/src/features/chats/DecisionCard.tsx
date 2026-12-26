import { useStore } from '@nanostores/react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  HelpCircle,
  KeyRound,
  Link2,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@glassreef/ui/components/ui';
import type {
  ClarifyQuestionDto,
  JsonObject,
  PendingConnectionDto,
  PendingDecisionDto,
} from '@glassreef/core/lib/protocol/dtos';
import {
  $activeServer,
  respondToClarify,
  respondToConnection,
  respondToDecision,
  respondToSecret,
  type ApprovalTokenMinter,
} from '@glassreef/core/store';

export interface DecisionCardProps {
  decision: PendingDecisionDto;
  onMintApprovalToken?: ApprovalTokenMinter;
}

export interface ConnectionRequestCardProps {
  connection: PendingConnectionDto;
}

function isAccessOrNetworkDecision(decision: PendingDecisionDto): boolean {
  const kind = decision.kind.toLowerCase();
  const tool = (decision.tool_name ?? decision.tool ?? '').toLowerCase();
  return (
    Boolean(decision.access) ||
    Boolean(decision.host) ||
    kind.includes('access') ||
    kind.includes('network') ||
    tool.includes('fetch') ||
    tool.includes('network')
  );
}

function AccessDenyReasonDialog({
  open,
  onOpenChange,
  title,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onConfirm(reason.trim());
    setReason('');
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Deny Access Request</DialogTitle>
          <DialogDescription>
            Optionally tell your companion why you denied &ldquo;{title}&rdquo; so it can pick a
            safer alternative.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder="e.g. Stay read-only or use local files instead..."
            aria-label="Denial reason"
            className="w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
          />
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger">
              Deny Request
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ClarifyForm({ decision }: { decision: PendingDecisionDto }) {
  const questions: readonly ClarifyQuestionDto[] =
    decision.questions && decision.questions.length > 0
      ? decision.questions
      : [
          {
            qid: 'q0',
            question: decision.question ?? decision.prompt ?? decision.title ?? 'Please clarify:',
            choices: decision.choices ?? decision.options ?? [],
            multi_select: decision.multi_select === true,
          },
        ];

  const [selectedByQid, setSelectedByQid] = useState<Record<string, string[]>>({});
  const [otherByQid, setOtherByQid] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const toggleChoice = (qid: string, choice: string, multi: boolean) => {
    setSelectedByQid((prev) => {
      const current = prev[qid] ?? [];
      if (multi) {
        const exists = current.includes(choice);
        return {
          ...prev,
          [qid]: exists ? current.filter((c) => c !== choice) : [...current, choice],
        };
      }
      return { ...prev, [qid]: [choice] };
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const answers: JsonObject = {};
      questions.forEach((q, idx) => {
        const qid = q.qid ?? `q${idx}`;
        const picked = selectedByQid[qid] ?? [];
        const other = (otherByQid[qid] ?? '').trim();
        const combined = other ? [...picked, other] : picked;
        answers[qid] = q.multi_select ? combined : (combined[0] ?? '');
      });
      await respondToClarify(decision, answers, false);
    } finally {
      setBusy(false);
    }
  };

  const handleSkipAll = async () => {
    setBusy(true);
    try {
      await respondToClarify(decision, {}, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="rounded-[var(--muse-radius-card)] border border-[var(--brand-violet-500)]/40 bg-[var(--muse-surface)] p-4 shadow-md space-y-4"
    >
      <div className="flex items-start gap-2.5">
        <HelpCircle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--brand-violet-500)]" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-semibold text-[var(--muse-text-primary)]">
            {decision.title ?? 'Quick Clarification'}
          </h4>
          {decision.summary ? (
            <p className="mt-0.5 text-xs text-[var(--muse-text-secondary)]">{decision.summary}</p>
          ) : null}
        </div>
      </div>

      <div className="space-y-4">
        {questions.map((q, idx) => {
          const qid = q.qid ?? `q${idx}`;
          const selected = selectedByQid[qid] ?? [];
          const otherVal = otherByQid[qid] ?? '';
          return (
            <div key={qid} className="space-y-2">
              <p className="text-sm font-medium text-[var(--muse-text-primary)]">
                {questions.length > 1 ? `${idx + 1}. ` : ''}
                {q.question}
              </p>
              {q.choices.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {q.choices.map((choice) => {
                    const active = selected.includes(choice);
                    return (
                      <button
                        key={choice}
                        type="button"
                        onClick={() => toggleChoice(qid, choice, q.multi_select === true)}
                        className={`min-h-11 rounded-full border px-3.5 text-xs font-medium transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)] text-white'
                            : 'border-[var(--muse-border)] bg-[var(--muse-card)] text-[var(--muse-text-primary)] hover:bg-[var(--muse-pill-solid)]'
                        }`}
                      >
                        {choice}
                      </button>
                    );
                  })}
                </div>
              )}
              <input
                type="text"
                value={otherVal}
                onChange={(e) =>
                  setOtherByQid((prev) => ({
                    ...prev,
                    [qid]: e.target.value,
                  }))
                }
                placeholder="Other (optional)..."
                aria-label={`Other answer for ${q.question}`}
                className="min-h-11 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-xs text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              />
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void handleSkipAll()}>
          Skip All
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={busy}>
          Send Answers
        </Button>
      </div>
    </form>
  );
}

function SecretPromptCard({ decision }: { decision: PendingDecisionDto }) {
  const activeServer = useStore($activeServer);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    try {
      await respondToSecret(decision, value);
      setValue('');
    } finally {
      setBusy(false);
    }
  };

  const isCode = decision.kind === 'vault.code' || decision.method === 'vault.code';

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="rounded-[var(--muse-radius-card)] border border-[var(--status-amber-500)]/40 bg-[var(--muse-surface)] p-4 shadow-md space-y-3"
    >
      <div className="flex items-start gap-2.5">
        <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-amber-500)]" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-1">
          <h4 className="text-sm font-semibold text-[var(--muse-text-primary)]">
            {decision.title ?? (decision.kind === 'sudo' ? 'Sudo Password Required' : 'Secret Required')}
          </h4>
          {decision.summary || decision.prompt ? (
            <p className="text-xs text-[var(--muse-text-secondary)]">
              {decision.summary ?? decision.prompt}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex items-start gap-2 rounded-[var(--muse-radius-md)] border border-[var(--status-amber-500)]/30 bg-[var(--status-amber-500)]/10 px-3 py-2 text-xs text-[var(--status-amber-500)]">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          This value will be sent directly to{' '}
          <strong className="font-mono">{activeServer?.baseUrl ?? 'your active Hermes server'}</strong>{' '}
          ({activeServer?.name ?? 'Server'}). Never enter credentials for an untrusted host.
        </span>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type={isCode ? 'text' : 'password'}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={isCode ? 'Verification code' : 'Enter password or secret'}
          aria-label={decision.label ?? 'Secret input'}
          autoComplete="off"
          className="min-h-11 flex-1 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3.5 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
        />
        <Button type="submit" variant="primary" disabled={busy || !value.trim()}>
          Submit
        </Button>
      </div>
    </form>
  );
}

export function ConnectionRequestCard({ connection }: ConnectionRequestCardProps) {
  const [busy, setBusy] = useState(false);

  const handleRespond = async (accepted: boolean) => {
    setBusy(true);
    try {
      await respondToConnection(connection.op_id, {
        status: accepted ? 'completed' : 'cancelled',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[var(--muse-radius-card)] border border-[var(--brand-violet-500)]/40 bg-[var(--muse-surface)] p-4 shadow-md space-y-3">
      <div className="flex items-start gap-2.5">
        <Link2 className="mt-0.5 h-5 w-5 shrink-0 text-[var(--brand-violet-500)]" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-semibold text-[var(--muse-text-primary)]">
            Account Connection Requested
          </h4>
          <p className="text-xs text-[var(--muse-text-secondary)]">
            Authorize the requested app integration to continue this turn.
          </p>
        </div>
      </div>

      <div className="space-y-2">
        {connection.targets.map((target) => (
          <div
            key={target.name}
            className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3"
          >
            <div className="min-w-0">
              <div className="text-sm font-medium text-[var(--muse-text-primary)]">
                {target.display ?? target.name}
              </div>
              {target.description || target.detail ? (
                <div className="text-xs text-[var(--muse-text-secondary)]">
                  {target.description ?? target.detail}
                </div>
              ) : null}
            </div>
            {target.connect_url ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => window.open(target.connect_url, '_blank', 'noopener,noreferrer')}
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                Connect
              </Button>
            ) : null}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void handleRespond(false)}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void handleRespond(true)}>
          I&apos;ve Connected
        </Button>
      </div>
    </div>
  );
}

export function DecisionCard({ decision, onMintApprovalToken }: DecisionCardProps) {
  const [commandExpanded, setCommandExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [denyDialogOpen, setDenyDialogOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const kind = decision.kind.toLowerCase();
  if (kind === 'clarify') {
    return <ClarifyForm decision={decision} />;
  }
  if (
    kind === 'sudo' ||
    kind === 'secret' ||
    kind === 'vault.unlock_prompt' ||
    kind === 'vault.code'
  ) {
    return <SecretPromptCard decision={decision} />;
  }

  const rawCommand = decision.command?.trim();
  const risk = decision.risk?.toLowerCase();
  const title = decision.title ?? decision.tool_name ?? decision.tool ?? 'Approval Needed';

  const handleCopyCommand = async () => {
    if (!rawCommand) return;
    try {
      await navigator.clipboard.writeText(rawCommand);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDecision = async (
    choice: 'allow_once' | 'allow_always' | 'deny',
    reason?: string,
  ) => {
    setBusy(true);
    setErrorMessage(null);
    try {
      await respondToDecision(
        decision,
        choice,
        reason,
        onMintApprovalToken ? { mintApprovalToken: onMintApprovalToken } : undefined,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to submit decision');
    } finally {
      setBusy(false);
    }
  };

  const handleDenyClick = () => {
    if (isAccessOrNetworkDecision(decision)) {
      setDenyDialogOpen(true);
    } else {
      void handleDecision('deny');
    }
  };

  return (
    <div className="rounded-[var(--muse-radius-card)] border border-[var(--status-amber-500)]/45 bg-[var(--muse-surface)] p-4 shadow-md space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <ShieldAlert
            className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-amber-500)]"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-semibold text-[var(--muse-text-primary)]">{title}</h4>
              {risk ? (
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                    risk === 'high'
                      ? 'bg-[var(--status-red-500)]/15 text-[var(--status-red-500)]'
                      : 'bg-[var(--status-amber-500)]/15 text-[var(--status-amber-500)]'
                  }`}
                >
                  {risk} risk
                </span>
              ) : null}
            </div>
            {decision.summary || decision.description ? (
              <p className="text-xs leading-relaxed text-[var(--muse-text-secondary)]">
                {decision.summary ?? decision.description}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {/* Collapsible & Copyable Raw Command */}
      {rawCommand ? (
        <div className="overflow-hidden rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)]">
          <div className="flex items-center justify-between px-3 py-1">
            <button
              type="button"
              onClick={() => setCommandExpanded((prev) => !prev)}
              className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)] cursor-pointer"
            >
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Command</span>
              {commandExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleCopyCommand()}
              className="inline-flex min-h-11 items-center gap-1.5 px-2 text-xs text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)] cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[var(--status-green-500)]" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy
                </>
              )}
            </button>
          </div>
          <pre
            className={`overflow-x-auto border-t border-[var(--muse-border)] px-3 py-2.5 font-mono text-xs text-[var(--muse-text-primary)] ${
              commandExpanded ? 'whitespace-pre-wrap break-all' : 'truncate'
            }`}
          >
            {rawCommand}
          </pre>
        </div>
      ) : null}

      {/* Decision Action Buttons */}
      {errorMessage ? (
        <div
          role="alert"
          className="rounded-[var(--muse-radius-md)] border border-[var(--status-red-500)]/40 bg-[var(--status-red-500)]/10 px-3 py-2 text-xs text-[var(--status-red-500)]"
        >
          {errorMessage}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button
          variant="primary"
          size="sm"
          disabled={busy}
          onClick={() => void handleDecision('allow_once')}
        >
          Allow Once
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => void handleDecision('allow_once', 'session')}
        >
          Allow This Chat
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void handleDecision('allow_always')}
        >
          Always Allow
        </Button>
        <Button variant="danger" size="sm" disabled={busy} onClick={handleDenyClick}>
          Deny
        </Button>
      </div>

      <AccessDenyReasonDialog
        open={denyDialogOpen}
        onOpenChange={setDenyDialogOpen}
        title={title}
        onConfirm={(reason) => void handleDecision('deny', reason || undefined)}
      />
    </div>
  );
}
