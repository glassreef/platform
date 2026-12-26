/**
 * Strict TypeScript DTOs and tolerant wire-normalization helpers for the
 * Hermes Agent REST API and `hermes-gateway-v1` JSON-RPC 2.0 protocol.
 */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
  [key: string]: JsonValue | undefined;
}
export type JsonArray = JsonValue[];

export type RpcId = string | number;

// --- Runtime JSON Type Guards ---

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isJsonArray(value: unknown): value is JsonArray {
  return Array.isArray(value);
}

export function readString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

export function readRawString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function readNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

export function readBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value === 'true') return true;
    if (value === 'false') return false;
  }
  return undefined;
}

/**
 * Normalizes epoch seconds, epoch milliseconds, or ISO-8601 date strings into
 * epoch milliseconds.
 */
export function parseTimestampMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1_000_000_000_000 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) return undefined;
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric < 1_000_000_000_000 ? Math.round(numeric * 1000) : Math.round(numeric);
    }
    const parsedDate = Date.parse(trimmed);
    if (Number.isFinite(parsedDate)) {
      return parsedDate;
    }
  }
  return undefined;
}

/**
 * Extracts displayable text from a Hermes wire `content` / `text` field that
 * may be either a plain JSON string or an OpenAI-style multimodal array of parts.
 */
export function extractWireTextContent(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);

  if (Array.isArray(value)) {
    const textParts: string[] = [];
    let imageCount = 0;
    for (const item of value) {
      if (typeof item === 'string' && item.trim().length > 0) {
        textParts.push(item);
      } else if (isJsonObject(item)) {
        const type = readString(item['type'])?.toLowerCase();
        const text = readRawString(item['text']) ?? readRawString(item['content']);
        if (text && text.trim().length > 0) {
          textParts.push(text);
        } else if (type === 'image_url' || type === 'image' || 'image_url' in item) {
          imageCount += 1;
        }
      }
    }
    if (textParts.length > 0) return textParts.join('\n');
    if (imageCount === 1) return '[Image]';
    if (imageCount > 1) return `[${imageCount} images]`;
    return '';
  }

  if (isJsonObject(value)) {
    return readRawString(value['text']) ?? readRawString(value['content']);
  }

  return undefined;
}

// --- Server Status & Auth DTOs ---

export interface ServerStatusResponse {
  ok?: boolean;
  version?: string;
  auth_required?: boolean;
  auth_providers?: string[];
  auth_flows?: string[];
  install_id?: string;
  session_relay?: JsonObject;
  multiplex_standalone_reason?: string;
  active_profile?: string;
}

export interface NativeBearerResponse {
  access_token?: string;
  refresh_token?: string;
  provider?: string;
  user_id?: string;
  expires_in?: number;
  expires_at?: number;
  token_type?: string;
}

export interface LoginResponse {
  ok: boolean;
  error?: string;
  session_token?: string;
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
}

export interface SocketTicketResponse {
  ok?: boolean;
  ticket?: string;
  error?: string;
}

export interface AudioSpeakResponse {
  ok?: boolean;
  data_url?: string;
  mime_type?: string;
  error?: string;
}

// --- Profile & Companion DTOs ---

export interface CanonicalSessionDto {
  id?: string;
  resolved_id?: string;
  title?: string;
  root_title?: string;
  preview?: string;
  started_at?: number | string;
  last_active?: number | string;
  message_count?: number;
}

export interface ProfileDto {
  name: string;
  display_name?: string;
  active?: boolean;
  model?: string;
  provider?: string;
  reasoning_effort?: string;
  description?: string;
  has_avatar?: boolean;
  skill_count?: number;
  canonical_session?: CanonicalSessionDto | JsonValue;
}

export interface ProfilesListResponse {
  profiles: ProfileDto[];
  active?: string;
}

export interface ProfileAssetResult {
  found: boolean;
  mime?: string;
  data?: string;
}

export interface ProfileSoulResponse {
  content: string;
  exists: boolean;
}

// --- Sessions, Transcripts & Mutations ---

