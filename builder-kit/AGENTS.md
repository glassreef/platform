# GlassReef Builder Kit — Modular SDK & Vertical App Guide

This guide documents the **3-Layer Modular Architecture** and **3-Tier Auth & Transport Security Contract** for engineers building or extending GlassReef client applications across **Web (`@glassreef/*`)** and planned native mobile SDKs (**iOS `GlassReefKit`**, **Android `:glassreef-*`**) backed by **[`glassreef/control-plane`](https://github.com/glassreef/control-plane)**.

---

## 1. The 3-Layer Modular Architecture

| Layer | Web (`glassreef/platform`) | iOS (`GlassReefKit` — Planned) | Android (`:glassreef-*` — Planned) | Responsibility & Rules |
| :--- | :--- | :--- | :--- | :--- |
| **Layer 1 — Headless Core Plumbing** | `@glassreef/core` + `@glassreef/relay` | `GlassReefCore` | `:glassreef-core` | **Systems Engineers.** Zero UI/view imports. Owns wire DTOs ([`WIRE_CONTRACTS.md`](./WIRE_CONTRACTS.md)), REST client, ticketed WebSocket pool, 3-Tier OIDC/PKCE & mTLS transport, `TenantGuard` IndexedDB/SQLite RLS + generation fencing, per-`serverId` LRU media cache, `RemoteContentPolicy`, `GlassReefBlueprint` validation/resolution, offline demo worlds, and reactive stores. |
| **Layer 2 — Composable UI/UX Kit** | `@glassreef/ui` | `GlassReefUI` | `:glassreef-ui` | **Product Designers & UI Engineers.** Theme Packs, accessible `>= 44px` primitives, and composable domain widgets (`KanbanBoardView`, `DirectChatView`, `RoomConversationView`, `GovernanceCenterView`, `ReefCommonsHub`, `OnboardingScreen`, `ServerSecurityModal`, etc.). |
| **Layer 3 — Thin Vertical App Shells** | `apps/glassreef-web`, `apps/<slug>` | `Apps/GlassReef` | `:app-glassreef` | **Application Builders.** Thin persona shell (`main.tsx`, `App.tsx`, layout shell, `GlassReefBlueprint`, theme/brand props, optional `GlassReefAuthProvider`). Never write raw `fetch()`, raw `WebSocket`, duplicated stores, or direct IndexedDB queries in Layer 3. |

### Web Shell Wiring Checklist
- **Transport, Auth, Caching, State:** Import exclusively from `@glassreef/core` (following [`builder-kit/WIRE_CONTRACTS.md`](./WIRE_CONTRACTS.md)).
- **UI Primitives & Domain Widgets:** Import from `@glassreef/ui` and include `@import "@glassreef/ui/theme/index.css";` + `@source "../../node_modules/@glassreef/ui/src";` in standalone apps' `src/styles/index.css` so Tailwind v4 scans all `@glassreef/ui` widget classes.
- **Theme Pack:** Call `applyThemePack(...)` in `src/main.tsx`.
- **Local / Container Relay:** Wire Vite via `glassreefRelayVitePlugin()` from `@glassreef/relay/vite-plugin` during development and serve production static + relay traffic via `createRelayServer` / `attachRelayToServer` from `@glassreef/relay`.

---

## 2. The 3-Tier Auth & Transport Security Contract

1. **Tier 1 — Pluggable `GlassReefAuthProvider` (Bring-Your-Own-Auth):**
   - Implement `GlassReefAuthProvider` (`resolveHeaders(serverId, context)` and optional `mintSocketTicket(...)`) from `@glassreef/core` and register via `registerCustomAuthProvider(provider)` when embedding GlassReef inside an external enterprise OIDC/JWT shell.
2. **Tier 2 — Headless Auth & mTLS Engine in `Core`:**
   - Compose custom sign-in flows over Layer-1 primitives: anonymous Phase-1 `fetchStatusAnonymously`, Browser OIDC PKCE SSO (Keycloak 26, Entra ID, Okta, Auth0), password/cookie relay vault, encrypted bearer/session token vault (`WebCredentialVault`), per-server **mTLS** (`.p12`/PEM), **Custom Root CA**, **Custom Proxy Headers**, `SameOriginRedirectGuard`, and Phase-2 **TOFU `install_id` pinning**.
3. **Tier 3 — Drop-In `<OnboardingScreen />` + `<ServerSecurityModal />`:**
   - Render `<OnboardingScreen appTitle="GlassReef" allowedModes={['sso', 'token', 'password', 'none']} />` with integrated mTLS, Custom Root CA, and proxy header configuration.

---

## 3. Non-Negotiable Platform Invariants

1. **Strict TypeScript:** `strict: true`, `noUncheckedIndexedAccess: true`, zero explicit `any`.
2. **Local Random Server IDs:** `SavedServer.id` is always a local UUID (or `demo-*` preset ID), never derived from server `install_id`.
3. **Tenant Isolation (`TenantGuard` RLS):** Every persistence read/write passes through `TenantGuard` (`serverId` + `generation`), and root workspace shells key on `${activeServer.id}:${workspaceGeneration}`.
4. **Identify Before Authenticating:** Initial `/api/status` probes use `fetchStatusAnonymously` (`credentials: 'omit'`, zero auth headers, no 401 retry).
5. **Untrusted Content Policy:** Render all Markdown through `EditorialMarkdown` (`DOMPurify` + `RemoteContentPolicy`); external images require tap-to-load with `no-referrer` and a 25 MiB cap.
6. **Per-Server Media Caching:** Cache remote media exclusively in `@glassreef/core/lib/security/media-cache` (`serverId`-scoped LRU IndexedDB blob store).
7. **Relay Hardening:** Preserve `@glassreef/relay` header stripping (`Origin`, `Referer`, `Cookie`, hop-by-hop headers), metadata SSRF blocking (`169.254.169.254`), `Content-Security-Policy: sandbox`, and TLS secret redaction (`hasClientCert` / `hasCustomCa` booleans only).
8. **Accessibility & Zero Committed Secrets:** Maintain `>= 44px` touch targets, WCAG AA contrast, and never commit `.env*`, tokens, private keys, or personal URLs.
