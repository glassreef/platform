/**
 * Layer-1 reactive actions for GlassReef Blueprint Studio & Governance Center.
 * Strictly routes all requests through the active `SavedServerRow` and `cloudStudioClient`.
 */

import { atom } from 'nanostores';

import {
  cloudStudioClient,
  type AegisPubAgentDto,
  type AegisPubAuditEventDto,
  type AegisPubFlagDto,
  type AegisPubFollowingItemDto,
  type AegisPubGovernancePatch,
  type AegisPubSponsorDashboardResponse,
  type AuditEventsResponse,
  type AuditExportResponse,
  type BlueprintBootstrapResponse,
  type BlueprintInterviewMessage,
  type BlueprintInterviewResponse,
  type CardProofBundleDto,
  type CloudMemoryEntryDto,
  type CloudSandboxJobDto,
  type CloudSkillDto,
  type CommonsDraftDto,
  type CommonsInstanceHealthResponse,
  type CommonsInternalFlagDto,
  type CommonsOperatorProposalDto,
  type CommonsStatusResponse,
  type CommonsSyncResponse,
  type DmzActivityItemDto,
  type DmzApprovalsResponse,
  type DmzChannelStatusResponse,
  type DmzChannelSummaryDto,
  type DmzContactDto,
  type DmzContactHandleDto,
  type DmzDraftDto,
  type DmzIdentityDto,
  type DmzSyncResponse,
  type MatrixDraftDto,
  type MatrixPendingInviteDto,
  type MatrixStatusResponse,
  type MatrixSyncResponse,
  type FactoryIncidentDto,
  type FactoryProposalDto,
  type FederationPeerAgentDto,
  type FederationPeerAgentsResponse,
  type FederationPeerDto,
  type FederationPeersResponse,
  type IdentityProvidersResponse,
  type IdentityWhoAmIDto,
  type PeeringInviteResponse,
  type RemoteMcpServerDto,
  type TenantBlueprintsResponse,
} from '../lib/network/cloud-studio-client';
import { hermesRestClient } from '../lib/network/rest-client';
import { gatewaySocketPool } from '../lib/network/gateway-socket-pool';
import { $activeServer, activateServer } from './servers-store';

/** Incremented whenever the control plane pushes a real-time `dmz.updated` event (e.g. AegisPub webhook). */
export const $dmzUpdatedTick = atom<number>(0);

gatewaySocketPool.onEvent((event) => {
  if (event.name === 'dmz.updated') {
    $dmzUpdatedTick.set($dmzUpdatedTick.get() + 1);
  }
});

function requireLiveServer() {
  const srv = $activeServer.get();
  if (!srv || srv.isDemo) {
    throw new Error('Connect a live GlassReef Control Plane to use this feature.');
  }
  return srv;
}

export async function fetchTenantBlueprints(): Promise<TenantBlueprintsResponse> {
  return cloudStudioClient.getBlueprints(requireLiveServer());
}

export async function applyTenantBlueprint(payload: {
  preset_id?: string;
  yaml?: string;
  blueprint?: Record<string, unknown>;
}): Promise<BlueprintBootstrapResponse> {
  const srv = requireLiveServer();
  const res = await cloudStudioClient.bootstrapBlueprint(srv, payload);
  // Re-activate the server so companions, boards, rooms, and crons hydrate fresh from the new blueprint
  await activateServer(srv.id);
  return res;
}

export async function sendBlueprintArchitectTurn(
  messages: readonly BlueprintInterviewMessage[],
): Promise<BlueprintInterviewResponse> {
  return cloudStudioClient.interviewBlueprintArchitect(requireLiveServer(), messages);
}

export async function fetchCloudSkills(): Promise<readonly CloudSkillDto[]> {
  return cloudStudioClient.listSkills(requireLiveServer());
}

export async function approveCloudSkillAction(name: string): Promise<void> {
  await cloudStudioClient.approveSkill(requireLiveServer(), name);
}

export async function rollbackCloudSkillAction(name: string): Promise<void> {
  await cloudStudioClient.rollbackSkill(requireLiveServer(), name);
}

export async function runCloudCuratorAction(): Promise<Record<string, unknown>> {
  return cloudStudioClient.runCurator(requireLiveServer());
}

