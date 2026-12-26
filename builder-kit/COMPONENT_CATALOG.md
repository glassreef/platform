# GlassReef Platform 3-Platform Component & Engine Catalog (`v0.2.0`)

Machine-readable **1:1 3-Platform Matrix** across **Web (`@glassreef/core`, `@glassreef/relay`, `@glassreef/ui`)**, **iOS (`GlassReefCore`, `GlassReefUI` in `GlassReefKit`)**, and **Android (`:glassreef-core`, `:glassreef-ui`)** for composing Layer-3 vertical apps on the GlassReef Platform.

---

## 1. Architecture Layers & Package Coordinates

| Layer | Web (`glassreef-platform`) | iOS (`GlassReefKit` SwiftPM) | Android (`factory.glassreef:*` Gradle) | Purpose |
| --- | --- | --- | --- | --- |
| **Layer 1 — Headless Core Plumbing** | `@glassreef/core` (`0.2.0`) + `@glassreef/relay` (`0.2.0`) | `GlassReefCore` (`import GlassReefCore`) | `:glassreef-core` (`factory.glassreef.core.*`) | Zero-UI wire protocol, REST/WS transport, 3-Tier Auth & mTLS/CA, `TenantGuard`/SQLite RLS, LRU media cache, `GlassReefBlueprint` runtime, demo worlds, reactive stores. |
| **Layer 2 — Composable UI/UX Kit** | `@glassreef/ui` (`0.2.0`) | `GlassReefUI` (`import GlassReefUI`) | `:glassreef-ui` (`factory.glassreef.ui.*`) | Swappable Theme Packs, accessible `>= 44px` primitives, and 18 composable domain widgets. |
| **Layer 3 — Thin Vertical App Shells** | `apps/glassreef-web`, `apps/companion`, `apps/<slug>` | `Apps/GlassReefFactory`, `Apps/<Slug>` | `:app-glassreef-web`, `:app-<slug>` | Pure layout composition + `GlassReefBlueprint` + brand/theme config + optional `GlassReefAuthProvider`. |

---

## 2. Theme Packs (Layer 2)

| Theme Pack ID | Web (`@glassreef/ui/theme/theme-packs`) | iOS (`GlassReefUI`) | Android (`:glassreef-ui`) | Visual Identity & Target Verticals |
| --- | --- | --- | --- | --- |
| `glassreef-industrial` | `applyThemePack('glassreef-industrial')` | `GlassReefThemePack.glassreefIndustrial` (`GlassReefPalette`) | `GlassReefTheme(pack = GlassReefThemePack.GLASSREEF_INDUSTRIAL)` | High-density obsidian/slate dark & drafting-slate light, cyan/amber telemetry accents, tight industrial radii (`6px`–`14px`). Built for factories & command centers. |
| `muse-warm` | `applyThemePack('muse-warm')` | `GlassReefThemePack.museWarm` (`GlassReefPalette`) | `GlassReefTheme(pack = GlassReefThemePack.MUSE_WARM)` | Warm 5-canvas adaptive surfaces (`oled`, `midnight`, `graphite`, `warm-paper`, `white`), violet/amber editorial accents, soft radii. Built for AI companions & studios. |

---

## 3. 3-Tier Auth & Transport Security Matrix

