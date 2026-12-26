# GlassReef Platform — Backend Runtime Strategy: Control Plane Decomposition & Stateless Scale-to-Zero LangGraph Execution

> **Document Status:** Architectural Strategy & Engineering Specification (`RFC-002` · Planning Reference for `glassreef-platform` `v0.4+`)  
> **Date:** 2026-12-18  
> **Scope:** Evaluation of `hermes-agent` (~20% consumed surface) vs. decomposing the GlassReef backend into an **External GlassReef Control Plane** (Kanban, Cron, Webhooks, WS Edge) + **Stateless Scale-to-Zero LangGraph Workers (`glassreef-looper`)** + **Optional Ephemeral Sandboxes**, paired with `RFC-001` (`agentgateway.dev` + `glassreef-connect`).  
> **Companion Specs:** [ARCHITECTURE.md](./ARCHITECTURE.md) · [DEPLOYMENT_ARCHITECTURE.md](./DEPLOYMENT_ARCHITECTURE.md) · [CONNECTOR_GATEWAY_ARCHITECTURE.md](./CONNECTOR_GATEWAY_ARCHITECTURE.md) · [LOCAL_RUNTIME_ROADMAP.md](./LOCAL_RUNTIME_ROADMAP.md) · [WIRE_PROTOCOL_DRIFT.md](./WIRE_PROTOCOL_DRIFT.md) · [HERMES_WIRE_CONTRACTS.md](../builder-kit/HERMES_WIRE_CONTRACTS.md)

---

## 1. Executive Summary & Core Thesis

Today, live GlassReef verticals (**GlassReef** and **Eidolon for Hermes**) run against self-hosted **`hermes-agent`** (`nousresearch/hermes-agent`, pinned at `v1.0.6` wire contract) acting as an all-in-one monolith that bundles Kanban boards, cron schedules, conversational turns, memory, and local shell execution inside embedded SQLite WAL files.

Because GlassReef enforces a **Strict 3-Layer Modular Boundary**—where Layer-2 UI (`@glassreef/ui`, `GlassReefUI`, `:glassreef-ui`) and Layer-3 vertical apps never call raw `fetch()` or `WebSocket`—migrating off or extending beyond `hermes-agent` requires **zero Layer-2 or Layer-3 rewrites**. Three architectural insights define GlassReef's long-term runtime strategy:

1. **GlassReef Consumes Only ~20% of `hermes-agent`—and 5 of Those 6 Subsystems Belong Outside the Agent Process:**
   - **`RFC-001` ([CONNECTOR_GATEWAY_ARCHITECTURE.md](./CONNECTOR_GATEWAY_ARCHITECTURE.md))** already extracts LLM routing, spend caps, CEL tool RBAC, 3-legged OAuth token vaulting (`glassreef-connect`), federated MCP connectors (`agentgateway.dev`), and usage metering out of `hermes-agent`.
   - **Kanban boards/dispatch, Cron scheduling, inbound SaaS webhooks, and WebSocket client fan-out** likewise belong in an external **GlassReef Control Plane** (evolving from `@glassreef/relay`), reducing the agent runtime to a pure execution worker.
2. **Stateless, Scale-to-Zero Execution Transforms Cloud Unit Economics:**
   - An agent workflow spends 95%+ of wall-clock time waiting on LLM streams, HTTP MCP calls, or hours-long human approvals (`tool.approval` / `clarify`).
   - Persisting personas (`SOUL.md`/`MEMORY.md`) and graph checkpoints in Postgres (or SQLite in single-node VPC mode) allows agent workers to hold **zero durable in-memory state between steps**—dropping idle workspace compute from **`~759 MiB` RAM + 1 block volume per tenant** down to **`0 MiB` RAM (\$0 idle compute)**.
3. **Open-Source LangGraph (`MIT`) Is the Ideal Execution Engine—Unlocking Both Agent Loops and Declarative Graph Workflows:**
   - Adopting the MIT-licensed **LangGraph** SDK (`@langchain/langgraph` + `PostgresSaver` / `SqliteSaver`) inside `glassreef-looper` provides battle-tested super-step checkpointing, zero-RAM human-in-the-loop hibernation (`interrupt()` + `Command({ resume })`), multi-mode streaming, and cyclic/DAG **`StateGraph` workflows**—turning `glassreef-blueprint.yaml` ("CAD for Agentic Systems") directly into an executable graph compiler and cutting Phase 2 build effort roughly in half (**~2 to 3 engineer-months total** across the entire migration).

---

## 2. Actual `hermes-agent` Surface Consumed Today (~20% of Upstream)

While `hermes-agent` ships a `5.42 GB` container bundling an Ink CLI/TUI, ACP editor server, desktop browser controller, and ~200 non-canonical TUI RPCs ([WIRE_PROTOCOL_DRIFT.md](./WIRE_PROTOCOL_DRIFT.md)), GlassReef’s entire live footprint ([HERMES_WIRE_CONTRACTS.md](../builder-kit/HERMES_WIRE_CONTRACTS.md)) spans **6 subsystems**:

| # | Subsystem | Consumed Wire Surface (`v1.0.6` Lock) | Target Owner in Decomposed Architecture |
| :--- | :--- | :--- | :--- |
| **1** | **LLM Routing, MCP Tools, OAuth & Usage** | `/api/analytics/usage`, MCP client calls, provider/model config | **Externalized via `RFC-001`** (`agentgateway.dev` + `glassreef-connect`) |
| **2** | **Identity, Auth & WS Fan-Out Edge** | `GET /api/status`, `/api/health`, `POST /api/webapp/socket-ticket`, `GET /api/ws` | **GlassReef Control Plane** (evolves from `@glassreef/relay`) |
| **3** | **Kanban Boards, Workflows & Dispatch** | `/api/plugins/kanban/{boards,board,tasks,comments,reclaim,runs/*/terminate}` | **GlassReef Control Plane** (typed DB + workflow dispatcher) |
| **4** | **Cron Routines & Inbound Webhooks** | `/api/cron/jobs/*` (`list`, `create`, `put`, `pause`, `resume`, `trigger`) | **GlassReef Control Plane** (durable cron & webhook trigger engine) |
| **5** | **Multi-Agent Group Rooms** | `groups.{create,list_all,send,log,state,continue,stop,members.update}` | **LangGraph Supervisor `StateGraph`** (dispatched via Control Plane) |
| **6** | **1:1 Agent Loops, Graph Workflows & HITL** | `session.*`, `prompt.*`, `SOUL.md`/`MEMORY.md`, `tool.approval`/`clarify`/`secret` | **Stateless LangGraph `glassreef-looper`** *(or BYO `hermes-agent` worker)* |