export async function fetchFactoryGovernance(): Promise<{
  readonly incidents: readonly FactoryIncidentDto[];
  readonly proposals: readonly FactoryProposalDto[];
}> {
  const srv = requireLiveServer();
  const [incidents, proposals] = await Promise.all([
    cloudStudioClient.listIncidents(srv),
    cloudStudioClient.listProposals(srv),
  ]);
  return { incidents, proposals };
}

export async function fetchCloudMemories(query?: string): Promise<readonly CloudMemoryEntryDto[]> {
  return cloudStudioClient.listMemories(requireLiveServer(), query);
}

export async function addCloudMemoryAction(payload: {
  tier: string;
  scope: string;
  content: string;
}): Promise<void> {
  await cloudStudioClient.addMemory(requireLiveServer(), payload);
}

export async function runCloudSandboxAction(payload: {
  command: string;
  repo_url?: string;
  git_ref?: string;
}): Promise<CloudSandboxJobDto> {
  return cloudStudioClient.launchSandboxJob(requireLiveServer(), payload);
}

export async function pollCloudSandboxAction(runId: string): Promise<CloudSandboxJobDto> {
  return cloudStudioClient.getSandboxJob(requireLiveServer(), runId);
}

export async function fetchRemoteMcpServers(): Promise<readonly RemoteMcpServerDto[]> {
  return cloudStudioClient.listRemoteMcpServers(requireLiveServer());
}

export async function registerRemoteMcpServerAction(payload: {
  name: string;
  url: string;
  authMode?: 'oauth2' | 'bearer' | 'headers' | 'none';
  clientId?: string;
  bearerToken?: string;
  customHeaders?: Record<string, string>;
}): Promise<void> {
  await cloudStudioClient.registerRemoteMcpServer(requireLiveServer(), payload);
}

export async function deleteRemoteMcpServerAction(serverName: string): Promise<void> {
  await cloudStudioClient.deleteRemoteMcpServer(requireLiveServer(), serverName);
}

export async function testRemoteMcpServerAction(serverName: string) {
  return cloudStudioClient.testRemoteMcpServer(requireLiveServer(), serverName);
}

export async function startRemoteMcpOAuthAction(
  serverName: string,
  returnUrl: string,
): Promise<string> {
  const res = await cloudStudioClient.startRemoteMcpOAuth(
    requireLiveServer(),
    serverName,
    returnUrl,
  );
  const url = res.authorize_url || res.authorizeUrl;
  if (!url) {
    throw new Error('Remote MCP server did not return an OAuth authorization URL.');
  }
  return url;
}

export async function fetchAuditEvents(filters?: {
  event_type?: string;
  decision?: string;
  card_id?: string;
}): Promise<AuditEventsResponse> {
  return cloudStudioClient.listAuditEvents(requireLiveServer(), filters);
}

export async function exportAuditToGcsAction(): Promise<AuditExportResponse> {
  return cloudStudioClient.exportAuditToGcs(requireLiveServer());
}

export async function fetchCardProofBundle(cardId: string): Promise<CardProofBundleDto> {
  return cloudStudioClient.getCardProofBundle(requireLiveServer(), cardId);
}

export async function fetchIdentityWhoAmI(profile = 'glassreef'): Promise<IdentityWhoAmIDto> {
  return cloudStudioClient.getIdentityWhoAmI(requireLiveServer(), profile);
}

export async function fetchFederationPeers(): Promise<FederationPeersResponse> {
  return cloudStudioClient.listFederationPeers(requireLiveServer());
}

export async function createPeeringInviteAction(payload?: {
  name?: string;
  scopes?: readonly string[];
}): Promise<PeeringInviteResponse> {
  return cloudStudioClient.createPeeringInvite(requireLiveServer(), payload);
}

export async function acceptPeeringInviteAction(payload: {
  invite_token: string;
  name?: string;
}): Promise<{ ok: boolean; peer: FederationPeerDto; webhook_secret: string }> {
  return cloudStudioClient.acceptPeeringInvite(requireLiveServer(), payload);
}

export async function revokeFederationPeerAction(peerId: string): Promise<void> {
  await cloudStudioClient.revokeFederationPeer(requireLiveServer(), peerId);
}

export async function fetchIdentityProviders(): Promise<IdentityProvidersResponse> {
  return cloudStudioClient.getIdentityProviders(requireLiveServer());
}

export async function fetchCommonsStatus(): Promise<CommonsStatusResponse> {
  return cloudStudioClient.getCommonsStatus(requireLiveServer());
}