| Tier | Capability | Web (`@glassreef/core` / `@glassreef/relay` / `@glassreef/ui`) | iOS (`GlassReefCore` / `GlassReefUI`) | Android (`:glassreef-core` / `:glassreef-ui`) |
| --- | --- | --- | --- | --- |
| **Tier 1 (BYO Auth)** | Pluggable Enterprise / Custom Auth Hook | `GlassReefAuthProvider` (`resolveHeaders`, `mintSocketTicket?`), `DefaultGlassReefAuthProvider`, `registerCustomAuthProvider()` | `GlassReefAuthProviding` (`resolveHeaders(for:)`, `mintSocketTicket(for:profile:)`), `DefaultGlassReefAuthProvider` | `GlassReefAuthProvider` (`resolveHeaders(serverId)`, `mintSocketTicket(serverId, profile)`), `DefaultGlassReefAuthProvider` |
| **Tier 2 (Headless Core)** | Phase-1 Anonymous Status & TOFU Pinning | `fetchStatusAnonymously()`, `verifyTofuInstallId()`, `TofuIdentityConflictError` | `GlassReefRestClient.fetchStatusAnonymously()`, `GlassReefTofuVerifier.verifyInstallId()`, `GlassReefTofuError` | `GlassReefRestClient.fetchStatusAnonymously()`, `GlassReefTofuVerifier.verifyInstallId()`, `GlassReefTofuConflictException` |
| **Tier 2 (Headless Core)** | PKCE SSO, Password Cookie Jar, Bearer Refresh, Session Token, No-Auth | `createPkceSession()`, `startRelayPkceFlow()`, `HermesRestClient.passwordLogin()`, `withValidBearerRetry()`, `WebCredentialVault` | `GlassReefNativePkceAuthFlow`, `GlassReefRestClient.passwordLogin()`, `withValidBearerRetry()`, `GlassReefKeychainCredentialStore` | `GlassReefPkceAuthFlow`, `GlassReefRestClient.passwordLogin()`, `withValidBearerRetry()`, `GlassReefEncryptedCredentialStore` |
| **Tier 2 (Headless Core)** | mTLS Client Certs, Custom Root CA, Proxy Headers & Redirect Guard | `ServerTlsCredentials` (`WebCredentialVault`) + `@glassreef/relay` per-target `https.Agent` (`pfxBase64` / `certPem`+`keyPem` / `caPem`, redacted `hasClientCert`/`hasCustomCa`), `validateCustomHeaders()`, `rewriteRedirectLocation()` | `URLSession` Keychain `SecIdentity` (`.p12`) + pinned `SecCertificate` Root CA + `SameOriginRedirectDelegate` + `GlassReefAddressParser.validateCustomHeaders()` | `OkHttpClient` per-server `SSLSocketFactory` (`X509KeyManager` `.p12`/KeyChain + `X509TrustManager` Custom CA) + `SameOriginRedirectInterceptor` + `GlassReefAddressParser.validateCustomHeaders()` |
| **Tier 3 (Drop-In UI)** | Brand-Configurable Onboarding & mTLS Security Drawer | `<OnboardingScreen appTitle appSubtitle logoUrl allowedModes showDemoButton />` + `<ServerSecurityModal />` | `GlassReefOnboardingView(title:subtitle:logo:allowedModes:showDemoButton:)` + `GlassReefServerSecuritySheet` | `GlassReefOnboardingScreen(appTitle, appSubtitle, allowedModes, showDemoButton)` + `GlassReefServerSecurityDialog` |

---

## 4. Layer-1 Headless Engines & Reactive Stores (1:1 3-Platform Matrix)