export interface SessionSummaryDto {
  session_id?: string;
  stored_session_id?: string;
  resolved_id?: string;
  id?: string;
  title?: string;
  root_title?: string;
  profile?: string;
  profile_name?: string;
  preview?: string;
  updated_at?: number | string;
  last_active_at?: number | string;
  last_active?: number | string;
  started_at?: number | string;
  ended_at?: number | string | null;
  pinned?: boolean;
  archived?: boolean;
  unread?: boolean;
  running?: boolean;
  is_active?: boolean;
  source?: string;
  created_source?: string;
  end_reason?: string | null;
  message_count?: number;
  _lineage_root_id?: string;
  revision?: number;
  execution_generation?: number;
}

export function resolveSessionKey(session: SessionSummaryDto): string {
  return (
    readString(session.resolved_id) ??
    readString(session.stored_session_id) ??
    readString(session.session_id) ??
    readString(session.id) ??
    ''
  );
}

export function resolveSessionTitle(session: SessionSummaryDto): string {
  const title = readString(session.title);
  if (title) return title;
  const rootTitle = readString(session.root_title);
  if (rootTitle) return rootTitle;
  const previewLine = readString(session.preview)
    ?.split(/\r?\n/u)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (previewLine) return previewLine.slice(0, 60);
  return 'Conversation';
}

export function resolveSessionUpdatedAtMs(session: SessionSummaryDto, fallback = Date.now()): number {
  return (
    parseTimestampMs(session.last_active_at) ??
    parseTimestampMs(session.updated_at) ??
    parseTimestampMs(session.last_active) ??
    parseTimestampMs(session.started_at) ??
    fallback
  );
}

export interface SessionMessageDto {
  id?: number | string;
  row_id?: number;
  role?: 'user' | 'assistant' | 'system' | 'tool' | string;
  content?: JsonValue;
  text?: JsonValue;
  reasoning?: string;
  tool_name?: string;
  tool_call_id?: string;
  name?: string;
  row_kind?: string;
  display_kind?: string;
  context?: string;
  created_at?: number | string;
  hidden?: boolean;
  is_error?: boolean;
}

export interface SessionSearchHitDto {
  id?: string;
  session_id?: string;
  lineage_root?: string;
  profile?: string;
  title?: string;
  snippet?: string;
  role?: string;
  preview?: string;
  source?: string;
  model?: string;
  last_active?: number;
  session_started?: number;
  message_count?: number;
  archived?: boolean;
}

export interface MutationSnapshotDto {
  session_id?: string;
  stored_session_id?: string;
  revision?: number;
  execution_generation?: number;
  title?: string;
  pinned?: boolean;
  archived?: boolean;
  running?: boolean;
  updated_at?: number | string;
  snapshot?: JsonObject;
  conflict?: boolean;
  error?: string;
}

export interface QueuedPrompt {
  admission_id: string;
  status: 'queued' | 'started' | 'unknown' | 'terminal' | string;
  text: string;
  input_id: string;
  display_kind?: string;
  automation?: boolean;
}

export interface ChatUploadResponse {
  ok: boolean;
  path?: string;
  name?: string;
  bytes?: number;
  size?: number;
  mime_type?: string;
}

// --- Decisions, Clarify & Connections ---

export interface ClarifyQuestionDto {
  qid?: string;
  question: string;
  choices: string[];
  multi_select?: boolean;
}

export type PendingDecisionKind =
  | 'approval'
  | 'tool.approval'
  | 'clarify'
  | 'sudo'
  | 'secret'
  | 'vault.unlock_prompt'
  | 'vault.code';

export interface PendingDecisionDto {
  request_id: string;
  rpc_id?: RpcId;
  prompt_id?: string;
  session_id?: string;
  profile?: string;
  execution_generation?: number;
  kind: PendingDecisionKind | string;
  method?: string;
  title?: string;
  summary?: string;
  description?: string;
  command?: string;
  tool?: string;
  tool_name?: string;
  arguments?: JsonValue;
  args?: JsonValue;
  card_id?: string;
  requires_approval_token?: boolean;
  path?: string;
  access?: string;
  host?: string;
  label?: string;
  risk?: string;
  timeout_s?: number;
  choices?: string[];
  questions?: ClarifyQuestionDto[];
  question?: string;
  prompt?: string;
  options?: string[];
  multi_select?: boolean;
  answers?: JsonObject;
  created_at?: number;
}

export interface PendingConnectionTargetDto {
  name: string;
  display?: string;
  description?: string;
  action: string;
  state: string;
  detail?: string;
  connect_url?: string;
  needs_credentials?: boolean;
}

