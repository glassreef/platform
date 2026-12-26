# Product Requirements Document (PRD): GlassReef Platform & GlassReef

> **Status:** v1.4 — **Milestones M1–M6 Complete & Released at `v0.2.0`** (Pinned to `hermes-agent` `v1.0.6` / `bfc3c81caa`)  
> **Organization:** `glassreef`  
> **Tagline:** *CAD for Agentic Systems*

---

## 1. Executive Summary & Vision

Software creation is shifting from hand-writing code to **architecting and supervising autonomous agentic systems**. Just as **CAD** transformed industrial design from manual drafting into parametric systems engineering, **GlassReef** is the design platform, reusable multi-platform SDK, and operational command layer for **Agentic Architects**.

Instead of rebuilding authentication, WebSocket streaming, tenant-isolated persistence, media caching, and UI primitives for every new multi-agent workflow, architects use **GlassReef** (installed directly inside Antigravity, Claude Code, or Codex) to author an executable **GlassReef Blueprint** (`glassreef-blueprint.yaml`) that pairs:
1. A **Hermes Agent backend pack** (`profiles/`, `SOUL.md`, `skills/`, `crons/`, `kanban` boards, and an **GlassReef Foreman / Supervisor** loop), with
2. A **thin vertical client app** across **Web, iOS, and Android** composed from **GlassReef Platform SDKs** (`@glassreef/core` + `@glassreef/relay` + `@glassreef/ui`, `GlassReefCore` + `GlassReefUI`, `:glassreef-core` + `:glassreef-ui`).

### Brand Architecture & Separation
- **`glassreef` (Platform & Systems Architecture Brand):** Owns **GlassReef** (`glassreef`), **GlassReef Platform SDKs** (`@glassreef/*`, `GlassReefKit`, `:glassreef-*`), and flagship vertical #1: **GlassReef** (the board-first Command Center supervising **GlassReef Foreman**).
- **`eidolonlabs-ai` (Consumer AI Companions Brand):** Completely independent standalone repositories (`hermes-eidolon-app`, `hermes-eidolon-ios`, `hermes-eidolon-android`) with no GlassReef SDK dependencies.
- **Standard Dev Workflow Preserved:** GlassReef does not replace normal `localhost → staging → prod` development; architects and coding agents develop and deploy vertical apps normally while Hermes hosts the running autonomous agents.

---

## 2. Problem Statement

Today, teams building custom agentic products on top of Hermes Agent hit five recurring walls:
1. **Chat-Only UI Lock-In:** A generic chat interface works for a personal companion, but breaks down for a software factory, research lab, or ops center where the **Kanban board, telemetry KPIs, approval gates, and continuous retro loop** must be first-class surfaces.
2. **Re-Implementing Hard Infrastructure:** Every new vertical client re-invents `hermes-gateway-v1` WebSocket pooling, RFC 8252 PKCE + mTLS relay proxying, per-server tenant isolation (`TenantGuard` / SQLite RLS), per-server LRU media caching, and untrusted Markdown/image security (`RemoteContentPolicy`).
3. **Disconnected Design & Runtime:** Humans design agent topologies with coding agents (Antigravity, Claude Code, Codex), but those agents lack live MCP access to Kanban boards, Foreman telemetry, and the UI component catalog — causing drift between backend packs and frontend apps.
4. **Live Server vs. Demo Drift:** Hardcoded board slugs or fallback fixtures break when connecting to real self-hosted servers whose Kanban boards use custom installation slugs (e.g. `lab-candidates` vs. `rd-lab`) or bleed synthetic demo numbers into live production views.
5. **Probabilistic Coding Drift Over Long Horizons:** Prompts alone drift during multi-hour unattended builds unless paired with deterministic runtime verification physics (frozen adversarial tests, holdouts, scope guards, and freshness receipts).

---

## 3. Target Personas

