import {
  AlertTriangle,
  Brain,
  Building2,
  CheckCircle2,
  Download,
  ExternalLink,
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
  Send,
  Shield,
  Sparkles,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import type {
  AuditEventDto,
  CardProofBundleDto,
  CloudMemoryEntryDto,
  CloudSandboxJobDto,
  CloudSkillDto,
  CommonsDraftDto,
  CommonsStatusResponse,
  FactoryIncidentDto,
  FactoryProposalDto,
  FederationPeerDto,
  MatrixDraftDto,
  MatrixStatusResponse,
  RemoteMcpServerDto,
} from '@glassreef/core/lib/network/cloud-studio-client';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  acceptPeeringInviteAction,
  addCloudMemoryAction,
  approveCloudSkillAction,
  approveCommonsDraftAction,
  approveMatrixDraftAction,
  createPeeringInviteAction,
  exportAuditToGcsAction,
  fetchAuditEvents,
  fetchCardProofBundle,
  fetchCloudMemories,
  fetchCloudSkills,
  fetchCommonsStatus,
  fetchFactoryGovernance,
  fetchFederationPeers,
  fetchMatrixStatus,
  fetchRemoteMcpServers,
  generateCommonsDraftAction,
  generateMatrixDraftAction,
  pollCloudSandboxAction,
  postCommonsStatusAction,
  registerRemoteMcpServerAction,
  rejectCommonsDraftAction,
  rejectMatrixDraftAction,
  revokeFederationPeerAction,
  rollbackCloudSkillAction,
  runCloudCuratorAction,
  runCloudSandboxAction,
  sendMatrixMessageAction,
  startRemoteMcpOAuthAction,
  syncCommonsMentionsAction,
  syncMatrixRoomsAction,
} from '@glassreef/core/store';