export interface PendingConnectionDto {
  session_id: string;
  op_id: string;
  seq: number;
  deadline_at: number;
  settled: boolean;
  targets: PendingConnectionTargetDto[];
}

// --- Hosted Group Rooms (groups.*) ---

export interface RoomMemberDto {
  member_id?: string;
  profile?: string;
  handle?: string;
  display_name?: string;
}

export interface RoomActorDto {
  kind: string;
  id: string;
  profile?: string;
  display_name?: string;
}

export interface RoomMemberActivityDto {
  member_id?: string;
  status: string;
  thread_id?: string;
  round_index?: number;
  tool?: string;
}

export interface RoomDriverStatusDto {
  running: boolean;
  working: boolean;
  blocked: boolean;
  member_activity: RoomMemberActivityDto[];
  pending_actions: JsonObject[];
  last_error?: string;
}

export interface RoomDto {
  room_id: string;
  name: string;
  profile?: string;
  members: RoomMemberDto[];
  latest_seq?: number;
  disbanded_at?: number;
  updated_at?: number;
  /** Fences roster edits (`groups.members.update` `expected_revision`). */
  revision?: number;
}

export interface RoomEventDto {
  room_id: string;
  seq: number;
  event_id: string;
  kind: string;
  actor: RoomActorDto;
  payload: JsonObject;
  created_at: number;
}

// --- Cron Jobs & Routine Inbox ---

export interface CronScheduleObject {
  kind?: 'cron' | 'interval' | 'once' | string;
  expr?: string;
  minutes?: number;
  run_at?: string;
  display?: string;
  timezone?: string;
}

export interface CronJobDto {
  id: string;
  name?: string;
  prompt?: string;
  schedule?: string | CronScheduleObject | JsonValue;
  schedule_display?: string;
  state?: string;
  enabled?: boolean;
  paused?: boolean;
  paused_at?: number | string | null;
  last_status?: string;
  last_error?: string;
  last_output?: string;
  last_run_at?: number | string | null;
  next_run_at?: number | string | null;
  profile?: string;
}

export interface InboxItemDto {
  session_id: string;
  job_id: string;
  job_name: string;
  delivered_at: number;
  preview: string;
  unread: boolean;
  running: boolean;
  profile: string;
}

/**
 * Tolerant decoder for `GET /api/cron/jobs`:
 * supports both bare `CronJobDto[]` arrays and `{ jobs: CronJobDto[] }` objects.
 */
export function normalizeCronJobsResponse(raw: unknown): CronJobDto[] {
  const list = Array.isArray(raw)
    ? raw
    : isJsonObject(raw) && Array.isArray(raw['jobs'])
      ? raw['jobs']
      : [];

  const result: CronJobDto[] = [];
  for (const item of list) {
    if (!isJsonObject(item)) continue;
    const id = readString(item['id']);
    if (!id) continue;
    result.push({
      id,
      name: readRawString(item['name']),
      prompt: readRawString(item['prompt']),
      schedule: item['schedule'] as CronJobDto['schedule'],
      schedule_display: readRawString(item['schedule_display']),
      state: readRawString(item['state']),
      enabled: readBoolean(item['enabled']),
      paused: readBoolean(item['paused']),
      paused_at: (item['paused_at'] as number | string | null | undefined) ?? undefined,
      last_status: readRawString(item['last_status']),
      last_error: readRawString(item['last_error']),
      last_output: readRawString(item['last_output']),
      last_run_at: (item['last_run_at'] as number | string | null | undefined) ?? undefined,
      next_run_at: (item['next_run_at'] as number | string | null | undefined) ?? undefined,
      profile: readRawString(item['profile']),
    });
  }
  return result;
}

export function resolveCronScheduleLabel(job: CronJobDto): string | undefined {
  const display = readString(job.schedule_display);
  if (display) return display;
  if (typeof job.schedule === 'string') return readString(job.schedule);
  if (isJsonObject(job.schedule)) {
    const objDisplay = readString(job.schedule['display']);
    if (objDisplay) return objDisplay;
    const kind = readString(job.schedule['kind']);
    if (kind === 'interval') {
      const mins = readNumber(job.schedule['minutes']);
      if (mins !== undefined) return `Every ${mins} min`;
    }
    if (kind === 'once') {
      const runAt = readString(job.schedule['run_at']);
      if (runAt) return `Once at ${runAt}`;
    }
    return readString(job.schedule['expr']);
  }
  return undefined;
}