---

## 3. Pros & Cons of Monolithic `hermes-agent`

### 3.1 Pros of Staying on `hermes-agent` (Short-Term & BYO Mode)
1. **Free Upstream Harness Maintenance:** Nous Research actively maintains model quirks, context compaction, `SKILL.md` conventions, and built-in messaging bots (Telegram/Discord/Slack).
2. **Zero-DB Single-Box Self-Hosting:** Single stateful container + embedded SQLite WAL on `/opt/data` requires zero external Postgres/Redis for local or small-team Docker Compose deployments.
3. **Built-In Ecosystem Distribution:** Native `hermes-gateway-v1` support gives *Eidolon for Hermes* instant adoption among existing `hermes-agent` self-hosters.

### 3.2 Cons & Scaling Ceilings (Empirically Observed)
1. **Container Bloat & Kubernetes PSS Friction:** Unpacks to **`5.42 GB`** (`~1.38 GiB` pull, requiring >= 50–100 GiB K8s node root disks), idles at **`~759 MiB` RSS**, and boots as **PID 1 `root`** via `s6-overlay`—preventing Kubernetes `restricted` Pod Security Standards (contrast with `glassreef-web` at `~27 MiB` RSS under zero-warning `restricted:latest` PSS) ([DEPLOYMENT_ARCHITECTURE.md](./DEPLOYMENT_ARCHITECTURE.md#L70-L81)).
2. **Multi-Tenant SaaS Wall (`ReadWriteOncePod` SQLite):** Per-board and per-profile local SQLite files force `1 tenant = 1 StatefulSet + 1 block PVC + ~759 MiB idle RAM`, preventing scale-to-zero in **GlassReef Managed Cloud**.
3. **Untyped FastAPI REST Drift:** Upstream HTTP routers (`web_routers/*`, `plugin_api.py`) churn rapidly (~1,328 commits since July 2026) and return untyped `dict[str, Any]` (`#172288`), while WS models enforce `extra="forbid"` (`4000`/`4001`).
4. **No First-Class Graph Workflows or Custom Kanban Schemas:** Custom per-vertical Kanban state machines (`#54818`), deterministic multi-stage DAGs/subgraphs, parallel fan-out/fan-in verification, and multi-user RBAC are constrained by upstream's single-agent CLI loop architecture.

---

## 4. Target Architecture: Control Plane + Stateless LangGraph `glassreef-looper`

Separating **1. Control Plane State & WS Edge**, **2. Stateless LangGraph Execution ("The Brain")**, and **3. Optional Ephemeral MicroVM Sandboxes ("The Hands")** delivers scale-to-zero multi-tenant SaaS while keeping single-container Docker Compose self-hosting intact:

```mermaid
flowchart TB
    subgraph Clients["Layer 1–3 Clients (Web · iOS · Android · GlassReef MCP)"]
        UI["Thin Vertical Shells + Layer-1 Transport\n(Zero Layer-2/3 edits across migration)"]
    end

    subgraph ControlPlane["1. Always-On GlassReef Control Plane (~40–60 MiB Non-Root Service)"]
        Edge["Auth & WebSocket Fan-Out Edge\n(Evolves from @glassreef/relay · Event Replay & Live Token Deltas)"]
        Workflow["Blueprint Control Engine\n(Custom Kanban Columns · Cron · SaaS Webhooks · Run Registry)"]
        DB[("State & Checkpoint Store\nGlassReef: Multi-Tenant Postgres (RLS + PostgresSaver + pgvector)\nSingle-Node VPC: Embedded SQLite WAL (SqliteSaver)")]
        PubSub["Durable Queue & Stream Bus\n(Cloud: Redis Streams / NATS + pg-boss\nSingle-Node: In-Process SQLite Queue)"]
    end

    subgraph Compute["2. Stateless Scale-to-Zero Compute Plane"]
        Looper["Stateless glassreef-looper Pool (LangGraph MIT SDK)\n(1:1 ReAct Graphs · Multi-Agent Room Graphs · Blueprint Workflow DAGs\nSuspends to 0 RAM via interrupt() · Scales 0 -> N across tenants)"]
        HermesWorker["Optional BYO hermes-agent Worker\n(Supported via RemoteHermesTransport / Worker Adapter)"]
        Sandbox["Ephemeral MicroVM / Managed Sandbox ('The Hands' · Optional)\n(Firecracker / Cloud Run / gVisor OR Google Managed Agents · Booted ONLY on bash/git/python calls)"]
    end

    subgraph Governance["3. Unified Governance & Connector Plane (RFC-001)"]
        GW["agentgateway.dev + glassreef-connect\n(LLM Routing · Prompt Cache · Federated HTTP MCP · KMS OAuth Vault)"]
    end

    UI <-->|"HTTPS + WSS"| Edge
    Edge <--> DB & PubSub
    Workflow <--> DB & PubSub
    PubSub -->|"Invoke / Command(resume)"| Looper & HermesWorker
    Looper -->|"Super-Step Checkpoint & Stream Deltas"| DB & PubSub
    Looper -->|"OpenAI-Compat LLM + MCP Adapters"| GW
    Looper -.->|"MCP Sandbox Tool ONLY (~15% of verticals)"| Sandbox
```

---

## 5. Why LangGraph Is the Ideal Engine for `glassreef-looper`

Using **LangGraph** as the execution core elevates `glassreef-looper` beyond a basic `while (tool_calls)` loop into a **declarative graph runtime** purpose-built for **CAD for Agentic Systems**:

### 5.1 Beyond Simple Loops: Compiling `GlassReefBlueprint` into `StateGraph` Topologies

Because LangGraph models execution as typed `StateGraph` nodes, conditional edges, parallel `Send()` branches, and composable subgraphs, `glassreef-blueprint.yaml` can express three distinct execution patterns on one unified engine:

1. **Autonomous 1:1 Specialist Loop (Standard ReAct + Memory + Guardrails):**
   - `hydrate_context → llm_node → risk_gate_node (interrupt on high-risk tool) → mcp_tool_node → context_compaction_node`.
2. **Multi-Agent Group Rooms (`groups.send` Supervisor Graph):**
   - A Speaker-Router `StateGraph` using `Command({ goto: nextProfileId })` for `@mention` dispatch, round-table collaboration, and hard `recursionLimit` loop prevention.
3. **Structured Vertical Graph Workflows (Deterministic + Agentic Pipelines):**
   - When a vertical Kanban transition or routine demands predictable multi-stage execution rather than free-form prompting—such as **`Intake Parse → Parallel Research Fan-Out (Send) → Draft Synthesis → Critic Verification Subgraph → Human Sign-Off (interrupt) → SaaS Commit`**—the workflow compiles directly into a deterministic LangGraph `StateGraph` with guaranteed node ordering, schema validation between nodes, and per-node model routing (`flash` for triage, `sonnet`/`pro` for synthesis).

```mermaid
flowchart LR
    Intake["1. Intake & Normalize"] --> FanOut{"2. Parallel Fan-Out\n(LangGraph Send)"}
    FanOut --> ResearchA["Specialist A\n(CRM / Gmail MCP)"]
    FanOut --> ResearchB["Specialist B\n(Store / Billing MCP)"]
    ResearchA & ResearchB --> Draft["3. Synthesize Plan"]
    Draft --> Critic{"4. Critic Node\nPasses Policy?"}
    Critic -->|"Revise (max 2x)"| Draft
    Critic -->|"Approved"| Gate["5. Human Gate\ninterrupt() -> 0 RAM"]
    Gate -->|"Command(resume)"| Execute["6. Execute Mutating\nMCP Action"]
```

### 5.2 Zero-RAM HITL Hibernation via `interrupt()` & `Command({ resume })`

- **The Problem in Stateful Daemons:** Waiting 10 hours overnight for a mobile user to approve a high-risk tool call keeps a `~759 MiB` `hermes-agent` process resident in RAM.
- **Native LangGraph Mechanics:** Inside `risk_gate_node`, any tool flagged as requiring human approval invokes LangGraph's built-in `interrupt({ type: "tool.approval", tool, args, riskTier })`:
  1. LangGraph atomically flushes the graph checkpoint (`PostgresSaver` / `SqliteSaver`) under `thread_id = sessionId`.
  2. `glassreef-looper` emits `tool.approval` over the Control Plane WS Edge / push notifications and **returns immediately (`0 CPU`, `0 RAM`)**.
  3. Minutes or days later, when the user taps **Approve / Edit / Deny** on Web, iOS, or Android, the Control Plane dispatches `graph.stream(new Command({ resume: userDecision }), { configurable: { thread_id: sessionId } })` to **any** available stateless worker pod, resuming execution at that exact node.

### 5.3 Cloud-to-Local Storage Portability (`PostgresSaver` + `SqliteSaver`)

- **GlassReef Managed Cloud (Mode 3):** Uses `PostgresSaver` backed by multi-tenant Postgres (e.g., Neon / Cloud SQL), enabling shared autoscaled worker pools where **1,000 idle tenants consume \$0 compute**, plus crash-proof mid-turn failover and time-travel state inspection.
- **Single-Node Docker Compose & Sovereign VPC (Modes 1 & 2):** Uses `SqliteSaver` (WAL mode) inside the exact same binary/container, preserving zero-external-DB self-hosting (`docker compose up`).

### 5.4 Seamless Integration with `RFC-001` (`agentgateway.dev`)

- Every LangGraph LLM node connects via a single OpenAI-compatible client pointed at `http://glassreef-gateway:3000/v1` using a short-lived per-profile JWT (`agentgateway.dev` handles routing across Anthropic, Gemini, OpenAI, Bedrock, Vertex, or private `vLLM`, plus hard USD budgets and audit logs).
- Every LangGraph tool node dynamically binds federated MCP tools from `http://glassreef-gateway:3000/mcp` via `@langchain/mcp-adapters`, while `glassreef-connect` injects fresh OAuth tokens behind the gateway.

### 5.5 Alternative / Complementary Runtime Evaluation: Google AI Studio Managed Agents (`Interactions API`)

*Evaluated 2026-12-24 against the Gemini Interactions API (`google-genai` `3.12.0`, `antigravity-preview-09-2026`, `v1beta`).*

Google's **Managed Agents** (`client.interactions.create` + `client.agents.create`) provide a Google-hosted autonomous agent runtime with a remote Linux sandbox (`environment="remote"`), server-side multi-turn state (`previous_interaction_id` + `environment_id`), inline/repo persona & skill mounting (`.agents/AGENTS.md` + `.agents/skills/*/SKILL.md` ≈ `SOUL.md` + Hermes skills), native cron **Triggers**, and remote **Streamable HTTP MCP** connectors (`type: "mcp_server"`, supporting custom `headers` and `allowed_tools` allowlists).

**Empirical Prototype Benchmark (2026-12-24, `antigravity-preview-09-2026`):**
- **Turn 1 (cold remote Linux sandbox provision + inline `AGENTS.md` / `SKILL.md` + create `tasks.md` & `notes.md`):** `20.9s`
- **Turn 2 (warm sandbox reuse via `environment_id` + `previous_interaction_id` + edit both files):** `8.7s`

**Strategic Fit with GlassReef Platform & Eidolon AI Companions:**
- **Cloud-First Default vs. Hardcore Local Dev Split:** User interviews show a clear bifurcation between **business/consumer users** (who expect 60-second Web/Mobile SaaS onboarding with 1-click OAuth and zero local plugins, Docker, or networking) and **hardcore local developers** (who want local filesystem/CLI access and self-hosted sovereignty). Inverting the funnel makes **GlassReef Managed Cloud** (Web deployed on Cloud Run/Fly/Vercel + native iOS/Android talking to a stateless Cloud Run/Fly Control Plane + Managed Postgres RLS) the **default onboarding path**, while keeping **BYO Local / Self-Hosted Hermes** (`RemoteHermesTransport`) as an optional power-user mode in Onboarding/Settings—using the exact same Layer 1–3 UI.
- **Keep GlassReef Web UI Native (Don't Fork into AI Studio App Builder):** While Google AI Studio's app builder is useful for throwaway prototypes, production Web stays on `@glassreef/core` + `@glassreef/ui` to preserve 3-platform parity (Web/iOS/Android), 3-Tier Auth, tenant RLS, and Blueprint-driven shells.
- **Control Plane Decomposition Aligns 1:1:** Kanban boards, approval gates, multi-agent group rooms, auth/tenants, and the Hermes-compatible wire API remain in the **External GlassReef Control Plane** (Phase 1) and are exposed to any agent runner via `agentgateway.dev` Streamable HTTP MCP.
- **Where Managed Agents Wins (Recommended Use):**
  1. **Zero-Ops Cloud Sandbox ("The Hands") in Phase 3:** For the ~15% of coding/ops verticals needing remote Linux shell/git/Python execution without operating self-hosted Firecracker/gVisor microVM fleets, Managed Agents can serve as a pluggable cloud sandbox worker behind an MCP/runner adapter.
  2. **Optional Hosted Worker Adapter (`ManagedAgentRunner`) in Phase 2:** Can sit alongside `glassreef-looper` (LangGraph) and `HermesWorker` behind the Phase 1 Control Plane for Gemini-native SaaS tenants that want zero sandbox ops.
- **Why It Does *Not* Replace LangGraph `glassreef-looper` as the Primary Core:**
  1. **Model & Cloud Lock-In:** Google-hosted and Gemini-only (currently preview), conflicting with GlassReef's multi-model `agentgateway.dev` routing, sovereign VPC / air-gapped deployments, and local Docker Compose self-hosting.
  2. **Latency & Cost Profile for Conversational Companions (Eidolon):** `8–21s` sandboxed turns are well-suited for async ops/coding tasks, whereas conversational Eidolon companions need low-latency direct LLM turns (plain `glassreef-looper` / Interactions API without a Linux sandbox), escalating to a sandboxed worker only when tools/files are needed.
  3. **Graph & HITL Primitives:** Lacks GlassReef-owned deterministic `StateGraph` compilation, zero-RAM `interrupt()` / `Command({ resume })` checkpointing in tenant-RLS Postgres, and Blueprint Canvas time-travel replay debugging.

### 5.6 Replicating Hermes Self-Evolution & Admin Capabilities (Plan)

A core strength of `hermes-agent` is that agents can **self-review past sessions**, **auto-create/update `SKILL.md` runbooks**, and exercise **admin control** over cron jobs, Kanban boards, and profiles. In the decomposed Cloud Control Plane + Python LangGraph architecture, all three are replicated cleanly—with versioned diffs, tenant isolation, and configurable human-approval guardrails:

1. **Tenant-Scoped Skills Registry & Progressive Skills Loader:**
   - **Storage:** Store `SKILL.md` (frontmatter `name`, `description`, `version`, `status: draft | active | archived`, plus optional helper scripts) in **Postgres (metadata + revision history, RLS by `tenant_id`) + GCS (versioned bundles)**. Git Blueprint repos seed default `v1` skills per vertical; tenant edits/auto-generated skills layer cleanly on top.
   - **Progressive Loader (at Turn Start):**
     - *In Python LangGraph (`glassreef-looper`):* Inject only the compact frontmatter index (`name` + `description`) into the cacheable system prefix and expose a `skills.load(name)` tool so full runbooks are fetched on demand (zero context bloat).
     - *In Google Managed Agents:* Mount active tenant skills into `.agents/skills/<slug>/SKILL.md` via `gcs` or `inline` sources when provisioning/refreshing an environment.
2. **Periodic Session Self-Review & Auto-Skill Curator (Python LangGraph `StateGraph`):**
   - Improves on Hermes's in-process `daemon=True` background thread (`run_agent.py::_spawn_background_review`) with **3 durable, scale-to-zero triggers**:
     - **Trigger A — Session-Idle Debounce (Cloud Tasks):** Fires 5–10 minutes after a session with `>= N` tool-calling iterations (mirroring Hermes's `skills.creation_nudge_interval` so casual chat never spawns noise) or a completed Kanban card goes idle.
     - **Trigger B — Nightly Cross-Session Batch (Cloud Scheduler):** Scans recent 1:1 chats, War Rooms, and Kanban comments across the workspace to catch cross-session/cross-lane patterns that single-thread review forks miss.
     - **Trigger C — Explicit `/refine [focus]` (User-Initiated):** On-demand Curator run with optional user steering.
   - **4-Node Curator `StateGraph` Pipeline:**
     1. `collect_delta` (**\$0 pre-LLM filter**): Fetch chat transcripts, tool errors, Kanban retro comments, and rejected approvals since `last_curated_at`. If no meaningful activity/friction occurred, exit at **\$0 LLM cost**.
     2. `distill_improvements`: Identify repeated multi-step workflows (candidate new `SKILL.md`), fixes to existing skills, and `Lessons & Rules` memory updates.
     3. `lint_and_validate`: Enforce valid YAML frontmatter, check for leaked secrets/PII, and verify tool names against the tenant's active MCP catalog.
     4. `publish_or_gate` (**Trust Ladder**):
        - *Supervised default (business tenants):* Save as `status: draft` and surface a 1-click **Approve / Edit / Reject** card in the Command Center / Routine Inbox.
        - *Autonomous mode (opt-in power users):* Auto-publish revision `v(N+1)` to `active`, emit a diff summary to the Routine Inbox, and retain 1-click `skills.rollback`.
3. **Governed Agent "Admin Rights" via Control Plane MCP Tools:**
   - Instead of implicit filesystem/DB root access inside a monolithic container, expose Control Plane admin operations as first-class **Streamable HTTP MCP tools** behind `agentgateway.dev`:
     - **`glassreef_kanban`:** `create_board`, `list_cards`, `create_card`, `move_card`, `comment_card`
     - **`glassreef_cron`:** `list_jobs`, `create_job`, `update_job`, `pause_job`, `resume_job`, `trigger_job`
     - **`glassreef_skills`:** `list_skills`, `load_skill`, `propose_skill_create`, `propose_skill_update`, `rollback_skill`
     - **`glassreef_profiles`:** `get_soul`, `propose_soul_update`, `append_memory_lesson`
   - Per-profile `allowed_tools` + risk-tier policies let orchestrator profiles (e.g., `lyra`) create/edit crons, boards, and skills (either autonomously or behind `interrupt()` human approval) while restricting specialist/customer-facing profiles to least-privilege tools.

**Phased Rollout Plan for Self-Evolution & Admin MCP (Docs / Planning Only):**
- **Milestone A (Skills Registry + Loader):** Add `skills` + `skill_revisions` tables (Postgres RLS / GCS), progressive `skills.load` tool in Python LangGraph, and `.agents/skills/` mounting for Managed Agents.
- **Milestone B (Governed Admin MCP Surface):** Expose `glassreef_cron`, `glassreef_skills`, and `glassreef_profiles` alongside `glassreef_kanban` over Streamable HTTP MCP with per-profile `allowed_tools` and approval risk tiers.
- **Milestone C (Nightly Self-Review Curator Graph):** Deploy the Cloud Scheduler → Python LangGraph Curator pipeline with `draft` approval cards, Routine Inbox diff summaries, and 1-click rollback.

### 5.7 Full Hermes Parity Matrix, Custom Keycloak Integration & Cross-Platform `AgentRunner` Portability

To reach **100% Hermes feature parity** in Cloud-First mode while staying completely portable across agent cloud platforms (Python LangGraph on Cloud Run/Fly/ECS, Google Managed Agents, AWS Bedrock AgentCore, or BYO Hermes), the backend separates into three clear boundaries:

```mermaid
flowchart LR
    Clients["Web · iOS · Android\n(@glassreef/core · GlassReefKit · :glassreef-core)"]
    KC["Custom Keycloak\n(OIDC PKCE · Orgs/Tenants · Social/Enterprise SSO)"]
    CP["GlassReef Control Plane (Python FastAPI + LangGraph)\nKanban · Rooms · Cron · Skills · Memory · HITL · WS Edge\nPostgres (tenant_id RLS + pgvector) + GCS"]
    GW["agentgateway.dev\n(LLM Router · Federated MCP · CEL RBAC · Usage)"]
    Vault["glassreef-connect\n(3-Legged OAuth + Cloud KMS Token Vault)"]
    Runners["Pluggable AgentRunner Adapters\nPython LangGraph · Google Managed Agents · BYO Hermes"]
    SaaS["External MCPs\nGmail · Slack · Calendar · GitHub · Jira"]

    Clients <-->|"1. PKCE Login (User JWT: sub, tenant_id, roles)"| KC
    Clients <-->|"2. HTTPS + WSS (User JWT)"| CP
    Clients -->|"3. Connect Apps (3-Legged OAuth)"| Vault
    CP -->|"4. Dispatch Turn (Short-Lived Scoped Agent JWT)"| Runners
    Runners -->|"5. LLM + MCP Calls (Agent JWT)"| GW
    GW <-->|"6. Inject Fresh OAuth Token"| Vault
    GW <-->|"7. Internal Admin MCP (Kanban/Cron/Skills)"| CP
    GW <-->|"8. External Tool Calls"| SaaS
```

**10-Subsystem Hermes Parity Inventory & Estimated Lift (~7–9 Weeks Total, Zero UI Rewrite):**
1. **Phase 1 — Core Cloud MVP (~3–4 weeks):** Custom **Keycloak** OIDC PKCE JWT verification + Postgres `tenant_id` RLS, Kanban boards/dispatch (`glassreef_kanban` MCP), 1:1 chat with WS streaming + `session_events` catch-up replay + `session.steer`/`interrupt`, durable HITL approvals (`tool.approval`/`clarify`/`secret` via LangGraph `interrupt()`/`resume`), GCS file uploads/artifacts (`/api/chat/upload`, `/api/fs/*`), and `agentgateway.dev` + `glassreef-connect` wiring.
2. **Phase 2 — Multi-Agent & Ops (~2–3 weeks):** Multi-agent Group Rooms (`groups.*` via Python LangGraph Supervisor `StateGraph`), Cron schedules + Routine Inbox (`Cloud Scheduler` / `pg-boss` + `glassreef_cron` MCP), 3-Tier Memory (`SOUL.md` overrides + `facts`/`logbook`/`lessons` indexed in Postgres `pgvector` + FTS), and `/api/analytics/usage` rollups + spend caps.
3. **Phase 3 — Self-Evolving Factory (~2 weeks):** Versioned Skills Registry + progressive loader + nightly Self-Review Curator graph + governed Admin MCP (`glassreef_skills`, `glassreef_profiles`), plus optional Gemini TTS (`/api/audio/speak`) and Slack/SaaS inbound webhooks.

**Source-Verified Additions from `~/git/hermes-agent` Audit (2026-12-24):**
Inspecting `hermes-agent` directly reveals 6 deeper subsystems behind the wire contract that must be accounted for in full parity:
1. **Skill Security, Provenance & Revocation (`tools/skills_guard.py`, `skills_ast_audit.py`, `skills_guard_credentials.py`, `skill_manager_guards.py`, `skill_provenance.py`, `skill_ledger.py`, `skill_revocation.py`, `skill_usage.py`):** Beyond `SKILL.md` CRUD, Hermes runs AST/credential-leak scans, tracks provenance/usage/revocation, and guards self-edits.
2. **Sub-Agent Delegation (`plugins/delegation`, `web_routers/delegation.py`):** Parallel child-worker delegation (maps to LangGraph `Send()` subgraphs or async child Managed Agent interactions).
3. **Context Compaction & Trajectory Compression (`trajectory_compressor.py`, `plugins/context_engine`):** Summarizing long multi-step tool trajectories cleanly without breaking prompt KV-cache prefixes.
4. **Memory Query Rewriting (`plugins/memory/query_rewrite.py`):** Rewriting conversational follow-ups before vector/FTS recall.
5. **Cron Consent (`tools/cronjob_consent.py`):** Requiring explicit user approval when an agent creates or modifies a scheduled job.
6. **Session Rescue, Retention & Standing Rules (`session_rules/`, `session_retention.py`, `session_rescue.py`):** Crash recovery, retention TTLs, and per-session policy rules.
*(Adjusted total lift with these 6 hardened subsystems included: **~8–11 weeks**, with context compaction and skill-guard scanning being the main additions over the ~7–9 week baseline.)*

**Vendor-Portable `AgentRunner` Contract (3-Interface Boundary):**
Every cloud agent runtime is isolated behind one thin adapter translating only:
1. **Context & Skill Mounting:** `SOUL.md` + `SKILL.md` → target format (`.agents/` sources for Managed Agents, prompt + `skills.load` for Python LangGraph, profile dir for Hermes).
2. **Tool Binding:** Federated Streamable HTTP MCP URL + short-lived scoped Agent JWT + `allowed_tools`.
3. **Stream Normalization & Opaque Session Handle:** Normalized `message.delta` / `tool.*` / `message.complete` events + opaque `{ provider, session_ref, env_ref }` stored in Postgres.
*(Golden Rule: Never store permanent memory, boards, skills, or customer OAuth tokens inside a vendor's agent runtime.)*

### 5.8 Long-Term Vision: GLASSREEF Studio Multiplayer — Federated Chief-of-Staff A2A Mesh & Proof Engine

The decoupled Control Plane + `agentgateway.dev` + Keycloak architecture directly enables **GLASSREEF Studio Multiplayer**, where every team member operates their own personal **Chief of Staff + specialist agent roster** while collaborating across a federated **GLASSREEF A2A Mesh** verified by the **GLASSREEF Proof Engine**:

```mermaid
flowchart TB
    subgraph Workspace["GLASSREEF Studio Multiplayer (Shared Workspace · Keycloak Identity · Projects · Governance)"]
        Nick["Business & GTM (Cloud)\nChief of Staff -> Sales · Research · Product"]
        Mark["Engineering (Cloud or Local Hermes)\nChief of Staff -> Coding · DevOps · Security"]
        Prod["Product Lead (Cloud)\nChief of Staff -> Design · Requirements · QA"]
    end

    Mesh["GLASSREEF A2A Mesh via agentgateway.dev\n(A2A Delegation · Async Handoffs · Webhooks · CEL Permissions · Status)"]
    Proof["GLASSREEF Proof Engine (Later · Offline / Out-of-Band)\n(Ingests Logs, Artifacts & Multi-Source Telemetry Offline for Validation · Not in Agent Runtime Hot Path)"]

    Nick <-->|"A2A + OBO JWT"| Mesh
    Mark <-->|"A2A + OBO JWT"| Mesh
    Prod <-->|"A2A + OBO JWT"| Mesh
    Mesh -.->|"Async Telemetry / Evidence Export"| Proof
```

**Key Multiplayer Architectural Invariants:**
1. **Mixed Cloud + Local Federation:** Business/GTM and Product members run zero-ops personal Chief-of-Staff workspaces on **GlassReef** (`org_id + owner_user_id` Postgres RLS, \$0 idle RAM), while hardcore engineers can optionally run a local/self-hosted Hermes or local Coding Agent and federate into the exact same **GLASSREEF A2A Mesh** via `agentgateway.dev`.
2. **Protocol Separation:** **MCP** handles vertical tool access (agent → Kanban/Cron/Skills/SaaS via `glassreef-connect`); **A2A** handles horizontal Chief-of-Staff delegation (person A's CoS → person B's CoS) with Keycloak `actor` + `on_behalf_of` JWT claims.
3. **Strict Private vs. Shared Memory Scope (`private | project | org`):** Every memory row, session, and artifact carries an explicit visibility scope enforced by Postgres RLS so an inbound A2A request can never leak a teammate's private context.
4. **Async A2A Task Lifecycle + Zero-RAM Waiting:** Cross-person handoffs follow durable async states (`submitted → input_required → working → verified → completed`) with outbound webhooks and LangGraph `interrupt()` hibernation while awaiting human sign-off.
5. **A2A Anti-Loop & Spend Guardrails:** `agentgateway.dev` enforces `trace_id` correlation, `max_a2a_hops`, and per-delegation USD budgets, while exporting structured logs/artifacts asynchronously so the **GLASSREEF Proof Engine** (a later, offline/out-of-band validation layer—not coupled to the live runtime agent path) can ingest and validate multi-source evidence independently.

### 5.9 Local Software Factory (`software-factory` / `software-factory-ops`) Translation to GCP

Auditing `~/git/software-factory` and `~/git/software-factory-ops` confirms that `factory/` (`policy`, `verify`, `evidence`, `frozen`, `coverage`, `audit`, `datamodel`, `roles`, `holdout`, `learning`) has **zero Hermes dependencies**, and `factory_orchestration/` (LangGraph intra-card workflow) was blocked solely because stock `hermes-agent` lacks a dispatcher hook. Owning the Control Plane immediately unblocks `factory_orchestration/` and enables **hard deterministic Kanban transition guards** (`backlog → in_progress → review → done` gated in Python via `factory.verify` + `factory.frozen` + GCS evidence manifests), IAM-isolated `factory.holdout` buckets accessible only to `factory-qa`, and gateway-enforced cross-vendor `roles-binding.json` separation. *(Full spec: `glassreef/glassreef-cloud-control-plane/docs/specs/2026-12-24-software-factory-gcp-control-plane-spec.md`.)*

---

## 6. Critical Engineering Guardrails & Invariants

To keep `glassreef-looper` license-safe, tenant-isolated, fast, and cost-efficient in production, enforce these five rules from Day 1:

1. **MIT Open-Source LangGraph SDK Only (Zero Proprietary Platform Lock-In):**
   - Depend strictly on the **MIT-licensed** open-source packages (`@langchain/langgraph`, `@langchain/langgraph-checkpoint-postgres`, `@langchain/langgraph-checkpoint-sqlite`, `@langchain/mcp-adapters`—or their MIT Python equivalents).
   - Do **not** depend on hosted LangGraph Platform / LangSmith Cloud in runtime paths, preserving 100% closed-source commercial VPC self-hosting, air-gapped deployment, and zero per-node licensing fees (aligned with `RFC-001`).
2. **Python LangGraph (`langgraph` + `google-genai`) Primary Runtime:**
   - **Preferred Default — Python LangGraph (`langgraph`, `langgraph-checkpoint-postgres`, `langchain-mcp-adapters`, `google-genai`, `mcp`):** Aligns with team preference, gives first-class access to Google's `google-genai` SDK (Interactions API, Managed Agents, Live API, Embeddings) and official Python `mcp` SDK, and lets the **GlassReef Control Plane (`FastAPI`), `glassreef-looper` workers, Self-Review Curator graph, and Managed Agents adapter** share a single clean Python codebase in a slim non-root Cloud Run container (`~100–150 MiB`, vs. Hermes's `5.42 GB`).
   - **TypeScript Boundary:** `@glassreef/core`, `@glassreef/ui`, and `@glassreef/relay` remain TypeScript on Web, communicating with the Python Control Plane strictly over the typed `hermes-gateway-v1` / OpenAPI wire contract.
3. **Database-Enforced Multi-Tenant RLS on Checkpointer Tables:**
   - Mirror Layer-1 `TenantGuard` on the server: partition all Control Plane and LangGraph checkpointer tables (`checkpoints`, `checkpoint_blobs`, `checkpoint_writes`, `session_events`) by `tenant_id` with Postgres Row-Level Security (`SET LOCAL app.current_tenant_id = ...`) and composite `tenant_id:session_id` keys so cross-tenant reads are impossible by construction.
4. **Decouple Client WebSockets from Stateless Workers:**
   - Terminate client WebSockets at the lightweight **Control Plane WS Edge** (never directly on a looper pod). Map LangGraph's `streamMode: ["messages", "updates", "custom"]` onto pub/sub (`messages` → live `message.delta` chunks; `updates` → step/tool transitions; `custom` → approval & Kanban status events) while appending durable events to `session_events` for mobile `session.events.since` catch-up.
5. **Byte-Deterministic Prompt Prefixes Across `interrupt()` Resumes (100% KV-Cache Hits):**
   - Anthropic, Gemini, and OpenAI give 75–90% input-token discounts when the prompt prefix is byte-identical across steps.
   - Store a frozen `turn_context_snapshot` (static `SOUL.md` + `MEMORY.md` header + deterministically sorted MCP tool schemas, with **no** dynamic per-step timestamps in `SystemMessage`) inside the initial LangGraph state so when Pod B resumes an `interrupt()` started on Pod A, provider prompt caches hit 100%.
6. **"Brain vs. Hands" Sandbox Separation:**
   - **~85% of verticals** use pure HTTP/SaaS MCP tools via `agentgateway.dev` → **zero per-tenant containers**.
   - **~15% of coding/ops verticals** (`software-factory`) invoke `bash`/`git`/Python via an **on-demand MCP Sandbox runner** (Firecracker microVM / Cloud Run / gVisor pod) that wakes in ~200 ms and auto-hibernates after 5 minutes of idle time.
7. **Mutating Tool Idempotency Keys Across Crash Replays:**
   - If a worker pod crashes *after* an external MCP tool executes a side effect (sending an email, charging a card, creating an issue) but *before* `PostgresSaver` commits that step's checkpoint, the replacement worker will replay the tool node.
   - `glassreef-looper` MUST attach `X-GlassReef-Idempotency-Key: sha256(tenant_id + thread_id + checkpoint_id + tool_call_id)` on every outbound MCP request so `agentgateway.dev` caches and deduplicates mutating tool responses automatically.
8. **Single-Writer Per-`thread_id` Locking & Clean Steering (`session.steer`):**
   - To prevent "double-texting" checkpoint clobbering when a user sends a follow-up steering prompt while a worker pod is mid-step on the same `thread_id`, enforce single-writer serialization per `thread_id` (via Postgres advisory locks `pg_try_advisory_xact_lock` or `thread_id`-partitioned queues). Queue incoming steers into a durable `thread_inbox` table drained cleanly by the active worker between graph nodes.
9. **Checkpoint Payload Hygiene & TTL Compaction (`checkpoint_blobs` Bloat Guard):**
   - Because `PostgresSaver` snapshots graph state at every super-step, storing raw 300 KB JSON tool payloads or base64 media inline across 25 steps balloons a single conversation to several megabytes.
   - Offload bulky tool outputs and attachments to tenant-scoped Object Storage pointers (retaining concise excerpts in graph state) and run a scheduled retention job that prunes intermediate time-travel checkpoints older than 14–30 days while preserving the latest checkpoint and `session_events` audit transcript.

---

## 7. Compound Product & Infrastructure Unlocks

Combining **GlassReef Blueprints** + **External Control Plane** + **LangGraph Checkpoints** + **`agentgateway.dev` (`RFC-001`)** unlocks six differentiating capabilities beyond cost and scale:

1. **Time-Travel Debugging & Replay Evals ("Flight Recorder" in GlassReef Blueprint Canvas):**
   - Because LangGraph exposes full node-by-node checkpoint history (`getStateHistory(threadId)`), **GlassReef Blueprint Canvas** evolves from a static design-time configurator into a live execution debugger:
     - **Rewind, Edit & Fork:** Operators can inspect a failed 7-step Kanban run at Step 5, click back to Step 3, patch state or instructions via `graph.updateState(...)`, and fork execution from Step 3 without re-running or re-billing Steps 1–2.
     - **Zero-Risk Blueprint Backtesting (Daily Retro Loop):** Before promoting a `SOUL.md` / `SKILL.md` patch or swapping a node to a faster/cheaper model, Studio can replay historical failed checkpoints against the candidate graph in dry-run mode.
2. **Blue/Green & Canary Rollouts for Agent Architectures (`.glassreef/revisions/v001.yaml`):**
   - GlassReef already persists immutable Blueprint revisions (`v001.yaml`, `v002.yaml`, … in `blueprint-store.ts`).
   - Compiling each revision into a version-tagged `StateGraph` and stamping `blueprint_revision` onto every Kanban run / `thread_id` allows **paused `tool.approval` runs to resume and finish safely on `v002`** while newly created cards execute on `v003`—enabling zero-downtime blue/green deploys and percentage-based canary splits for multi-agent systems.
3. **Sub-Second Copy-on-Write Workspace Staging Clones (Postgres Branching + Shadow Gateway):**
   - Consolidating Control Plane tables, `PostgresSaver` checkpoints, and `pgvector` memories into Postgres (e.g., Neon) enables **< 1-second copy-on-write branching** of an entire live company's boards, memories, and paused runs.
   - Paired with an `agentgateway.dev` branch policy that intercepts mutating MCP calls in **dry-run / shadow mode**, Agentic Architects can test major workflow refactors against real production context with zero risk of external customer side effects.
4. **\$0 Pre-LLM Event Filtering & Elastic Parallel `Send()` Map-Reduce:**
   - Directly eliminates the "polling cron LLM burn" flagged by `glassreef-architect-critic`: deterministic webhook/SQL/code entry nodes in LangGraph run at **\$0 LLM cost** and only wake model nodes when actionable deltas exist.
   - When a batch trigger discovers 50–100 items (invoices, tickets, PRs), LangGraph's `Send()` primitive fans them out concurrently across the stateless worker pool with clean, isolated per-item context windows (and isolated per-task Git worktrees when operating on repositories) and aggregates results back into a single Kanban card in seconds rather than a 40-minute serial loop.
5. **Structured 3-Tier Shared Memory ("Workspace Brain") & Real-Time Feedback Distillation:**
   - Replace flat, per-profile `MEMORY.md` blobs with Git-versioned Markdown memory split into three explicit tiers per profile/department:
     - **Facts:** Compact, durable domain invariants pinned and loaded on every run.
     - **Logbook:** Append-only operational history of completed tasks, decisions, and state transitions.
     - **Lessons & Rules:** Principle-level corrections distilled from human feedback explaining *why* an output missed the mark.
   - Index all Markdown memory through local embeddings + hybrid full-text search (`pgvector` in Postgres Cloud / SQLite FTS+vector locally) so every task starts with targeted recall (*"what do we know about this?"*) while keeping context windows tight.
   - **Cross-Profile Shared Recall & Authoritative Sources:** Allow specialist profiles to query shared workspace memory across departments (e.g., Creative/Growth querying Support lessons) with human-designated authoritative sources whenever conflicting facts arise.
   - **Feedback-to-Lessons Loop:** Whenever an operator rejects an approval (`InlineDecisionBar` / `tool.approval`) or leaves corrective feedback on a Kanban card or thread, automatically distill the underlying principle into a proposed `Lessons & Rules` update (complementing scheduled Daily/Weekly Retro routines so quality compounds continuously across iterations).
6. **Progressive Autonomy ("Trust Ladder") & In-App Blueprint Evolution:**
   - Track per-profile and per-tool approval acceptance rates in the Control Plane so operators can start new workflows behind strict human gates and progressively graduate individual tools or workflow stages (`requireApproval` → `autoApproveUnderUsd` / bounded quota → `autonomous`) directly from the Command Center without editing YAML by hand.
   - Extend the Studio discovery/interview pattern into an optional runtime **Blueprint Architect** workflow that drafts and validates new immutable revisions (`v00N+1`)—either extending an existing profile's skills or provisioning a new department profile—subject to human promotion.

---

## 8. Engineering Effort & Phased "Embrace & Extend" Strangler Plan

Because LangGraph supplies checkpointing, `interrupt()`/`resume`, subgraph routing, and streaming out of the box, total engineering effort drops to **~2 to 3.5 engineer-months** across four independently shippable milestones—with **zero flag-day rewrite**:

| Phase | Milestone | Estimated Effort | Immediate Value Unlocked |
| :--- | :--- | :--- | :--- |
| **Phase 0** *(In Flight)* | **`RFC-001` Gateway (`agentgateway.dev` + `glassreef-connect`)** in front of `hermes-agent` | *Covered in `RFC-001`* | Externalizes LLM keys, USD budgets, CEL tool RBAC, 3-legged OAuth vault, federated MCP tools, and token metering. |
| **Phase 1** | **External GlassReef Control Plane (Kanban + Cron + Webhooks + WS Edge + Shared Memory Index)** in evolved `@glassreef/relay` (SQLite local / Postgres + `pgvector` cloud), dispatching runs to `hermes-agent` | **3 – 4 weeks** | Unlocks custom Blueprint Kanban columns (`#54818`), transition guards, inbound SaaS webhooks, SLA timers, 3-tier shared `facts`/`logbook`/`lessons` recall + feedback-to-lessons distillation, and typed OpenAPI contracts—**before touching the agent loop**. |
| **Phase 2** | **Stateless LangGraph `glassreef-looper` Worker Pool** (`PostgresSaver`/`SqliteSaver` + `interrupt()` HITL + 1:1 & Room `StateGraph`s + Progressive Trust-Ladder controls) speaking wire-compatible `hermes-gateway-v1` via Control Plane Edge | **2.5 – 4 weeks** | Drops idle per-tenant RAM from **759 MiB → 0 MiB**; ships `<80 MiB` non-root `restricted`-PSS container; unlocks horizontal parallel execution, progressive per-tool autonomy graduation, and multi-tenant **GlassReef Managed Cloud** with **zero client SDK edits**. |
| **Phase 3** | **Declarative Blueprint Graph Compiler + Optional MicroVM/Managed-Agent Sandboxes + In-App Revision Evolution + `GlassReefNativeTransport`** | **3 – 5 weeks** | Compiles multi-stage `glassreef-blueprint.yaml` workflow DAGs directly into LangGraph subgraphs (with Canvas time-travel debugging, revision pinning, and runtime Blueprint evolution); adds on-demand isolated shell/Git-worktree sandboxes (Firecracker/Cloud Run or Google Managed Agents adapter) while keeping `RemoteHermesTransport` permanently supported for BYO Hermes users. |

---

## 9. Decision Triggers: When to Pull Each Lever

1. **Trigger Phase 1 (External Kanban + Cron Control Plane) when:** Commercial vertical blueprints need custom Kanban columns, approval transition rules, or inbound SaaS webhook triggers that `hermes-agent`’s `plugins/kanban` cannot express cleanly.
2. **Trigger Phase 2 (Stateless Scale-to-Zero LangGraph `glassreef-looper`) when:** Launching **GlassReef Managed Cloud** (multi-tenant hosted SaaS where ~759 MiB idle RAM + 1 PVC per workspace breaks unit economics), authoring multi-step deterministic **graph workflows** beyond free-form chat loops, or closing Enterprise deals requiring Kubernetes `restricted` PSS and sub-100 MiB non-root containers.
3. **Trigger Phase 3 (Ephemeral MicroVM or Managed-Agent Sandboxes) only when:** Hosting multi-tenant cloud verticals that explicitly require arbitrary `bash`/`git`/Python code execution in addition to HTTP/SaaS MCP connectors (evaluating Google Managed Agents as a zero-ops cloud sandbox option before operating a self-managed Firecracker fleet).
