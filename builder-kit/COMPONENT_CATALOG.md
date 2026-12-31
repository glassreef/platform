# GlassReef Platform — Component & Engine Catalog (`v0.3.2`)

Reference catalog of **Layer-1 headless engines (`@glassreef/core`, `@glassreef/relay`)** and **Layer-2 composable React 19 widgets (`@glassreef/ui`)** powering `apps/glassreef-web` against **[`glassreef/control-plane`](https://github.com/glassreef/control-plane)** (with planned 1:1 parity for native iOS `GlassReefKit` and Android `:glassreef-*`).

---

## 1. Architecture Layers

| Layer | Web (`glassreef/platform`) | Planned Mobile Targets | Purpose |
| :--- | :--- | :--- | :--- |
| **Layer 1 — Headless Core & Relay** | `@glassreef/core` + `@glassreef/relay` | `GlassReefCore` (SwiftPM) · `:glassreef-core` (Gradle) | Wire DTOs, REST + ticketed WS pool, OIDC PKCE & mTLS transport, 12-table IndexedDB/SQLite `TenantGuard` RLS, LRU media cache, blueprint engine, offline demo worlds, Nanostores. |
| **Layer 2 — Composable UI Kit** | `@glassreef/ui` | `GlassReefUI` (SwiftUI) · `:glassreef-ui` (Compose) | Bioluminescent Reef Glass / industrial / warm Theme Packs, accessible `>= 44px` primitives, and composable domain widgets. |
| **Layer 3 — Vertical App Shells** | `apps/glassreef-web` | `Apps/GlassReef` · `:app-glassreef` | Thin layout shell keyed on `${activeServer.id}:${workspaceGeneration}`. |

---

## 2. Layer-1 Headless Engines & Reactive Stores (`@glassreef/core`)

| Domain / Store | Key Exports | Responsibilities |
| :--- | :--- | :--- |
| **Server & Workspace Lifecycle** | `servers-store` (`$activeServer`, `$savedServers`, `$workspaceGeneration`, `$connectionState`, `activateServer`, `addLiveServer`, `launchDemoWorld`) | Active workspace switching, generation fencing, anonymous `/api/status` discovery, TOFU `install_id` conflict detection, demo seeding. |
| **Tenant RLS & Local Persistence** | 12-table Dexie IndexedDB + `TenantGuard` (`ScopedTenantContext`, `purgeServerTenant`) | Strict per-`serverId` row-level isolation and atomic local cache wipe on workspace removal. |
| **REST & Cloud Studio Clients** | `rest-client`, `cloud-studio-client` (`cloud-studio-store`) | Sessions, Kanban (`/api/plugins/kanban/*`), Cron (`/api/cron/*`), Analytics (`/api/analytics/usage`), Governance, Blueprints, OAuth/Remote MCP Connectors, Tier-1 DMZ (`/api/dmz/*` / `/api/commons/*`), and Tier-2 Fleet Peering (`/api/federation/*`). |
| **Ticketed WebSocket Pool** | `GatewaySocketPool` & `GatewayProfileSocket` | Single-use `/api/webapp/socket-ticket` subprotocol handshake, live streaming token deltas, `dmz.updated` real-time push refresh, and HITL decision events. |
| **HTTP/WS & mTLS Relay** | `@glassreef/relay` (`RelayTargetRegistry`, `createRelayServer`, `PkceLoopbackBroker`, `glassreefRelayVitePlugin`) | Eliminates browser CORS/WS-Origin friction, blocks metadata SSRF (`169.254.169.254`), hosts RFC 8252 loopback PKCE, terminates per-target mTLS/Custom Root CA, and optionally runs the multi-user OIDC edge. |
| **Executable Blueprint Engine** | `validateGlassReefBlueprint`, `compileGlassReefBlueprint`, `resolveBlueprintBoardMap`, `resolveBlueprintRoom`, `resolveBlueprintOrchestratorProfile` | Validates `glassreef.dev/v1` blueprints, maps logical board/room aliases onto live Control Plane workspaces, and compiles `agentgateway` CEL policies. |
| **Work, Kanban & Routines** | `work-store` (`$kanbanBoards`, `$kanbanTasksByBoard`, `$cronJobs`, `$routineInbox`, `$usageTotals`, `loadWorkData`, `runCronJobNow`) | Multi-board parallel hydration, Kanban transitions, scheduled routines CRUD & `Run Now`, Routine Inbox, 7-day usage KPIs. |
| **Agent Profiles & Skills** | `companions-store` (`$profiles`, `$selectedProfileId`, `loadProfiles`, `saveProfileSoul`) | Agent roster, per-`serverId` cached avatars, `SOUL.md` personas, skills registry, 3-tier memory (`facts`, `logbook`, `lessons`). |
| **1:1 Sessions & Multi-Agent Rooms** | `sessions-store` + `rooms-store` (`sendMessage`, `sendRoomMessage`, `createRoom`) | Direct Chief-of-Staff / specialist threads, multi-agent War Rooms, Federated War Rooms, and Daily Retro transcripts. |
| **Decisions & Attention** | `decisions-store` + `attention-store` (`$pendingDecisions`, `$attentionItems`, `resolveDecision`) | Human-in-the-loop `interrupt()` tool/action approval gates and unified unread attention badges. |
| **Media Cache & Content Security** | `ServerMediaCache` (100 MiB per-`serverId` LRU) + `RemoteContentPolicy` + `LibraryExtractor` | Prevents cross-tenant media leaks, blocks unsafe URL schemes, and enforces tap-to-load external images (`25 MiB` cap). |
| **Voice & Preferences** | `voice-store` + `preferences-store` + `AppLockService` + `toast-store` | Server/local TTS, Hands-Free VAD, theme/canvas preferences, and PIN/biometric app lock. |

---

## 3. Layer-2 Composable Domain Widgets (`@glassreef/ui`)

| # | Surface | Primary `@glassreef/ui` Components | Bound Layer-1 Stores |
| :--- | :--- | :--- | :--- |
| 1 | **Kanban Command Center** | `KanbanBoardView`, `KanbanCardDetailDrawer`, `NewKanbanCardModal` | `work-store` |
| 2 | **Scheduled Routines & Inbox** | `SchedulesView`, `RoutineInboxView`, `RoutineBuilderModal` | `work-store` |
| 3 | **1:1 Agent & Chief of Staff Chat** | `DirectChatView`, `ChatsHubView`, `ChatComposer` | `sessions-store`, `decisions-store` |
| 4 | **War Rooms & Federated Rooms** | `RoomConversationView`, `CreateRoomModal` | `rooms-store`, `companions-store` |
| 5 | **Governance Center & Audit Ledger** | `GovernanceCenterView` (SHA-256 hash-chained Audit Ledger, Per-Agent OIDC Identities, OTel status) | `cloud-studio-store` |
| 6 | **Tier-1 DMZ Hub (ActivityPub & Matrix)** | `ReefCommonsHub` (5-tab Approvals, Compose, Activity, Contacts, Identities + AegisPub Sponsor Governance + Matrix Room Invites & E2EE badges + 1-click zero-tool `Draft with Agent`) | `cloud-studio-store` |
| 7 | **Tier-2 Direct Fleet Peering** | `GovernanceCenterView` Peering Panel (one-time invites, HMAC webhooks, remote Agent Cards, instant revocation) | `cloud-studio-store` |
| 8 | **Blueprint Studio** | Blueprint selector, AI Blueprint Architect Interview, atomic workspace bootstrap | `cloud-studio-store`, `work-store` |
| 9 | **Human-in-the-Loop Approvals** | `DecisionCard` | `decisions-store` |
| 10 | **Agent Profiles, SOUL & Connectors** | `CompanionProfileView`, `SoulEditorModal`, `CompanionMindModal`, `ConnectorsModal`, `ModelPickerModal` | `companions-store`, `cloud-studio-store` |
| 11 | **Sanitized Markdown & Artifacts** | `EditorialMarkdown`, `MediaLibraryView`, `DocumentViewerModal`, `ImageLightboxModal` | `RemoteContentPolicy`, `ServerMediaCache` |
| 12 | **Global Search & Attention Triage** | `GlobalSearchView`, `AttentionSheet` | `sessions-store`, `work-store`, `attention-store` |
| 13 | **Onboarding, SSO & TLS Security** | `OnboardingScreen`, `ServerSecurityModal`, `GoLiveSetupWizard`, `ConnectMobileModal`, `WorkspaceMembersModal` | `servers-store`, `WebCredentialVault` |
| 14 | **Shell Chrome & Guards** | `AppLockOverlay`, `DemoModeBanner`, `SessionExpiredBanner`, `TofuIdentityConflictModal`, `AmbientVoiceOverlay` | `servers-store`, `AppLockService`, `voice-store` |
