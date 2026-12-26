# GlassReef Builder Kit — Agentic Architect Guide (`AGENTS.md`)

> **CAD for Agentic Systems:** GlassReef empowers Systems Engineers, Product Designers, Agentic Architects, and Downstream App Teams to design, compose, and supervise autonomous multi-agent systems (such as **GlassReef** supervised by **GlassReef Foreman / Supervisor**, or custom AI companion verticals) without rebuilding transport, security, or UI infrastructure from scratch.

This guide governs AI builder agents, designers, and engineers composing vertical agentic applications across **Web (`@glassreef/*`)**, **iOS (`GlassReefKit`)**, and **Android (`:glassreef-*`)** backed by self-hosted **Hermes Agent** servers.

---

## 1. The 3-Layer Modular Architecture

Every GlassReef platform enforces a strict **3-Layer Modular Architecture** so teams evolve protocol plumbing, UX design systems, and vertical products independently with maximum reuse:

| Layer | Web (`glassreef-platform`) | iOS (`GlassReefKit`) | Android (`glassreef-android`) | Responsibility & Rules |
| --- | --- | --- | --- | --- |
| **Layer 1 — Headless Core Plumbing** | `@glassreef/core` + `@glassreef/relay` | `GlassReefCore` | `:glassreef-core` | **Systems Engineers.** Zero UI/view imports. Owns wire DTOs (`hermes-agent` `v1.0.7`), `HermesRestClient`, `GatewaySocketPool` (`hermes-gateway-v1`), 3-Tier Auth & mTLS/Root CA transport, `TenantGuard` / SQLite RLS + generation fencing, per-`serverId` LRU media cache, `RemoteContentPolicy`, executable `GlassReefBlueprint` resolvers, offline demo worlds, and reactive stores. |
| **Layer 2 — Composable UI/UX Kit** | `@glassreef/ui` | `GlassReefUI` | `:glassreef-ui` | **Product Designers & UI Engineers.** Swappable Theme Packs (`glassreef-industrial`, `muse-warm`), accessible `>= 44px` primitives, and 18 composable domain widgets (`KanbanBoardView`, `DirectChatView`, `RoomConversationView`, `OnboardingScreen`, `ServerSecurityModal`, etc.). Zero app-specific routing or hardcoded brand lock-in. |
| **Layer 3 — Thin Vertical App Shells** | `apps/glassreef-web`, `apps/companion`, `apps/<slug>` | `Apps/GlassReefFactory` / `Apps/<Slug>` | `:app-glassreef-web` / `:app-<slug>` | **Downstream App Teams & Architects.** Thin persona shell (`main.tsx`, `App.tsx`, layout shell, `GlassReefBlueprint`, theme/brand config, optional `GlassReefAuthProvider`). Never write raw `fetch()`, raw `WebSocket`, duplicated stores/widgets, or direct DB queries in Layer 3. |

### Web Shell Wiring Checklist
- **Transport, Auth, Caching, State:** Import exclusively from `@glassreef/core` (anchored to `builder-kit/HERMES_WIRE_CONTRACTS.md` & `builder-kit/hermes-contract-lock.json`).
- **UI Primitives & Domain Widgets:** Import from `@glassreef/ui` and include `@import "@glassreef/ui/theme/index.css";` + `@source "../../node_modules/@glassreef/ui/src";` in standalone apps' `src/styles/index.css` so Tailwind v4 scans all `@glassreef/ui` widget classes.
- **Theme Pack:** Call `applyThemePack('glassreef-industrial' | 'muse-warm')` in `src/main.tsx`.
- **Local / Docker Relay:** Wire Vite via `glassreefRelayVitePlugin()` from `@glassreef/relay/vite-plugin` (or `createGlassReefAppViteConfig(...)` inside the monorepo) and serve production static + relay traffic via `createRelayServer` / `attachRelayToServer` from `@glassreef/relay`.

---

## 2. The 3-Tier Auth & Transport Security Contract

Choose the highest tier that matches your vertical app's identity model — never fork transport code to customize authentication or branding:

1. **Tier 1 — Pluggable `GlassReefAuthProvider` (Bring-Your-Own-Auth):**
   - Implement `GlassReefAuthProvider` (`resolveHeaders(serverId, context)` and optional `mintSocketTicket(serverId, 'gateway', profile)`) from `@glassreef/core` (`GlassReefAuthProviding` on iOS, `GlassReefAuthProvider` on Android) and register it via `registerCustomAuthProvider(provider)`.
   - Use Tier 1 when embedding GlassReef inside an enterprise shell authenticated by **Clerk, Okta, Auth0, MDM device certificates, or a custom JWT broker** to bypass built-in login UI completely.