| Persona | Primary Surface | Core Job-to-be-Done |
| --- | --- | --- |
| **Systems Engineer** | **Layer 1 Headless Core** (`@glassreef/core` + `@glassreef/relay`, `GlassReefCore`, `:glassreef-core`) | Evolve `hermes-gateway-v1` transport, 3-tier auth/mTLS, `TenantGuard`/SQLite RLS, and wire contract drift gates with zero UI coupling. |
| **Agentic Architect** | **GlassReef** (Antigravity / Claude Code / Codex plugins) | Design multi-agent topologies (`glassreef-blueprint.yaml`), wire Hermes skills/crons/boards via MCP, and ship Web/iOS/Android vertical apps with SDK guardrails. |
| **Factory Operator / Supervisor** | **GlassReef** Command Center (Web / iPad / iPhone / Android) | Monitor active build/QA lanes across all factory boards, clear `needs_input` approval gates in 1 click, review Daily Retro patches, and steer the 4-stage continuous self-improvement loop. |
| **Product Designer** | **Layer 2 Composable UI Kit** (`@glassreef/ui`, `GlassReefUI`, `:glassreef-ui`) + Theme Packs (`glassreef-industrial`, `muse-warm`) | Tailor layouts, responsive viewport density, typography, onboarding branding, and color systems per persona without touching protocol or storage layers. |
| **Downstream App Team** *(e.g. Eidolon)* | **Layer 3 Thin App Shells** consuming `@glassreef/*`, `GlassReefKit`, `:glassreef-*` | Ship branded consumer or enterprise apps in `< 1,000` LOC of shell composition on top of battle-tested GlassReef transport, security, and widgets. |

---

## 4. Product Architecture

### 4.1 Macro Topology (GlassReef + Platform SDKs + Hermes Runtime)

```mermaid
flowchart LR
    Studio["1. GlassReef (Antigravity · Claude Code · Codex)\nglassreef: Discovery, Blueprint Canvas,\nSDK Scaffolding, Guardrail Hooks & Live Hermes MCP"]
    SDK["2. GlassReef Platform SDKs (v0.2.0)\nLayer 1 Core: @glassreef/core + @glassreef/relay · GlassReefCore · :glassreef-core\nLayer 2 UI: @glassreef/ui · GlassReefUI · :glassreef-ui"]
    Hermes["3. Hermes Agent Runtime\n(Self-Hosted Hermes Servers)\nProfiles, SOUL.md, Skills, Crons, Kanban, Gateway"]
    Apps["4. Layer 3 Thin Vertical Shells\n#1 GlassReef + GlassReef Foreman\n#2 Reference Companion · #N Custom Verticals"]

    Studio -->|"Authors Blueprints & scaffolds shells"| SDK
    Studio <-->|"Live Kanban, Foreman & Catalog MCP"| Hermes
    SDK -->|"Composes into"| Apps
    Apps <-->|"hermes-gateway-v1 + REST + mTLS"| Hermes
    Hermes -.->|"Daily Retro feeds skill & hook patches"| Studio
```

### 4.2 3-Layer Modular SDK Architecture (Web · iOS · Android Parity)

Every client platform enforces a strict **3-Layer Modular Architecture** so Systems Engineers, Product Designers, and Downstream App Teams work in parallel without coupling:

| Layer | Web (`glassreef-platform`) | iOS (`glassreef-ios` / `GlassReefKit`) | Android (`glassreef-android`) | Ownership & Boundaries |
| --- | --- | --- | --- | --- |
| **Layer 1 — Headless Core Plumbing** | `@glassreef/core` + `@glassreef/relay` | `GlassReefCore` | `:glassreef-core` | **Systems Engineers.** Zero UI/framework view imports. Owns wire DTOs, `HermesRestClient`, `GatewaySocketPool` (`hermes-gateway-v1`), 3-tier auth & mTLS/CA transport, `TenantGuard` IndexedDB / SQLite RLS + generation fencing, per-`serverId` LRU media cache, `RemoteContentPolicy`, executable `GlassReefBlueprint` resolvers, offline demo worlds, and reactive stores. |
| **Layer 2 — Composable UI/UX Kit** | `@glassreef/ui` | `GlassReefUI` | `:glassreef-ui` | **Product Designers & UI Engineers.** Theme Packs (`glassreef-industrial`, `muse-warm`), accessible `>= 44px` primitives, and 18 composable domain widgets bound to Layer-1 stores (`KanbanBoardView`, `DirectChatView`, `RoomConversationView`, `OnboardingScreen`, `ServerSecurityModal`, etc.). |
| **Layer 3 — Thin Vertical App Shells** | `apps/glassreef-web`, `apps/companion`, `apps/<slug>` | `Apps/GlassReefFactory`, `Apps/<Slug>` | `:app-glassreef-web`, `:app-<slug>` | **Downstream App Teams & Agentic Architects.** Pure layout shell + `GlassReefBlueprint` + theme/brand props + optional `GlassReefAuthProvider`. Zero duplicated `fetch()`, `WebSocket`, DB, or widget code. |

