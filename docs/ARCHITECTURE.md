# GlassReef Platform Architecture (`glassreef/platform`)

> **Release Alignment:** `v0.3.2+` · **License:** Apache-2.0  
> **Backend Control Plane Docs:** [`glassreef/control-plane/docs/ARCHITECTURE.md`](https://github.com/glassreef/control-plane/blob/main/docs/ARCHITECTURE.md) · [`SELF_HOSTING.md`](https://github.com/glassreef/control-plane/blob/main/docs/SELF_HOSTING.md) · [`ARCHITECTURE_PORTABILITY.md`](https://github.com/glassreef/control-plane/blob/main/docs/ARCHITECTURE_PORTABILITY.md)

---

## 1. System Overview

**`glassreef/platform`** is the TypeScript monorepo providing the **GlassReef Web PWA** (`ghcr.io/glassreef/web`), headless client SDK (`@glassreef/core`), composable React 19 UI kit (`@glassreef/ui`), and SSRF-hardened HTTP/WebSocket relay (`@glassreef/relay`) for **[`glassreef/control-plane`](https://github.com/glassreef/control-plane)**.

GlassReef enforces a **Strict 3-Layer Modular Boundary** so transport/security plumbing, reusable UI primitives, and vertical workspace shells evolve cleanly without coupling:

```mermaid
flowchart TB
    subgraph L3["Layer 3 — Thin Vertical App Shells"]
        WebApp["apps/glassreef-web\nBoard-First Command Center · War Rooms · Governance Center\nKeyed strictly on ${activeServer.id}:${workspaceGeneration}"]
    end

    subgraph L2["Layer 2 — Composable UI Kit (@glassreef/ui)"]
        Widgets["Theme Packs + Composable Domain Widgets\nKanban · War Room · ReefCommonsHub (5-Tab DMZ) · Fleet Peering\nAudit Ledger · Blueprint Studio · Routines · Connectors"]
    end

    subgraph L1["Layer 1 — Headless Core & Relay (@glassreef/core + @glassreef/relay)"]
        Core["REST + Ticketed WS Pool · 3-Tier OIDC/PKCE & mTLS Auth\n12-Table Dexie IndexedDB + TenantGuard RLS + LRU Media Cache\nBlueprint Validator & Compiler · Offline Demo Worlds"]
        Relay["@glassreef/relay\nSSRF-Hardened Reverse Proxy · Cookie/Header Sanitization\nPer-Target mTLS & Root CA · Optional OIDC Edge"]
    end

    subgraph Backend["GlassReef Control Plane (glassreef/control-plane)"]
        CP["FastAPI + LangGraph + 5 Streamable HTTP MCP Servers\nPostgres 16 (pgvector + 10-Table NOBYPASSRLS) · Keycloak 26\nAgentGateway (MCP / A2A / LLM /v1 + :8086 Egress) · RustFS · OTel"]
        DMZ["Optional Tier-1 DMZ Profiles\nAegisPub (ActivityPub) · Tuwunel + matrix-e2ee (Matrix)"]
    end

    WebApp --> Widgets --> Core
    Core <-->|"Browser HTTP + WS"| Relay
    Relay <-->|"HTTPS / WSS + OIDC Bearer / WS Ticket"| CP
    CP <--> DMZ
```

---

## 2. Workspace Packages

| Package | Layer | Responsibility |
| :--- | :--- | :--- |
| **`packages/glassreef-core` (`@glassreef/core`)** | Layer 1 | Zero-UI TypeScript SDK: wire DTOs, REST client, ticketed WebSocket pool, OIDC PKCE & 3-tier auth, 12-table Dexie IndexedDB with `TenantGuard` generation fencing, per-`serverId` 100 MiB LRU media cache, `RemoteContentPolicy`, blueprint validation/compilation, offline demo worlds, and Nanostores state. |
| **`packages/glassreef-relay` (`@glassreef/relay`)** | Layer 1 | Single-process Node 22+ HTTP/WebSocket relay + Vite dev plugin: SSRF metadata blocking, header sanitization, RFC 8252 loopback PKCE broker, per-target mTLS/Custom Root CA termination, and optional multi-user OIDC authenticating edge ([`EDGE_AUTH_CONTRACT.md`](./EDGE_AUTH_CONTRACT.md)). |
| **`packages/glassreef-ui` (`@glassreef/ui`)** | Layer 2 | Themeable React 19 UI primitives, Bioluminescent Reef Glass / industrial / warm theme packs, Kanban Board, War Room, 5-tab `ReefCommonsHub` (Approvals, Compose, Activity, Contacts, Identities + AegisPub Sponsor Governance & Matrix room invites/E2EE badges), Direct Fleet Peering, Audit Ledger, Blueprint Studio, Routines, and Remote MCP Connectors UI. |
| **`apps/glassreef-web`** | Layer 3 | Thin Command Center shell (`dist-glassreef/`). Never invokes raw `fetch()`, raw `WebSocket`, or direct IndexedDB queries. |

---

## 3. Client Security & Isolation Invariants

Every SDK and app in `glassreef/platform` enforces six non-negotiable client invariants (complementing the server-side Python/Postgres gates in `glassreef/control-plane`):

1. **Local Random Tenant IDs:** `SavedServer.id` is always a locally generated UUID (or `demo-*` preset ID), never derived from server-supplied `install_id` or workspace metadata.
2. **Strict Tenant Isolation (`TenantGuard` RLS):** All 12 IndexedDB tables are partitioned by `serverId` with generation fencing (`ScopedTenantContext`), and root workspace shells key on `${activeServer.id}:${workspaceGeneration}` so switching servers leaves zero stale in-memory or DOM state.
3. **Per-Server Scoped Media Cache:** Avatars and attachments are cached per `serverId` with LRU eviction and full blob revocation/wipe when a server is removed.
4. **Identify Before Authenticating:** Initial `GET /api/status` discovery probes are strictly anonymous (`credentials: 'omit'`, zero auth headers, no 401 retry), followed by post-login TOFU `install_id` pinning.
5. **Untrusted Content Policy:** All assistant, Kanban, and DMZ Markdown renders through `EditorialMarkdown` (`DOMPurify` + `RemoteContentPolicy`). External links are restricted to `http:`, `https:`, and `mailto:`; off-origin images require tap-to-load with `no-referrer` and a 25 MiB cap.
6. **Two-Tier Collaboration Separation:** **Tier-1 DMZ Commons** (quarantined ActivityPub / AegisPub & Matrix / Tuwunel queues with 1-click zero-tool `Draft with Agent` and explicit human `Approve & Post`) and **Tier-2 Direct Fleet Peering** (invite-only HMAC webhooks, A2A, and Federated War Rooms) remain visually and operationally distinct in the Governance Center.

---

## 4. Related Documentation

- **In `glassreef/platform`:**
  - [`builder-kit/AGENTS.md`](../builder-kit/AGENTS.md) — 3-Layer Modular Boundary & 3-Tier Auth guide for vertical app builders.
  - [`builder-kit/BLUEPRINT_SPEC.md`](../builder-kit/BLUEPRINT_SPEC.md) — Declarative `glassreef.dev/v1` Blueprint schema (`GlassReefBlueprint`).
  - [`builder-kit/COMPONENT_CATALOG.md`](../builder-kit/COMPONENT_CATALOG.md) — Layer-1 stores and Layer-2 UI primitives & domain widgets catalog.
  - [`builder-kit/WIRE_CONTRACTS.md`](../builder-kit/WIRE_CONTRACTS.md) — REST & WebSocket wire contracts between `@glassreef/core` and `glassreef/control-plane`.
  - [`docs/EDGE_AUTH_CONTRACT.md`](./EDGE_AUTH_CONTRACT.md) — Optional OIDC multi-user authenticating edge in `@glassreef/relay`.
  - [`docs/LOCAL_RUNTIME_ROADMAP.md`](./LOCAL_RUNTIME_ROADMAP.md) — Future mobile on-device sovereign runtime (`:glassreef-core` / `GlassReefCore`) roadmap.
- **In [`glassreef/control-plane`](https://github.com/glassreef/control-plane):**
  - [`docs/ARCHITECTURE.md`](https://github.com/glassreef/control-plane/blob/main/docs/ARCHITECTURE.md) — Full backend, Postgres RLS, AgentGateway, and DMZ architecture.
  - [`docs/SELF_HOSTING.md`](https://github.com/glassreef/control-plane/blob/main/docs/SELF_HOSTING.md) — Docker Compose, Kubernetes Helm (`oci://ghcr.io/glassreef/charts/glassreef-stack`), Ollama, and Day-2 operations.
  - [`docs/ARCHITECTURE_PORTABILITY.md`](https://github.com/glassreef/control-plane/blob/main/docs/ARCHITECTURE_PORTABILITY.md) — Swapping Keycloak, AgentGateway, Postgres, BlobStore, Dispatch, and DMZ adapters across AWS, GCP, Azure, and on-prem.