2. **Tier 2 — Headless Auth & mTLS Engine in `Core`:**
   - Build a completely custom login flow on top of Layer-1 headless functions: Phase-1 anonymous `fetchStatusAnonymously` (`probeServerStatus`), RFC 8252 `Browser SSO PKCE`, `passwordLogin` (per-server relay cookie vault), `Bearer` / `X-Hermes-Session-Token` `WebCredentialVault`, `No Auth`, per-server **mTLS** (`.p12`/`.pfx` + passphrase or PEM client cert/key), **Custom Root CA**, **Custom Proxy Headers**, `SameOriginRedirectGuard`, and Phase-2 **TOFU `install_id` pinning**.
3. **Tier 3 — Drop-In Themeable `<OnboardingScreen />` + `ServerSecurityModal`:**
   - Render `<OnboardingScreen />` (`GlassReefOnboardingView` / `GlassReefOnboardingScreen`) and customize branding in 1 line via props: `appTitle`, `appSubtitle`, `logoUrl`, `allowedModes` (`'sso' | 'password' | 'token' | 'none'`), and `showDemoButton`.
   - Includes the integrated `ServerSecurityModal` supporting Custom Proxy Headers plus local-relay `.p12`/PEM mTLS client certificates and Custom Root CA `.pem`/`.crt` imports (with automatic OS-trust-store guidance when running in static cloud PWA mode).

---

## 3. Non-Negotiable Platform Invariants

1. **Strict TypeScript:** `strict: true`, `noUncheckedIndexedAccess: true`, and zero `any` (`typescript/no-explicit-any: "error"`).
2. **Server IDs Are Local:** `SavedServer.id` is always a local random UUID (or `demo-*` preset ID). Never derive a tenant key from `install_id` or server-supplied metadata.
3. **Tenant Isolation (`TenantGuard` RLS):** Every persistence read/write must pass through `TenantGuard` with a generation-fenced `ScopedTenantContext` (`serverId` + `generation`). Always key your root workspace shell on `${activeServer.id}:${workspaceGeneration}` so switching servers guarantees zero stale state.
4. **Identify Before Authenticating:** Initial `/api/status` probes must use `fetchStatusAnonymously` (`credentials: 'omit'`, zero auth headers even when a custom `GlassReefAuthProvider` is active, no 401 retry).
5. **Untrusted Content Policy:** Render all assistant/card/report Markdown through `EditorialMarkdown` (`DOMPurify` + `RemoteContentPolicy`). External links are restricted to `http:`, `https:`, `mailto:`; external images require tap-to-load with `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, and a 25 MiB cap.
6. **Per-Server Media Caching:** Never store remote gateway images or avatars in global caches. Use `@glassreef/core/lib/security/media-cache` (`serverId`-scoped LRU IndexedDB blob store).
7. **Relay & mTLS Security:** Never weaken `@glassreef/relay` sanitization (strips `Origin`, `Referer`, `Cookie`, hop-by-hop headers; blocks cloud metadata IP `169.254.169.254`; enforces `Content-Security-Policy: sandbox`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`). Per-target `tls` secrets (`pfxBase64`, `passphrase`, `certPem`, `keyPem`, `caPem`) must never be echoed in `GET`/`POST` responses (expose only `hasClientCert` and `hasCustomCa` booleans) and per-target `https.Agent` instances must be destroyed on target update or deletion.
8. **Accessibility & Touch Targets:** Interactive controls must maintain `>= 44px` touch targets on touch viewports (`min-h-11` / `min-w-11`), WCAG AA contrast in both dark and light modes, and semantic ARIA labels.
9. **No Committed Secrets:** Never commit `.env*`, `.firebaserc`, API tokens, `.p12`/`.pem` keys, personal Tailscale/server URLs, or signing keys.

---

## 4. Step-by-Step: Creating a New Layer-3 Vertical App

1. **Scaffold the Layer-3 Shell** (`apps/<slug>/` in-monorepo or a standalone repo depending on `@glassreef/core`, `@glassreef/ui`, `@glassreef/relay` `^0.2.0`) with `index.html`, `src/main.tsx`, `src/styles/index.css`, `src/app/App.tsx`, and your vertical layout shell.
2. **Select Theme & Auth Tier:** Call `applyThemePack('glassreef-industrial' | 'muse-warm')`, and either register a Tier-1 `GlassReefAuthProvider`, compose Tier-2 auth actions, or drop in Tier-3 `<OnboardingScreen appTitle="..." allowedModes={[...]} />`.
3. **Pair a Hermes Backend Blueprint:** Author an `GlassReefBlueprint` (see `builder-kit/BLUEPRINT_SPEC.md`) and optional offline demo preset so designers and reviewers can test in 1 click without a live server.
4. **Wire `@glassreef/relay`:** Add `glassreefRelayVitePlugin()` in `vite.config.ts` and `createRelayServer` in `server/index.ts`.
5. **Verify:** Run `typecheck`, `lint`, unit tests, production `build`, and desktop (`1440x900`) + mobile (`390x844`) E2E checks.
