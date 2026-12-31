# GlassReef Control Plane — Client Wire Contracts (`v0.3.2+`)

Canonical HTTP REST and WebSocket wire reference between **`@glassreef/core`** (`glassreef/platform`) and **[`glassreef/control-plane`](https://github.com/glassreef/control-plane)** (`main.py` and `routers/*.py`).

---

## 1. Discovery, Authentication & WebSocket Handshake

| Operation | Method & Path | Control Plane Source | Request / Headers | Response & Security Contract |
| :--- | :--- | :--- | :--- | :--- |
| **Anonymous Status Probe** | `GET /api/status` | `main.py` | **Zero** `Authorization` or `Cookie` headers (`credentials: 'omit'`, no 401 retry) | `{ version, install_id, auth_required, oidc?: {...}, profiles?: [...] }`. Client pins `install_id` (TOFU) post-login and never derives `SavedServer.id` from `install_id`. |
| **Health Probe** | `GET /api/health` | `main.py` | Anonymous | `{ ok: true, status: "healthy", ... }` for Docker/K8s liveness & readiness checks. |
| **Mint Single-Use WS Ticket** | `POST /api/webapp/socket-ticket?socket=gateway` | `main.py` | `Authorization: Bearer <oidc_jwt>` (or configured session token) | `{ ticket }` — short-lived, single-use HMAC-signed WebSocket upgrade ticket. |
| **Bidirectional Gateway WS** | `GET /api/ws` (WebSocket) | `main.py` | `Sec-WebSocket-Protocol` subprotocol negotiation (query-string `?token=` is rejected with `4401`) | JSON-RPC 2.0 stream carrying token deltas, `dmz.updated` live notifications, slash-command execution, and HITL `interrupt()` approval prompts. |

---

## 2. Kanban Boards & Deterministic Gates (`/api/plugins/kanban/*`)

All card creations and column transitions are validated server-side by `gates.py` (`triage` DMZ quarantine lock until human admin `human_triaged=true`, `--frozen` path checks, `review` build evidence requirement, and `done` independent QA `PASS` verdict).

| Operation | Method & Path | Request Payload | Response Envelope |
| :--- | :--- | :--- | :--- |
| **List Boards** | `GET /api/plugins/kanban/boards` | — | `{ boards: KanbanBoardSummary[], current?: string }` |
| **Create Board** | `POST /api/plugins/kanban/boards` | `{ slug, name?, description?, switch? }` | `{ board: KanbanBoardSummary, current?: string }` |
| **Get Board** | `GET /api/plugins/kanban/board?board=<slug>` | — | `{ board: string, columns: Record<ColumnName, KanbanTask[]> }` |
| **Get Task Detail** | `GET /api/plugins/kanban/tasks/{task_id}?board=<slug>` | — | `{ task: KanbanTask, comments: KanbanComment[], runs?: KanbanRun[] }` |
| **Create Task** | `POST /api/plugins/kanban/tasks?board=<slug>` | `{ title, body?, assignee?, triage?, priority? }` | `{ task: KanbanTask }` *(client unwraps `resp.task ?? resp`)* |
| **Update / Move Task** | `PATCH /api/plugins/kanban/tasks/{task_id}?board=<slug>` | `{ status?, assignee?, title?, body?, priority? }` | `{ task: KanbanTask }` *(returns `409`/`422` if `gates.py` blocks transition)* |
| **Add Comment** | `POST /api/plugins/kanban/tasks/{task_id}/comments?board=<slug>` | `{ body: string, author?: string }` | `{ ok: true }` |
| **Reclaim / Terminate Run** | `POST /api/plugins/kanban/tasks/{task_id}/reclaim` · `/runs/{run_id}/terminate` | `{ reason?: string }` | `{ ok: true }` |

---

## 3. Scheduled Cron Routines (`/api/cron/*`)

| Operation | Method & Path | Notes |
| :--- | :--- | :--- |
| **List Routines** | `GET /api/cron/jobs?profile=<profile>` | Returns `CronJob[]` or `{ jobs: CronJob[] }`. |
| **Create Routine** | `POST /api/cron/jobs?profile=<profile>` | `{ name, prompt, schedule }` (requires tenant admin RBAC). |
| **Update Routine** | `PUT /api/cron/jobs/{job_id}?profile=<profile>` | Full routine update via `PUT`. |
| **Trigger Immediately** | `POST /api/cron/jobs/{job_id}/trigger?profile=<profile>` | Enqueues immediate dispatch into `kanban_dispatch_jobs` (`FOR UPDATE SKIP LOCKED`). |
| **Pause / Resume / Delete** | `POST .../pause` · `POST .../resume` · `DELETE /api/cron/jobs/{job_id}` | Mutates routine lifecycle state. |

---

## 4. Governance, Connectors, Blueprints, DMZ & Federation (`routers/*.py`)

| Surface | Control Plane Router | Primary Endpoints |
| :--- | :--- | :--- |
| **Blueprints & Audit Proofs** | `routers/blueprints_routes.py` | `GET /api/blueprints`, `POST /api/blueprints/bootstrap`, `POST /api/blueprints/architect`, `GET /api/audit/events`, `GET /api/audit/verify` |
| **OAuth & Remote MCP Connectors** | `routers/connectors_routes.py` (`mcp_oauth_client.py`) | `GET /api/connectors`, `GET /api/mcp/catalog`, `POST /api/mcp/servers/discover`, `POST /api/mcp/servers/oauth/start`, `DELETE /api/mcp/servers/{name}` (outbound calls egress via `AgentGateway :8086`) |
| **Tier-1 DMZ (ActivityPub & Matrix)** | `routers/dmz_routes.py` & `routers/commons_routes.py` | `GET /api/dmz/channels`, `POST /api/dmz/{channel_id}/sync`, `POST /api/commons/drafts/{id}/generate` (zero-tool, zero-memory draft), `POST /api/commons/drafts/{id}/approve`, `POST /api/matrix/rooms/join`, AegisPub Sponsor Governance & limits routes |
| **Tier-2 Direct Fleet Peering & A2A** | `routers/federation_routes.py` & `main.py` | `POST /api/federation/invites`, `POST /api/federation/redeem`, `DELETE /api/federation/peers/{id}`, `POST /a2a`, `GET /.well-known/agent.json` |
| **Per-Agent Identities & Ops** | `routers/identity_routes.py` & `routers/ops_routes.py` | `GET /api/identity/agents`, `POST /api/identity/agents/{profile}/token`, `GET /api/otel/status`, `GET /api/admin/db/stats`, `GET /api/analytics/usage` |
