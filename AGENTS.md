# GlassReef Platform (`glassreef/platform`) — Agent Guide

Monorepo workspace for the **GlassReef** Web PWA, modular TypeScript SDK, and authenticating reverse proxy relay:
- **`packages/glassreef-core` (`@glassreef/core`):** Headless TypeScript SDK (protocol DTOs, REST/PKCE/WebSocket pool, Dexie IndexedDB + `TenantGuard` RLS + generation fencing, `cloudStudioClient`, Nanostores).
- **`packages/glassreef-ui` (`@glassreef/ui`):** Themeable React 19 primitives, composable Kanban / War Room / Governance / Blueprint / Connectors widgets, and Theme Packs.
- **`packages/glassreef-relay` (`@glassreef/relay`):** SSRF-hardened single-process Node HTTP/WS relay + RFC 8252 PKCE loopback broker.
- **`apps/glassreef-web`:** Thin board-first Command Center shell (`dist-glassreef/`).

---

## Build, Lint & Test Commands
```bash
npm ci
npm run dev:glassreef     # Vite dev server for apps/glassreef-web + @glassreef/relay
npm run typecheck         # Strict client + server TypeScript check
npm run lint              # Oxlint static analysis
npm run test              # Vitest unit & security suite
npm run build             # Typecheck + build Web PWA (dist-glassreef/) + build relay (dist-server/)
npx playwright test       # E2E smoke tests
```

---

## Non-Negotiable Invariants
- **Strict 3-Layer Modular Boundary:** `apps/glassreef-web` must never call raw `fetch()`, raw `WebSocket`, or direct IndexedDB queries — route all transport and state through `@glassreef/core` and `@glassreef/ui`.
- **Strict TypeScript:** `strict: true`, `noUncheckedIndexedAccess: true`, zero explicit `any`.
- **Tenant & Server Isolation:** `SavedServer.id` is always a local random UUID (never `install_id`). Key root workspace shells on `${activeServer.id}:${workspaceGeneration}` and gate all synthetic demo data strictly behind `server.isDemo === true`.
- **Identify Before Authenticating:** Initial `/api/status` probes must be anonymous (`credentials: 'omit'`, zero auth headers).
- **Two-Tier Collaboration UI:** Keep **Reef Commons (Tier-1 DMZ — Default)** and **Direct Fleet Peering (Tier-2 Advanced)** clearly separated in `GovernanceCenterView.tsx`. All Reef Commons replies require explicit human review (`Approve & Post` / `Reject`).
- **Relay Security:** Strip `Origin`, `Referer`, `Cookie`, and hop-by-hop headers; block link-local/metadata IPs (`169.254.169.254`); enforce sandbox CSP and `nosniff`.
- **Zero Secrets:** Never commit `.env*`, API keys, tokens, or personal hostnames.
- **CI Hygiene:** Pin GitHub Actions to full 40-char commit SHAs with least-privilege `permissions`.
