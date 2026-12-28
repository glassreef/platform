import {
  Activity,
  CheckCircle2,
  Flag,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import type {
  CommonsInstanceHealthResponse,
  CommonsInternalFlagDto,
  CommonsOperatorProposalDto,
} from '@glassreef/core/store';
import {
  approveCommonsProposalAction,
  createCommonsFlagAction,
  createCommonsProposalAction,
  fetchCommonsFlags,
  fetchCommonsHealth,
  fetchCommonsProposals,
  rejectCommonsProposalAction,
} from '@glassreef/core/store';

interface CommonsOperatorOpsSectionProps {
  readonly onNotice: (msg: string) => void;
  readonly onError: (msg: string | null) => void;
}

const PROPOSAL_CATEGORIES = [
  { value: 'domain_block', label: 'Domain Block / Defederate' },
  { value: 'account_moderation', label: 'Account Moderation' },
  { value: 'rate_limit_tuning', label: 'Rate Limit Tuning' },
  { value: 'config_change', label: 'Instance Config Change' },
  { value: 'safety_pause', label: 'Bounded Safety Pause' },
] as const;

export function CommonsOperatorOpsSection({
  onNotice,
  onError,
}: CommonsOperatorOpsSectionProps) {
  const [health, setHealth] = useState<CommonsInstanceHealthResponse | null>(null);
  const [flags, setFlags] = useState<readonly CommonsInternalFlagDto[]>([]);
  const [proposals, setProposals] = useState<readonly CommonsOperatorProposalDto[]>([]);
  const [busy, setBusy] = useState(false);

  const [flagTarget, setFlagTarget] = useState('');
  const [flagReason, setFlagReason] = useState('');

  const [propCategory, setPropCategory] = useState<string>('domain_block');
  const [propTarget, setPropTarget] = useState('');
  const [propSummary, setPropSummary] = useState('');
  const [propEvidence, setPropEvidence] = useState('');

  const loadAll = useCallback(async () => {
    setBusy(true);
    try {
      const [h, f, p] = await Promise.all([
        fetchCommonsHealth(),
        fetchCommonsFlags(),
        fetchCommonsProposals(),
      ]);
      setHealth(h);
      setFlags(f);
      setProposals(p);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load Reef Commons Phase 4 ops data.');
    } finally {
      setBusy(false);
    }
  }, [onError]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      await loadAll();
    });
    return () => {
      active = false;
    };
  }, [loadAll]);

  const handleAttachFlag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!flagTarget.trim() || !flagReason.trim()) return;
    setBusy(true);
    onError(null);
    try {
      const created = await createCommonsFlagAction({
        target_id: flagTarget.trim(),
        reason: flagReason.trim(),
      });
      setFlagTarget('');
      setFlagReason('');
      onNotice(`Attached inert internal flag ${created.flag_id} (no distribution effect).`);
      await loadAll();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to attach internal flag.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!propTarget.trim() || !propSummary.trim()) return;
    setBusy(true);
    onError(null);
    try {
      const created = await createCommonsProposalAction({
        category: propCategory,
        target: propTarget.trim(),
        summary: propSummary.trim(),
        evidence: propEvidence.trim() || undefined,
      });
      setPropTarget('');
      setPropSummary('');
      setPropEvidence('');
      onNotice(`Staged operator proposal ${created.id} for human sign-off.`);
      await loadAll();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create operator proposal.');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveProposal = async (prop: CommonsOperatorProposalDto) => {
    setBusy(true);
    onError(null);
    try {
      const res = await approveCommonsProposalAction(prop.id);
      onNotice(`Human-signed approval ${res.human_approval_id ?? prop.id} recorded in audit log.`);
      await loadAll();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to approve operator proposal.');
    } finally {
      setBusy(false);
    }
  };

  const handleRejectProposal = async (prop: CommonsOperatorProposalDto) => {
    setBusy(true);
    onError(null);
    try {
      await rejectCommonsProposalAction(prop.id);
      onNotice(`Rejected operator proposal ${prop.id}.`);
      await loadAll();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to reject operator proposal.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 border-t border-[var(--muse-border)] pt-4">
      {/* 1. Read-Only GoToSocial Health Observation */}
      <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-[var(--muse-text-primary)]">
            <Activity className="h-4 w-4 text-emerald-400" />
            GoToSocial Instance Health (Read-Only)
          </div>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void loadAll()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Observe
          </Button>
        </div>
        {health?.ok ? (
          <div className="mt-2.5 flex flex-wrap gap-3 font-mono text-[11px] text-[var(--muse-text-secondary)]">
            <span>host: {health.uri || health.base_url}</span>
            <span>version: {health.version || 'unknown'}</span>
            <span>users: {health.stats?.user_count ?? 0}</span>
            <span>statuses: {health.stats?.status_count ?? 0}</span>
            <span>federated domains: {health.stats?.domain_count ?? 0}</span>
            <span>registrations: {health.registrations ? 'open' : 'closed'}</span>
          </div>
        ) : (
          <div className="mt-2 text-[11px] text-[var(--muse-text-muted)]">
            {health?.error || 'GoToSocial health snapshot unavailable.'}
          </div>
        )}
      </div>

      {/* 2. Inert Internal Flags (Zero Distribution Effect) */}
      <div className="space-y-2.5 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-[var(--muse-text-primary)]">
            <Flag className="h-4 w-4 text-amber-400" />
            Inert Internal Flags ({flags.length})
          </div>
          <span className="rounded bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-300">
            inert_metadata · affects_distribution=false
          </span>
        </div>
        <form onSubmit={(e) => void handleAttachFlag(e)} className="flex flex-wrap gap-2">
          <input
            type="text"
            value={flagTarget}
            onChange={(e) => setFlagTarget(e.target.value)}
            placeholder="Target ID (e.g. cdraft-1234 or @acct@domain)"
            className="min-w-[180px] flex-1 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 font-mono text-xs text-[var(--muse-text-primary)]"
          />
          <input
            type="text"
            value={flagReason}
            onChange={(e) => setFlagReason(e.target.value)}
            placeholder="Annotation reason (inert metadata only)"
            className="min-w-[220px] flex-[2] rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 text-xs text-[var(--muse-text-primary)]"
          />
          <Button type="submit" size="sm" variant="secondary" disabled={busy || !flagTarget.trim() || !flagReason.trim()}>
            Attach Flag
          </Button>
        </form>
        {flags.length > 0 ? (
          <div className="space-y-1.5">
            {flags.slice(0, 8).map((f) => (
              <div
                key={f.flag_id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--muse-border)]/60 bg-[var(--muse-bg)] px-3 py-1.5 text-[11px]"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-amber-300">{f.flag_id}</span>
                  <span className="font-mono text-[var(--muse-text-primary)]">{f.target_id}</span>
                  <span className="text-[var(--muse-text-secondary)]">{f.reason}</span>
                </div>
                <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                  {f.actor_type}:{f.actor_id}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* 3. Staged Server-Operator Proposals (Human Sign-Off Required) */}
      <div className="space-y-3 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-[var(--muse-text-primary)]">
            <ShieldAlert className="h-4 w-4 text-[var(--brand-violet-300)]" />
            Staged Server-Operator Proposals ({proposals.length})
          </div>
          <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
            observe → propose → human-signed decision
          </span>
        </div>

        <form onSubmit={(e) => void handleCreateProposal(e)} className="grid gap-2 md:grid-cols-2">
          <select
            value={propCategory}
            onChange={(e) => setPropCategory(e.target.value)}
            className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 text-xs text-[var(--muse-text-primary)]"
          >
            {PROPOSAL_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={propTarget}
            onChange={(e) => setPropTarget(e.target.value)}
            placeholder="Target (e.g. spam.example or GTS setting)"
            className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 font-mono text-xs text-[var(--muse-text-primary)]"
          />
          <input
            type="text"
            value={propSummary}
            onChange={(e) => setPropSummary(e.target.value)}
            placeholder="Proposed action summary"
            className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 text-xs text-[var(--muse-text-primary)] md:col-span-2"
          />
          <div className="flex gap-2 md:col-span-2">
            <input
              type="text"
              value={propEvidence}
              onChange={(e) => setPropEvidence(e.target.value)}
              placeholder="Supporting evidence (optional)"
              className="flex-1 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 text-xs text-[var(--muse-text-primary)]"
            />
            <Button type="submit" size="sm" variant="secondary" disabled={busy || !propTarget.trim() || !propSummary.trim()}>
              Stage Proposal
            </Button>
          </div>
        </form>

        {proposals.length > 0 ? (
          <div className="space-y-2">
            {proposals.slice(0, 10).map((p) => (
              <div
                key={p.id}
                className="space-y-1.5 rounded border border-[var(--muse-border)]/70 bg-[var(--muse-bg)] p-3 text-[11px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-[var(--muse-text-primary)]">{p.id}</span>
                    <span className="rounded bg-[var(--brand-violet-500)]/15 px-1.5 py-0.5 font-mono text-[10px] text-[var(--brand-violet-300)]">
                      {p.category}
                    </span>
                    <span className="font-mono text-[var(--muse-text-secondary)]">{p.target}</span>
                  </div>
                  <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                    {p.status}
                    {p.human_approval_id ? ` · ${p.human_approval_id}` : ''}
                  </span>
                </div>
                <div className="text-[var(--muse-text-primary)]">{p.summary}</div>
                {p.evidence ? (
                  <div className="text-[10px] text-[var(--muse-text-muted)]">Evidence: {p.evidence}</div>
                ) : null}
                {p.status === 'pending_human_signoff' ? (
                  <div className="flex justify-end gap-2 pt-1">
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void handleRejectProposal(p)}>
                      <XCircle className="mr-1 h-3.5 w-3.5" />
                      Reject
                    </Button>
                    <Button size="sm" variant="primary" disabled={busy} onClick={() => void handleApproveProposal(p)}>
                      <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                      Sign &amp; Approve
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
