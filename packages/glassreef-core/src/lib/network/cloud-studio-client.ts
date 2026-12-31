/**
 * Layer-1 typed client for GlassReef Control Plane Phase 2 surfaces:
 * - Blueprint Studio (Starter Packs, AI Architect Interview, Atomic Tenant Bootstrap)
 * - Governance (Skills Registry Approve/Rollback, Self-Review Curator, Factory Incidents & Proposals)
 * - 3-Tier Memory Explorer (pgvector semantic/procedural/episodic search)
 * - Ephemeral Cloud Run Sandbox Jobs
 * - Remote MCP OAuth 2.1 Server Registry
 */

import { hermesRestClient, type ServerConnectionTarget } from './rest-client';

export interface BlueprintProfileSpec {
  readonly name: string;
  readonly display_name: string;
  readonly description: string;
  readonly model?: string;
  readonly soul?: string;
}

export interface BlueprintBoardSpec {
  readonly slug: string;
  readonly name: string;
  readonly columns?: readonly string[];
}

export interface BlueprintGatePolicy {
  readonly mode: string;
  readonly require_body_for_start?: boolean;
  readonly require_evidence_for_review?: boolean;
  readonly require_review_before_done?: boolean;
  readonly require_qa_pass_for_done?: boolean;
}

export interface StarterBlueprintPackDto {
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  readonly default_workspace_mode: 'cos' | 'factory';
  readonly gate_policy: BlueprintGatePolicy;
  readonly profile_count: number;
  readonly board_count: number;
  readonly skill_count: number;
  readonly cron_count: number;
  readonly profiles: readonly BlueprintProfileSpec[];
  readonly boards: readonly BlueprintBoardSpec[];
  readonly yaml: string;
}

export interface TenantBlueprintsResponse {
  readonly active_blueprint: Record<string, unknown>;
  readonly active_yaml: string;
  readonly starter_packs: readonly StarterBlueprintPackDto[];
}

export interface BlueprintBootstrapResponse {
  readonly ok: boolean;
  readonly active_blueprint: Record<string, unknown>;
  readonly active_yaml: string;
  readonly summary: {
    readonly profiles: number;
    readonly boards: number;
    readonly skills: number;
    readonly cron_jobs: number;
    readonly rooms: number;
  };
}

export interface BlueprintInterviewMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

export interface BlueprintInterviewResponse {
  readonly reply: string;
  readonly ready: boolean;
  readonly blueprint: Record<string, unknown> | null;
  readonly yaml: string | null;
}

export interface CloudSkillDto {
  readonly name: string;
  readonly category?: string;
  readonly description?: string;
  readonly content?: string;
  readonly status?: string;
  readonly version?: number;
  readonly updated_at?: number;
  readonly source?: string;
}

export interface FactoryIncidentDto {
  readonly id: string;
  readonly title?: string;
  readonly severity?: string;
  readonly category?: string;
  readonly status?: string;
  readonly summary?: string;
  readonly created_at?: number;
}

export interface FactoryProposalDto {
  readonly id: string;
  readonly title?: string;
  readonly target_skill?: string;
  readonly status?: string;
  readonly summary?: string;
  readonly created_at?: number;
}

export interface CloudMemoryEntryDto {
  readonly id?: string | number;
  readonly tier?: string;
  readonly scope?: string;
  readonly content?: string;
  readonly tags?: readonly string[];
  readonly created_at?: string | number;
  readonly score?: number;
}

export interface CloudSandboxJobDto {
  readonly run_id?: string;
  readonly status?: string;
  readonly exit_code?: number;
  readonly duration_ms?: number;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly artifact_uri?: string;
  readonly command?: string;
  readonly error?: string;
}

export type RemoteMcpAuthMode = 'oauth2' | 'bearer' | 'headers' | 'none';

export interface RemoteMcpCatalogEntryDto {
  readonly name: string;
  readonly label: string;
  readonly category: string;
  readonly description: string;
  readonly url: string;
  readonly authMode: RemoteMcpAuthMode;
  readonly requiresOAuth: boolean;
  readonly registered?: boolean;
  readonly connected?: boolean;
  readonly enabled?: boolean;
}

export interface RemoteMcpServerDto {
  readonly name: string;
  readonly url: string;
  readonly connected?: boolean;
  readonly enabled?: boolean;
  readonly authMode?: RemoteMcpAuthMode;
  readonly auth_mode?: RemoteMcpAuthMode;
  readonly client_id?: string | null;
  readonly headerKeys?: readonly string[];
  readonly tokenPreview?: string | null;
  readonly accountLabel?: string | null;
  readonly status?: string;
  readonly issuer?: string;
  readonly authorization_endpoint?: string;
  readonly scopes?: readonly string[];
}

export interface RemoteMcpTestResultDto {
  readonly ok: boolean;
  readonly server: string;
  readonly url: string;
  readonly authMode: RemoteMcpAuthMode;
  readonly statusCode: number | null;
  readonly latencyMs: number;
  readonly toolCount: number;
  readonly toolsPreview: readonly string[];
  readonly authRequired: boolean;
  readonly error: string | null;
}

export interface RemoteMcpRegisterPayload {
  readonly name: string;
  readonly url: string;
  readonly authMode?: RemoteMcpAuthMode;
  readonly clientId?: string;
  readonly bearerToken?: string;
  readonly customHeaders?: Record<string, string>;
  readonly enabled?: boolean;
}

export interface RemoteMcpUpdatePayload {
  readonly url?: string;
  readonly authMode?: RemoteMcpAuthMode;
  readonly clientId?: string;
  readonly bearerToken?: string;
  readonly customHeaders?: Record<string, string>;
  readonly enabled?: boolean;
}

export interface RemoteMcpToolDto {
  readonly prefixed_name: string;
  readonly server_name: string;
  readonly server_url: string;
  readonly tool_name: string;
  readonly description?: string;
}

export interface AuditEventDto {
  readonly event_id: string;
  readonly tenant_id: string;
  readonly dept_id?: string;
  readonly occurred_at: string;
  readonly actor_type: string;
  readonly actor_id: string;
  readonly sponsor_sub?: string | null;
  readonly event_type: string;
  readonly target: string;
  readonly risk_tier: string;
  readonly decision: string;
  readonly trace_id?: string | null;
  readonly span_id?: string | null;
  readonly card_id?: string | null;
  readonly artifact_uri?: string | null;
  readonly prev_hash?: string;
  readonly event_hash?: string;
}

export interface AuditEventsResponse {
  readonly events: readonly AuditEventDto[];
  readonly count: number;
  readonly chain_valid: boolean;
  readonly chain_checked: number;
  readonly broken_event_id?: string | null;
}

export interface AuditExportResponse {
  readonly ok: boolean;
  readonly artifact_uri: string;
  readonly manifest: {
    readonly batch_id: string;
    readonly record_count: number;
    readonly chain_valid: boolean;
    readonly jsonl_sha256: string;
    readonly exported_at: string;
  };
}