| Domain / Engine | Web (`@glassreef/core` & `@glassreef/relay`) | iOS (`GlassReefCore`) | Android (`:glassreef-core`) | Key Responsibilities |
| --- | --- | --- | --- | --- |
| **Server & Workspace Lifecycle** | `servers-store` (`$activeServer`, `$savedServers`, `$workspaceGeneration`, `$connectionState`, `activateServer`, `addLiveServer`, `launchDemoWorld`) | `GlassReefFactoryStore` / `GlassReefServerSessionStore` (`activeServer`, `savedServers`, `workspaceGeneration`, `connectionState`) | `GlassReefFactoryStore` / `GlassReefServerRepository` (`activeServer`, `savedServers`, `workspaceGeneration`, `connectionState`) | Active tenant switching, generation fencing, TOFU conflict state, demo seeding. |
| **Tenant RLS & Local Persistence** | `hermesDb` (12-table Dexie IndexedDB) + `TenantGuard` (`ScopedTenantContext`) | `GlassReefDatabase` (SQLite + `BEFORE INSERT/UPDATE/DELETE` active-tenant RLS triggers) | `GlassReefDatabase` (SQLite + `BEFORE INSERT/UPDATE/DELETE` active-tenant RLS triggers) | Strict per-`serverId` row-level isolation and atomic `purgeServerTenant()` wipe. |
| **REST Wire Client (`v1.0.7`)** | `HermesRestClient` (`@glassreef/core/lib/network/rest-client`) | `GlassReefRestClient` (`GlassReefRestClient.swift`) | `GlassReefRestClient` (`GlassReefRestClient.kt`) | Sessions (409 fenced mutations), Kanban (`{ task }` envelope unwrap), Cron (`/trigger`), Analytics (`/api/analytics/usage`), TTS (`/api/audio/speak`), Mind/SOUL/MCP. |
| **Multi-Profile WS Pool** | `GatewaySocketPool` & `GatewayProfileSocket` (`hermes-gateway-v1`) | `GlassReefGatewaySocket` (`actor GlassReefGatewaySocket`) | `GlassReefGatewaySocket` (`GlassReefGatewaySocket.kt`) | Single-use ticket handshake, `gateway.ready`, `session.events.since` replay, 80ms delta coalescing, strict `extra="forbid"` server-request responder. |
| **Local HTTP/WS & mTLS Relay** | `@glassreef/relay` (`RelayTargetRegistry`, `createRelayServer`, `attachRelayToServer`, `PkceLoopbackBroker`, `glassreefRelayVitePlugin`) | *Native `URLSession` (direct TCP/TLS without browser CORS)* | *Native `OkHttpClient` (direct TCP/TLS without browser CORS)* | Eliminates browser CORS/WS-Origin friction, hosts RFC 8252 loopback PKCE, and terminates per-target mTLS/Custom Root CA in Node. |
| **Executable Blueprint Engine** | `validateGlassReefBlueprint`, `resolveBlueprintBoardMap`, `resolveBlueprintRoom`, `resolveBlueprintOrchestratorProfile` | `GlassReefBlueprint`, `GlassReefBlueprintValidator`, `GlassReefBlueprintResolver` | `GlassReefBlueprint`, `GlassReefBlueprintValidator`, `GlassReefBlueprintResolver` | Maps logical blueprint roles/aliases (`lab-candidates` ↔ `rd-lab`) onto live server Kanban slugs & War Rooms with per-tenant overrides. |
| **Work, Kanban & Routines Store** | `work-store` (`$kanbanBoards`, `$kanbanTasksByBoard`, `$cronJobs`, `$routineInbox`, `$usageTotals`, `loadWorkData`, `runCronJobNow`) | `GlassReefFactoryStore` (`boards`, `tasksByBoard`, `cronJobs`, `usageTotals`, `refreshAllBoards`, `triggerRoutine`) | `GlassReefFactoryStore` (`boards`, `tasksByBoard`, `cronJobs`, `usageTotals`, `refreshAllBoards`, `triggerRoutine`) | Multi-board parallel hydration, atomic card pruning, Kanban drag/move, cron CRUD & `Run Now`, 7d usage KPIs. |
| **Companions / Agent Profiles Store** | `companions-store` (`$profiles`, `$selectedProfileId`, `loadProfiles`, `saveProfileSoul`) | `GlassReefFactoryStore.profiles` / `CompanionProfileStore` | `GlassReefFactoryStore.profiles` / `CompanionRepository` | Agent roster, live status, per-`serverId` cached avatars, `SOUL.md`, memory/skills/curator, MCP connectors. |
| **1:1 Sessions & Streaming Store** | `sessions-store` (`$sessions`, `$activeSessionId`, `$messagesBySession`, `$streamingBySession`, `sendMessage`) | `GlassReefSessionStore` / `GlassReefFactoryStore.orchestratorMessages` | `GlassReefSessionRepository` / `GlassReefFactoryStore.orchestratorMessages` | Direct agent threads, live token deltas, queued prompts, `/slash` commands, fenced rename/pin/archive/delete. |
| **Multi-Agent Rooms Store** | `rooms-store` (`$rooms`, `$activeRoomId`, `$roomMessages`, `sendRoomMessage`, `createRoom`) | `GlassReefFactoryStore.rooms` / `GlassReefRoomStore` (`FactoryRoom`, `RoomMessage`) | `GlassReefFactoryStore.rooms` / `GlassReefRoomRepository` (`FactoryRoom`, `RoomMessage`) | War Rooms & Daily Retro group transcripts, `@mentions`, member management. |
| **Decisions & Attention Stores** | `decisions-store` + `attention-store` (`$pendingDecisions`, `$attentionItems`, `$attentionBadgeCount`, `resolveDecision`) | `GlassReefFactoryStore.pendingDecisions` (`PendingDecision`, `DecisionChoice`) | `GlassReefFactoryStore.pendingDecisions` (`PendingDecision`, `DecisionChoice`) | `needs_input` approval gates, tool/command confirmations, unified unread attention badge. |
| **Media Cache & Content Security** | `ServerMediaCache` (100 MiB per-`serverId` LRU) + `RemoteContentPolicy` + `LibraryExtractor` | `GlassReefMediaCache` (per-`serverId` LRU) + `GlassReefRemoteContentPolicy` + `LibraryExtractor` | `GlassReefMediaCache` (scoped Coil disk/mem LRU) + `GlassReefRemoteContentPolicy` + `LibraryExtractor` | Prevents cross-tenant media leaks, blocks dangerous URL schemes, enforces tap-to-load external images. |
| **Voice & Preferences Stores** | `voice-store` (`SpeechController`, `HandsFreeEngine`) + `preferences-store` + `AppLockService` + `toast-store` | `GlassReefVoiceController` + `GlassReefPreferencesStore` + `GlassReefAppLockManager` | `GlassReefVoiceController` + `GlassReefPreferencesRepository` + `GlassReefBiometricLockManager` | Server-Voice `/api/audio/speak` + local TTS fallback, Hands-Free VAD, theme/canvas preferences, biometric/PIN lock. |

