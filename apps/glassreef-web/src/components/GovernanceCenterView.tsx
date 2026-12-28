import {
  AlertTriangle,
  Brain,
  Building2,
  CheckCircle2,
  Download,
  FileCheck2,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  MessageSquare,
  Play,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import { RemoteMcpPanel } from '@glassreef/ui/features/companions';
import type {
  AuditEventDto,
  CardProofBundleDto,
  CloudMemoryEntryDto,
  CloudSandboxJobDto,
  CloudSkillDto,
  DmzChannelSummaryDto,
  FactoryIncidentDto,
  FactoryProposalDto,
  FederationPeerDto,
  RemoteMcpServerDto,
} from '@glassreef/core/lib/network/cloud-studio-client';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  acceptPeeringInviteAction,
  addCloudMemoryAction,
  approveCloudSkillAction,
  createPeeringInviteAction,
  exportAuditToGcsAction,
  fetchAuditEvents,
  fetchCardProofBundle,
  fetchCloudMemories,
  fetchCloudSkills,
  fetchDmzChannels,
  fetchFactoryGovernance,
  fetchFederationPeers,
  fetchRemoteMcpServers,
  pollCloudSandboxAction,
  revokeFederationPeerAction,
  rollbackCloudSkillAction,
  runCloudCuratorAction,
  runCloudSandboxAction,
} from '@glassreef/core/store';
import { DmzChannelPanel } from './DmzChannelPanel';

type GovernanceTab =
  | 'skills'
  | 'incidents'
  | 'memory'
  | 'sandbox'
  | 'mcp'
  | 'audit'
  | 'dmz'
  | 'federation';

