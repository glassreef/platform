# GlassReef Ecosystem Architecture — CAD for Agentic Systems

## Core Thesis

The agentic future belongs to **Agentic Architects and Systems Designers**, not only line-by-line developers. Just as **CAD** transformed industrial design from hand-drafting into parametric systems architecture, **GlassReef** abstracts agent transport, tenant-isolated persistence, security policy, and composable UI bricks so architects can design, simulate, and supervise autonomous multi-agent systems across Web, iOS, and Android.

---

## Four-Layer Architecture

```mermaid
flowchart TB
    subgraph L1["1. GlassReef (Design Junction — Human + Working Agent)"]
        Plugins["glassreef/glassreef\nMarketplace Plugins for Antigravity, Claude Code & Codex\n(Skills · MCP Connectors · Guardrail Hooks)"]
    end

    subgraph L2["2. GlassReef Platform SDKs (The CAD Kernel & Parts Library)"]
        WebSDK["glassreef/glassreef-platform\n@glassreef/core · @glassreef/ui · @glassreef/relay · builder-kit/"]
        iOSSDK["glassreef/glassreef-ios\nGlassReefKit (GlassReefCore + GlassReefUI)"]
        AndroidSDK["glassreef/glassreef-android\n:glassreef-core + :glassreef-ui"]
    end

    subgraph L3["3. Hermes Agent Runtime (Self-Hosted Agent Execution)"]
        Hermes["Hermes Agent Servers\nProfiles, SOUL.md, Skills, Crons, Kanban, hermes-gateway-v1"]
    end

    subgraph L4["4. Vertical Systems Built on GlassReef"]
        GlassReefFactory["#1 GlassReef + GlassReef Foreman (software-factory)\nBoard-First Software Factory Command Center (Web / iOS / Android)"]
        Companion["#2 Reference Companion Shell (apps/companion)\nEveryday AI Companions Archetype"]
        Future["#N Future Verticals (Research Lab / Ops / Venture Studio)"]
    end

    Plugins -->|"Scaffolds Blueprints & shells"| WebSDK & iOSSDK & AndroidSDK
    Plugins <-->|"Live Kanban, Runtime & Blueprint MCP"| Hermes
    WebSDK & iOSSDK & AndroidSDK -->|"Compiles into"| GlassReefFactory & Future
    WebSDK -->|"Compiles into"| Companion
    GlassReefFactory & Companion & Future <-->|"hermes-gateway-v1 + REST"| Hermes
    Hermes -.->|"Daily Retro feeds skill & prompt patches"| Plugins
```

---

## Brand & Repository Separation

- **`glassreef` GitHub Org** owns **GlassReef**, the **GlassReef Platform SDKs**, and flagship vertical #1 (**GlassReef** + **GlassReef Foreman**, your existing `GlassReef` Hermes orchestrator backed by `software-factory`).
- **`eidolonlabs-ai` GitHub Org** owns the **consumer AI Companions** brand (`hermes-eidolon-app`, `hermes-eidolon-ios`, `hermes-eidolon-android`). All three repositories are completely independent standalone apps with no GlassReef SDK dependencies.
- **Standard App Development & Self-Hosted Infrastructure:** Normal `localhost → staging → prod` workflows remain unchanged for building and deploying vertical apps; Hermes hosts the autonomous runtime loops. See [DEPLOYMENT_ARCHITECTURE.md](DEPLOYMENT_ARCHITECTURE.md) for the verified container BOM, Single-VM Compose+TLS, AWS EKS / Azure AKS / GCP GKE Kubernetes & Helm specs, and Terraform/OpenTofu architecture.

---

## Security & Isolation Contract (All Platforms)

Every SDK (`@glassreef/core`, `GlassReefCore`, `:glassreef-core`) enforces the same 6 invariants:
1. **Local Random Tenant IDs:** `SavedServer.id` is always a local UUID (or `demo-*` preset ID), never derived from server `install_id`.
2. **Strict Tenant Isolation:** All local tables are partitioned by `serverId` with RLS / `TenantGuard` + generation fencing; switching servers wipes in-memory caches and revokes blob URLs.
3. **Per-Server Persistent Media Cache:** Avatars and gateway media are cached on disk / IndexedDB strictly partitioned by `serverId` with LRU eviction and full wipe on server removal.
4. **Identify Before Authenticating:** First `/api/status` probe is anonymous (zero auth headers/cookies, no 401 retry) with TOFU `install_id` pinning.
5. **Untrusted Content Policy:** Assistant/card/report content is sanitized (`DOMPurify` on Web; native Markdown renderers on iOS/Android); external links restricted to `http:`, `https:`, `mailto:`; external images tap-to-load with `no-referrer` and a 25 MiB cap.
6. **Zero Committed Secrets & Optional Telemetry:** No tokens, server URLs, or signing keys in git; crash reporting strictly opt-in (`false` by default) and disabled in debug builds.
7. **Wire Protocol Drift (`hermes-gateway-v1`):** Prefer canonical `x-canonical-methods`, gate new request params on `runtime.describe` / `client.hello` capabilities (upstream enforces `extra="forbid"` → `4000`/`4001`), and decode responses/events leniently. See [WIRE_PROTOCOL_DRIFT.md](WIRE_PROTOCOL_DRIFT.md) for upstream watch targets, surface tiers, and the drift-check runbook.

---

## Companion Architecture & Strategy Specifications

- [DEPLOYMENT_ARCHITECTURE.md](DEPLOYMENT_ARCHITECTURE.md) — Verified container BOM, Single-VM Compose+TLS, AWS EKS / Azure AKS / GCP GKE Kubernetes & Helm specs, and Terraform/OpenTofu reference.
- [CONNECTOR_GATEWAY_ARCHITECTURE.md](CONNECTOR_GATEWAY_ARCHITECTURE.md) (`RFC-001`) — Unified LLM + MCP governance (`agentgateway.dev`) and 3-legged OAuth token vault (`glassreef-connect`).
- [GLASSREEF_RUNTIME_STRATEGY.md](GLASSREEF_RUNTIME_STRATEGY.md) (`RFC-002`) — Evaluation of `hermes-agent` (~20% consumed surface) vs. decomposing into an External GlassReef Control Plane (Kanban, Cron, Webhooks, WS Edge) + Stateless Scale-to-Zero LangGraph `glassreef-looper` (`StateGraph` workflows, `interrupt()` 0-RAM HITL hibernation, `PostgresSaver`/`SqliteSaver`).
- [LOCAL_RUNTIME_ROADMAP.md](LOCAL_RUNTIME_ROADMAP.md) — Mobile on-device sovereign runtime (`:glassreef-core` / `GlassReefCore`) roadmap across the 4 user topologies.
- [WIRE_PROTOCOL_DRIFT.md](WIRE_PROTOCOL_DRIFT.md) — Upstream `hermes-agent` OpenRPC & FastAPI drift tiers and runbook.