// --- Kanban Plugin DTOs & Workflow Rules ---

export interface KanbanTaskProgressDto {
  done?: number;
  total?: number;
}

export interface KanbanTaskDto {
  id: string;
  title?: string;
  body?: string;
  status?: string;
  priority?: string | number;
  assignee?: string;
  tenant?: string;
  latest_summary?: string | null;
  result?: string | null;
  last_failure_error?: string | null;
  current_run_id?: number | null;
  current_run_started_at?: number | string | null;
  comment_count?: number;
  progress?: KanbanTaskProgressDto;
  created_at?: number | string;
  completed_at?: number | string | null;
}

export interface KanbanColumnDto {
  name: string;
  id?: string;
  title?: string;
  tasks: KanbanTaskDto[];
}

export interface KanbanBoardSummaryDto {
  slug?: string;
  name?: string;
  title?: string;
  active?: boolean;
  is_current?: boolean;
  total?: number;
}

export interface KanbanBoardResponse {
  columns?: KanbanColumnDto[] | Record<string, KanbanTaskDto[]> | JsonValue;
  tasks?: KanbanTaskDto[];
  tenants?: string[];
  assignees?: string[];
  latest_event_id?: number;
  now?: number;
}

export interface KanbanCommentDto {
  id?: string | number;
  author?: string;
  body?: string;
  created_at?: number | string;
}

export interface KanbanRunDto {
  id: number | string;
  task_id?: string;
  profile?: string | null;
  step_key?: string | null;
  status?: string | null;
  outcome?: string | null;
  summary?: string | null;
  error?: string | null;
  started_at?: number | string | null;
  ended_at?: number | string | null;
}

export interface KanbanEventDto {
  id?: number | string;
  kind?: string;
  payload?: Record<string, JsonValue> | null;
  created_at?: number | string | null;
  run_id?: number | string | null;
}

export interface KanbanTaskDetailResponse {
  task?: KanbanTaskDto;
  comments: KanbanCommentDto[];
  runs?: KanbanRunDto[];
  events?: KanbanEventDto[];
}

/**
 * Matches `hermes_cli/kanban_workflow.py` and iOS/Android `KanbanWorkflow`.
 * `running` is set only by the dispatcher; `scheduled` and `review` require
 * a wake time or reviewer, so none of them are direct manual move targets.
 */
export const KanbanWorkflow = {
  lockedColumns: new Set<string>(['running', 'scheduled', 'review']),
  creatableColumns: ['triage', 'todo', 'ready'] as readonly string[],
  fallbackColumns: ['triage', 'todo', 'ready', 'blocked', 'done'] as readonly string[],

  manualMoves: {
    triage: new Set<string>(['todo', 'ready']),
    todo: new Set<string>(['triage', 'ready']),
    scheduled: new Set<string>(['triage', 'todo', 'ready']),
    ready: new Set<string>(['triage', 'todo', 'blocked', 'done']),
    running: new Set<string>(['triage', 'todo', 'ready', 'blocked', 'done']),
    blocked: new Set<string>(['triage', 'todo', 'ready', 'done']),
    review: new Set<string>(['triage', 'todo', 'ready', 'done']),
    done: new Set<string>(['triage', 'todo', 'ready']),
    archived: new Set<string>(['triage', 'todo', 'ready']),
  } as Readonly<Record<string, ReadonlySet<string>>>,

  /**
   * Columns a card in `status` may be moved to, preserving board column order.
   * Custom demo/board columns outside the known workflow may move anywhere
   * except locked columns.
   */
  moveTargets(fromStatus: string, columns: readonly string[]): string[] {
    const current = fromStatus.trim().toLowerCase();
    const allowed = this.manualMoves[current];
    if (allowed) {
      return columns.filter((col) => allowed.has(col.trim().toLowerCase()));
    }
    return columns.filter((col) => {
      const normalized = col.trim().toLowerCase();
      return normalized !== current && !this.lockedColumns.has(normalized);
    });
  },

  /**
   * Columns in which a new card may be placed, preserving board column order.
   */
  creatable(columns: readonly string[]): string[] {
    const creatableSet = new Set(this.creatableColumns);
    const known = columns.filter((col) => creatableSet.has(col.trim().toLowerCase()));
    if (known.length > 0) return known;
    return columns.filter((col) => !this.lockedColumns.has(col.trim().toLowerCase()));
  },
} as const;