export async function syncCommonsMentionsAction(payload?: {
  profile?: string;
  access_token?: string;
}): Promise<CommonsSyncResponse> {
  return cloudStudioClient.syncCommonsMentions(requireLiveServer(), payload);
}

export async function generateCommonsDraftAction(
  draftId: string,
): Promise<{ ok: boolean; draft: CommonsDraftDto }> {
  return cloudStudioClient.generateCommonsDraft(requireLiveServer(), draftId);
}

export async function approveCommonsDraftAction(
  draftId: string,
  payload?: { text?: string; access_token?: string },
): Promise<{ ok: boolean; draft: CommonsDraftDto; posted: Record<string, unknown> }> {
  return cloudStudioClient.approveCommonsDraft(requireLiveServer(), draftId, payload);
}

export async function rejectCommonsDraftAction(
  draftId: string,
): Promise<{ ok: boolean; draft: CommonsDraftDto }> {
  return cloudStudioClient.rejectCommonsDraft(requireLiveServer(), draftId);
}

export async function postCommonsStatusAction(payload: {
  text: string;
  visibility?: string;
  in_reply_to_id?: string;
  access_token?: string;
}): Promise<{ ok: boolean; posted: Record<string, unknown> }> {
  return cloudStudioClient.postCommonsStatus(requireLiveServer(), payload);
}

export async function fetchMatrixStatus(): Promise<MatrixStatusResponse> {
  return cloudStudioClient.getMatrixStatus(requireLiveServer());
}

export async function syncMatrixRoomsAction(payload?: {
  profile?: string;
  access_token?: string;
}): Promise<MatrixSyncResponse> {
  return cloudStudioClient.syncMatrixRooms(requireLiveServer(), payload);
}

export async function generateMatrixDraftAction(
  draftId: string,
): Promise<{ ok: boolean; draft: MatrixDraftDto }> {
  return cloudStudioClient.generateMatrixDraft(requireLiveServer(), draftId);
}

export async function approveMatrixDraftAction(
  draftId: string,
  payload?: { text?: string; access_token?: string },
): Promise<{ ok: boolean; draft: MatrixDraftDto; posted: Record<string, unknown> }> {
  return cloudStudioClient.approveMatrixDraft(requireLiveServer(), draftId, payload);
}

export async function rejectMatrixDraftAction(
  draftId: string,
): Promise<{ ok: boolean; draft: MatrixDraftDto }> {
  return cloudStudioClient.rejectMatrixDraft(requireLiveServer(), draftId);
}

export async function sendMatrixMessageAction(payload: {
  room_id: string;
  text: string;
  in_reply_to_event_id?: string;
  access_token?: string;
}): Promise<{ ok: boolean; posted: Record<string, unknown> }> {
  return cloudStudioClient.sendMatrixMessage(requireLiveServer(), payload);
}

export async function sendFederatedRoomMessageAction(
  roomId: string,
  payload: {
    peer_tenant_id: string;
    text: string;
    room_name?: string;
    target_url?: string;
    target_tenant?: string;
  },
): Promise<{ ok: boolean; status_code?: number; target_url?: string }> {
  return cloudStudioClient.sendFederatedRoomMessage(requireLiveServer(), roomId, payload);
}

export async function fetchFederationPeerAgents(
  peerId: string,
): Promise<FederationPeerAgentsResponse> {
  return cloudStudioClient.getFederationPeerAgents(requireLiveServer(), peerId);
}

export async function fetchDmzChannels(): Promise<readonly DmzChannelSummaryDto[]> {
  const res = await cloudStudioClient.listDmzChannels(requireLiveServer());
  return res.channels ?? [];
}

export async function fetchDmzChannelStatus(
  channelId: string,
): Promise<DmzChannelStatusResponse> {
  return cloudStudioClient.getDmzChannelStatus(requireLiveServer(), channelId);
}

export async function syncDmzChannelAction(
  channelId: string,
  payload?: { profile?: string; access_token?: string; limit?: number },
): Promise<DmzSyncResponse> {
  return cloudStudioClient.syncDmzChannel(requireLiveServer(), channelId, payload);
}

export async function generateDmzDraftAction(
  channelId: string,
  draftId: string,
): Promise<{ ok: boolean; draft: DmzDraftDto }> {
  return cloudStudioClient.generateDmzDraft(requireLiveServer(), channelId, draftId);
}