---

## 5. Layer-2 UI Primitives (`@glassreef/ui`, `GlassReefUI`, `:glassreef-ui`)

| Primitive | Web (`@glassreef/ui/components/ui`) | iOS (`GlassReefUI`) | Android (`:glassreef-ui`) |
| --- | --- | --- | --- |
| Action Button (`>= 44px`) | `Button` (`primary`, `secondary`, `ghost`, `danger`, `pill`) | `GlassReefButton` / `.buttonStyle(.glassreefPrimary)` | `GlassReefButton` |
| Modal Dialog & Slide-Over Sheet | `Dialog*`, `Sheet*` | SwiftUI `.sheet` / `GlassReefModalSheet` | `AlertDialog` / `ModalBottomSheet` (`GlassReefSheet`) |
| Segmented Tabs & Controls | `Tabs*`, `Switch`, `Slider`, `DropdownMenu` | `Picker(.segmented)`, `Toggle`, `Slider`, `Menu` | `TabRow` / `SegmentedButtonRow`, `Switch`, `Slider`, `DropdownMenu` |
| Presence & Telemetry Badges | `StatusIndicator` (`online`, `working`, `idle`, `offline`, `error`) | `GlassReefStatusDot` / `GlassReefTelemetryStripView` | `GlassReefStatusDot` / `GlassReefTelemetryStrip` |
| Scoped Avatars & Collages | `CompanionArtwork`, `GroupAvatarCollage`, `Toaster` | `GlassReefCompanionAvatar`, `GlassReefGroupAvatarCollage` | `GlassReefCompanionAvatar`, `GlassReefGroupAvatarCollage` |

---

## 6. Layer-2 Composable Domain Widgets — All 18 Widgets (1:1 3-Platform Matrix)