function parseKanbanTask(raw: unknown, fallbackStatus?: string): KanbanTaskDto | null {
  if (!isJsonObject(raw)) return null;
  const id = readString(raw['id']);
  if (!id) return null;
  const progressRaw = isJsonObject(raw['progress']) ? raw['progress'] : undefined;
  return {
    id,
    title: readRawString(raw['title']),
    body: readRawString(raw['body']),
    status: readString(raw['status']) ?? fallbackStatus ?? 'todo',
    priority:
      typeof raw['priority'] === 'string' || typeof raw['priority'] === 'number'
        ? raw['priority']
        : undefined,
    assignee: readRawString(raw['assignee']),
    tenant: readRawString(raw['tenant']),
    latest_summary: readRawString(raw['latest_summary']),
    current_run_id: readNumber(raw['current_run_id']),
    current_run_started_at:
      (raw['current_run_started_at'] as number | string | null | undefined) ?? undefined,
    comment_count: readNumber(raw['comment_count']),
    progress: progressRaw
      ? {
          done: readNumber(progressRaw['done']),
          total: readNumber(progressRaw['total']),
        }
      : undefined,
    created_at:
      typeof raw['created_at'] === 'number' || typeof raw['created_at'] === 'string'
        ? raw['created_at']
        : undefined,
    completed_at: (raw['completed_at'] as number | string | null | undefined) ?? undefined,
  };
}

/**
 * Tolerant decoder for `KanbanBoardResponse`: supports
 * 1) `columns` as an array of `{ name | id | title, tasks | cards }`
 * 2) `columns` as an object map `{ [colName]: KanbanTaskDto[] }`
 * 3) flat `tasks: KanbanTaskDto[]` grouped by `status`
 */
export function normalizeKanbanBoardColumns(board: KanbanBoardResponse | unknown): KanbanColumnDto[] {
  if (!isJsonObject(board)) return [];
  const rawColumns = board['columns'];

  if (Array.isArray(rawColumns)) {
    const columns: KanbanColumnDto[] = [];
    for (const item of rawColumns) {
      if (!isJsonObject(item)) continue;
      const colName =
        readString(item['name']) ??
        readString(item['id']) ??
        readString(item['title']) ??
        'todo';
      const rawTasks = Array.isArray(item['tasks'])
        ? item['tasks']
        : Array.isArray(item['cards'])
          ? item['cards']
          : [];
      const tasks: KanbanTaskDto[] = [];
      for (const taskRaw of rawTasks) {
        const parsed = parseKanbanTask(taskRaw, colName);
        if (parsed) tasks.push(parsed);
      }
      columns.push({
        name: colName,
        id: readString(item['id']),
        title: readString(item['title']),
        tasks,
      });
    }
    return columns;
  }

  if (isJsonObject(rawColumns)) {
    const columns: KanbanColumnDto[] = [];
    for (const [colName, value] of Object.entries(rawColumns)) {
      const tasks: KanbanTaskDto[] = [];
      if (Array.isArray(value)) {
        for (const taskRaw of value) {
          const parsed = parseKanbanTask(taskRaw, colName);
          if (parsed) tasks.push(parsed);
        }
      }
      columns.push({ name: colName, tasks });
    }
    return columns;
  }

  if (Array.isArray(board['tasks'])) {
    const grouped = new Map<string, KanbanTaskDto[]>();
    for (const taskRaw of board['tasks']) {
      const parsed = parseKanbanTask(taskRaw);
      if (!parsed) continue;
      const colName = parsed.status ?? 'todo';
      const bucket = grouped.get(colName);
      if (bucket) {
        bucket.push(parsed);
      } else {
        grouped.set(colName, [parsed]);
      }
    }
    return Array.from(grouped.entries()).map(([name, tasks]) => ({ name, tasks }));
  }

  return [];
}

// --- Mind: Learning Graph, Skills & Curator ---

export interface LearningNodeDto {
  id: string;
  label: string;
  kind: 'skill' | 'memory' | string;
  memorySource?: string;
  timestamp?: number;
  category: string;
  useCount: number;
  state: string;
  createdBy?: string;
  pinned: boolean;
}

export interface LearningEdgeDto {
  source: string;
  target: string;
}

export interface LearningClusterDto {
  category: string;
  count: number;
}