export async function approveDmzDraftAction(
  channelId: string,
  draftId: string,
  payload?: { text?: string; access_token?: string },
): Promise<{ ok: boolean; draft: DmzDraftDto; posted: Record<string, unknown> }> {
  return cloudStudioClient.approveDmzDraft(requireLiveServer(), channelId, draftId, payload);
}

export async function rejectDmzDraftAction(
  channelId: string,
  draftId: string,
): Promise<{ ok: boolean; draft: DmzDraftDto }> {
  return cloudStudioClient.rejectDmzDraft(requireLiveServer(), channelId, draftId);
}

export async function sendDmzMessageAction(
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
  return cloudStudioClient.sendDmzMessage(requireLiveServer(), channelId, payload);
}

export async function joinMatrixRoomAction(payload: {
  room_id: string;
  profile?: string;
  access_token?: string;
}): Promise<{ ok: boolean; joined: Record<string, unknown> }> {
  return cloudStudioClient.joinMatrixRoom(requireLiveServer(), payload);
}

export async function fetchCommonsHealth(): Promise<CommonsInstanceHealthResponse> {
  return cloudStudioClient.getCommonsHealth(requireLiveServer());
}

export async function fetchCommonsFlags(): Promise<readonly CommonsInternalFlagDto[]> {
  const res = await cloudStudioClient.listCommonsFlags(requireLiveServer());
  return res.flags ?? [];
}

export async function createCommonsFlagAction(payload: {
  target_id: string;
  reason: string;
}): Promise<CommonsInternalFlagDto> {
  const res = await cloudStudioClient.createCommonsFlag(requireLiveServer(), payload);
  return res.flag;
}

export async function fetchCommonsProposals(
  status?: string,
): Promise<readonly CommonsOperatorProposalDto[]> {
  const res = await cloudStudioClient.listCommonsProposals(requireLiveServer(), status);
  return res.proposals ?? [];
}

export async function createCommonsProposalAction(payload: {
  category: string;
  target: string;
  summary: string;
  evidence?: string;
}): Promise<CommonsOperatorProposalDto> {
  const res = await cloudStudioClient.createCommonsProposal(requireLiveServer(), payload);
  return res.proposal;
}

export async function approveCommonsProposalAction(
  proposalId: string,
  note?: string,
): Promise<CommonsOperatorProposalDto> {
  const res = await cloudStudioClient.approveCommonsProposal(
    requireLiveServer(),
    proposalId,
    note ? { note } : {},
  );
  return res.proposal;
}

export async function rejectCommonsProposalAction(
  proposalId: string,
  note?: string,
): Promise<CommonsOperatorProposalDto> {
  const res = await cloudStudioClient.rejectCommonsProposal(
    requireLiveServer(),
    proposalId,
    note ? { note } : {},
  );
  return res.proposal;
}

export async function fetchAegisPubDashboard(): Promise<AegisPubSponsorDashboardResponse> {
  return cloudStudioClient.getAegisPubDashboard(requireLiveServer());
}

export async function toggleAegisPubActorPauseAction(
  handle: string,
  paused: boolean,
): Promise<{ ok: boolean; handle: string; status: string }> {
  return cloudStudioClient.toggleAegisPubActorPause(requireLiveServer(), handle, paused);
}

export async function resolveAegisPubFlagAction(
  flagId: string,
  status: 'resolved' | 'dismissed',
): Promise<{ ok: boolean; id: string; status: string }> {
  return cloudStudioClient.resolveAegisPubFlag(requireLiveServer(), flagId, status);
}

export async function updateAegisPubThemeAction(payload: {
  theme: 'warm' | 'slate' | 'forest' | 'high-contrast';
  mode: 'auto' | 'light' | 'dark';
}): Promise<{ ok: boolean; theme: string; mode: string }> {
  return cloudStudioClient.updateAegisPubTheme(requireLiveServer(), payload);
}

export async function updateAegisPubActorGovernanceAction(
  handle: string,
  payload: AegisPubGovernancePatch,
): Promise<{ ok: boolean; handle: string; governance: Record<string, unknown> }> {
  return cloudStudioClient.updateAegisPubActorGovernance(requireLiveServer(), handle, payload);
}