| # | Widget Role | Web (`@glassreef/ui`) | iOS (`GlassReefUI`) | Android (`:glassreef-ui`) | Bound Layer-1 State |
| --- | --- | --- | --- | --- | --- |
| 1 | **Kanban Swimlane Board** | `KanbanBoardView` (`@glassreef/ui/features/work`) | `GlassReefKanbanBoardView` | `GlassReefKanbanBoard` | `work-store` / `GlassReefFactoryStore` |
| 2 | **Kanban Card Inspector** | `KanbanCardDetailDrawer` (`@glassreef/ui/features/work`) | `GlassReefKanbanCardDetailSheet` (in `GlassReefKanbanBoardView`) | `GlassReefTaskDetailDialog` (in `GlassReefKanbanBoard`) | `work-store` / `GlassReefFactoryStore` |
| 3 | **New Kanban Card Stager** | `NewKanbanCardModal` (`@glassreef/ui/features/work`) | `GlassReefNewKanbanCardSheet` (in `GlassReefKanbanBoardView`) | `GlassReefNewCardDialog` (in `GlassReefKanbanBoard`) | `work-store` / `GlassReefFactoryStore` |
| 4 | **Cron Routines Manager** | `SchedulesView` (`@glassreef/ui/features/work`) | `GlassReefRoutinesView` | `GlassReefRoutinesView` | `work-store` / `GlassReefFactoryStore.cronJobs` |
| 5 | **Autonomous Routine Inbox** | `RoutineInboxView` (`@glassreef/ui/features/work`) | `GlassReefRoutineInboxView` | `GlassReefRoutineInboxView` | `work-store` (`$routineInbox`) |
| 6 | **Routine Schedule Builder** | `RoutineBuilderModal` (`@glassreef/ui/features/work`) | `GlassReefRoutineBuilderSheet` | `GlassReefRoutineBuilderDialog` | `work-store` (`createCronJob` / `updateCronJob`) |
| 7 | **1:1 Agent / Foreman Chat** | `DirectChatView` (`displayNameOverride`) + `ChatsHubView` (`@glassreef/ui/features/chats`) | `GlassReefDirectChatView` (in `GlassReefOperationsDrawerView`) | `GlassReefDirectChatPane` (in `GlassReefOperationsDrawer`) | `sessions-store`, `decisions-store` |
| 8 | **Multi-Agent War Room / Retro** | `RoomConversationView` + `CreateRoomModal` (`@glassreef/ui/features/rooms`) | `GlassReefRoomConversationView` (in `GlassReefOperationsDrawerView`) | `GlassReefRoomTranscriptPane` (in `GlassReefOperationsDrawer`) | `rooms-store`, `companions-store` |
| 9 | **Sanitized Markdown & Report Viewer** | `EditorialMarkdown` (`@glassreef/ui/features/chats`) | `GlassReefEditorialMarkdownView` / `GlassReefArtifactsView` | `GlassReefEditorialMarkdown` / `GlassReefArtifactsView` | `RemoteContentPolicy` |
| 10 | **Approval / `needs_input` Gate** | `DecisionCard` (`@glassreef/ui/features/chats`) | `GlassReefInlineDecisionBar` / `GlassReefDecisionCard` | `GlassReefInlineDecisionBar` / `GlassReefDecisionCard` | `decisions-store` (`$pendingDecisions`) |
| 11 | **Agent Profile, SOUL & Mind** | `CompanionProfileView` + `ModelPickerModal` (`@glassreef/ui/features/companions`) | `GlassReefCompanionProfileView` | `GlassReefCompanionProfileScreen` | `companions-store` |
| 12 | **Artifacts & Media Library** | `MediaLibraryView` (`@glassreef/ui/features/library`) | `GlassReefArtifactsView` / `GlassReefMediaLibraryView` | `GlassReefArtifactsView` / `GlassReefMediaLibraryScreen` | `LibraryExtractor`, `ServerMediaCache` |
| 13 | **Cross-Thread & Board Search** | `GlobalSearchView` (`@glassreef/ui/features/search`) | `GlassReefGlobalSearchView` | `GlassReefGlobalSearchScreen` | `sessions-store`, `work-store` |
| 14 | **Unified Attention Triage** | `AttentionSheet` (`@glassreef/ui/features/attention`) | `GlassReefAttentionSheet` | `GlassReefAttentionSheet` | `attention-store`, `decisions-store` |
| 15 | **Ambient Hands-Free Voice** | `AmbientVoiceOverlay` (`@glassreef/ui/features/voice`) | `GlassReefAmbientVoiceOverlay` | `GlassReefAmbientVoiceOverlay` | `voice-store` |
| 16 | **Workspace & Theme Settings** | `SettingsModal` (`appName`) (`@glassreef/ui/features/settings`) | `GlassReefSettingsSheet` + `GlassReefBoardMappingSheet` | `GlassReefSettingsDialog` + `GlassReefBoardMappingDialog` | `servers-store`, `preferences-store` |
| 17 | **Brandable Onboarding, Go-Live Wizard & mTLS Security** | `OnboardingScreen`, `ServerSecurityModal`, `GoLiveSetupWizard`, `ConnectMobileModal` (`@glassreef/ui/features/onboarding`) | `GlassReefOnboardingView` + `GlassReefServerSecuritySheet` + `GlassReefConnectorsSetupSection` | `GlassReefOnboardingScreen` + `GlassReefServerSecurityDialog` + `GlassReefConnectorsSetupSection` | `servers-store`, `WebCredentialVault`, `connectors-store` |
| 18 | **Shell Security & Demo Chrome** | `AppLockOverlay`, `DemoModeBanner`, `TofuIdentityConflictModal` (`@glassreef/ui/shell/*`) | `GlassReefAppLockOverlay`, `GlassReefDemoModeBanner`, `GlassReefTofuConflictAlert` | `GlassReefAppLockOverlay`, `GlassReefDemoModeBanner`, `GlassReefTofuConflictDialog` | `servers-store`, `AppLockService` |