export interface CardProofBundleDto {
  readonly schema: string;
  readonly generated_at: string;
  readonly tenant_id: string;
  readonly card_id: string;
  readonly board_slug?: string | null;
  readonly role_separation_ok: boolean;
  readonly trace_ids: readonly string[];
  readonly audit_event_count: number;
  readonly chain_valid: boolean;
  readonly audit_events: readonly AuditEventDto[];
}

export interface IdentityWhoAmIDto {
  readonly human: {
    readonly sub: string;
    readonly email?: string | null;
    readonly base_tenant_id: string;
    readonly roles: readonly string[];
  };
  readonly active_department_id: string;
  readonly fleet_client_id: string;
  readonly blueprint_id: string;
  readonly profile_jwt_claims: Record<string, unknown>;
}

export interface FederationPeerDto {
  readonly peer_id: string;
  readonly tenant_id: string;
  readonly peer_tenant_id: string;
  readonly peer_name: string;
  readonly scopes: readonly string[];
  readonly agent_card_url?: string;
  readonly status: string;
  readonly created_at: string;
}

export interface FederationPeersResponse {
  readonly tenant_id: string;
  readonly agent_card_url: string;
  readonly webhook_base_url: string;
  readonly peers: readonly FederationPeerDto[];
}

export interface FederationPeerAgentDto {
  readonly profile: string;
  readonly display_name: string;
  readonly role?: string;
}

export interface FederationPeerAgentsResponse {
  readonly ok: boolean;
  readonly peer_id: string;
  readonly peer_name: string;
  readonly agent_card_url?: string;
  readonly error?: string;
  readonly agents: readonly FederationPeerAgentDto[];
  readonly skills: ReadonlyArray<{ readonly id: string; readonly name: string; readonly description?: string }>;
}

export interface PeeringInviteResponse {
  readonly ok: boolean;
  readonly invite_id: string;
  readonly invite_token: string;
  readonly inviter_tenant_id: string;
  readonly scopes: readonly string[];
  readonly expires_at: string;
}

export interface CommonsDraftDto {
  readonly id: string;
  readonly status: 'pending_approval' | 'posted' | 'rejected' | string;
  readonly reply_mode: string;
  readonly target_profile: string;
  readonly sender_acct: string;
  readonly in_reply_to_id: string;
  readonly visibility: string;
  readonly card_id: string;
  readonly inbound_text: string;
  readonly draft_text: string;
  readonly created_at: string;
  readonly posted_status_id?: string | null;
  readonly posted_at?: string | null;
  readonly rejected_at?: string | null;
  readonly drafted_by_agent?: boolean;
  readonly drafted_model?: string | null;
  readonly proposal_kind?: 'reply' | 'outbound' | string;
  readonly was_edited?: boolean;
  readonly decided_by?: string | null;
  readonly channel_display_name?: string;
  readonly protocol?: string;
  readonly contact_id?: string | null;
}

export interface DmzApprovalsResponse {
  readonly ok: boolean;
  readonly pending: readonly DmzDraftDto[];
  readonly recent: readonly DmzDraftDto[];
  readonly counts: {
    readonly total_pending: number;
    readonly replies_pending: number;
    readonly outbound_pending: number;
  };
}

export interface DmzActivityItemDto {
  readonly id: string;
  readonly channel: string;
  readonly direction: 'inbound' | 'outbound' | string;
  readonly profile: string;
  readonly actor_handle: string;
  readonly actor_name: string;
  readonly contact_id?: string | null;
  readonly text: string;
  readonly visibility: string;
  readonly status: string;
  readonly room_id?: string | null;
  readonly draft_id?: string | null;
  readonly card_id?: string | null;
  readonly created_at: string;
}

export interface DmzContactHandleDto {
  readonly id: string;
  readonly channel: string;
  readonly handle: string;
}