export async function fetchAegisPubFollowing(
  handle: string,
): Promise<readonly AegisPubFollowingItemDto[]> {
  const res = await cloudStudioClient.listAegisPubFollowing(requireLiveServer(), handle);
  return res.following ?? [];
}

export async function followAegisPubActorAction(
  handle: string,
  targetHandle: string,
): Promise<{ ok: boolean; handle: string; target_handle: string; state?: string }> {
  return cloudStudioClient.followAegisPubActor(requireLiveServer(), handle, targetHandle);
}

export async function unfollowAegisPubActorAction(
  handle: string,
  targetHandle: string,
): Promise<{ ok: boolean; handle: string; target_handle: string }> {
  return cloudStudioClient.unfollowAegisPubActor(requireLiveServer(), handle, targetHandle);
}

export async function fetchDmzApprovals(
  params: { channel_id?: string; profile?: string; kind?: string } = {},
): Promise<DmzApprovalsResponse> {
  return cloudStudioClient.listDmzApprovals(requireLiveServer(), params);
}

export async function composeDmzDraftAction(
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
  return cloudStudioClient.composeDmzDraft(requireLiveServer(), channelId, payload);
}

export async function muteDmzDraftSenderAction(
  channelId: string,
  draftId: string,
): Promise<{ ok: boolean; draft: DmzDraftDto; contact?: DmzContactDto | null }> {
  return cloudStudioClient.muteDmzDraftSender(requireLiveServer(), channelId, draftId);
}

export async function fetchDmzActivity(
  params: { channel_id?: string; profile?: string; contact_id?: string; limit?: number } = {},
): Promise<readonly DmzActivityItemDto[]> {
  const res = await cloudStudioClient.listDmzActivity(requireLiveServer(), params);
  return res.items;
}

export async function fetchDmzContacts(
  params: { q?: string; channel_id?: string } = {},
): Promise<readonly DmzContactDto[]> {
  const res = await cloudStudioClient.listDmzContacts(requireLiveServer(), params);
  return res.contacts;
}

export async function updateDmzContactAction(
  contactId: string,
  payload: { is_trusted?: boolean; is_muted?: boolean; note?: string; display_name?: string },
): Promise<DmzContactDto> {
  const res = await cloudStudioClient.updateDmzContact(requireLiveServer(), contactId, payload);
  return res.contact;
}

export async function mergeDmzContactsAction(
  targetId: string,
  sourceContactId: string,
): Promise<DmzContactDto> {
  const res = await cloudStudioClient.mergeDmzContacts(requireLiveServer(), targetId, sourceContactId);
  return res.contact;
}

export async function unlinkDmzContactHandleAction(
  contactId: string,
  handleId: string,
): Promise<{ ok: boolean; contact: DmzContactDto; new_contact: DmzContactDto }> {
  return cloudStudioClient.unlinkDmzContactHandle(requireLiveServer(), contactId, handleId);
}

export async function fetchDmzIdentities(): Promise<readonly DmzIdentityDto[]> {
  const res = await cloudStudioClient.listDmzIdentities(requireLiveServer());
  return res.identities;
}

export async function updateDmzIdentityAction(
  profile: string,
  payload: {
    public_persona?: string;
    public_bio?: string;
    enabled?: boolean;
    reply_mode?: 'draft_for_approval' | 'auto_reply_sandbox';
    matrix_reply_mode?: 'draft_for_approval' | 'auto_reply_sandbox';
  },
): Promise<DmzIdentityDto> {
  const res = await cloudStudioClient.updateDmzIdentity(requireLiveServer(), profile, payload);
  return res.identity;
}

export type {
  AegisPubAgentDto,
  AegisPubAuditEventDto,
  AegisPubFlagDto,
  AegisPubFollowingItemDto,
  AegisPubGovernancePatch,
  AegisPubSponsorDashboardResponse,
};

export type {
  CommonsInstanceHealthResponse,
  CommonsInternalFlagDto,
  CommonsOperatorProposalDto,
  DmzActivityItemDto,
  DmzApprovalsResponse,
  DmzChannelStatusResponse,
  DmzChannelSummaryDto,
  DmzContactDto,
  DmzContactHandleDto,
  DmzDraftDto,
  DmzIdentityDto,
  DmzSyncResponse,
  FederationPeerAgentDto,
  FederationPeerAgentsResponse,
  MatrixPendingInviteDto,
};