### 4.3 3-Tier Auth & Transport Security Contract

Different deployments require radically different identity models — from enterprise Clerk/Okta/MDM shells that must never show a server login form, to self-hosted Tailscale/Cloudflare Access + mTLS servers, to 1-click consumer companion onboarding. GlassReef solves all three cleanly via a **3-Tier Auth & Transport Security Contract**:

1. **Tier 1 — Pluggable `GlassReefAuthProvider` Interface (Bring-Your-Own-Auth):**
   - Headless hook in Layer 1 (`GlassReefAuthProvider` in `@glassreef/core`, `GlassReefAuthProviding` in `GlassReefCore`, `GlassReefAuthProvider` in `:glassreef-core`) exposing `resolveHeaders(serverId, context)` (returning dynamic `Authorization: Bearer <jwt>` or enterprise gateway headers) and optional `mintSocketTicket(serverId, 'gateway', profile)` override.
   - Enterprise and custom Layer-3 apps register a custom `GlassReefAuthProvider` (Clerk, Okta, MDM certificate broker, signed JWT) via `registerCustomAuthProvider(...)` and bypass built-in login UI completely while preserving `TenantGuard` isolation and anonymous Phase-1 `/api/status` probing.
2. **Tier 2 — Headless Auth & mTLS Engine in `Core`:**
   - UI-free primitives in Layer 1: anonymous Phase-1 `fetchStatusAnonymously` / `probeServerStatus`, RFC 8252 `Browser SSO PKCE` (with local relay loopback or guided paste), `Password` login with isolated per-server upstream cookie jar, `Bearer Token` (proactive 45s single-flight refresh + 1-shot 401 retry) & `X-Hermes-Session-Token`, `No Auth`, **mTLS client certificates** (`.p12`/`.pfx` + passphrase or PEM cert/key via per-target `https.Agent` in `@glassreef/relay`, `URLSession` Keychain identity on iOS, `X509KeyManager` on Android), **Custom Root CA** pinning, **Custom Proxy Headers** (e.g. `CF-Access-Client-*`), `SameOriginRedirectGuard`, and Phase-2 **TOFU `install_id` pinning**.
3. **Tier 3 — Optional Drop-In Onboarding & Security UI in `UI`:**
   - `<OnboardingScreen />` (Web), `GlassReefOnboardingView` (iOS), `GlassReefOnboardingScreen` (Android) + `ServerSecurityModal` / `GlassReefServerSecuritySheet` / `GlassReefServerSecurityDialog`.
   - Themeable (`glassreef-industrial` / `muse-warm`) and brand-configurable in 1 line (`appTitle`, `appSubtitle`, `logoUrl`, `allowedModes: ['sso', 'password', 'token', 'none']`, `showDemoButton`) with integrated local-relay `.p12`/PEM mTLS + Custom Root CA import (and automatic OS-certificate guidance in static cloud PWA mode).

