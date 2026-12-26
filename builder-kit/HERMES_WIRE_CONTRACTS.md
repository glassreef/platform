# Hermes Agent Canonical Wire Contracts (`v1.0.7`)

> **Pinned Release Tag:** `v1.0.7` (`364f6582025d4c9c85690e1030924699f175b02d`)  
> **Supported Server Range:** `>=1.0.5 <2.0.0`  
> **Machine Lockfile:** [hermes-contract-lock.json](./hermes-contract-lock.json)  
> **Drift Checker:** `npm run check:contracts` (`node scripts/check-hermes-contracts.mjs [--target <tag|HEAD> | --live <https://server> | --write <tag>]`)

Every GlassReef SDK across **Web (`@glassreef/core`)**, **Studio MCP (`@glassreef/studio-mcp`)**, **iOS (`GlassReefKit`)**, and **Android (`:glassreef-core`)** MUST implement the exact wire routes, request models, and response envelopes defined by `hermes-agent` below — never invent or guess field names.

### How `hermes-agent` Enforces (and Where It Can Drift From) Its Own Contracts
1. **WebSocket (`hermes-gateway-v1`) — Strictly Generated & CI-Verified Upstream:** `hermes-agent/scripts/gen_gateway_contracts.py` renders `tui_gateway/contracts/` into `apps/shared/src/gateway-contract.openrpc.json` and `gateway-contract.generated.ts`, and `tests/tui_gateway/contracts/test_generated.py::test_catalog_covers_the_whole_wire` scans `gateway/*.py` + `tui_gateway/*.py` + `tools/*.py` to guarantee zero undocumented events/RPCs/server-requests. Both generated files are SHA-256-pinned in `hermes-contract-lock.json`.
2. **FastAPI REST Routers (`web_routers/*.py`, `plugins/kanban/dashboard/plugin_api.py`) — Untyped Response Dicts:** Inputs use Pydantic `BaseModel` (`CreateTaskBody`, `UpdateTaskBody`, `CommentBody`), **but responses return raw Python `dict[str, Any]` without `response_model=`**. `hermes-contract-lock.json` therefore checks both `@router.*` decorators and `requiredSourceInvariants` (e.g. `{"task": _task_dict(` and `CommentBody.body`) directly against upstream router source.
3. **Live Running Server Booted-Commit Cross-Check (`--live <url>`):** A live server running a canary build between `v1.0.6` and `v1.0.7` still reports `"version": "1.0.6"` in `/api/status`, **but `GET /api/health` returns `"commit": info.commit` (the exact git SHA the live server process booted from in memory)**. Run `npm run check:contracts -- --live https://<your-server>` to diff our lockfile against the exact commit running in memory on your live server.

---

## 1. Status, Identity & WebSocket Handshake

| Operation | Method & Path | Upstream Source (`hermes-agent`) | Request / Headers | Response Envelope & Notes |
| --- | --- | --- | --- | --- |
| **Anonymous Probe** | `GET /api/status` | `hermes_cli/web_routers/status_public.py`, `status.py` | **Zero** `Authorization`/`Cookie` headers (`credentials: 'omit'`, no 401 retry) | `{ version, install_id, auth_required, profiles?: [...] }` — pin `install_id` (TOFU); never derive `SavedServer.id` from `install_id`. |
| **Mint WS Ticket** | `POST /api/webapp/socket-ticket?socket=gateway` | `hermes_cli/web_routers/webapp.py` (`@router.post("/api/webapp/socket-ticket")`) | `Bearer` or session token | `{ ticket }` (one-use ticket). Fallback to `/api/auth/ws-ticket` only on pre-`1.0.5` HTTP 404. |
| **Gateway WebSocket** | `GET /api/ws` (WS Upgrade) | `hermes_cli/web_server_boundary.py`, `tui_gateway/contracts/canonical.py`, `server_requests.py` | `Sec-WebSocket-Protocol: hermes-gateway-v1, hermes-gateway-ticket.<ticket>` | JSON-RPC 2.0 stream (`session.prompt`, `tool.approval`, `clarify`, `secret`). |

---

## 2. Kanban Plugin REST API (`/api/plugins/kanban/*`)

Upstream source: `plugins/kanban/dashboard/plugin_api.py` (mounted at `/api/plugins/kanban`).

