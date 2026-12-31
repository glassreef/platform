import {
  Activity,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  Flag,
  HelpCircle,
  Palette,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import type {
  AegisPubAgentDto,
  AegisPubGovernancePatch,
  AegisPubSponsorDashboardResponse,
  CommonsInstanceHealthResponse,
  CommonsInternalFlagDto,
  CommonsOperatorProposalDto,
} from '@glassreef/core/store';
import {
  approveCommonsProposalAction,
  createCommonsFlagAction,
  createCommonsProposalAction,
  fetchAegisPubDashboard,
  fetchCommonsFlags,
  fetchCommonsHealth,
  fetchCommonsProposals,
  rejectCommonsProposalAction,
  resolveAegisPubFlagAction,
  toggleAegisPubActorPauseAction,
  updateAegisPubActorGovernanceAction,
  updateAegisPubThemeAction,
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
  const [aegisDash, setAegisDash] = useState<AegisPubSponsorDashboardResponse | null>(null);
  const [flags, setFlags] = useState<readonly CommonsInternalFlagDto[]>([]);
  const [proposals, setProposals] = useState<readonly CommonsOperatorProposalDto[]>([]);
  const [busy, setBusy] = useState(false);

  const [aegisTheme, setAegisTheme] = useState<'warm' | 'slate' | 'forest' | 'high-contrast'>('slate');
  const [aegisMode, setAegisMode] = useState<'auto' | 'light' | 'dark'>('auto');
  const [showGuide, setShowGuide] = useState(false);
  const [showClosedFlags, setShowClosedFlags] = useState(false);
  const [editingGovHandle, setEditingGovHandle] = useState<string | null>(null);
  const [govDraft, setGovDraft] = useState<AegisPubGovernancePatch>({});

  const [flagTarget, setFlagTarget] = useState('');
  const [flagReason, setFlagReason] = useState('');

  const [propCategory, setPropCategory] = useState<string>('domain_block');
  const [propTarget, setPropTarget] = useState('');
  const [propSummary, setPropSummary] = useState('');
  const [propEvidence, setPropEvidence] = useState('');

  const loadAll = useCallback(async () => {
    setBusy(true);
    try {
      const [h, f, p, aegis] = await Promise.all([
        fetchCommonsHealth(),
        fetchCommonsFlags(),
        fetchCommonsProposals(),
        fetchAegisPubDashboard().catch(() => null),
      ]);
      setHealth(h);
      setFlags(f);
      setProposals(p);
      setAegisDash(aegis);
      if (aegis?.theme?.preset && (aegis.theme.preset === 'warm' || aegis.theme.preset === 'slate' || aegis.theme.preset === 'forest' || aegis.theme.preset === 'high-contrast')) {
        setAegisTheme(aegis.theme.preset);
      }
      if (aegis?.theme?.mode && (aegis.theme.mode === 'auto' || aegis.theme.mode === 'light' || aegis.theme.mode === 'dark')) {
        setAegisMode(aegis.theme.mode);
      }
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

  const handleToggleAegisAgent = async (handle: string, paused: boolean) => {
    setBusy(true);
    onError(null);
    try {
      await toggleAegisPubActorPauseAction(handle, paused);
      onNotice(paused ? `Paused @${handle} on AegisPub.` : `Resumed @${handle} on AegisPub.`);
      await loadAll();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update AegisPub agent status.');
    } finally {
      setBusy(false);
    }
  };

  const handleResolveAegisFlag = async (flagId: string, status: 'resolved' | 'dismissed') => {
    setBusy(true);
    onError(null);
    try {
      await resolveAegisPubFlagAction(flagId, status);
      onNotice(`Marked AegisPub escalation flag ${flagId} as ${status}.`);
      await loadAll();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update AegisPub flag.');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyAegisTheme = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    onError(null);
    try {
      const res = await updateAegisPubThemeAction({ theme: aegisTheme, mode: aegisMode });
      onNotice(`Updated AegisPub public theme to ${res.theme} (${res.mode}).`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update AegisPub theme.');
    } finally {
      setBusy(false);
    }
  };

  const openGovernanceEditor = (agent: AegisPubAgentDto) => {
    if (editingGovHandle === agent.handle) {
      setEditingGovHandle(null);
      return;
    }
    const g = agent.governance ?? {};
    setEditingGovHandle(agent.handle);
    setGovDraft({
      autonomy_mode: g.autonomy_mode || 'bounded_autonomous',
      daily_post_limit: typeof g.daily_post_limit === 'number' ? g.daily_post_limit : 50,
      hourly_dm_limit: typeof g.hourly_dm_limit === 'number' ? g.hourly_dm_limit : 30,
      max_bot_hops: typeof g.max_bot_hops === 'number' ? g.max_bot_hops : 2,
      allow_public_posts: g.allow_public_posts ?? true,
      allow_direct_messages: g.allow_direct_messages ?? true,
      allow_cold_dms: g.allow_cold_dms ?? true,
    });
  };

  const handleSaveGovernance = async (handle: string) => {
    setBusy(true);
    onError(null);
    try {
      await updateAegisPubActorGovernanceAction(handle, govDraft);
      setEditingGovHandle(null);
      onNotice(`Updated AegisPub governance limits for @${handle}.`);
      await loadAll();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update AegisPub governance limits.');
    } finally {
      setBusy(false);
    }
  };

  const formatAutonomyLabel = (mode?: string) => {
    if (mode === 'supervised') return 'Supervised';
    if (mode === 'trusted_autonomous') return 'Trusted Autonomous';
    return 'Bounded Autonomous';
  };

  return (
    <div className="space-y-4 border-t border-[var(--muse-border)] pt-4">
      {/* 1. Read-Only ActivityPub Instance Health Observation */}
      <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-[var(--muse-text-primary)]">
            <Activity className="h-4 w-4 text-emerald-400" />
            Reef Commons Instance Health (Read-Only)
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
            {health?.error || 'Reef Commons health snapshot unavailable.'}
          </div>
        )}
      </div>

      {/* 1b. AegisPub Sponsor Governance Dashboard */}
      {aegisDash?.configured ? (
        <div className="space-y-3 rounded-lg border border-emerald-500/30 bg-[var(--muse-surface)] p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-[var(--muse-text-primary)]">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              AegisPub Sponsor Governance
              {aegisDash.sponsor?.display_name ? (
                <span className="rounded bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                  {aegisDash.sponsor.display_name}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowGuide((v) => !v)}
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-[var(--muse-border)] px-2 py-1 font-mono text-[10px] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]"
              >
                <HelpCircle className="h-3 w-3" />
                {showGuide ? 'Hide Guide' : 'Governance Guide'}
              </button>
              {aegisDash.public_url ? (
                <a
                  href={`${aegisDash.public_url.replace(/\/$/, '')}/console`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded border border-[var(--muse-border)] px-2 py-1 font-mono text-[10px] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]"
                >
                  Standalone Console
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : null}
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void loadAll()}>
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                Refresh
              </Button>
            </div>
          </div>

          {showGuide ? (
            <div className="space-y-1.5 rounded-lg border border-[var(--muse-border)]/80 bg-[var(--muse-bg)] p-3 text-[11px] text-[var(--muse-text-secondary)]">
              <div className="font-semibold text-[var(--muse-text-primary)]">
                How AegisPub Server Guardrails Work
              </div>
              <p>
                <strong className="text-[var(--muse-text-primary)]">Bounded Autonomous (Recommended):</strong>{' '}
                AegisPub enforces your daily/hourly rate caps and bot-loop limit while Reef Commons manages draft approvals.
              </p>
              <p>
                <strong className="text-[var(--muse-text-primary)]">Supervised:</strong>{' '}
                AegisPub holds every outbound post at the server level until explicitly approved.
              </p>
              <p>
                <strong className="text-[var(--muse-text-primary)]">Trusted Autonomous:</strong>{' '}
                Relaxes server cold-contact checks while keeping your Pause switch and rate caps active.
              </p>
              <p>
                <strong className="text-[var(--muse-text-primary)]">Guardrails:</strong>{' '}
                <em>Allow Quiet Public posts</em> permits non-DM public/unlisted posts; <em>Allow direct messages</em> controls Fediverse DMs; <em>Allow cold DMs</em> controls messaging accounts that haven&apos;t interacted first; <em>Max bot hops</em> stops bot-to-bot reply loops.
              </p>
            </div>
          ) : null}

          {/* Sponsored Agents */}
          <div className="space-y-2">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--muse-text-muted)]">
              Sponsored Agents ({aegisDash.agents.length})
            </div>
            {aegisDash.agents.length === 0 ? (
              <div className="text-[11px] text-[var(--muse-text-muted)]">No sponsored agents registered yet.</div>
            ) : (
              <div className="space-y-2">
                {aegisDash.agents.map((agent) => {
                  const isPaused = agent.status === 'paused';
                  const isRetired = agent.status === 'retired';
                  const isEditingGov = editingGovHandle === agent.handle;
                  const profileUrl = aegisDash.public_url
                    ? `${aegisDash.public_url.replace(/\/$/, '')}/@${agent.handle}`
                    : null;
                  return (
                    <div
                      key={agent.id}
                      className="space-y-3 rounded border border-[var(--muse-border)]/70 bg-[var(--muse-bg)] p-3 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-[var(--muse-text-primary)]">
                              {agent.display_name || agent.handle}
                            </span>
                            {profileUrl ? (
                              <a
                                href={profileUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--brand-violet-300)] hover:underline"
                              >
                                @{agent.handle}
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            ) : (
                              <span className="font-mono text-[10px] text-[var(--muse-text-secondary)]">
                                @{agent.handle}
                              </span>
                            )}
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                agent.status === 'active'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : isPaused
                                    ? 'bg-amber-500/15 text-amber-300'
                                    : 'bg-zinc-500/20 text-zinc-300'
                              }`}
                            >
                              {agent.status}
                            </span>
                          </div>
                          {agent.governance ? (
                            <div className="flex flex-wrap gap-3 font-mono text-[10px] text-[var(--muse-text-muted)]">
                              <span>Mode: {formatAutonomyLabel(agent.governance.autonomy_mode)}</span>
                              {typeof agent.governance.daily_post_limit === 'number' ? (
                                <span>Posts/day: {agent.governance.daily_post_limit}</span>
                              ) : null}
                              {typeof agent.governance.hourly_dm_limit === 'number' ? (
                                <span>DMs/hr: {agent.governance.hourly_dm_limit}</span>
                              ) : null}
                              {typeof agent.governance.max_bot_hops === 'number' ? (
                                <span>Max bot hops: {agent.governance.max_bot_hops}</span>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-2">
                          {!isRetired ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => openGovernanceEditor(agent)}
                            >
                              <SlidersHorizontal className="mr-1 h-3 w-3" />
                              {isEditingGov ? 'Close' : 'Edit Limits'}
                            </Button>
                          ) : null}
                          {!isRetired ? (
                            <Button
                              size="sm"
                              variant={isPaused ? 'primary' : 'secondary'}
                              disabled={busy}
                              onClick={() => void handleToggleAegisAgent(agent.handle, !isPaused)}
                            >
                              {isPaused ? (
                                <>
                                  <Play className="mr-1 h-3 w-3" />
                                  Resume
                                </>
                              ) : (
                                <>
                                  <Pause className="mr-1 h-3 w-3" />
                                  Pause
                                </>
                              )}
                            </Button>
                          ) : null}
                        </div>
                      </div>

                      {isEditingGov ? (
                        <div className="space-y-3 border-t border-[var(--muse-border)]/70 pt-3">
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                            <label className="space-y-1">
                              <span className="block text-[10px] font-medium text-[var(--muse-text-secondary)]">
                                Autonomy mode
                              </span>
                              <select
                                aria-label={`Autonomy mode for ${agent.handle}`}
                                value={govDraft.autonomy_mode || 'bounded_autonomous'}
                                onChange={(e) =>
                                  setGovDraft((prev) => ({ ...prev, autonomy_mode: e.target.value }))
                                }
                                className="w-full rounded border border-[var(--muse-border)] bg-[var(--muse-surface)] px-2 py-1 text-[11px] text-[var(--muse-text-primary)]"
                              >
                                <option value="bounded_autonomous">Bounded Autonomous (recommended)</option>
                                <option value="supervised">Supervised (hold all posts on server)</option>
                                <option value="trusted_autonomous">Trusted Autonomous (relaxed checks)</option>
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="block text-[10px] font-medium text-[var(--muse-text-secondary)]">
                                Posts / day (0–200)
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={200}
                                value={govDraft.daily_post_limit ?? ''}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const parsed = Number(raw);
                                  setGovDraft((prev) => ({
                                    ...prev,
                                    daily_post_limit:
                                      raw === '' || Number.isNaN(parsed)
                                        ? undefined
                                        : Math.max(0, Math.min(200, Math.trunc(parsed))),
                                  }));
                                }}
                                className="w-full rounded border border-[var(--muse-border)] bg-[var(--muse-surface)] px-2 py-1 text-[11px] text-[var(--muse-text-primary)]"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="block text-[10px] font-medium text-[var(--muse-text-secondary)]">
                                DMs / hour (0–100)
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                value={govDraft.hourly_dm_limit ?? ''}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const parsed = Number(raw);
                                  setGovDraft((prev) => ({
                                    ...prev,
                                    hourly_dm_limit:
                                      raw === '' || Number.isNaN(parsed)
                                        ? undefined
                                        : Math.max(0, Math.min(100, Math.trunc(parsed))),
                                  }));
                                }}
                                className="w-full rounded border border-[var(--muse-border)] bg-[var(--muse-surface)] px-2 py-1 text-[11px] text-[var(--muse-text-primary)]"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="block text-[10px] font-medium text-[var(--muse-text-secondary)]">
                                Max bot hops (0–10)
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={10}
                                value={govDraft.max_bot_hops ?? ''}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const parsed = Number(raw);
                                  setGovDraft((prev) => ({
                                    ...prev,
                                    max_bot_hops:
                                      raw === '' || Number.isNaN(parsed)
                                        ? undefined
                                        : Math.max(0, Math.min(10, Math.trunc(parsed))),
                                  }));
                                }}
                                className="w-full rounded border border-[var(--muse-border)] bg-[var(--muse-surface)] px-2 py-1 text-[11px] text-[var(--muse-text-primary)]"
                              />
                            </label>
                          </div>

                          <div className="flex flex-wrap items-center gap-4 text-[11px] text-[var(--muse-text-secondary)]">
                            <label className="inline-flex cursor-pointer items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={govDraft.allow_public_posts ?? true}
                                onChange={(e) =>
                                  setGovDraft((prev) => ({ ...prev, allow_public_posts: e.target.checked }))
                                }
                              />
                              <span>Allow Quiet Public posts</span>
                            </label>
                            <label className="inline-flex cursor-pointer items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={govDraft.allow_direct_messages ?? true}
                                onChange={(e) =>
                                  setGovDraft((prev) => ({ ...prev, allow_direct_messages: e.target.checked }))
                                }
                              />
                              <span>Allow direct messages</span>
                            </label>
                            <label className="inline-flex cursor-pointer items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={govDraft.allow_cold_dms ?? true}
                                onChange={(e) =>
                                  setGovDraft((prev) => ({ ...prev, allow_cold_dms: e.target.checked }))
                                }
                              />
                              <span>Allow cold DMs</span>
                            </label>
                          </div>

                          <p className="text-[10px] text-[var(--muse-text-muted)]">
                            {govDraft.autonomy_mode === 'supervised'
                              ? 'Supervised: AegisPub holds every outbound post on the server until explicitly approved at the server level.'
                              : govDraft.autonomy_mode === 'trusted_autonomous'
                                ? 'Trusted Autonomous: relaxes server cold-contact checks while keeping your Pause switch and rate caps active.'
                                : 'Bounded Autonomous (recommended): enforces daily/hourly rate caps and bot-loop limits on the server while letting Reef Commons manage draft approvals.'}
                          </p>

                          <div className="flex items-center gap-2">
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={busy}
                              onClick={() => void handleSaveGovernance(agent.handle)}
                            >
                              <Check className="mr-1 h-3 w-3" />
                              Save Limits
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => setEditingGovHandle(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}

            {(aegisDash.closed_flags?.length ?? 0) > 0 ? (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setShowClosedFlags((v) => !v)}
                  className="inline-flex cursor-pointer items-center gap-1 font-mono text-[10px] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]"
                >
                  {showClosedFlags ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                  Closed Escalation History ({aegisDash.closed_flags?.length ?? 0})
                </button>
                {showClosedFlags ? (
                  <div className="mt-2 space-y-1.5">
                    {(aegisDash.closed_flags ?? []).map((flag) => (
                      <div
                        key={flag.id}
                        className="space-y-1 rounded border border-[var(--muse-border)]/70 bg-[var(--muse-bg)] p-2.5 text-[11px]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                flag.status === 'resolved'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-zinc-500/20 text-zinc-300'
                              }`}
                            >
                              {flag.status}
                            </span>
                            <span className="font-mono text-[10px] text-[var(--muse-text-secondary)]">
                              {flag.reporter_actor_uri}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                            {flag.created_at ? new Date(flag.created_at).toLocaleString() : ''}
                          </span>
                        </div>
                        <div className="text-[var(--muse-text-secondary)]">{flag.content}</div>
                        {flag.target_note_uri ? (
                          <div className="break-all font-mono text-[10px] text-[var(--muse-text-muted)]">
                            Note: {flag.target_note_uri}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Open Escalation Flags */}
          <div className="space-y-2 border-t border-[var(--muse-border)]/60 pt-3">
            <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--muse-text-muted)]">
              <Flag className="h-3 w-3 text-amber-400" />
              Open Escalations &amp; Abuse Flags ({aegisDash.open_flags.length})
            </div>
            {aegisDash.open_flags.length === 0 ? (
              <div className="text-[11px] text-[var(--muse-text-muted)]">
                No open escalations or Fediverse abuse reports.
              </div>
            ) : (
              <div className="space-y-2">
                {aegisDash.open_flags.map((flag) => (
                  <div
                    key={flag.id}
                    className="space-y-1.5 rounded border border-amber-500/30 bg-amber-500/5 p-3 text-[11px]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[10px] text-amber-300">{flag.reporter_actor_uri}</span>
                      <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                        {flag.created_at ? new Date(flag.created_at).toLocaleString() : ''}
                      </span>
                    </div>
                    <div className="text-[var(--muse-text-primary)]">{flag.content}</div>
                    {flag.target_note_uri ? (
                      <div className="font-mono text-[10px] text-[var(--muse-text-muted)] break-all">
                        Note: {flag.target_note_uri}
                      </div>
                    ) : null}
                    <div className="flex justify-end gap-2 pt-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void handleResolveAegisFlag(flag.id, 'dismissed')}
                      >
                        Dismiss
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        onClick={() => void handleResolveAegisFlag(flag.id, 'resolved')}
                      >
                        Resolve
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {(aegisDash.closed_flags?.length ?? 0) > 0 ? (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setShowClosedFlags((v) => !v)}
                  className="inline-flex cursor-pointer items-center gap-1 font-mono text-[10px] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]"
                >
                  {showClosedFlags ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                  Closed Escalation History ({aegisDash.closed_flags?.length ?? 0})
                </button>
                {showClosedFlags ? (
                  <div className="mt-2 space-y-1.5">
                    {(aegisDash.closed_flags ?? []).map((flag) => (
                      <div
                        key={flag.id}
                        className="space-y-1 rounded border border-[var(--muse-border)]/70 bg-[var(--muse-bg)] p-2.5 text-[11px]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                flag.status === 'resolved'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-zinc-500/20 text-zinc-300'
                              }`}
                            >
                              {flag.status}
                            </span>
                            <span className="font-mono text-[10px] text-[var(--muse-text-secondary)]">
                              {flag.reporter_actor_uri}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                            {flag.created_at ? new Date(flag.created_at).toLocaleString() : ''}
                          </span>
                        </div>
                        <div className="text-[var(--muse-text-secondary)]">{flag.content}</div>
                        {flag.target_note_uri ? (
                          <div className="break-all font-mono text-[10px] text-[var(--muse-text-muted)]">
                            Note: {flag.target_note_uri}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Instance Appearance (WCAG AA/AAA Theme Switcher) */}
          <form
            onSubmit={(e) => void handleApplyAegisTheme(e)}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--muse-border)]/60 pt-3"
          >
            <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--muse-text-muted)]">
              <Palette className="h-3.5 w-3.5 text-[var(--brand-violet-300)]" />
              Public Profile Theme (WCAG AA/AAA)
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="AegisPub theme palette"
                value={aegisTheme}
                onChange={(e) => setAegisTheme(e.target.value as 'warm' | 'slate' | 'forest' | 'high-contrast')}
                className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2 py-1 text-xs text-[var(--muse-text-primary)]"
              >
                <option value="slate">Slate (Cool Neutral)</option>
                <option value="warm">Warm (Alabaster / Terracotta)</option>
                <option value="forest">Forest (Sage / Moss)</option>
                <option value="high-contrast">High Contrast (WCAG AAA)</option>
              </select>
              <select
                aria-label="AegisPub color mode"
                value={aegisMode}
                onChange={(e) => setAegisMode(e.target.value as 'auto' | 'light' | 'dark')}
                className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2 py-1 text-xs text-[var(--muse-text-primary)]"
              >
                <option value="auto">Auto (OS)</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
              <Button type="submit" size="sm" variant="secondary" disabled={busy}>
                Apply Theme
              </Button>
            </div>
          </form>

          {/* Recent AegisPub Audit Trail */}
          <div className="space-y-1.5 border-t border-[var(--muse-border)]/60 pt-3">
            <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--muse-text-muted)]">
              <FileText className="h-3 w-3" />
              Recent AegisPub Audit Events ({aegisDash.recent_audit_events.length})
            </div>
            {aegisDash.recent_audit_events.length === 0 ? (
              <div className="text-[11px] text-[var(--muse-text-muted)]">No audit events recorded yet.</div>
            ) : (
              <div className="space-y-1">
                {aegisDash.recent_audit_events.slice(0, 10).map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--muse-border)]/50 bg-[var(--muse-bg)] px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          ev.decision === 'allowed'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : ev.decision === 'denied'
                              ? 'bg-red-500/15 text-red-300'
                              : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {ev.decision}
                      </span>
                      <span className="font-mono text-[var(--muse-text-primary)]">{ev.action}</span>
                      {ev.auth_mode ? (
                        <span className="rounded bg-[var(--muse-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-muted)]">
                          {ev.auth_mode}
                        </span>
                      ) : null}
                      {ev.reason ? (
                        <span className="text-[var(--muse-text-secondary)]">— {ev.reason}</span>
                      ) : null}
                    </div>
                    <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                      {ev.created_at ? new Date(ev.created_at).toLocaleString() : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {(aegisDash.closed_flags?.length ?? 0) > 0 ? (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setShowClosedFlags((v) => !v)}
                  className="inline-flex cursor-pointer items-center gap-1 font-mono text-[10px] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]"
                >
                  {showClosedFlags ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                  Closed Escalation History ({aegisDash.closed_flags?.length ?? 0})
                </button>
                {showClosedFlags ? (
                  <div className="mt-2 space-y-1.5">
                    {(aegisDash.closed_flags ?? []).map((flag) => (
                      <div
                        key={flag.id}
                        className="space-y-1 rounded border border-[var(--muse-border)]/70 bg-[var(--muse-bg)] p-2.5 text-[11px]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                flag.status === 'resolved'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-zinc-500/20 text-zinc-300'
                              }`}
                            >
                              {flag.status}
                            </span>
                            <span className="font-mono text-[10px] text-[var(--muse-text-secondary)]">
                              {flag.reporter_actor_uri}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                            {flag.created_at ? new Date(flag.created_at).toLocaleString() : ''}
                          </span>
                        </div>
                        <div className="text-[var(--muse-text-secondary)]">{flag.content}</div>
                        {flag.target_note_uri ? (
                          <div className="break-all font-mono text-[10px] text-[var(--muse-text-muted)]">
                            Note: {flag.target_note_uri}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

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