export interface LearningMemoryCardDto {
  source: string;
  title: string;
  body: string;
  fingerprint: string;
  timestamp?: number;
}

export interface LearningStatsDto {
  nodes: number;
  learned_skills: number;
  memory_nodes: number;
  memory_skill_edges: number;
  used: number;
  agent_created: number;
}

export interface LearningGraphResponse {
  nodes: LearningNodeDto[];
  edges: LearningEdgeDto[];
  clusters: LearningClusterDto[];
  memory: LearningMemoryCardDto[];
  stats: LearningStatsDto;
}

export interface SkillItemDto {
  name: string;
  description?: string;
  category?: string;
  enabled: boolean;
  locked: boolean;
  usage: number;
  provenance?: string;
}

export interface CuratorStatusDto {
  enabled: boolean;
  paused: boolean;
  interval_hours?: number;
  last_run_at?: number | string | null;
  min_idle_hours?: number;
  stale_after_days?: number;
  archive_after_days?: number;
}

// --- Usage Analytics ---

export interface UsageTotalsDto {
  total_sessions: number;
  total_api_calls?: number;
  total_input?: number;
  total_output?: number;
  total_cache_read?: number;
  total_reasoning?: number;
  total_estimated_cost: number;
  total_actual_cost: number;
}

export interface UsageDailyEntryDto {
  day: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  reasoning_tokens: number;
  api_calls: number;
  sessions: number;
  estimated_cost: number;
  actual_cost: number;
}

export interface UsageModelEntryDto {
  model: string;
  input_tokens: number;
  output_tokens: number;
  api_calls: number;
  sessions: number;
  estimated_cost: number;
}

export interface UsageSkillsSummaryDto {
  distinct_skills_used: number;
  total_skill_actions: number;
  total_skill_edits: number;
  total_skill_loads: number;
}

export interface UsageSkillEntryDto {
  skill: string;
  total_count: number;
  view_count: number;
  manage_count: number;
  percentage: number;
  last_used_at?: number;
}

export interface UsageSkillsBreakdownDto {
  summary: UsageSkillsSummaryDto;
  top_skills: UsageSkillEntryDto[];
}

export interface UsageAnalyticsResponse {
  period_days: number;
  totals: UsageTotalsDto;
  daily: UsageDailyEntryDto[];
  by_model: UsageModelEntryDto[];
  skills: UsageSkillsBreakdownDto;
}

// --- MCP Connectors & Hosted Connected Apps ---

export interface McpServerDto {
  name: string;
  transport?: string;
  url?: string;
  command?: string;
  enabled?: boolean;
  description?: string;
  source?: string;
  plugin?: string;
  auth?: string;
}

export interface McpOAuthFlowSnapshot {
  flow_id?: string;
  status?: string;
  authorization_url?: string;
  error?: string;
}

export interface McpTestResult {
  ok: boolean;
  toolCount: number;
  error?: string;
}

export interface ConnectedApp {
  slug: string;
  name: string;
  description: string;
  connected: boolean;
  status?: string;
  connectionId?: string;
}

export interface ConnectedAppsState {
  loaded: boolean;
  available: boolean;
  apps: ConnectedApp[];
  error?: string;
}

// --- Files & Media ---

export interface HermesFileItemDto {
  name: string;
  path: string;
  size?: number;
  mime?: string;
  mime_type?: string;
  is_dir?: boolean;
  is_directory?: boolean;
  modified_at?: number | string;
  mtime?: number | string;
}

// --- Gateway JSON-RPC 2.0 Frames ---

export interface GatewayRpcError {
  code: number;
  message: string;
  data?: JsonValue;
}

export interface GatewayRpcRequestFrame {
  jsonrpc?: '2.0';
  id: RpcId;
  method: string;
  params?: JsonObject;
}

export interface GatewayRpcResponseFrame {
  jsonrpc?: '2.0';
  id: RpcId;
  result?: JsonValue;
  error?: GatewayRpcError;
}

export interface GatewayRpcEventFrame {
  jsonrpc?: '2.0';
  method?: string;
  event?: string;
  params?: JsonObject;
  payload?: JsonObject;
  seq?: number;
  session_id?: string;
}

export type GatewayRpcFrame =
  | GatewayRpcRequestFrame
  | GatewayRpcResponseFrame
  | GatewayRpcEventFrame;