| Operation | Method & Path | Request Payload (`BaseModel`) | Response Envelope (`v1.0.7`) |
| --- | --- | --- | --- |
| **List Boards** | `GET /api/plugins/kanban/boards` | — | `{ boards: KanbanBoardSummary[], current?: string }` |
| **Create Board (Idempotent)** | `POST /api/plugins/kanban/boards` | `{ slug, name?, description?, switch? }` | `{ board: KanbanBoardSummary, current?: string }` |
| **Get Board** | `GET /api/plugins/kanban/board?board=<slug>` | — | `{ board: string, columns: Record<ColumnName, KanbanTask[]> \| KanbanColumn[] }` |
| **Get Task Detail** | `GET /api/plugins/kanban/tasks/{task_id}?board=<slug>` | — | `{ task: KanbanTask, comments: KanbanComment[], runs?: KanbanRun[] }` |
| **Create Task** | `POST /api/plugins/kanban/tasks?board=<slug>` | `CreateTaskBody`: `{ title: string, body?: string, assignee?: string, triage?: boolean, priority?: number }` | **`{ task: KanbanTask, dispatcher_warning?: ... }`** *(Always unwrap `resp.task ?? resp`!)* |
| **Update / Move Task** | `PATCH /api/plugins/kanban/tasks/{task_id}?board=<slug>` | `UpdateTaskBody`: `{ status?: string, assignee?: string, title?: string, body?: string, priority?: number }` | **`{ task: KanbanTask }`** *(Always unwrap `resp.task ?? resp`!)* |
| **Add Comment** | `POST /api/plugins/kanban/tasks/{task_id}/comments?board=<slug>` | `CommentBody`: **`{ body: string, author?: string }`** *(Field is `body`, NOT `text`!)* | `{ ok: true }` |
| **Reclaim / Stop Task** | `POST /api/plugins/kanban/tasks/{task_id}/reclaim?board=<slug>` | `ReclaimBody`: `{ reason?: string }` | `{ ok: true }` |
| **Terminate Run** | `POST /api/plugins/kanban/runs/{run_id}/terminate?board=<slug>` | `TerminateRunBody`: `{ reason?: string }` | `{ ok: true }` |

---

## 3. Scheduled Cron Routines (`/api/cron/*`)

Upstream source: `hermes_cli/web_routers/cron.py`.

| Operation | Method & Path | Notes (`v1.0.7`) |
| --- | --- | --- |
| **List Routines** | `GET /api/cron/jobs?profile=<profile>` | Returns `CronJob[]` or `{ jobs: CronJob[] }`. |
| **Create Routine** | `POST /api/cron/jobs?profile=<profile>` | JSON body `{ name, prompt, schedule }`. |
| **Update Routine** | `PUT /api/cron/jobs/{job_id}?profile=<profile>` | Uses **`PUT`** (not `PATCH`). |
| **Trigger Now** | `POST /api/cron/jobs/{job_id}/trigger?profile=<profile>` | Path suffix is **`/trigger`** (fallback to `/run` only on HTTP 404). |
| **Pause / Resume** | `POST /api/cron/jobs/{job_id}/pause` · `/resume` | Toggles routine execution state. |
| **Delete Routine** | `DELETE /api/cron/jobs/{job_id}?profile=<profile>` | Deletes routine. |

---

## 4. Usage & Cost Analytics (`/api/analytics/*`)

Upstream source: `hermes_cli/web_routers/analytics.py`.

| Operation | Method & Path | Response Envelope (`v1.0.7`) |
| --- | --- | --- |
| **Usage Summary** | `GET /api/analytics/usage?days=<days>&profile=<profile>` | `{ period_days, totals: { total_sessions, total_estimated_cost, total_actual_cost }, daily: [...], by_model: [...], skills: {...} }` *(Fallback to `/api/usage` only on HTTP 404).* |

---

## 5. Upgrading the Pinned Hermes Release Tag

When `hermes-agent` cuts a new release (e.g. `v1.0.8`):
1. Run `npm run check:contracts -- --target v1.0.8` inside `glassreef-platform` to inspect every changed upstream file digest and verify all `requiredRoutes` still exist.
2. Update any changed DTOs/endpoints across `@glassreef/core`, `@glassreef/studio-mcp`, `GlassReefKit` (`glassreef-ios`), and `:glassreef-core` (`glassreef-android`) in lockstep.
3. Run `npm run check:contracts -- --write v1.0.8` to update `hermes-contract-lock.json` and commit with updated contract tests.