export function GovernanceCenterView() {
  const [tab, setTab] = useState<GovernanceTab>('skills');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Skills
  const [skills, setSkills] = useState<readonly CloudSkillDto[]>([]);
  const [selectedSkill, setSelectedSkill] = useState<CloudSkillDto | null>(null);
  const [skillBusy, setSkillBusy] = useState<string | null>(null);

  // Incidents & Proposals
  const [incidents, setIncidents] = useState<readonly FactoryIncidentDto[]>([]);
  const [proposals, setProposals] = useState<readonly FactoryProposalDto[]>([]);

  // Memory
  const [memories, setMemories] = useState<readonly CloudMemoryEntryDto[]>([]);
  const [memQuery, setMemQuery] = useState('');
  const [newMemTier, setNewMemTier] = useState('semantic');
  const [newMemContent, setNewMemContent] = useState('');

  // Sandbox
  const [sandboxCmd, setSandboxCmd] = useState('python3 --version && pytest --version');
  const [sandboxRepo, setSandboxRepo] = useState('');
  const [sandboxBusy, setSandboxBusy] = useState(false);
  const [sandboxJob, setSandboxJob] = useState<CloudSandboxJobDto | null>(null);

  // Remote MCP OAuth 2.1
  const [mcpServers, setMcpServers] = useState<readonly RemoteMcpServerDto[]>([]);

  // Audit & Proof Ledger
  const [auditEvents, setAuditEvents] = useState<readonly AuditEventDto[]>([]);
  const [auditChainValid, setAuditChainValid] = useState<boolean>(true);
  const [auditBusy, setAuditBusy] = useState(false);
  const [proofCardId, setProofCardId] = useState('REEF-101');
  const [proofBundle, setProofBundle] = useState<CardProofBundleDto | null>(null);

  // Tier-1 DMZ Channels (Pluggable Social & Group Chat Adapters)
  const [dmzChannels, setDmzChannels] = useState<readonly DmzChannelSummaryDto[]>([]);
  const [activeDmzChannelId, setActiveDmzChannelId] = useState<string>('commons');

  // Direct Fleet Peering (Tier-2 Advanced)
  const [peers, setPeers] = useState<readonly FederationPeerDto[]>([]);
  const [agentCardUrl, setAgentCardUrl] = useState('');
  const [webhookBaseUrl, setWebhookBaseUrl] = useState('');
  const [generatedInvite, setGeneratedInvite] = useState<string | null>(null);
  const [acceptTokenInput, setAcceptTokenInput] = useState('');
  const [fedBusy, setFedBusy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [sk, gov, mem, mcp, aud, fedRes, dmzList] = await Promise.all([
        fetchCloudSkills(),
        fetchFactoryGovernance(),
        fetchCloudMemories(),
        fetchRemoteMcpServers(),
        fetchAuditEvents(),
        fetchFederationPeers(),
        fetchDmzChannels().catch(() => []),
      ]);
      setSkills(sk);
      setIncidents(gov.incidents);
      setProposals(gov.proposals);
      setMemories(mem);
      setMcpServers(mcp);
      setAuditEvents(aud.events);
      setAuditChainValid(aud.chain_valid);
      setPeers(fedRes.peers);
      setAgentCardUrl(fedRes.agent_card_url);
      setWebhookBaseUrl(fedRes.webhook_base_url);
      setDmzChannels(dmzList);
      const firstDmz = dmzList[0];
      if (firstDmz && !dmzList.some((c) => c.channel_id === activeDmzChannelId)) {
        setActiveDmzChannelId(firstDmz.channel_id);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load cloud governance data.');
    } finally {
      setLoading(false);
    }
  }, [activeDmzChannelId]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      fetchCloudSkills(),
      fetchFactoryGovernance(),
      fetchCloudMemories(),
      fetchRemoteMcpServers(),
      fetchAuditEvents(),
      fetchFederationPeers(),
      fetchDmzChannels().catch(() => []),
    ])
      .then(([sk, gov, mem, mcp, aud, fedRes, dmzList]) => {
        if (cancelled) return;
        setSkills(sk);
        setIncidents(gov.incidents);
        setProposals(gov.proposals);
        setMemories(mem);
        setMcpServers(mcp);
        setAuditEvents(aud.events);
        setAuditChainValid(aud.chain_valid);
        setPeers(fedRes.peers);
        setAgentCardUrl(fedRes.agent_card_url);
        setWebhookBaseUrl(fedRes.webhook_base_url);
        setDmzChannels(dmzList);
        const firstDmz = dmzList[0];
        if (firstDmz) {
          setActiveDmzChannelId((prev) =>
            dmzList.some((c) => c.channel_id === prev) ? prev : firstDmz.channel_id,
          );
        }
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load cloud governance data.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSkillApprove = async (name: string) => {
    setSkillBusy(name);
    setNotice(null);
    try {
      await approveCloudSkillAction(name);
      setNotice(`Approved skill "${name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approve failed.');
    } finally {
      setSkillBusy(null);
    }
  };

  const handleSkillRollback = async (name: string) => {
    setSkillBusy(name);
    setNotice(null);
    try {
      await rollbackCloudSkillAction(name);
      setNotice(`Rolled back skill "${name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rollback failed.');
    } finally {
      setSkillBusy(null);
    }
  };

  const handleRunCurator = async () => {
    setSkillBusy('__curator__');
    setNotice(null);
    try {
      await runCloudCuratorAction();
      setNotice('LangGraph Self-Review Curator completed.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Curator run failed.');
    } finally {
      setSkillBusy(null);
    }
  };

  const handleSearchMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetchCloudMemories(memQuery);
      setMemories(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Memory search failed.');
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemContent.trim()) return;
    try {
      await addCloudMemoryAction({
        tier: newMemTier,
        scope: 'tenant',
        content: newMemContent.trim(),
      });
      setNewMemContent('');
      setNotice('Saved memory entry to Neon Postgres.');
      const res = await fetchCloudMemories(memQuery);
      setMemories(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save memory.');
    }
  };

  const handleRunSandbox = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sandboxCmd.trim() || sandboxBusy) return;
    setSandboxBusy(true);
    setError(null);
    try {
      const job = await runCloudSandboxAction({
        command: sandboxCmd.trim(),
        ...(sandboxRepo.trim() ? { repo_url: sandboxRepo.trim() } : {}),
      });
      setSandboxJob(job);
      if (job.run_id && job.status === 'running') {
        const polled = await pollCloudSandboxAction(job.run_id);
        setSandboxJob(polled);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sandbox launch failed.');
    } finally {
      setSandboxBusy(false);
    }
  };

  const handleExportAuditGcs = async () => {
    setAuditBusy(true);
    setError(null);
    try {
      const res = await exportAuditToGcsAction();
      setNotice(
        `Exported ${res.manifest.record_count} hash-chained audit events to ${res.artifact_uri}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export audit batch to GCS.');
    } finally {
      setAuditBusy(false);
    }
  };

  const handleFetchProofBundle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proofCardId.trim() || auditBusy) return;
    setAuditBusy(true);
    setError(null);
    try {
      const bundle = await fetchCardProofBundle(proofCardId.trim());
      setProofBundle(bundle);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load card proof bundle.');
    } finally {
      setAuditBusy(false);
    }
  };

  const handleCreateInvite = async () => {
    setFedBusy(true);
    setError(null);
    try {
      const inv = await createPeeringInviteAction();
      setGeneratedInvite(inv.invite_token);
      setNotice(`Generated one-time peering invite (${inv.invite_id}). Share it with your peer's owner.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create peering invite.');
    } finally {
      setFedBusy(false);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acceptTokenInput.trim() || fedBusy) return;
    setFedBusy(true);
    setError(null);
    try {
      const res = await acceptPeeringInviteAction({ invite_token: acceptTokenInput.trim() });
      setAcceptTokenInput('');
      setNotice(`Peered with "${res.peer.peer_name}" (${res.peer.peer_tenant_id}). Mutual A2A & HMAC webhook trust active.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to accept peering invite.');
    } finally {
      setFedBusy(false);
    }
  };

  const handleRevokePeer = async (peer: FederationPeerDto) => {
    setFedBusy(true);
    setError(null);
    try {
      await revokeFederationPeerAction(peer.peer_id);
      setNotice(`Revoked federation trust for "${peer.peer_name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke peer.');
    } finally {
      setFedBusy(false);
    }
  };

  const totalDmzPending = dmzChannels.reduce((acc, ch) => acc + (ch.pending_count || 0), 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      {/* Desktop Grouped Vertical Governance Navigation */}
      <aside
        aria-label="Governance sections"
        className="hidden w-60 shrink-0 flex-col gap-5 overflow-y-auto border-r border-[var(--glassreef-glass-border)] bg-[var(--muse-surface)]/45 p-3.5 md:flex"
      >
        <div className="space-y-1">
          <p className="px-2.5 pb-1 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muse-text-muted)]">
            Agent Intelligence
          </p>
          <GovNavButton
            active={tab === 'skills'}
            icon={<Sparkles className="h-3.5 w-3.5" />}
            label="Skills Registry"
            count={skills.length}
            onClick={() => setTab('skills')}
          />
          <GovNavButton
            active={tab === 'incidents'}
            icon={<AlertTriangle className="h-3.5 w-3.5" />}
            label="Learning & Proposals"
            count={incidents.length + proposals.length}
            onClick={() => setTab('incidents')}
          />
          <GovNavButton
            active={tab === 'memory'}
            icon={<Brain className="h-3.5 w-3.5" />}
            label="3-Tier Memory"
            count={memories.length}
            onClick={() => setTab('memory')}
          />
        </div>

        <div className="space-y-1">
          <p className="px-2.5 pb-1 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muse-text-muted)]">
            Execution &amp; Trust
          </p>
          <GovNavButton
            active={tab === 'sandbox'}
            icon={<Terminal className="h-3.5 w-3.5" />}
            label="Sandbox"
            onClick={() => setTab('sandbox')}
          />
          <GovNavButton
            active={tab === 'mcp'}
            icon={<Plug className="h-3.5 w-3.5" />}
            label="Remote MCP"
            count={mcpServers.length}
            onClick={() => setTab('mcp')}
          />
          <GovNavButton
            active={tab === 'audit'}
            icon={<FileCheck2 className="h-3.5 w-3.5" />}
            label="Audit Ledger"
            count={auditEvents.length}
            onClick={() => setTab('audit')}
          />
        </div>

        <div className="space-y-1">
          <p className="px-2.5 pb-1 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--muse-text-muted)]">
            External Collaboration
          </p>
          <GovNavButton
            active={tab === 'dmz'}
            icon={<Globe className="h-3.5 w-3.5" />}
            label="Reef Commons (Tier-1 DMZ)"
            count={totalDmzPending}
            highlightCoral={totalDmzPending > 0}
            onClick={() => setTab('dmz')}
          />
          <GovNavButton
            active={tab === 'federation'}
            icon={<Link2 className="h-3.5 w-3.5" />}
            label="Fleet Peering (Tier-2)"
            count={peers.length}
            onClick={() => setTab('federation')}
          />
        </div>
      </aside>

      {/* Main Content Pane */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Mobile Horizontal Pill Navigation */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-[var(--glassreef-glass-border)] bg-[var(--muse-surface)]/45 px-3 py-2 md:hidden">
          <GovTab active={tab === 'skills'} icon={<Sparkles className="h-3.5 w-3.5" />} label={`Skills (${skills.length})`} onClick={() => setTab('skills')} />
          <GovTab active={tab === 'incidents'} icon={<AlertTriangle className="h-3.5 w-3.5" />} label={`Learning (${incidents.length + proposals.length})`} onClick={() => setTab('incidents')} />
          <GovTab active={tab === 'memory'} icon={<Brain className="h-3.5 w-3.5" />} label={`Memory (${memories.length})`} onClick={() => setTab('memory')} />
          <GovTab active={tab === 'sandbox'} icon={<Terminal className="h-3.5 w-3.5" />} label="Sandbox" onClick={() => setTab('sandbox')} />
          <GovTab active={tab === 'mcp'} icon={<Plug className="h-3.5 w-3.5" />} label={`MCP (${mcpServers.length})`} onClick={() => setTab('mcp')} />
          <GovTab active={tab === 'audit'} icon={<FileCheck2 className="h-3.5 w-3.5" />} label={`Audit (${auditEvents.length})`} onClick={() => setTab('audit')} />
          <GovTab active={tab === 'dmz'} icon={<Globe className="h-3.5 w-3.5" />} label={`Tier-1 DMZ (${totalDmzPending})`} onClick={() => setTab('dmz')} />
          <GovTab active={tab === 'federation'} icon={<Link2 className="h-3.5 w-3.5" />} label={`Tier-2 Peering (${peers.length})`} onClick={() => setTab('federation')} />
        </div>

      {notice ? (
        <div className="flex items-center gap-2 border-b border-[var(--status-green-500)]/30 bg-[var(--status-green-500)]/10 px-4 py-2 text-xs text-[var(--status-green-500)]">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{notice}</span>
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
            Loading governance state…
          </div>
        ) : null}

        {/* SKILLS REGISTRY */}
        {!loading && tab === 'skills' ? (
          <div className="mx-auto max-w-5xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs text-[var(--muse-text-muted)]">
                Neon Postgres Skills Registry (RLS-isolated per tenant)
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={skillBusy === '__curator__'}
                onClick={() => void handleRunCurator()}
              >
                {skillBusy === '__curator__' ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                )}
                Run Self-Review Curator
              </Button>
            </div>

            <div className="grid gap-3 lg:grid-cols-2">
              <div className="space-y-2">
                {skills.map((s) => (
                  <div
                    key={s.name}
                    onClick={() => setSelectedSkill(s)}
                    className={cn(
                      'cursor-pointer rounded-lg border bg-[var(--muse-surface)] p-3 transition-colors',
                      selectedSkill?.name === s.name
                        ? 'border-[var(--brand-violet-500)]/70'
                        : 'border-[var(--muse-border)] hover:border-[var(--brand-violet-500)]/40',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-mono text-xs font-semibold text-[var(--muse-text-primary)]">
                            {s.name}
                          </span>
                          <span className="rounded bg-[var(--muse-card)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-muted)]">
                            v{s.version ?? 1}
                          </span>
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono text-[10px] uppercase',
                              s.status === 'active'
                                ? 'bg-[var(--status-green-500)]/15 text-[var(--status-green-400)]'
                                : 'bg-[var(--status-amber-500)]/15 text-[var(--status-amber-400)]',
                            )}
                          >
                            {s.status ?? 'active'}
                          </span>
                        </div>
                        {s.description ? (
                          <p className="mt-1 line-clamp-2 text-[11px] text-[var(--muse-text-secondary)]">
                            {s.description}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {s.status !== 'active' ? (
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={skillBusy === s.name}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleSkillApprove(s.name);
                            }}
                          >
                            Approve
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Rollback version"
                          disabled={skillBusy === s.name}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleSkillRollback(s.name);
                          }}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3.5">
                {selectedSkill ? (
                  <>
                    <div className="flex items-center justify-between border-b border-[var(--muse-border)] pb-2">
                      <span className="font-mono text-xs font-semibold text-[var(--muse-text-primary)]">
                        {selectedSkill.name} / SKILL.md
                      </span>
                      <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                        {selectedSkill.category ?? 'general'}
                      </span>
                    </div>
                    <pre className="mt-3 max-h-[420px] overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-[var(--muse-text-secondary)]">
                      {selectedSkill.content || selectedSkill.description || 'No markdown body.'}
                    </pre>
                  </>
                ) : (
                  <div className="flex h-48 items-center justify-center text-xs text-[var(--muse-text-muted)]">
                    Select a skill to inspect its SKILL.md runbook.
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {/* FACTORY INCIDENTS & PROPOSALS */}
        {!loading && tab === 'incidents' ? (
          <div className="mx-auto grid max-w-5xl gap-4 md:grid-cols-2">
            <div className="space-y-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                Factory Incidents ({incidents.length})
              </h3>
              {incidents.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--muse-text-muted)]">
                  No open incidents recorded.
                </p>
              ) : (
                incidents.map((inc) => (
                  <div key={inc.id} className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--muse-text-primary)]">
                        {inc.title || inc.id}
                      </span>
                      <span className="rounded bg-[var(--status-amber-500)]/15 px-1.5 py-0.5 font-mono text-[10px] text-[var(--status-amber-400)]">
                        {inc.severity || inc.status || 'open'}
                      </span>
                    </div>
                    {inc.summary ? (
                      <p className="mt-1 text-[11px] text-[var(--muse-text-secondary)]">{inc.summary}</p>
                    ) : null}
                  </div>
                ))
              )}
            </div>

            <div className="space-y-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                Self-Learning Skill Proposals ({proposals.length})
              </h3>
              {proposals.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--muse-text-muted)]">
                  No pending learning proposals. Run the Self-Review Curator to analyze recent sessions.
                </p>
              ) : (
                proposals.map((prop) => (
                  <div key={prop.id} className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--muse-text-primary)]">
                        {prop.title || prop.target_skill || prop.id}
                      </span>
                      <span className="rounded bg-[var(--brand-violet-600)]/20 px-1.5 py-0.5 font-mono text-[10px] text-[var(--brand-violet-300)]">
                        {prop.status || 'proposed'}
                      </span>
                    </div>
                    {prop.summary ? (
                      <p className="mt-1 text-[11px] text-[var(--muse-text-secondary)]">{prop.summary}</p>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </div>
        ) : null}

        {/* 3-TIER MEMORY EXPLORER */}
        {!loading && tab === 'memory' ? (
          <div className="mx-auto max-w-4xl space-y-4">
            <form onSubmit={(e) => void handleSearchMemory(e)} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--muse-text-muted)]" />
                <input
                  type="text"
                  value={memQuery}
                  onChange={(e) => setMemQuery(e.target.value)}
                  placeholder="Semantic pgvector search across episodic, semantic, and procedural memory…"
                  className="w-full rounded-md border border-[var(--muse-border)] bg-[var(--muse-surface)] py-2 pl-8 pr-3 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                />
              </div>
              <Button type="submit" size="sm" variant="primary">
                Search
              </Button>
            </form>

            <form
              onSubmit={(e) => void handleAddMemory(e)}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3"
            >
              <select
                value={newMemTier}
                onChange={(e) => setNewMemTier(e.target.value)}
                className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 text-xs text-[var(--muse-text-primary)]"
              >
                <option value="semantic">Semantic</option>
                <option value="procedural">Procedural</option>
                <option value="episodic">Episodic</option>
              </select>
              <input
                type="text"
                value={newMemContent}
                onChange={(e) => setNewMemContent(e.target.value)}
                placeholder="Add a durable fact, team preference, or runbook rule…"
                className="min-w-[220px] flex-1 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 py-1.5 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              />
              <Button type="submit" size="sm" variant="secondary" disabled={!newMemContent.trim()}>
                <Plus className="mr-1 h-3.5 w-3.5" />
                Store
              </Button>
            </form>

            <div className="space-y-2">
              {memories.length === 0 ? (
                <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-6 text-center text-xs text-[var(--muse-text-muted)]">
                  No memories matched.
                </div>
              ) : (
                memories.map((m, idx) => (
                  <div
                    key={String(m.id ?? idx)}
                    className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-[var(--brand-violet-600)]/20 px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--brand-violet-300)]">
                        {m.tier ?? 'semantic'}
                      </span>
                      {m.scope ? (
                        <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                          scope: {m.scope}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-[var(--muse-text-primary)]">
                      {m.content}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : null}

        {/* CLOUD RUN SANDBOX */}
        {!loading && tab === 'sandbox' ? (
          <div className="mx-auto max-w-4xl space-y-4">
            <form
              onSubmit={(e) => void handleRunSandbox(e)}
              className="space-y-3 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4"
            >
              <div className="text-xs font-semibold text-[var(--muse-text-primary)]">
                Launch Ephemeral Cloud Run Sandbox (`glassreef-sandbox-runner`)
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={sandboxCmd}
                  onChange={(e) => setSandboxCmd(e.target.value)}
                  placeholder="Command (e.g. pytest -q)"
                  className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 py-2 font-mono text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                />
                <input
                  type="text"
                  value={sandboxRepo}
                  onChange={(e) => setSandboxRepo(e.target.value)}
                  placeholder="Optional Git repo URL (https://github.com/...)"
                  className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 py-2 font-mono text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                />
              </div>
              <Button type="submit" size="sm" variant="primary" disabled={sandboxBusy}>
                {sandboxBusy ? (
                  <>
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Executing in Cloud Run Job…
                  </>
                ) : (
                  <>
                    <Play className="mr-1.5 h-3.5 w-3.5" />
                    Run Ephemeral Sandbox
                  </>
                )}
              </Button>
            </form>

            {sandboxJob ? (
              <div className="space-y-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-[var(--muse-text-primary)]">
                    Run ID: {sandboxJob.run_id ?? 'pending'}
                  </span>
                  <span className="rounded bg-[var(--muse-card)] px-2 py-0.5 font-mono text-[10px]">
                    status: {sandboxJob.status ?? 'unknown'} · exit: {sandboxJob.exit_code ?? '—'}
                    {sandboxJob.duration_ms ? ` · ${sandboxJob.duration_ms}ms` : ''}
                  </span>
                </div>
                {sandboxJob.artifact_uri ? (
                  <div className="font-mono text-[11px] text-[var(--brand-violet-300)]">
                    Proof Artifact: {sandboxJob.artifact_uri}
                  </div>
                ) : null}
                {sandboxJob.stdout ? (
                  <pre className="max-h-64 overflow-auto rounded-md bg-[var(--muse-bg)] p-3 font-mono text-[11px] text-[var(--muse-text-secondary)]">
                    {sandboxJob.stdout}
                  </pre>
                ) : null}
                {sandboxJob.stderr ? (
                  <pre className="max-h-40 overflow-auto rounded-md bg-[var(--status-red-500)]/10 p-3 font-mono text-[11px] text-[var(--status-red-400)]">
                    {sandboxJob.stderr}
                  </pre>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* REMOTE MCP OAUTH 2.1 & CUSTOM CONNECTORS */}
        {!loading && tab === 'mcp' ? (
          <div className="mx-auto max-w-4xl space-y-4">
            <RemoteMcpPanel active={tab === 'mcp'} />
          </div>
        ) : null}

        {/* AUDIT & PROOF LEDGER */}
        {!loading && tab === 'audit' ? (
          <div className="mx-auto max-w-5xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3.5">
              <div className="flex items-center gap-2 text-xs">
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold',
                    auditEvents.length === 0
                      ? 'bg-[var(--muse-card)] text-[var(--muse-text-muted)]'
                      : auditChainValid
                        ? 'bg-[var(--status-green-500)]/15 text-[var(--status-green-400)]'
                        : 'bg-[var(--status-red-500)]/15 text-[var(--status-red-400)]',
                  )}
                >
                  {auditEvents.length === 0
                    ? 'READY · 0 EVENTS'
                    : auditChainValid
                      ? 'SHA-256 CHAIN VERIFIED'
                      : 'CHAIN MISMATCH'}
                </span>
                <span className="text-[var(--muse-text-muted)]">
                  RLS-isolated append-only audit ledger + OTel W3C traceparent
                </span>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={auditBusy}
                onClick={() => void handleExportAuditGcs()}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Export JSONL to GCS
              </Button>
            </div>

            <form
              onSubmit={(e) => void handleFetchProofBundle(e)}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3"
            >
              <input
                type="text"
                value={proofCardId}
                onChange={(e) => setProofCardId(e.target.value)}
                placeholder="Card ID (e.g. REEF-101)"
                className="w-48 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 py-1.5 font-mono text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              />
              <Button type="submit" size="sm" variant="primary" disabled={auditBusy || !proofCardId.trim()}>
                <FileCheck2 className="mr-1.5 h-3.5 w-3.5" />
                Inspect Card Proof Bundle
              </Button>
            </form>

            {proofBundle ? (
              <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--muse-border)] pb-2">
                  <span className="font-mono font-semibold text-[var(--muse-text-primary)]">
                    Proof Bundle · {proofBundle.card_id} ({proofBundle.schema})
                  </span>
                  <span className="font-mono text-[10px] text-[var(--status-green-400)]">
                    role_separation: {String(proofBundle.role_separation_ok)} · traces:{' '}
                    {proofBundle.trace_ids.length} · events: {proofBundle.audit_event_count}
                  </span>
                </div>
                <pre className="mt-2 max-h-56 overflow-auto rounded bg-[var(--muse-bg)] p-2.5 font-mono text-[11px] text-[var(--muse-text-secondary)]">
                  {JSON.stringify(proofBundle, null, 2)}
                </pre>
              </div>
            ) : null}

            <div className="space-y-2">
              {auditEvents.length === 0 ? (
                <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-6 text-center text-xs text-[var(--muse-text-muted)]">
                  No audit events recorded yet for this tenant.
                </div>
              ) : (
                auditEvents.map((ev) => (
                  <div
                    key={ev.event_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold text-[var(--muse-text-primary)]">
                          {ev.event_type}
                        </span>
                        <span className="rounded bg-[var(--muse-card)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-secondary)]">
                          {ev.target}
                        </span>
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 font-mono text-[10px] uppercase',
                            ev.decision === 'allow'
                              ? 'bg-[var(--status-green-500)]/15 text-[var(--status-green-400)]'
                              : 'bg-[var(--status-red-500)]/15 text-[var(--status-red-400)]',
                          )}
                        >
                          {ev.decision}
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                        {ev.actor_type}:{ev.actor_id}
                        {ev.card_id ? ` · card:${ev.card_id}` : ''}
                        {ev.trace_id ? ` · trace:${ev.trace_id.slice(0, 12)}…` : ''}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-[var(--muse-text-muted)]">
                      {ev.occurred_at.slice(0, 19).replace('T', ' ')}Z
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : null}

        {/* TIER-1 DMZ CHANNELS (PLUGGABLE SOCIAL & GROUP CHAT ADAPTERS) */}
        {!loading && tab === 'dmz' ? (
          <div className="mx-auto max-w-5xl space-y-4">
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-2">
              {dmzChannels.length === 0 ? (
                <span className="px-2 py-1 text-xs text-[var(--muse-text-muted)]">
                  No Tier-1 DMZ channel adapters registered on this control plane.
                </span>
              ) : (
                dmzChannels.map((ch) => {
                  const isActive = ch.channel_id === activeDmzChannelId;
                  return (
                    <button
                      key={ch.channel_id}
                      type="button"
                      onClick={() => setActiveDmzChannelId(ch.channel_id)}
                      className={cn(
                        'flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                        isActive
                          ? 'bg-[var(--brand-violet-500)]/15 text-[var(--brand-violet-300)] border border-[var(--brand-violet-500)]/40'
                          : 'text-[var(--muse-text-muted)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)] border border-transparent',
                      )}
                    >
                      {ch.capabilities.kind === 'group_chat' ? (
                        <MessageSquare className="h-3.5 w-3.5" />
                      ) : (
                        <Globe className="h-3.5 w-3.5" />
                      )}
                      <span>{ch.capabilities.display_name}</span>
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 font-mono text-[10px]',
                          ch.configured
                            ? 'bg-[var(--status-green-500)]/15 text-[var(--status-green-400)]'
                            : 'bg-[var(--muse-bg)] text-[var(--muse-text-muted)]',
                        )}
                      >
                        {ch.pending_count}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {activeDmzChannelId && dmzChannels.some((c) => c.channel_id === activeDmzChannelId) ? (
              <DmzChannelPanel
                channelId={activeDmzChannelId}
                onNotice={(msg) => setNotice(msg)}
                onError={(msg) => setError(msg)}
                onMutated={loadAll}
              />
            ) : null}
          </div>
        ) : null}

        {/* DIRECT FLEET PEERING (TIER-2 ADVANCED) */}
        {!loading && tab === 'federation' ? (
          <div className="mx-auto max-w-5xl space-y-4">
            <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[var(--muse-text-primary)]">
                    Direct Fleet Peering (Tier-2 Advanced — Multi-Fleet &amp; Partner A2A)
                  </span>
                  <p className="mt-0.5 text-[11px] text-[var(--muse-text-muted)]">
                    Invite-only HMAC-signed webhooks and A2A task delegation between trusted GlassReef servers you
                    operate. For general external collaboration, use Reef Commons (Tier-1 DMZ).
                  </p>
                </div>
                <Button size="sm" variant="primary" disabled={fedBusy} onClick={() => void handleCreateInvite()}>
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  Generate Peering Invite
                </Button>
              </div>
              <div className="font-mono text-[11px] text-[var(--muse-text-muted)]">
                Agent Card: <span className="text-[var(--muse-text-primary)]">{agentCardUrl || '—'}</span>
              </div>
              <div className="font-mono text-[11px] text-[var(--muse-text-muted)]">
                Signed Webhook Base: <span className="text-[var(--muse-text-primary)]">{webhookBaseUrl || '—'}</span>
              </div>
              {generatedInvite ? (
                <div className="mt-2 rounded-md border border-[var(--brand-violet-500)]/40 bg-[var(--muse-bg)] p-2.5">
                  <div className="font-mono text-[10px] uppercase text-[var(--brand-violet-300)]">
                    One-Time Peering Invite Token (24h TTL)
                  </div>
                  <code className="mt-1 block break-all font-mono text-xs text-[var(--muse-text-primary)]">
                    {generatedInvite}
                  </code>
                </div>
              ) : null}
            </div>

            <form
              onSubmit={(e) => void handleAcceptInvite(e)}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3.5"
            >
              <input
                type="text"
                value={acceptTokenInput}
                onChange={(e) => setAcceptTokenInput(e.target.value)}
                placeholder="Paste peer invite token (reefpeer_...)"
                className="min-w-[240px] flex-1 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 py-1.5 font-mono text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              />
              <Button type="submit" size="sm" variant="secondary" disabled={fedBusy || !acceptTokenInput.trim()}>
                <Link2 className="mr-1.5 h-3.5 w-3.5" />
                Accept Peer Invite
              </Button>
            </form>

            <div className="space-y-2">
              {peers.length === 0 ? (
                <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-6 text-center text-xs text-[var(--muse-text-muted)]">
                  No external federated peers linked yet. Same-owner departments are auto-trusted.
                </div>
              ) : (
                peers.map((peer) => (
                  <div
                    key={peer.peer_id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[var(--muse-text-primary)]">
                          {peer.peer_name}
                        </span>
                        <span className="rounded bg-[var(--status-green-500)]/15 px-1.5 py-0.5 font-mono text-[10px] text-[var(--status-green-400)]">
                          TRUSTED
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[10px] text-[var(--muse-text-muted)]">
                        tenant: {peer.peer_tenant_id} · scopes: {peer.scopes.join(', ')}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={fedBusy}
                      onClick={() => void handleRevokePeer(peer)}
                    >
                      <Trash2 className="mr-1 h-3.5 w-3.5" />
                      Revoke
                    </Button>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : null}
      </div>
      </div>
    </div>
  );
}

function GovNavButton({
  active,
  icon,
  label,
  count,
  highlightCoral = false,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  count?: number;
  highlightCoral?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs font-semibold transition-all',
        active
          ? 'border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] text-[var(--muse-text-primary)]'
          : 'border-transparent text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)]/65 hover:text-[var(--muse-text-primary)]',
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className={active ? 'text-[var(--brand-violet-500)]' : 'text-[var(--muse-text-muted)]'}>
          {icon}
        </span>
        <span className="truncate">{label}</span>
      </span>
      {count !== undefined ? (
        <span
          className={cn(
            'shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums',
            highlightCoral
              ? 'reef-coral-pill'
              : 'bg-[var(--muse-pill)] text-[var(--muse-text-secondary)]',
          )}
        >
          {count}
        </span>
      ) : null}
    </button>
  );
}

function GovTab({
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
        'inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all',
        active
          ? 'bg-[var(--glassreef-accent-soft)] text-[var(--glassreef-accent-text)]'
          : 'text-[var(--muse-text-muted)] hover:text-[var(--muse-text-primary)]',
      )}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