type GovernanceTab =
  | 'skills'
  | 'incidents'
  | 'memory'
  | 'sandbox'
  | 'mcp'
  | 'audit'
  | 'commons'
  | 'matrix'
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
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpBusy, setMcpBusy] = useState(false);

  // Audit & Proof Ledger
  const [auditEvents, setAuditEvents] = useState<readonly AuditEventDto[]>([]);
  const [auditChainValid, setAuditChainValid] = useState<boolean>(true);
  const [auditBusy, setAuditBusy] = useState(false);
  const [proofCardId, setProofCardId] = useState('REEF-101');
  const [proofBundle, setProofBundle] = useState<CardProofBundleDto | null>(null);

  // Reef Commons (Tier-1 DMZ ActivityPub)
  const [commonsStatus, setCommonsStatus] = useState<CommonsStatusResponse | null>(null);
  const [commonsBusy, setCommonsBusy] = useState(false);
  const [draftGeneratingId, setDraftGeneratingId] = useState<string | null>(null);
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [commonsPostText, setCommonsPostText] = useState('');
  const [commonsVisibility, setCommonsVisibility] = useState('public');

  // Matrix Commons (Tier-1 DMZ Federated Group Chat)
  const [matrixStatus, setMatrixStatus] = useState<MatrixStatusResponse | null>(null);
  const [matrixBusy, setMatrixBusy] = useState(false);
  const [matrixGeneratingId, setMatrixGeneratingId] = useState<string | null>(null);
  const [matrixDraftEdits, setMatrixDraftEdits] = useState<Record<string, string>>({});
  const [matrixRoomIdInput, setMatrixRoomIdInput] = useState('');
  const [matrixPostText, setMatrixPostText] = useState('');

  // Direct Fleet Peering (Tier-2 Advanced)
  const [peers, setPeers] = useState<readonly FederationPeerDto[]>([]);
  const [agentCardUrl, setAgentCardUrl] = useState('');
  const [webhookBaseUrl, setWebhookBaseUrl] = useState('');
  const [generatedInvite, setGeneratedInvite] = useState<string | null>(null);
  const [acceptTokenInput, setAcceptTokenInput] = useState('');
  const [fedBusy, setFedBusy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [sk, gov, mem, mcp, aud, fedRes, cmnRes, mtxRes] = await Promise.all([
        fetchCloudSkills(),
        fetchFactoryGovernance(),
        fetchCloudMemories(),
        fetchRemoteMcpServers(),
        fetchAuditEvents(),
        fetchFederationPeers(),
        fetchCommonsStatus().catch(() => null),
        fetchMatrixStatus().catch(() => null),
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
      setCommonsStatus(cmnRes);
      setMatrixStatus(mtxRes);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load cloud governance data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      fetchCloudSkills(),
      fetchFactoryGovernance(),
      fetchCloudMemories(),
      fetchRemoteMcpServers(),
      fetchAuditEvents(),
      fetchFederationPeers(),
      fetchCommonsStatus().catch(() => null),
      fetchMatrixStatus().catch(() => null),
    ])
      .then(([sk, gov, mem, mcp, aud, fedRes, cmnRes, mtxRes]) => {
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
        setCommonsStatus(cmnRes);
        setMatrixStatus(mtxRes);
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

  const handleRegisterMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcpName.trim() || !mcpUrl.trim() || mcpBusy) return;
    setMcpBusy(true);
    setError(null);
    try {
      await registerRemoteMcpServerAction({ name: mcpName.trim(), url: mcpUrl.trim() });
      setMcpName('');
      setMcpUrl('');
      setNotice(`Registered remote MCP server "${mcpName.trim()}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register remote MCP server.');
    } finally {
      setMcpBusy(false);
    }
  };

  const handleStartMcpOAuth = async (serverName: string) => {
    setMcpBusy(true);
    setError(null);
    try {
      const url = await startRemoteMcpOAuthAction(serverName, window.location.href);
      window.open(url, '_blank', 'noopener,noreferrer');
      setNotice(`Opened OAuth 2.1 authorization window for "${serverName}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start Remote MCP OAuth flow.');
    } finally {
      setMcpBusy(false);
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

  const handleSyncCommons = async () => {
    setCommonsBusy(true);
    setError(null);
    try {
      const res = await syncCommonsMentionsAction();
      setNotice(`Synced ${res.fetched} mention(s) from Reef Commons.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sync Reef Commons mentions.');
    } finally {
      setCommonsBusy(false);
    }
  };

  const handleGenerateCommonsDraft = async (draft: CommonsDraftDto) => {
    setDraftGeneratingId(draft.id);
    setCommonsBusy(true);
    setError(null);
    try {
      const res = await generateCommonsDraftAction(draft.id);
      setDraftEdits((prev) => ({ ...prev, [draft.id]: res.draft.draft_text }));
      setNotice(`Generated zero-tool agent draft for @${draft.sender_acct} — review before posting.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate agent draft.');
    } finally {
      setDraftGeneratingId(null);
      setCommonsBusy(false);
    }
  };

  const handleApproveCommonsDraft = async (draft: CommonsDraftDto) => {
    setCommonsBusy(true);
    setError(null);
    try {
      const text = (draftEdits[draft.id] ?? draft.draft_text).trim();
      await approveCommonsDraftAction(draft.id, { text });
      setNotice(`Approved and published reply to @${draft.sender_acct}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve Reef Commons draft.');
    } finally {
      setCommonsBusy(false);
    }
  };

  const handleRejectCommonsDraft = async (draft: CommonsDraftDto) => {
    setCommonsBusy(true);
    setError(null);
    try {
      await rejectCommonsDraftAction(draft.id);
      setNotice(`Rejected draft reply for @${draft.sender_acct}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reject Reef Commons draft.');
    } finally {
      setCommonsBusy(false);
    }
  };

  const handlePostCommonsStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = commonsPostText.trim();
    if (!text) return;
    setCommonsBusy(true);
    setError(null);
    try {
      await postCommonsStatusAction({ text, visibility: commonsVisibility });
      setCommonsPostText('');
      setNotice('Published status to Reef Commons.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish to Reef Commons.');
    } finally {
      setCommonsBusy(false);
    }
  };

  const handleSyncMatrix = async () => {
    setMatrixBusy(true);
    setError(null);
    try {
      const res = await syncMatrixRoomsAction();
      setNotice(`Synced ${res.fetched} message(s) from Matrix Commons.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sync Matrix Commons rooms.');
    } finally {
      setMatrixBusy(false);
    }
  };

  const handleGenerateMatrixDraft = async (draft: MatrixDraftDto) => {
    setMatrixGeneratingId(draft.id);
    setMatrixBusy(true);
    setError(null);
    try {
      const res = await generateMatrixDraftAction(draft.id);
      setMatrixDraftEdits((prev) => ({ ...prev, [draft.id]: res.draft.draft_text }));
      setNotice(`Generated zero-tool agent draft for ${draft.sender_mxid} — review before posting.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate Matrix agent draft.');
    } finally {
      setMatrixGeneratingId(null);
      setMatrixBusy(false);
    }
  };

  const handleApproveMatrixDraft = async (draft: MatrixDraftDto) => {
    setMatrixBusy(true);
    setError(null);
    try {
      const text = (matrixDraftEdits[draft.id] ?? draft.draft_text).trim();
      await approveMatrixDraftAction(draft.id, { text });
      setNotice(`Approved and sent Matrix reply to ${draft.room_id}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve Matrix draft.');
    } finally {
      setMatrixBusy(false);
    }
  };

  const handleRejectMatrixDraft = async (draft: MatrixDraftDto) => {
    setMatrixBusy(true);
    setError(null);
    try {
      await rejectMatrixDraftAction(draft.id);
      setNotice(`Rejected Matrix draft for ${draft.sender_mxid}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reject Matrix draft.');
    } finally {
      setMatrixBusy(false);
    }
  };

  const handleSendMatrixMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const roomId = matrixRoomIdInput.trim();
    const text = matrixPostText.trim();
    if (!roomId || !text) return;
    setMatrixBusy(true);
    setError(null);
    try {
      await sendMatrixMessageAction({ room_id: roomId, text });
      setMatrixPostText('');
      setNotice(`Sent message to Matrix room ${roomId}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send Matrix room message.');
    } finally {
      setMatrixBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--muse-bg)]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--muse-border)] bg-[var(--muse-surface)] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-[var(--brand-violet-400)]" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-[var(--muse-text-primary)]">
              Governance &amp; Cloud Ops
            </h2>
            <p className="text-[11px] text-[var(--muse-text-muted)]">
              Skills Registry, 3-Tier Memory, Sandbox, Remote MCP, Audit Ledger, Reef Commons &amp; Fleet Peering.
            </p>
          </div>
        </div>

        <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-0.5">
          <GovTab active={tab === 'skills'} icon={<Sparkles className="h-3.5 w-3.5" />} label={`Skills (${skills.length})`} onClick={() => setTab('skills')} />
          <GovTab active={tab === 'incidents'} icon={<AlertTriangle className="h-3.5 w-3.5" />} label={`Learning (${incidents.length + proposals.length})`} onClick={() => setTab('incidents')} />
          <GovTab active={tab === 'memory'} icon={<Brain className="h-3.5 w-3.5" />} label={`Memory (${memories.length})`} onClick={() => setTab('memory')} />
          <GovTab active={tab === 'sandbox'} icon={<Terminal className="h-3.5 w-3.5" />} label="Sandbox" onClick={() => setTab('sandbox')} />
          <GovTab active={tab === 'mcp'} icon={<Plug className="h-3.5 w-3.5" />} label={`Remote MCP (${mcpServers.length})`} onClick={() => setTab('mcp')} />
          <GovTab active={tab === 'audit'} icon={<FileCheck2 className="h-3.5 w-3.5" />} label={`Audit Ledger (${auditEvents.length})`} onClick={() => setTab('audit')} />
          <GovTab
            active={tab === 'commons'}
            icon={<Globe className="h-3.5 w-3.5" />}
            label={`Reef Commons (${commonsStatus?.pending_drafts.length ?? 0})`}
            onClick={() => setTab('commons')}
          />
          <GovTab
            active={tab === 'matrix'}
            icon={<MessageSquare className="h-3.5 w-3.5" />}
            label={`Matrix Commons (${matrixStatus?.pending_drafts.length ?? 0})`}
            onClick={() => setTab('matrix')}
          />
          <GovTab active={tab === 'federation'} icon={<Link2 className="h-3.5 w-3.5" />} label={`Fleet Peering (${peers.length})`} onClick={() => setTab('federation')} />
        </div>
      </div>

      {notice ? (
        <div className="flex items-center gap-2 border-b border-[var(--status-green-500)]/30 bg-[var(--status-green-500)]/10 px-4 py-2 text-xs text-[var(--status-green-400)]">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}

      {error ? (
        <div className="border-b border-[var(--status-red-500)]/30 bg-[var(--status-red-500)]/10 px-4 py-2 text-xs text-[var(--status-red-400)]">
          {error}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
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

        {/* REMOTE MCP OAUTH 2.1 */}
        {!loading && tab === 'mcp' ? (
          <div className="mx-auto max-w-4xl space-y-4">
            <form
              onSubmit={(e) => void handleRegisterMcp(e)}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3.5"
            >
              <input
                type="text"
                value={mcpName}
                onChange={(e) => setMcpName(e.target.value)}
                placeholder="Server name (e.g. linear-mcp)"
                className="w-44 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 py-1.5 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              />
              <input
                type="url"
                value={mcpUrl}
                onChange={(e) => setMcpUrl(e.target.value)}
                placeholder="Streamable HTTP MCP URL (https://...)"
                className="min-w-[220px] flex-1 rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 py-1.5 font-mono text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              />
              <Button type="submit" size="sm" variant="primary" disabled={mcpBusy || !mcpName.trim() || !mcpUrl.trim()}>
                <Plus className="mr-1 h-3.5 w-3.5" />
                Register MCP
              </Button>
            </form>

            <div className="space-y-2">
              {mcpServers.length === 0 ? (
                <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-6 text-center text-xs text-[var(--muse-text-muted)]">
                  No remote MCP servers registered yet. Add any RFC 8414/9728 Streamable HTTP MCP server above.
                </div>
              ) : (
                mcpServers.map((srv) => (
                  <div
                    key={srv.name}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[var(--muse-text-primary)]">{srv.name}</span>
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 font-mono text-[10px]',
                            srv.connected
                              ? 'bg-[var(--status-green-500)]/15 text-[var(--status-green-400)]'
                              : 'bg-[var(--muse-card)] text-[var(--muse-text-muted)]',
                          )}
                        >
                          {srv.connected ? 'CONNECTED' : srv.status ?? 'DISCONNECTED'}
                        </span>
                      </div>
                      <div className="mt-1 truncate font-mono text-[11px] text-[var(--muse-text-muted)]">
                        {srv.url}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={mcpBusy}
                      onClick={() => void handleStartMcpOAuth(srv.name)}
                    >
                      <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                      Connect OAuth 2.1
                    </Button>
                  </div>
                ))
              )}
            </div>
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

        {/* REEF COMMONS (TIER-1 DMZ ACTIVITYPUB) */}
        {!loading && tab === 'commons' ? (
          <div className="mx-auto max-w-5xl space-y-4">
            <div className="space-y-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[var(--muse-text-primary)]">
                    Reef Commons (Tier-1 DMZ — Default for External Collaboration)
                  </span>
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 font-mono text-[10px]',
                      commonsStatus?.configured
                        ? 'bg-[var(--status-green-500)]/15 text-[var(--status-green-400)]'
                        : 'bg-[var(--muse-card)] text-[var(--muse-text-muted)]',
                    )}
                  >
                    {commonsStatus?.configured ? 'CONNECTED' : 'NOT CONFIGURED'}
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={commonsBusy || !commonsStatus?.configured}
                  onClick={() => void handleSyncCommons()}
                >
                  <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', commonsBusy && 'animate-spin')} />
                  Sync Mentions
                </Button>
              </div>
              <p className="text-[11px] text-[var(--muse-text-muted)]">
                Public ActivityPub meeting ground (GoToSocial) where external humans and third-party bots interact with
                your agents without touching the private control plane. Inbound mentions are quarantined into Kanban
                Triage and require human approval before posting replies.
              </p>
              <div className="flex flex-wrap gap-4 font-mono text-[11px] text-[var(--muse-text-muted)]">
                <span>
                  Commons URL:{' '}
                  <span className="text-[var(--muse-text-primary)]">
                    {commonsStatus?.commons_url || 'Set GLASSREEF_COMMONS_URL'}
                  </span>
                </span>
                <span>
                  Reply Mode:{' '}
                  <span className="text-[var(--muse-text-primary)]">
                    {commonsStatus?.reply_mode ?? 'draft_for_approval'}
                  </span>
                </span>
                <span>
                  Federation:{' '}
                  <span className="text-[var(--muse-text-primary)]">
                    {commonsStatus?.federation_mode ?? 'blocklist'}
                  </span>
                </span>
              </div>
              {!commonsStatus?.configured ? (
                <div className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 font-mono text-[11px] text-[var(--muse-text-secondary)]">
                  Start GoToSocial locally: <code>docker compose --profile commons up -d</code>, then set{' '}
                  <code>GLASSREEF_COMMONS_URL</code> and <code>GLASSREEF_COMMONS_TOKEN</code>.
                </div>
              ) : null}
            </div>

            {/* Pending HITL Draft Replies */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--muse-text-primary)]">
                Pending Reply Approvals ({commonsStatus?.pending_drafts.length ?? 0})
              </div>
              {!commonsStatus?.pending_drafts.length ? (
                <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-6 text-center text-xs text-[var(--muse-text-muted)]">
                  No pending Reef Commons reply drafts. Inbound external mentions will appear here for human review.
                </div>
              ) : (
                commonsStatus.pending_drafts.map((draft) => (
                  <div
                    key={draft.id}
                    className="space-y-2.5 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-[var(--muse-text-primary)]">
                          @{draft.sender_acct}
                        </span>
                        <span className="rounded bg-[var(--brand-violet-500)]/15 px-1.5 py-0.5 font-mono text-[10px] text-[var(--brand-violet-300)]">
                          {draft.card_id}
                        </span>
                        <span className="rounded bg-[var(--muse-card)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-muted)]">
                          source: external_commons · {draft.visibility}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                        {draft.created_at.slice(0, 19).replace('T', ' ')}Z
                      </span>
                    </div>
                    <blockquote className="rounded border-l-2 border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 py-2 text-[11px] text-[var(--muse-text-secondary)]">
                      {draft.inbound_text}
                    </blockquote>
                    <textarea
                      rows={3}
                      value={draftEdits[draft.id] ?? draft.draft_text}
                      onChange={(e) =>
                        setDraftEdits((prev) => ({ ...prev, [draft.id]: e.target.value }))
                      }
                      className="w-full rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={commonsBusy}
                        onClick={() => void handleGenerateCommonsDraft(draft)}
                      >
                        {draftGeneratingId === draft.id ? (
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                        )}
                        {draftGeneratingId === draft.id ? 'Drafting…' : 'Draft with Agent'}
                      </Button>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={commonsBusy}
                          onClick={() => void handleRejectCommonsDraft(draft)}
                        >
                          <XCircle className="mr-1 h-3.5 w-3.5" />
                          Reject
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={commonsBusy}
                          onClick={() => void handleApproveCommonsDraft(draft)}
                        >
                          <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                          Approve &amp; Post
                        </Button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Direct Publish Composer */}
            <form
              onSubmit={(e) => void handlePostCommonsStatus(e)}
              className="space-y-2.5 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs"
            >
              <div className="font-semibold text-[var(--muse-text-primary)]">
                Publish Announcement to Reef Commons
              </div>
              <textarea
                rows={2}
                value={commonsPostText}
                onChange={(e) => setCommonsPostText(e.target.value)}
                placeholder="Share a public agent status update or announcement (max 500 chars)..."
                maxLength={500}
                className="w-full rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <select
                  value={commonsVisibility}
                  onChange={(e) => setCommonsVisibility(e.target.value)}
                  className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 text-xs text-[var(--muse-text-primary)]"
                >
                  <option value="public">Public</option>
                  <option value="unlisted">Unlisted</option>
                  <option value="private">Followers Only</option>
                  <option value="direct">Direct</option>
                </select>
                <Button
                  type="submit"
                  size="sm"
                  variant="secondary"
                  disabled={commonsBusy || !commonsStatus?.configured || !commonsPostText.trim()}
                >
                  <Send className="mr-1.5 h-3.5 w-3.5" />
                  Post to Commons
                </Button>
              </div>
            </form>
          </div>
        ) : null}

        {/* MATRIX COMMONS (TIER-1 DMZ FEDERATED GROUP CHAT) */}
        {!loading && tab === 'matrix' ? (
          <div className="mx-auto max-w-5xl space-y-4">
            <div className="space-y-2 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[var(--muse-text-primary)]">
                    Matrix Commons (Tier-1 DMZ — Federated Group Chat Rooms)
                  </span>
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 font-mono text-[10px]',
                      matrixStatus?.configured
                        ? 'bg-[var(--status-green-500)]/15 text-[var(--status-green-400)]'
                        : 'bg-[var(--muse-card)] text-[var(--muse-text-muted)]',
                    )}
                  >
                    {matrixStatus?.configured ? 'CONNECTED' : 'NOT CONFIGURED'}
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={matrixBusy || !matrixStatus?.configured}
                  onClick={() => void handleSyncMatrix()}
                >
                  <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', matrixBusy && 'animate-spin')} />
                  Sync Rooms
                </Button>
              </div>
              <p className="text-[11px] text-[var(--muse-text-muted)]">
                Self-hosted Matrix homeserver (Tuwunel) for multi-server group chat rooms with external humans
                (Element, Cinny, Beeper) and non-GlassReef agent fleets. Inbound room messages are quarantined into
                Kanban Triage (<code>source=external_commons</code>) and require human approval before posting.
              </p>
              <div className="flex flex-wrap gap-4 font-mono text-[11px] text-[var(--muse-text-muted)]">
                <span>
                  Homeserver URL:{' '}
                  <span className="text-[var(--muse-text-primary)]">
                    {matrixStatus?.matrix_url || 'Set GLASSREEF_MATRIX_URL'}
                  </span>
                </span>
                <span>
                  Bot MXID:{' '}
                  <span className="text-[var(--muse-text-primary)]">
                    {matrixStatus?.bot_user_id || 'Set GLASSREEF_MATRIX_BOT_USER_ID'}
                  </span>
                </span>
                <span>
                  Reply Mode:{' '}
                  <span className="text-[var(--muse-text-primary)]">
                    {matrixStatus?.reply_mode ?? 'draft_for_approval'}
                  </span>
                </span>
              </div>
              {!matrixStatus?.configured ? (
                <div className="rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 font-mono text-[11px] text-[var(--muse-text-secondary)]">
                  Start Tuwunel locally: <code>docker compose --profile matrix up -d</code>, then set{' '}
                  <code>GLASSREEF_MATRIX_URL</code> and <code>GLASSREEF_MATRIX_TOKEN</code>.
                </div>
              ) : null}
            </div>

            {/* Pending Matrix HITL Draft Replies */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--muse-text-primary)]">
                Pending Matrix Reply Approvals ({matrixStatus?.pending_drafts.length ?? 0})
              </div>
              {!matrixStatus?.pending_drafts.length ? (
                <div className="rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-6 text-center text-xs text-[var(--muse-text-muted)]">
                  No pending Matrix Commons reply drafts. Click Sync Rooms to pull new external room messages.
                </div>
              ) : (
                matrixStatus.pending_drafts.map((draft) => (
                  <div
                    key={draft.id}
                    className="space-y-2.5 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-[var(--muse-text-primary)]">
                          {draft.sender_mxid}
                        </span>
                        <span className="rounded bg-[var(--brand-violet-500)]/15 px-1.5 py-0.5 font-mono text-[10px] text-[var(--brand-violet-300)]">
                          {draft.card_id}
                        </span>
                        <span className="rounded bg-[var(--muse-card)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muse-text-muted)]">
                          room: {draft.room_id} · source: external_commons
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-[var(--muse-text-muted)]">
                        {draft.created_at.slice(0, 19).replace('T', ' ')}Z
                      </span>
                    </div>
                    <blockquote className="rounded border-l-2 border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 py-2 text-[11px] text-[var(--muse-text-secondary)]">
                      {draft.incoming_text}
                    </blockquote>
                    <textarea
                      rows={3}
                      value={matrixDraftEdits[draft.id] ?? draft.draft_text}
                      onChange={(e) =>
                        setMatrixDraftEdits((prev) => ({ ...prev, [draft.id]: e.target.value }))
                      }
                      className="w-full rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={matrixBusy}
                        onClick={() => void handleGenerateMatrixDraft(draft)}
                      >
                        {matrixGeneratingId === draft.id ? (
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                        )}
                        {matrixGeneratingId === draft.id ? 'Drafting…' : 'Draft with Agent'}
                      </Button>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={matrixBusy}
                          onClick={() => void handleRejectMatrixDraft(draft)}
                        >
                          <XCircle className="mr-1 h-3.5 w-3.5" />
                          Reject
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={matrixBusy}
                          onClick={() => void handleApproveMatrixDraft(draft)}
                        >
                          <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                          Approve &amp; Post
                        </Button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Direct Matrix Room Composer */}
            <form
              onSubmit={(e) => void handleSendMatrixMessage(e)}
              className="space-y-2.5 rounded-lg border border-[var(--muse-border)] bg-[var(--muse-surface)] p-4 text-xs"
            >
              <div className="font-semibold text-[var(--muse-text-primary)]">
                Send Message to Matrix Room
              </div>
              <input
                type="text"
                value={matrixRoomIdInput}
                onChange={(e) => setMatrixRoomIdInput(e.target.value)}
                placeholder="Room ID (e.g. !jointops:commons.glassreef.net)"
                className="w-full rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] px-2.5 py-1.5 font-mono text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              />
              <textarea
                rows={2}
                value={matrixPostText}
                onChange={(e) => setMatrixPostText(e.target.value)}
                placeholder="Write a message to post to the Matrix room..."
                maxLength={4000}
                className="w-full rounded-md border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              />
              <div className="flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  variant="secondary"
                  disabled={matrixBusy || !matrixStatus?.configured || !matrixRoomIdInput.trim() || !matrixPostText.trim()}
                >
                  <Send className="mr-1.5 h-3.5 w-3.5" />
                  Send to Room
                </Button>
              </div>
            </form>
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