### 4.4 Focused Studio Plugin Scope
Marketplace guidelines (including Antigravity's `plugin.json` loader contract) require **one coherent purpose per plugin**:
- **`glassreef` (`glassreef/glassreef`):** Activated when discovering vertical use cases, designing `glassreef-blueprint.yaml` topologies in the Visual Blueprint Canvas, scaffolding `@glassreef/*` / `GlassReefKit` / `:glassreef-*` vertical apps, and operating live Hermes Kanban boards & Foreman routines via MCP.

---

## 5. Functional Requirements

### 5.1 GlassReef Platform Web SDK & Flagship Verticals (`glassreef/glassreef-platform` `v0.2.0`)
- **`@glassreef/core` (`0.2.0`):** Headless TypeScript SDK with zero UI imports:
  - Transport & 3-Tier Auth: `GlassReefAuthProvider` (`DefaultGlassReefAuthProvider` + `registerCustomAuthProvider`), `rest-client` (incl. `/api/plugins/kanban/*`, `/api/cron/*`, `/api/analytics/usage`), `pkce-auth`, `gateway-socket-pool` (`hermes-gateway-v1`).
  - Storage & Security: 12-table Dexie IndexedDB + `TenantGuard` + generation fencing, per-`serverId` 100 MiB LRU media cache, `WebCredentialVault` (encrypting tokens, custom proxy headers, and per-server mTLS/CA credentials with secret redaction), `AppLockService`, `RemoteContentPolicy`.
  - **Executable `GlassReefBlueprint` Engine (`lib/blueprint`):** Runtime validator (`validateGlassReefBlueprint`), smart slug/alias board & room resolvers (`resolveBlueprintBoardMap`, `resolveBlueprintRoom`, `resolveBlueprintOrchestratorProfile`), and tenant-scoped board overrides (`glassreef.blueprint.boards.<serverId>`, auto-purged on tenant deletion).
  - **Multi-Board Parallel Hydration:** `loadWorkData()` hydrates all Kanban boards on a live server in parallel with atomic `[serverId+boardSlug]` replacement (pruning deleted cards cleanly) so cross-board KPIs populate immediately on cold load, plus 7-day usage spend (`$usageTotals`).
  - **5 Offline Demo Worlds:** Including `demo-glassreef` (GlassReef Software Factory).
- **`@glassreef/ui` (`0.2.0`):** Composable React 19 UI primitives and 18 domain widgets (`KanbanBoardView`, `DirectChatView`, `RoomConversationView`, `EditorialMarkdown`, `SchedulesView`, `RoutineInboxView`, `MediaLibraryView`, `GlobalSearchView`, `SettingsModal`, brand-configurable `OnboardingScreen`, mTLS/CA-capable `ServerSecurityModal`, single-line responsive `DemoModeBanner`) with swappable Theme Packs (`glassreef-industrial`, `muse-warm`).
- **`@glassreef/relay` (`0.2.0`):** Reusable single-process Node HTTP/WS relay + per-target `https.Agent` mTLS (`.p12`/PEM) & Custom Root CA support (returning redacted `hasClientCert` / `hasCustomCa` summaries only and destroying agents on target update/delete) + RFC 8252 PKCE loopback broker + `glassreefRelayVitePlugin`, shipped with compiled ESM `.js` + `.d.ts` declarations for zero-friction Node 22+/26 consumption.
- **`builder-kit/`:** `AGENTS.md`, 3-platform 1:1 `COMPONENT_CATALOG.md`, `BLUEPRINT_SPEC.md`, and `HERMES_WIRE_CONTRACTS.md`.
- **`apps/glassreef-web` (Flagship Vertical #1):** Board-first Command Center driven by `GLASSREEF_FACTORY_BLUEPRINT`, top Telemetry Strip + 4-Stage Continuous Loop Stepper, compact phone density mode (`< 768px`), collapsible Operations Drawer (`GlassReef` chat, `War Room`, `Retro`, `Lane Roster`), Routines CRUD, and Artifacts viewer.
- **`apps/companion` (Layer-3 Thin Companion Shell):** Chat/voice-first companion shell proving zero-duplication Layer-3 SDK reuse (`muse-warm`).

### 5.2 GlassReef Marketplace Plugins & MCP (`glassreef/glassreef`)
- **Host-Native Multi-Host Bundle Layout:** Antigravity (`plugins/glassreef/`), Claude Code (`.claude-plugin/`), and Codex (`.agents/skills/`).
- **Zero-Secret MCP Authentication (`@glassreef/studio-mcp`):** Connects over HTTP/HTTPS to local or Tailscale Hermes servers using host-prompted `GLASSREEF_HERMES_URL` and `GLASSREEF_HERMES_TOKEN` variables — zero secrets written to repo files.
- **GlassReef MCP Tool Surface (13 tools):** Kanban (`glassreef_list_boards`, `glassreef_get_board`, `glassreef_create_card`, `glassreef_move_card`, `glassreef_comment_card`), Foreman (`glassreef_list_profiles`, `glassreef_list_routines`, `glassreef_run_routine`, `glassreef_list_pending_decisions`, `glassreef_read_retro_report`), and Blueprint/Catalog (`glassreef_validate_blueprint`, `glassreef_list_ui_components`).
- **Deterministic Guardrail Hooks (`hooks/`):** Enforce Layer-3 shell boundaries (block raw `fetch(` / `new WebSocket(` in `apps/*`, verify `TenantGuard` + `${activeServer.id}:${workspaceGeneration}` keying, enforce `typecheck` + `lint` + unit test gates).

### 5.3 Native Mobile GlassReef SDKs & GlassReef Apps (`glassreef-ios` & `glassreef-android`)
- **`glassreef/glassreef-ios`:** `GlassReefKit` Swift Package (`GlassReefCore` + `GlassReefUI`) with SQLite RLS, LRU media cache, 3-tier auth/mTLS Keychain support, executable `GlassReefBlueprint` resolution, and native iPadOS/iOS **GlassReef** Command Center.
- **`glassreef/glassreef-android`:** `:glassreef-core` and `:glassreef-ui` Gradle modules with SQLite `INSERT`/`UPDATE`/`DELETE` RLS, Android Keystore + `X509KeyManager` mTLS, Coil scoped cache, executable `GlassReefBlueprint` resolution, and Jetpack Compose **GlassReef** Command Center.

### 5.4 Visual GlassReef & Ecosystem Publishing
- **GlassReef Visual Blueprint Canvas / MCP App:** Interactive topology viewer & live theme/layout previewer synchronized with `glassreef-blueprint.yaml`.
- **Versioned Package Distribution (`v0.2.0`):** Versioned `@glassreef/core`, `@glassreef/ui`, `@glassreef/relay` tarballs/packages, `GlassReefKit` SwiftPM tags, and `factory.glassreef:glassreef-core` / `glassreef-ui` Maven artifacts consumed directly by thin Layer-3 shells (`apps/glassreef-web`, `apps/companion`, and custom Web/iOS/Android verticals).

---

## 6. Non-Functional Requirements & Security Invariants

All GlassReef SDKs, Studio plugins, and vertical apps MUST uphold these invariants:
1. **Local Random Tenant IDs:** `SavedServer.id` is always a local random UUID (or `demo-*` ID), never derived from server `install_id`.
2. **Strict Tenant & Workspace Isolation:** Every local DB table is partitioned by `serverId` with `TenantGuard` / SQLite RLS + generation fencing; UI workspace roots key on `${activeServer.id}:${workspaceGeneration}` and derive transient selections per workspace key so switching servers never leaks stale sessions, blobs, or overrides.
3. **Strict Live vs. Demo Data Isolation:** Synthetic demo metrics, fallback Markdown reports, and canned replies are gated strictly on `server.isDemo === true` and never appear on live servers.
4. **Per-Server Persistent Media Cache:** Avatars and gateway media cached strictly per `serverId` with LRU caps and full wipe on server deletion.
5. **Identify Before Authenticating:** Initial `/api/status` probe uses anonymous requests (`credentials: 'omit'`, zero auth headers even when a custom `GlassReefAuthProvider` is registered, no 401 retry) with TOFU `install_id` pinning.
6. **Untrusted Content Policy:** All assistant/card/report Markdown sanitized (`DOMPurify` on Web); links restricted to `http:`, `https:`, `mailto:`; external images tap-to-load (`no-referrer`, 25 MiB cap).
7. **Sandboxed Relay & Redacted mTLS:** `@glassreef/relay` strips `Origin`, `Referer`, `Cookie`, and hop-by-hop headers, blocks cloud metadata IP `169.254.169.254`, enforces `Content-Security-Policy: sandbox`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, scopes custom TLS material (`pfxBase64`, `certPem`/`keyPem`, `caPem`) to per-target `https.Agent` instances (destroyed on target update/removal), and never echoes TLS secrets in API responses (returning only `hasClientCert` and `hasCustomCa` booleans).
8. **Responsive Ergonomics & Accessibility:** `>= 44px` touch targets on touch viewports, compact single-line telemetry/approval bars on `< 768px` phone viewports, WCAG AA contrast in dark & light themes, cold-start avatar hydration from local cache, zero `any` in TypeScript.
9. **Multi-Agent Continuity:** Every `glassreef` repository maintains `AGENTS.md` (evergreen rules) → `HANDOFF.md` (living operational baton).
10. **Pinned Wire Contracts & Drift Detection:** All clients pin to `builder-kit/hermes-contract-lock.json` (`hermes-agent` `v1.0.6`, `bfc3c81caa`) with automated 3-way verification (`check-hermes-contracts.mjs`).

---

## 7. Milestones & Verification Gates

| Milestone | Scope | Exit Criteria |
| --- | --- | --- |
| **M1 — Web SDK & GlassReef** *(Complete & Hardened)* | `@glassreef/core` (executable `GlassReefBlueprint`, multi-board sync, `v1.0.6` envelopes), `@glassreef/ui`, `@glassreef/relay`, `builder-kit/`, `apps/glassreef-web`, `apps/companion` | `check:contracts` green, `tsc` 0 errors, `oxlint` 0 errors, Vitest green, `4/4` Playwright E2E on ports `4273`/`4274`. |
| **M2 — GlassReef Plugin & MCP** *(Complete & Hardened)* | Zero-runtime-dep `@glassreef/studio-mcp` (13 tools, `v1.0.6` aligned), dual-host Antigravity protojson + Claude `PreToolUse` guardrail hooks, `plugins/glassreef/`, `.claude-plugin/`, `.agents/skills/` | `npm run check` (`tsc`, `sync-bundles.mjs`, `15/15` Vitest) green; zero secrets in manifests. |
| **M3 — Native iOS (`GlassReefKit`)** *(Complete & Hardened)* | `glassreef/glassreef-ios` (`GlassReefCore` SQLite RLS + LRU media cache + TOFU + `v1.0.6` REST/WS, `GlassReefUI`, `Apps/GlassReefFactory` iPad/iPhone app) | `12/12` `swift test` + `xcodegen generate` + `xcodebuild test` green on `iPhone 17` Simulator. |
| **M4 — Native Android (`:glassreef-*`)** *(Complete & Hardened)* | `glassreef/glassreef-android` (`:glassreef-core` SQLite `INSERT`/`UPDATE`/`DELETE` RLS + Keystore + Coil scoped cache + TOFU + `v1.0.6` REST/WS, `:glassreef-ui`, `:app-glassreef-web`) | `./gradlew testDebugUnitTest lintDebug assembleDebug` green (`10/10` unit/Robolectric tests, 0 lint errors). |
| **M5 — Downstream Consumption (`v0.1.0`)** *(Complete; Eidolon apps later decoupled)* | Initial `v0.1.0` SDK packaging (`@glassreef/*` tarballs, `GlassReefKit` root `Package.swift`, `factory.glassreef:glassreef-core` / `glassreef-ui` Maven) + downstream validation | Initial `v0.1.0` consumption verified; `hermes-eidolon-app`, `hermes-eidolon-ios`, and `hermes-eidolon-android` subsequently moved to standalone stacks without GlassReef dependencies. |
| **M6 — 3-Layer Modularity & 3-Tier Auth/mTLS (`v0.2.0`)** *(Complete)* | Codified 3-Layer SDK Architecture + 1:1 3-Platform `COMPONENT_CATALOG.md`, Tier-1 `GlassReefAuthProvider`, brand-configurable `<OnboardingScreen />`, and per-target `@glassreef/relay` mTLS & Custom Root CA (`0.2.0`) | `glassreef-platform` (`check` + `build` + `pack:sdk` `0.2.0`) passes with 0 errors and 100% green tests. |
