/**
 * 12-table Dexie IndexedDB schema (`glassreef_workspace_v1`) for the GlassReef Platform.
 * Every tenant-scoped table leads its compound primary key with `serverId`.
 */

export type ServerAuthType = 'none' | 'pkce' | 'password' | 'session_token' | 'cloud';

export interface SavedServerRow {
  /** Random local UUID (or demo preset ID: 'demo' | 'demo-strategy' | 'demo-muses' | 'demo-circle' | 'demo-glassreef'). Never derived from `install_id`. */
  id: string;
  name: string;
  baseUrl: string;
  isActive: boolean;
  isDemo: boolean;
  authRequired: boolean;
  authType: ServerAuthType;
  useRelay: boolean;
  /**
   * Set for servers reached through the authenticating edge (`authType: 'cloud'`): the workspace
   * id the edge knows this server by. It is the relay path segment; `id` stays a local UUID.
   */
  edgeWorkspaceId?: string;
  pinnedInstallId?: string;
  lastSeenVersion?: string;
  createdAt: number;
  lastConnectedAt?: number;
}

export interface CompanionRow {
  serverId: string;
  profileName: string;
  displayName: string;
  active: boolean;
  model?: string;
  provider?: string;
  reasoningEffort?: string;
  description?: string;
  hasAvatar: boolean;
  avatarDataUrl?: string;
  skillCount: number;
  canonicalSessionId?: string;
  updatedAt: number;
}

export interface ConversationRow {
  serverId: string;
  profileName: string;
  sessionKey: string;
  title: string;
  preview?: string;
  source?: string;
  isRoom: boolean;
  roomId?: string;
  roomMembersJson?: string;
  roomRevision?: number;
  pinned: boolean;
  archived: boolean;
  running: boolean;
  unread: boolean;
  lineageRootId?: string;
  revision?: number;
  executionGeneration?: number;
  updatedAt: number;
}

export interface MessageRow {
  serverId: string;
  profileName: string;
  conversationKey: string;
  rowId: string;
  serverRowId?: number;
  role: 'user' | 'assistant' | 'system' | 'tool' | string;
  content: string;
  reasoning?: string;
  toolName?: string;
  toolCallId?: string;
  context?: string;
  displayKind?: string;
  actorProfile?: string;
  actorDisplayName?: string;
  hidden?: boolean;
  isError?: boolean;
  createdAt: number;
}

export interface PendingDecisionRow {
  serverId: string;
  requestId: string;
  rpcId?: string | number;
  profileName: string;
  sessionId?: string;
  kind: string;
  method?: string;
  title?: string;
  summary?: string;
  payloadJson: string;
  createdAt: number;
}

export interface DraftRow {
  serverId: string;
  profileName: string;
  conversationKey: string;
  text: string;
  updatedAt: number;
}

export interface LearningNodeRow {
  serverId: string;
  profileName: string;
  nodeId: string;
  label: string;
  kind: string;
  memorySource?: string;
  category: string;
  content?: string;
  useCount: number;
  state: string;
  createdBy?: string;
  pinned: boolean;
  timestamp?: number;
  updatedAt: number;
}

export interface CompanionSkillRow {
  serverId: string;
  profileName: string;
  skillName: string;
  description?: string;
  category?: string;
  enabled: boolean;
  locked: boolean;
  usage: number;
  provenance?: string;
  updatedAt: number;
}

export interface CronJobRow {
  serverId: string;
  profileName: string;
  jobId: string;
  name: string;
  prompt: string;
  scheduleDisplay?: string;
  scheduleJson?: string;
  state?: string;
  enabled: boolean;
  paused: boolean;
  lastStatus?: string;
  lastError?: string;
  lastOutput?: string;
  lastRunAt?: number;
  nextRunAt?: number;
  updatedAt: number;
}

export interface InboxItemRow {
  serverId: string;
  profileName: string;
  itemId: string;
  sessionId: string;
  jobId: string;
  jobName: string;
  preview: string;
  unread: boolean;
  running: boolean;
  deliveredAt: number;
}

export interface KanbanTaskRow {
  serverId: string;
  boardSlug: string;
  taskId: string;
  title: string;
  body?: string;
  status: string;
  priority?: string;
  assignee?: string;
  tenant?: string;
  latestSummary?: string;
  currentRunId?: number;
  currentRunStartedAt?: number;
  commentCount: number;
  progressDone?: number;
  progressTotal?: number;
  createdAt?: number;
  completedAt?: number;
  updatedAt: number;
}

export interface CompanionBlobRow {
  serverId: string;
  profileName: string;
  blobKey: string;
  mimeType: string;
  dataUrl?: string;
  blob?: Blob;
  jsonPayload?: string;
  updatedAt: number;
}

export const TENANT_TABLE_NAMES = [
  'companions',
  'conversations',
  'messages',
  'pendingDecisions',
  'drafts',
  'learningNodes',
  'companionSkills',
  'cronJobs',
  'inboxItems',
  'kanbanTasks',
  'companionBlobs',
] as const;

export type TenantTableName = (typeof TENANT_TABLE_NAMES)[number];
export type AllTableName = 'servers' | TenantTableName;

export const GLASSREEF_DB_NAME = 'glassreef_workspace_v1';
export const HERMES_DB_NAME = GLASSREEF_DB_NAME;
export const HERMES_DB_VERSION = 1;

export const HERMES_DB_STORES: Readonly<Record<AllTableName, string>> = {
  servers: 'id, isActive, baseUrl, pinnedInstallId',
  companions: '[serverId+profileName], serverId',
  conversations: '[serverId+profileName+sessionKey], serverId, [serverId+profileName], [serverId+updatedAt], [serverId+roomId]',
  messages: '[serverId+profileName+conversationKey+rowId], serverId, [serverId+profileName+conversationKey], [serverId+createdAt]',
  pendingDecisions: '[serverId+requestId], serverId, [serverId+profileName], [serverId+sessionId]',
  drafts: '[serverId+profileName+conversationKey], serverId',
  learningNodes: '[serverId+profileName+nodeId], serverId, [serverId+profileName]',
  companionSkills: '[serverId+profileName+skillName], serverId, [serverId+profileName]',
  cronJobs: '[serverId+profileName+jobId], serverId, [serverId+profileName]',
  inboxItems: '[serverId+profileName+itemId], serverId, [serverId+profileName], [serverId+deliveredAt]',
  kanbanTasks: '[serverId+boardSlug+taskId], serverId, [serverId+boardSlug]',
  companionBlobs: '[serverId+profileName+blobKey], serverId, [serverId+profileName]',
};