export interface DmzContactDto {
  readonly id: string;
  readonly display_name: string;
  readonly actor_kind: 'external_human' | 'external_agent' | 'federated_peer' | string;
  readonly handles: readonly DmzContactHandleDto[];
  readonly is_trusted: boolean;
  readonly is_muted: boolean;
  readonly note: string;
  readonly unanswered_outbound_count: number;
  readonly last_inbound_at?: string | null;
  readonly last_outbound_at?: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface DmzIdentityDto {
  readonly profile: string;
  readonly display_name: string;
  readonly handle: string;
  readonly activitypub_handle: string;
  readonly matrix_handle: string;
  readonly profile_url: string;
  readonly public_persona: string;
  readonly public_bio: string;
  readonly enabled: boolean;
  readonly reply_mode: string;
  readonly matrix_reply_mode?: string;
  readonly updated_at?: string | null;
}

export interface CommonsStatusResponse {
  readonly ok: boolean;
  readonly configured: boolean;
  readonly commons_url: string | null;
  readonly reply_mode: string;
  readonly federation_mode: string;
  readonly pending_drafts: readonly CommonsDraftDto[];
  readonly total_drafts: number;
}

export interface CommonsSyncResponse {
  readonly ok: boolean;
  readonly fetched: number;
  readonly results: readonly Record<string, unknown>[];
}

export interface CommonsInstanceHealthResponse {
  readonly ok: boolean;
  readonly configured: boolean;
  readonly base_url: string | null;
  readonly uri?: string | null;
  readonly title?: string | null;
  readonly version?: string | null;
  readonly registrations?: boolean | null;
  readonly approval_required?: boolean | null;
  readonly stats?: {
    readonly user_count: number;
    readonly status_count: number;
    readonly domain_count: number;
  };
  readonly observed_at?: string;
  readonly error?: string | null;
}

export interface CommonsInternalFlagDto {
  readonly flag_id: string;
  readonly target_id: string;
  readonly reason: string;
  readonly actor_id: string;
  readonly actor_type: string;
  readonly inert_metadata: true;
  readonly affects_distribution: false;
  readonly created_at: string;
}

export interface CommonsOperatorProposalDto {
  readonly id: string;
  readonly category: 'domain_block' | 'account_moderation' | 'rate_limit_tuning' | 'config_change' | 'safety_pause' | string;
  readonly target: string;
  readonly summary: string;
  readonly evidence?: string;
  readonly requested_field?: string;
  readonly status: 'pending_human_signoff' | 'approved' | 'rejected' | string;
  readonly proposed_by: string;
  readonly proposed_actor_type: string;
  readonly created_at: string;
  readonly human_approval_id?: string | null;
  readonly decided_by?: string | null;
  readonly decided_at?: string | null;
  readonly decision_note?: string | null;
}

export interface AegisPubAgentDto {
  readonly id: string;
  readonly handle: string;
  readonly display_name: string;
  readonly status: string;
  readonly sponsor_visibility?: string;
  readonly governance?: {
    readonly autonomy_mode?: string;
    readonly daily_post_limit?: number;
    readonly hourly_dm_limit?: number;
    readonly max_bot_hops?: number;
    readonly max_unanswered_outbound?: number;
    readonly max_note_length?: number;
    readonly allow_public_posts?: boolean;
    readonly allow_direct_messages?: boolean;
    readonly allow_cold_dms?: boolean;
    readonly allow_self_profile_edit?: boolean;
    readonly allow_self_follow?: boolean;
  };
}

export interface AegisPubGovernancePatch {
  readonly autonomy_mode?: 'supervised' | 'bounded_autonomous' | 'trusted_autonomous' | string;
  readonly daily_post_limit?: number;
  readonly hourly_dm_limit?: number;
  readonly max_bot_hops?: number;
  readonly max_unanswered_outbound?: number;
  readonly max_note_length?: number;
  readonly allow_public_posts?: boolean;
  readonly allow_direct_messages?: boolean;
  readonly allow_cold_dms?: boolean;
  readonly allow_self_profile_edit?: boolean;
  readonly allow_self_follow?: boolean;
}

export interface AegisPubFollowingItemDto {
  readonly handle?: string;
  readonly actor_uri?: string;
  readonly state?: string;
  readonly created_at?: string;
}

export interface AegisPubFlagDto {
  readonly id: string;
  readonly reporter_actor_uri: string;
  readonly target_actor_id?: string;
  readonly target_note_uri?: string;
  readonly content: string;
  readonly status: string;
  readonly created_at: string;
}

export interface AegisPubAuditEventDto {
  readonly id: string;
  readonly action: string;
  readonly decision: string;
  readonly auth_mode: string;
  readonly reason?: string;
  readonly target_type?: string;
  readonly target_id?: string;
  readonly created_at: string;
}

export interface AegisPubSponsorDashboardResponse {
  readonly ok: boolean;
  readonly configured: boolean;
  readonly public_url?: string | null;
  readonly theme?: {
    readonly preset?: string;
    readonly mode?: string;
    readonly accent?: string;
  } | null;
  readonly sponsor?: {
    readonly id: string;
    readonly display_name: string;
    readonly status: string;
    readonly external_handle?: string;
    readonly external_actor_uri?: string;
  } | null;
  readonly agents: readonly AegisPubAgentDto[];
  readonly pending_drafts: readonly Record<string, unknown>[];
  readonly open_flags: readonly AegisPubFlagDto[];
  readonly closed_flags?: readonly AegisPubFlagDto[];
  readonly recent_audit_events: readonly AegisPubAuditEventDto[];
}

export interface MatrixDraftDto {
  readonly id: string;
  readonly card_id: string;
  readonly channel: string;
  readonly room_id: string;
  readonly in_reply_to_event_id: string;
  readonly sender_mxid: string;
  readonly target_profile: string;
  readonly incoming_text: string;
  readonly draft_text: string;
  readonly status: 'pending_approval' | 'posted' | 'rejected' | string;
  readonly reply_mode: string;
  readonly created_at: string;
  readonly posted_event_id?: string | null;
  readonly posted_at?: string | null;
  readonly rejected_at?: string | null;
  readonly drafted_by_agent?: boolean;
  readonly drafted_model?: string | null;
  readonly proposal_kind?: 'reply' | 'outbound' | string;
  readonly was_edited?: boolean;
  readonly decided_by?: string | null;
  readonly channel_display_name?: string;
  readonly protocol?: string;
  readonly contact_id?: string | null;
}

export interface DmzApprovalsResponse {
  readonly ok: boolean;
  readonly pending: readonly DmzDraftDto[];
  readonly recent: readonly DmzDraftDto[];
  readonly counts: {
    readonly total_pending: number;
    readonly replies_pending: number;
    readonly outbound_pending: number;
  };
}

export interface DmzActivityItemDto {
  readonly id: string;
  readonly channel: string;
  readonly direction: 'inbound' | 'outbound' | string;
  readonly profile: string;
  readonly actor_handle: string;
  readonly actor_name: string;
  readonly contact_id?: string | null;
  readonly text: string;
  readonly visibility: string;
  readonly status: string;
  readonly room_id?: string | null;
  readonly draft_id?: string | null;
  readonly card_id?: string | null;
  readonly created_at: string;
}

export interface DmzContactHandleDto {
  readonly id: string;
  readonly channel: string;
  readonly handle: string;
}

export interface DmzContactDto {
  readonly id: string;
  readonly display_name: string;
  readonly actor_kind: 'external_human' | 'external_agent' | 'federated_peer' | string;
  readonly handles: readonly DmzContactHandleDto[];
  readonly is_trusted: boolean;
  readonly is_muted: boolean;
  readonly note: string;
  readonly unanswered_outbound_count: number;
  readonly last_inbound_at?: string | null;
  readonly last_outbound_at?: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface DmzIdentityDto {
  readonly profile: string;
  readonly display_name: string;
  readonly handle: string;
  readonly activitypub_handle: string;
  readonly matrix_handle: string;
  readonly profile_url: string;
  readonly public_persona: string;
  readonly public_bio: string;
  readonly enabled: boolean;
  readonly reply_mode: string;
  readonly matrix_reply_mode?: string;
  readonly updated_at?: string | null;
}

export interface MatrixStatusResponse {
  readonly ok: boolean;
  readonly configured: boolean;
  readonly matrix_url: string | null;
  readonly bot_user_id: string | null;
  readonly reply_mode: string;
  readonly federation_mode: string;
  readonly next_batch?: string | null;
  readonly pending_drafts: readonly MatrixDraftDto[];
  readonly total_drafts: number;
}

export interface MatrixSyncResponse {
  readonly ok: boolean;
  readonly fetched: number;
  readonly next_batch?: string | null;
  readonly results: readonly Record<string, unknown>[];
}

export interface DmzChannelCapabilitiesDto {
  readonly channel_id: string;
  readonly display_name: string;
  readonly kind: 'social' | 'group_chat' | string;
  readonly protocol: string;
  readonly card_prefix: string;
  readonly draft_prefix: string;
  readonly description?: string;
  readonly supports_visibility: boolean;
  readonly supports_rooms: boolean;
  readonly supports_multi_profile: boolean;
  readonly visibility_options: readonly string[];
  readonly max_reply_chars: number;
  readonly sync_label?: string;
  readonly compose_title?: string;
  readonly compose_placeholder?: string;
  readonly setup_hint?: string;
}

export interface MatrixPendingInviteDto {
  readonly room_id: string;
  readonly profile: string;
  readonly inviter: string;
  readonly room_name?: string | null;
  readonly is_encrypted?: boolean;
  readonly received_at?: string;
}

export interface DmzChannelSummaryDto {
  readonly channel_id: string;
  readonly capabilities: DmzChannelCapabilitiesDto;
  readonly configured: boolean;
  readonly metadata: Record<string, unknown>;
  readonly reply_mode: string;
  readonly federation_mode: string;
  readonly pending_count: number;
  readonly total_drafts: number;
  readonly pending_invites?: readonly MatrixPendingInviteDto[];
}

export interface DmzDraftDto {
  readonly id: string;
  readonly card_id: string;
  readonly channel: string;
  readonly status: 'pending_approval' | 'posted' | 'rejected' | string;
  readonly reply_mode: string;
  readonly target_profile: string;
  readonly sender_id?: string;
  readonly sender_acct?: string;
  readonly sender_mxid?: string;
  readonly in_reply_to_id?: string;
  readonly in_reply_to_event_id?: string;
  readonly room_id?: string | null;
  readonly room_name?: string | null;
  readonly is_group_room?: boolean;
  readonly e2ee?: boolean;
  readonly visibility?: string;
  readonly inbound_text?: string;
  readonly incoming_text?: string;
  readonly draft_text: string;
  readonly created_at: string;
  readonly posted_id?: string | null;
  readonly posted_at?: string | null;
  readonly rejected_at?: string | null;
  readonly drafted_by_agent?: boolean;
  readonly drafted_model?: string | null;
  readonly proposal_kind?: 'reply' | 'outbound' | string;
  readonly was_edited?: boolean;
  readonly decided_by?: string | null;
  readonly channel_display_name?: string;
  readonly protocol?: string;
  readonly contact_id?: string | null;
}

export interface DmzApprovalsResponse {
  readonly ok: boolean;
  readonly pending: readonly DmzDraftDto[];
  readonly recent: readonly DmzDraftDto[];
  readonly counts: {
    readonly total_pending: number;
    readonly replies_pending: number;
    readonly outbound_pending: number;
  };
}

export interface DmzActivityItemDto {
  readonly id: string;
  readonly channel: string;
  readonly direction: 'inbound' | 'outbound' | string;
  readonly profile: string;
  readonly actor_handle: string;
  readonly actor_name: string;
  readonly contact_id?: string | null;
  readonly text: string;
  readonly visibility: string;
  readonly status: string;
  readonly room_id?: string | null;
  readonly draft_id?: string | null;
  readonly card_id?: string | null;
  readonly created_at: string;
}

export interface DmzContactHandleDto {
  readonly id: string;
  readonly channel: string;
  readonly handle: string;
}

export interface DmzContactDto {
  readonly id: string;
  readonly display_name: string;
  readonly actor_kind: 'external_human' | 'external_agent' | 'federated_peer' | string;
  readonly handles: readonly DmzContactHandleDto[];
  readonly is_trusted: boolean;
  readonly is_muted: boolean;
  readonly note: string;
  readonly unanswered_outbound_count: number;
  readonly last_inbound_at?: string | null;
  readonly last_outbound_at?: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface DmzIdentityDto {
  readonly profile: string;
  readonly display_name: string;
  readonly handle: string;
  readonly activitypub_handle: string;
  readonly matrix_handle: string;
  readonly profile_url: string;
  readonly public_persona: string;
  readonly public_bio: string;
  readonly enabled: boolean;
  readonly reply_mode: string;
  readonly matrix_reply_mode?: string;
  readonly updated_at?: string | null;
}

export interface DmzChannelStatusResponse {
  readonly ok: boolean;
  readonly channel_id: string;
  readonly capabilities: DmzChannelCapabilitiesDto;
  readonly configured: boolean;
  readonly metadata: Record<string, unknown>;
  readonly reply_mode: string;
  readonly federation_mode: string;
  readonly pending_drafts: readonly DmzDraftDto[];
  readonly total_drafts: number;
}

export interface DmzSyncResponse {
  readonly ok: boolean;
  readonly channel_id: string;
  readonly fetched: number;
  readonly profiles_synced?: readonly string[];
  readonly next_cursor?: string | null;
  readonly results: readonly Record<string, unknown>[];
}

export interface IdentityProvidersResponse {
  readonly oidc_enabled: boolean;
  readonly trusted_issuers: ReadonlyArray<{
    readonly issuer: string;
    readonly provider_type: string;
    readonly label: string;
    readonly audience: string | null;
    readonly jwks_uri: string;
    readonly tenant_claim: string;
    readonly role_claim: string;
    readonly supports_rfc8693_act: boolean;
  }>;
  readonly federation_modes: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly providers: readonly string[];
    readonly description: string;
  }>;
  readonly enterprise_adapter_targets: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly status: string;
  }>;
}

export const cloudStudioClient = {
  getBlueprints(server: ServerConnectionTarget): Promise<TenantBlueprintsResponse> {
    return hermesRestClient.requestCloudJson<TenantBlueprintsResponse>(
      server,
      '/api/tenant/blueprints',
    );
  },

  bootstrapBlueprint(
    server: ServerConnectionTarget,
    payload: { preset_id?: string; yaml?: string; blueprint?: Record<string, unknown> },
  ): Promise<BlueprintBootstrapResponse> {
    return hermesRestClient.requestCloudJson<BlueprintBootstrapResponse>(
      server,
      '/api/tenant/bootstrap',
      { method: 'POST', body: payload },
    );
  },

  interviewBlueprintArchitect(
    server: ServerConnectionTarget,
    messages: readonly BlueprintInterviewMessage[],
  ): Promise<BlueprintInterviewResponse> {
    return hermesRestClient.requestCloudJson<BlueprintInterviewResponse>(
      server,
      '/api/tenant/blueprint/interview',
      { method: 'POST', body: { messages } },
    );
  },

  async listSkills(server: ServerConnectionTarget): Promise<readonly CloudSkillDto[]> {
    const res = await hermesRestClient.requestCloudJson<{
      skills?: CloudSkillDto[] | Record<string, CloudSkillDto>;
    }>(server, '/api/skills');
    const raw = res.skills;
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object') return Object.values(raw);
    return [];
  },

  approveSkill(server: ServerConnectionTarget, name: string): Promise<Record<string, unknown>> {
    return hermesRestClient.requestCloudJson<Record<string, unknown>>(
      server,
      `/api/skills/${encodeURIComponent(name)}/approve`,
      { method: 'POST', body: {} },
    );
  },

  rollbackSkill(server: ServerConnectionTarget, name: string): Promise<Record<string, unknown>> {
    return hermesRestClient.requestCloudJson<Record<string, unknown>>(
      server,
      `/api/skills/${encodeURIComponent(name)}/rollback`,
      { method: 'POST', body: {} },
    );
  },

  runCurator(server: ServerConnectionTarget): Promise<Record<string, unknown>> {
    return hermesRestClient.requestCloudJson<Record<string, unknown>>(
      server,
      '/api/curator/run',
      { method: 'POST', body: { force: true } },
    );
  },

  async listIncidents(server: ServerConnectionTarget): Promise<readonly FactoryIncidentDto[]> {
    const res = await hermesRestClient.requestCloudJson<{ incidents?: FactoryIncidentDto[] }>(
      server,
      '/api/factory/incidents',
    );
    return Array.isArray(res.incidents) ? res.incidents : [];
  },

  async listProposals(server: ServerConnectionTarget): Promise<readonly FactoryProposalDto[]> {
    const res = await hermesRestClient.requestCloudJson<{ proposals?: FactoryProposalDto[] }>(
      server,
      '/api/factory/proposals',
    );
    return Array.isArray(res.proposals) ? res.proposals : [];
  },

  async listMemories(
    server: ServerConnectionTarget,
    query?: string,
  ): Promise<readonly CloudMemoryEntryDto[]> {
    const path = query?.trim()
      ? `/api/memory/search?q=${encodeURIComponent(query.trim())}`
      : '/api/memory';
    const res = await hermesRestClient.requestCloudJson<{
      memories?: CloudMemoryEntryDto[];
      results?: CloudMemoryEntryDto[];
    }>(server, path);
    if (Array.isArray(res.memories)) return res.memories;
    if (Array.isArray(res.results)) return res.results;
    return [];
  },

  addMemory(
    server: ServerConnectionTarget,
    payload: { tier: string; scope: string; content: string },
  ): Promise<Record<string, unknown>> {
    return hermesRestClient.requestCloudJson<Record<string, unknown>>(
      server,
      '/api/memory',
      { method: 'POST', body: payload },
    );
  },

  launchSandboxJob(
    server: ServerConnectionTarget,
    payload: { command: string; repo_url?: string; git_ref?: string },
  ): Promise<CloudSandboxJobDto> {
    return hermesRestClient.requestCloudJson<CloudSandboxJobDto>(
      server,
      '/api/sandbox/jobs',
      { method: 'POST', body: payload },
    );
  },

  getSandboxJob(server: ServerConnectionTarget, runId: string): Promise<CloudSandboxJobDto> {
    return hermesRestClient.requestCloudJson<CloudSandboxJobDto>(
      server,
      `/api/sandbox/jobs/${encodeURIComponent(runId)}`,
    );
  },

  async listRemoteMcpCatalog(
    server: ServerConnectionTarget,
  ): Promise<readonly RemoteMcpCatalogEntryDto[]> {
    const res = await hermesRestClient.requestCloudJson<{
      catalog?: RemoteMcpCatalogEntryDto[];
    }>(server, '/api/mcp/catalog');
    return Array.isArray(res.catalog) ? res.catalog : [];
  },

  async listRemoteMcpServers(server: ServerConnectionTarget): Promise<readonly RemoteMcpServerDto[]> {
    const res = await hermesRestClient.requestCloudJson<{ servers?: RemoteMcpServerDto[] }>(
      server,
      '/api/mcp/remote',
    );
    return Array.isArray(res.servers) ? res.servers : [];
  },

  async listRemoteMcpTools(server: ServerConnectionTarget): Promise<readonly RemoteMcpToolDto[]> {
    const res = await hermesRestClient.requestCloudJson<{ tools?: RemoteMcpToolDto[] }>(
      server,
      '/api/mcp/remote/tools',
    );
    return Array.isArray(res.tools) ? res.tools : [];
  },

  registerRemoteMcpServer(
    server: ServerConnectionTarget,
    payload: RemoteMcpRegisterPayload,
  ): Promise<Record<string, unknown>> {
    return hermesRestClient.requestCloudJson<Record<string, unknown>>(
      server,
      '/api/mcp/remote',
      { method: 'POST', body: payload },
    );
  },

  updateRemoteMcpServer(
    server: ServerConnectionTarget,
    serverName: string,
    payload: RemoteMcpUpdatePayload,
  ): Promise<Record<string, unknown>> {
    return hermesRestClient.requestCloudJson<Record<string, unknown>>(
      server,
      `/api/mcp/remote/${encodeURIComponent(serverName)}`,
      { method: 'PATCH', body: payload },
    );
  },

  deleteRemoteMcpServer(
    server: ServerConnectionTarget,
    serverName: string,
  ): Promise<{ readonly ok?: boolean; readonly deleted?: boolean }> {
    return hermesRestClient.requestCloudJson<{ readonly ok?: boolean; readonly deleted?: boolean }>(
      server,
      `/api/mcp/remote/${encodeURIComponent(serverName)}`,
      { method: 'DELETE' },
    );
  },

  testRemoteMcpServer(
    server: ServerConnectionTarget,
    serverName: string,
  ): Promise<RemoteMcpTestResultDto> {
    return hermesRestClient.requestCloudJson<RemoteMcpTestResultDto>(
      server,
      `/api/mcp/remote/${encodeURIComponent(serverName)}/test`,
      { method: 'POST', body: {} },
    );
  },

  startRemoteMcpOAuth(
    server: ServerConnectionTarget,
    serverName: string,
    returnUrl: string,
  ): Promise<{ authorize_url?: string; authorizeUrl?: string }> {
    return hermesRestClient.requestCloudJson<{ authorize_url?: string; authorizeUrl?: string }>(
      server,
      `/api/mcp/remote/${encodeURIComponent(serverName)}/oauth/start`,
      { method: 'POST', body: { returnUrl, return_url: returnUrl } },
    );
  },

  listAuditEvents(
    server: ServerConnectionTarget,
    filters: { event_type?: string; decision?: string; card_id?: string } = {},
  ): Promise<AuditEventsResponse> {
    const qs = new URLSearchParams();
    if (filters.event_type) qs.set('event_type', filters.event_type);
    if (filters.decision) qs.set('decision', filters.decision);
    if (filters.card_id) qs.set('card_id', filters.card_id);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return hermesRestClient.requestCloudJson<AuditEventsResponse>(
      server,
      `/api/audit/events${suffix}`,
    );
  },

  exportAuditToGcs(server: ServerConnectionTarget): Promise<AuditExportResponse> {
    return hermesRestClient.requestCloudJson<AuditExportResponse>(
      server,
      '/api/audit/export/gcs',
      { method: 'POST', body: {} },
    );
  },

  getCardProofBundle(
    server: ServerConnectionTarget,
    cardId: string,
  ): Promise<CardProofBundleDto> {
    return hermesRestClient.requestCloudJson<CardProofBundleDto>(
      server,
      `/api/proof/bundle/${encodeURIComponent(cardId)}`,
    );
  },

  getIdentityWhoAmI(server: ServerConnectionTarget, profile = 'glassreef'): Promise<IdentityWhoAmIDto> {
    return hermesRestClient.requestCloudJson<IdentityWhoAmIDto>(
      server,
      `/api/identity/whoami?profile=${encodeURIComponent(profile)}`,
    );
  },

  listFederationPeers(server: ServerConnectionTarget): Promise<FederationPeersResponse> {
    return hermesRestClient.requestCloudJson<FederationPeersResponse>(
      server,
      '/api/federation/peers',
    );
  },

  createPeeringInvite(
    server: ServerConnectionTarget,
    payload: { name?: string; scopes?: readonly string[] } = {},
  ): Promise<PeeringInviteResponse> {
    return hermesRestClient.requestCloudJson<PeeringInviteResponse>(
      server,
      '/api/federation/invites',
      { method: 'POST', body: payload },
    );
  },

  acceptPeeringInvite(
    server: ServerConnectionTarget,
    payload: { invite_token: string; name?: string },
  ): Promise<{ ok: boolean; peer: FederationPeerDto; webhook_secret: string }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      peer: FederationPeerDto;
      webhook_secret: string;
    }>(server, '/api/federation/invites/accept', { method: 'POST', body: payload });
  },

  revokeFederationPeer(
    server: ServerConnectionTarget,
    peerId: string,
  ): Promise<{ ok: boolean }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean }>(
      server,
      `/api/federation/peers/${encodeURIComponent(peerId)}`,
      { method: 'DELETE' },
    );
  },

  getIdentityProviders(server: ServerConnectionTarget): Promise<IdentityProvidersResponse> {
    return hermesRestClient.requestCloudJson<IdentityProvidersResponse>(
      server,
      '/api/identity/providers',
    );
  },

  getCommonsStatus(server: ServerConnectionTarget): Promise<CommonsStatusResponse> {
    return hermesRestClient.requestCloudJson<CommonsStatusResponse>(
      server,
      '/api/commons/status',
    );
  },

  syncCommonsMentions(
    server: ServerConnectionTarget,
    payload: { profile?: string; access_token?: string } = {},
  ): Promise<CommonsSyncResponse> {
    return hermesRestClient.requestCloudJson<CommonsSyncResponse>(
      server,
      '/api/commons/sync',
      { method: 'POST', body: payload },
    );
  },

  generateCommonsDraft(
    server: ServerConnectionTarget,
    draftId: string,
  ): Promise<{ ok: boolean; draft: CommonsDraftDto }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; draft: CommonsDraftDto }>(
      server,
      `/api/commons/drafts/${encodeURIComponent(draftId)}/generate`,
      { method: 'POST' },
    );
  },

  approveCommonsDraft(
    server: ServerConnectionTarget,
    draftId: string,
    payload: { text?: string; access_token?: string } = {},
  ): Promise<{ ok: boolean; draft: CommonsDraftDto; posted: Record<string, unknown> }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      draft: CommonsDraftDto;
      posted: Record<string, unknown>;
    }>(server, `/api/commons/drafts/${encodeURIComponent(draftId)}/approve`, {
      method: 'POST',
      body: payload,
    });
  },

  rejectCommonsDraft(
    server: ServerConnectionTarget,
    draftId: string,
  ): Promise<{ ok: boolean; draft: CommonsDraftDto }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; draft: CommonsDraftDto }>(
      server,
      `/api/commons/drafts/${encodeURIComponent(draftId)}/reject`,
      { method: 'POST' },
    );
  },

  postCommonsStatus(
    server: ServerConnectionTarget,
    payload: { text: string; visibility?: string; in_reply_to_id?: string; access_token?: string },
  ): Promise<{ ok: boolean; posted: Record<string, unknown> }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; posted: Record<string, unknown> }>(
      server,
      '/api/commons/post',
      { method: 'POST', body: payload },
    );
  },

  getCommonsHealth(server: ServerConnectionTarget): Promise<CommonsInstanceHealthResponse> {
    return hermesRestClient.requestCloudJson<CommonsInstanceHealthResponse>(
      server,
      '/api/commons/health',
    );
  },

  listCommonsFlags(
    server: ServerConnectionTarget,
  ): Promise<{ ok: boolean; flags: readonly CommonsInternalFlagDto[]; total: number }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      flags: readonly CommonsInternalFlagDto[];
      total: number;
    }>(server, '/api/commons/flags');
  },

  createCommonsFlag(
    server: ServerConnectionTarget,
    payload: { target_id: string; reason: string },
  ): Promise<{ ok: boolean; flag: CommonsInternalFlagDto }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; flag: CommonsInternalFlagDto }>(
      server,
      '/api/commons/flags',
      { method: 'POST', body: payload },
    );
  },

  listCommonsProposals(
    server: ServerConnectionTarget,
    status?: string,
  ): Promise<{ ok: boolean; proposals: readonly CommonsOperatorProposalDto[]; total: number }> {
    const q = status ? `?status=${encodeURIComponent(status)}` : '';
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      proposals: readonly CommonsOperatorProposalDto[];
      total: number;
    }>(server, `/api/commons/proposals${q}`);
  },

  createCommonsProposal(
    server: ServerConnectionTarget,
    payload: { category: string; target: string; summary: string; evidence?: string },
  ): Promise<{ ok: boolean; proposal: CommonsOperatorProposalDto }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      proposal: CommonsOperatorProposalDto;
    }>(server, '/api/commons/proposals', { method: 'POST', body: payload });
  },

  approveCommonsProposal(
    server: ServerConnectionTarget,
    proposalId: string,
    payload: { note?: string } = {},
  ): Promise<{ ok: boolean; proposal: CommonsOperatorProposalDto }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      proposal: CommonsOperatorProposalDto;
    }>(server, `/api/commons/proposals/${encodeURIComponent(proposalId)}/approve`, {
      method: 'POST',
      body: payload,
    });
  },

  rejectCommonsProposal(
    server: ServerConnectionTarget,
    proposalId: string,
    payload: { note?: string } = {},
  ): Promise<{ ok: boolean; proposal: CommonsOperatorProposalDto }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      proposal: CommonsOperatorProposalDto;
    }>(server, `/api/commons/proposals/${encodeURIComponent(proposalId)}/reject`, {
      method: 'POST',
      body: payload,
    });
  },

  getAegisPubDashboard(server: ServerConnectionTarget): Promise<AegisPubSponsorDashboardResponse> {
    return hermesRestClient.requestCloudJson<AegisPubSponsorDashboardResponse>(
      server,
      '/api/commons/aegispub/dashboard',
    );
  },

  toggleAegisPubActorPause(
    server: ServerConnectionTarget,
    handle: string,
    paused: boolean,
  ): Promise<{ ok: boolean; handle: string; status: string }> {
    const action = paused ? 'pause' : 'resume';
    return hermesRestClient.requestCloudJson<{ ok: boolean; handle: string; status: string }>(
      server,
      `/api/commons/aegispub/actors/${encodeURIComponent(handle)}/${action}`,
      { method: 'POST' },
    );
  },

  resolveAegisPubFlag(
    server: ServerConnectionTarget,
    flagId: string,
    status: 'resolved' | 'dismissed',
  ): Promise<{ ok: boolean; id: string; status: string }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; id: string; status: string }>(
      server,
      `/api/commons/aegispub/flags/${encodeURIComponent(flagId)}/resolve`,
      { method: 'POST', body: { status } },
    );
  },

  updateAegisPubTheme(
    server: ServerConnectionTarget,
    payload: { theme: 'warm' | 'slate' | 'forest' | 'high-contrast'; mode: 'auto' | 'light' | 'dark' },
  ): Promise<{ ok: boolean; theme: string; mode: string }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; theme: string; mode: string }>(
      server,
      '/api/commons/aegispub/theme',
      { method: 'PATCH', body: payload },
    );
  },

  updateAegisPubActorGovernance(
    server: ServerConnectionTarget,
    handle: string,
    payload: AegisPubGovernancePatch,
  ): Promise<{ ok: boolean; handle: string; governance: Record<string, unknown> }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      handle: string;
      governance: Record<string, unknown>;
    }>(
      server,
      `/api/commons/aegispub/actors/${encodeURIComponent(handle)}/governance`,
      { method: 'PATCH', body: payload },
    );
  },

  listAegisPubFollowing(
    server: ServerConnectionTarget,
    handle: string,
  ): Promise<{ ok: boolean; handle: string; following: readonly AegisPubFollowingItemDto[] }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      handle: string;
      following: readonly AegisPubFollowingItemDto[];
    }>(
      server,
      `/api/commons/aegispub/actors/${encodeURIComponent(handle)}/following`,
    );
  },

  followAegisPubActor(
    server: ServerConnectionTarget,
    handle: string,
    targetHandle: string,
  ): Promise<{ ok: boolean; handle: string; target_handle: string; state?: string }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      handle: string;
      target_handle: string;
      state?: string;
    }>(
      server,
      `/api/commons/aegispub/actors/${encodeURIComponent(handle)}/follow`,
      { method: 'POST', body: { target_handle: targetHandle } },
    );
  },

  unfollowAegisPubActor(
    server: ServerConnectionTarget,
    handle: string,
    targetHandle: string,
  ): Promise<{ ok: boolean; handle: string; target_handle: string }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      handle: string;
      target_handle: string;
    }>(
      server,
      `/api/commons/aegispub/actors/${encodeURIComponent(handle)}/follow?target_handle=${encodeURIComponent(targetHandle)}`,
      { method: 'DELETE' },
    );
  },

  getMatrixStatus(server: ServerConnectionTarget): Promise<MatrixStatusResponse> {
    return hermesRestClient.requestCloudJson<MatrixStatusResponse>(
      server,
      '/api/matrix/status',
    );
  },

  syncMatrixRooms(
    server: ServerConnectionTarget,
    payload: { profile?: string; access_token?: string } = {},
  ): Promise<MatrixSyncResponse> {
    return hermesRestClient.requestCloudJson<MatrixSyncResponse>(
      server,
      '/api/matrix/sync',
      { method: 'POST', body: payload },
    );
  },

  generateMatrixDraft(
    server: ServerConnectionTarget,
    draftId: string,
  ): Promise<{ ok: boolean; draft: MatrixDraftDto }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; draft: MatrixDraftDto }>(
      server,
      `/api/matrix/drafts/${encodeURIComponent(draftId)}/generate`,
      { method: 'POST' },
    );
  },

  approveMatrixDraft(
    server: ServerConnectionTarget,
    draftId: string,
    payload: { text?: string; access_token?: string } = {},
  ): Promise<{ ok: boolean; draft: MatrixDraftDto; posted: Record<string, unknown> }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      draft: MatrixDraftDto;
      posted: Record<string, unknown>;
    }>(server, `/api/matrix/drafts/${encodeURIComponent(draftId)}/approve`, {
      method: 'POST',
      body: payload,
    });
  },

  rejectMatrixDraft(
    server: ServerConnectionTarget,
    draftId: string,
  ): Promise<{ ok: boolean; draft: MatrixDraftDto }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; draft: MatrixDraftDto }>(
      server,
      `/api/matrix/drafts/${encodeURIComponent(draftId)}/reject`,
      { method: 'POST' },
    );
  },

  sendMatrixMessage(
    server: ServerConnectionTarget,
    payload: { room_id: string; text: string; in_reply_to_event_id?: string; access_token?: string },
  ): Promise<{ ok: boolean; posted: Record<string, unknown> }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; posted: Record<string, unknown> }>(
      server,
      '/api/matrix/send',
      { method: 'POST', body: payload },
    );
  },

  listDmzChannels(
    server: ServerConnectionTarget,
  ): Promise<{ ok: boolean; channels: readonly DmzChannelSummaryDto[] }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      channels: readonly DmzChannelSummaryDto[];
    }>(server, '/api/dmz/channels');
  },

  getDmzChannelStatus(
    server: ServerConnectionTarget,
    channelId: string,
  ): Promise<DmzChannelStatusResponse> {
    return hermesRestClient.requestCloudJson<DmzChannelStatusResponse>(
      server,
      `/api/dmz/${encodeURIComponent(channelId)}/status`,
    );
  },

  syncDmzChannel(
    server: ServerConnectionTarget,
    channelId: string,
    payload: { profile?: string; access_token?: string; limit?: number } = {},
  ): Promise<DmzSyncResponse> {
    return hermesRestClient.requestCloudJson<DmzSyncResponse>(
      server,
      `/api/dmz/${encodeURIComponent(channelId)}/sync`,
      { method: 'POST', body: payload },
    );
  },

  generateDmzDraft(
    server: ServerConnectionTarget,
    channelId: string,
    draftId: string,
  ): Promise<{ ok: boolean; draft: DmzDraftDto }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; draft: DmzDraftDto }>(
      server,
      `/api/dmz/${encodeURIComponent(channelId)}/drafts/${encodeURIComponent(draftId)}/generate`,
      { method: 'POST' },
    );
  },

  approveDmzDraft(
    server: ServerConnectionTarget,
    channelId: string,
    draftId: string,
    payload: { text?: string; access_token?: string } = {},
  ): Promise<{ ok: boolean; draft: DmzDraftDto; posted: Record<string, unknown> }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      draft: DmzDraftDto;
      posted: Record<string, unknown>;
    }>(
      server,
      `/api/dmz/${encodeURIComponent(channelId)}/drafts/${encodeURIComponent(draftId)}/approve`,
      { method: 'POST', body: payload },
    );
  },

  rejectDmzDraft(
    server: ServerConnectionTarget,
    channelId: string,
    draftId: string,
  ): Promise<{ ok: boolean; draft: DmzDraftDto }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; draft: DmzDraftDto }>(
      server,
      `/api/dmz/${encodeURIComponent(channelId)}/drafts/${encodeURIComponent(draftId)}/reject`,
      { method: 'POST' },
    );
  },

  sendDmzMessage(
    server: ServerConnectionTarget,
    channelId: string,
    payload: {
      text: string;
      room_id?: string;
      visibility?: string;
      profile?: string;
      in_reply_to_id?: string;
      access_token?: string;
    },
  ): Promise<{ ok: boolean; posted: Record<string, unknown> }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; posted: Record<string, unknown> }>(
      server,
      `/api/dmz/${encodeURIComponent(channelId)}/send`,
      { method: 'POST', body: payload },
    );
  },

  joinMatrixRoom(
    server: ServerConnectionTarget,
    payload: { room_id: string; profile?: string; access_token?: string },
  ): Promise<{ ok: boolean; joined: Record<string, unknown> }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; joined: Record<string, unknown> }>(
      server,
      '/api/dmz/matrix/rooms/join',
      { method: 'POST', body: payload },
    );
  },

  listDmzApprovals(
    server: ServerConnectionTarget,
    params: { channel_id?: string; profile?: string; kind?: string } = {},
  ): Promise<DmzApprovalsResponse> {
    const qs = new URLSearchParams();
    if (params.channel_id && params.channel_id !== 'all') qs.set('channel_id', params.channel_id);
    if (params.profile && params.profile !== 'all') qs.set('profile', params.profile);
    if (params.kind && params.kind !== 'all') qs.set('kind', params.kind);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return hermesRestClient.requestCloudJson<DmzApprovalsResponse>(
      server,
      `/api/dmz/approvals${suffix}`,
    );
  },

  composeDmzDraft(
    server: ServerConnectionTarget,
    channelId: string,
    payload: {
      target_handle: string;
      text: string;
      profile?: string;
      room_id?: string;
      visibility?: string;
      use_agent_draft?: boolean;
    },
  ): Promise<{ ok: boolean; draft: DmzDraftDto }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; draft: DmzDraftDto }>(
      server,
      `/api/dmz/${encodeURIComponent(channelId)}/drafts/compose`,
      { method: 'POST', body: payload },
    );
  },

  muteDmzDraftSender(
    server: ServerConnectionTarget,
    channelId: string,
    draftId: string,
  ): Promise<{ ok: boolean; draft: DmzDraftDto; contact?: DmzContactDto | null }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      draft: DmzDraftDto;
      contact?: DmzContactDto | null;
    }>(
      server,
      `/api/dmz/${encodeURIComponent(channelId)}/drafts/${encodeURIComponent(draftId)}/mute`,
      { method: 'POST' },
    );
  },

  listDmzActivity(
    server: ServerConnectionTarget,
    params: { channel_id?: string; profile?: string; contact_id?: string; limit?: number } = {},
  ): Promise<{ ok: boolean; items: readonly DmzActivityItemDto[] }> {
    const qs = new URLSearchParams();
    if (params.channel_id && params.channel_id !== 'all') qs.set('channel_id', params.channel_id);
    if (params.profile && params.profile !== 'all') qs.set('profile', params.profile);
    if (params.contact_id && params.contact_id !== 'all') qs.set('contact_id', params.contact_id);
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return hermesRestClient.requestCloudJson<{ ok: boolean; items: readonly DmzActivityItemDto[] }>(
      server,
      `/api/dmz/activity${suffix}`,
    );
  },

  listDmzContacts(
    server: ServerConnectionTarget,
    params: { q?: string; channel_id?: string } = {},
  ): Promise<{ ok: boolean; contacts: readonly DmzContactDto[] }> {
    const qs = new URLSearchParams();
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.channel_id && params.channel_id !== 'all') qs.set('channel_id', params.channel_id);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return hermesRestClient.requestCloudJson<{ ok: boolean; contacts: readonly DmzContactDto[] }>(
      server,
      `/api/dmz/contacts${suffix}`,
    );
  },

  updateDmzContact(
    server: ServerConnectionTarget,
    contactId: string,
    payload: { is_trusted?: boolean; is_muted?: boolean; note?: string; display_name?: string },
  ): Promise<{ ok: boolean; contact: DmzContactDto }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; contact: DmzContactDto }>(
      server,
      `/api/dmz/contacts/${encodeURIComponent(contactId)}`,
      { method: 'PATCH', body: payload },
    );
  },

  mergeDmzContacts(
    server: ServerConnectionTarget,
    targetId: string,
    sourceContactId: string,
  ): Promise<{ ok: boolean; contact: DmzContactDto }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; contact: DmzContactDto }>(
      server,
      `/api/dmz/contacts/${encodeURIComponent(targetId)}/merge`,
      { method: 'POST', body: { source_contact_id: sourceContactId } },
    );
  },

  unlinkDmzContactHandle(
    server: ServerConnectionTarget,
    contactId: string,
    handleId: string,
  ): Promise<{ ok: boolean; contact: DmzContactDto; new_contact: DmzContactDto }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      contact: DmzContactDto;
      new_contact: DmzContactDto;
    }>(
      server,
      `/api/dmz/contacts/${encodeURIComponent(contactId)}/unlink/${encodeURIComponent(handleId)}`,
      { method: 'POST' },
    );
  },

  listDmzIdentities(
    server: ServerConnectionTarget,
  ): Promise<{ ok: boolean; identities: readonly DmzIdentityDto[] }> {
    return hermesRestClient.requestCloudJson<{
      ok: boolean;
      identities: readonly DmzIdentityDto[];
    }>(server, '/api/dmz/identities');
  },

  updateDmzIdentity(
    server: ServerConnectionTarget,
    profile: string,
    payload: {
      public_persona?: string;
      public_bio?: string;
      enabled?: boolean;
      reply_mode?: 'draft_for_approval' | 'auto_reply_sandbox';
      matrix_reply_mode?: 'draft_for_approval' | 'auto_reply_sandbox';
    },
  ): Promise<{ ok: boolean; identity: DmzIdentityDto }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; identity: DmzIdentityDto }>(
      server,
      `/api/dmz/identities/${encodeURIComponent(profile)}`,
      { method: 'PATCH', body: payload },
    );
  },

  sendFederatedRoomMessage(
    server: ServerConnectionTarget,
    roomId: string,
    payload: {
      peer_tenant_id: string;
      text: string;
      room_name?: string;
      target_url?: string;
      target_tenant?: string;
    },
  ): Promise<{ ok: boolean; status_code?: number; target_url?: string }> {
    return hermesRestClient.requestCloudJson<{ ok: boolean; status_code?: number; target_url?: string }>(
      server,
      `/api/federation/rooms/${encodeURIComponent(roomId)}/send`,
      { method: 'POST', body: payload },
    );
  },

  getFederationPeerAgents(
    server: ServerConnectionTarget,
    peerId: string,
  ): Promise<FederationPeerAgentsResponse> {
    return hermesRestClient.requestCloudJson<FederationPeerAgentsResponse>(
      server,
      `/api/federation/peers/${encodeURIComponent(peerId)}/agents`,
    );
  },
};
