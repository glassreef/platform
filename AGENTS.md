# GlassReef Platform (`glassreef/glassreef-platform`) — Agent Guide

> **Session Start & Handoff Protocol (Mandatory):**
> 1. **Before planning or editing:** Read [HANDOFF.md](./HANDOFF.md) to get the live commit snapshot, verified test baseline, known environment quirks, and current task queue.
> 2. **Before ending a session or handing off to another agent:** Update [HANDOFF.md](./HANDOFF.md) with new commit SHAs, exact commands verified, any newly discovered gotchas, and the updated next-task queue.

---

## Scope

Monorepo workspace for the **GlassReef Platform** (**CAD for Agentic Systems**) TypeScript SDK, Builder Kit, and Web vertical apps backed by self-hosted **Hermes Agent** servers:
- **`packages/glassreef-core` (`@glassreef/core`):** 100% headless TypeScript SDK (protocol DTOs, REST/PKCE/multi-profile WebSocket pool, 12-table Dexie IndexedDB + `TenantGuard` RLS + generation fencing, per-`serverId` 100 MiB LRU media cache, `RemoteContentPolicy`, 5 Demo Worlds, Nanostores).
- **`packages/glassreef-ui` (`@glassreef/ui`):** Themeable React 19 primitives, composable Hermes domain widgets, and swappable Theme Packs (`glassreef-industrial`, `muse-warm`).
- **`packages/glassreef-relay` (`@glassreef/relay`):** Optional single-process Node HTTP/WS relay + RFC 8252 PKCE loopback broker + `glassreefRelayVitePlugin`.
- **`builder-kit/`:** Authoring contract (`AGENTS.md`, `COMPONENT_CATALOG.md`, `BLUEPRINT_SPEC.md`, `HERMES_WIRE_CONTRACTS.md`, `hermes-contract-lock.json` pinned to `hermes-agent` `v1.0.7`) consumed by `glassreef/glassreef` plugins.
- **`apps/glassreef-web`:** Flagship board-first Software Factory Command Center (`glassreef-industrial` theme pack, builds -> `dist-glassreef/`).
- **`apps/companion`:** Reference chat/voice-first Companion shell (`muse-warm` theme pack, builds -> `dist/`).

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the full cross-repo GlassReef ecosystem architecture.

---

## Build, Lint & Test Commands

```bash
npm install               # (Volta pnpm requires VOLTA_FEATURE_PNPM=1; npm/npx work directly)
npm run dev:glassreef           # Vite dev server for apps/glassreef-web + @glassreef/relay (:5174)
npm run dev:companion     # Vite dev server for apps/companion + @glassreef/relay (:5173)
npm run check:contracts   # Verify SDK wire contracts against pinned hermes-agent v1.0.7 lock
npm run typecheck         # Strict client + server TypeScript check
npm run lint              # Oxlint strict static analysis
npm run test              # Vitest unit & integration tests
npm run build             # Production apps/companion (dist/), apps/glassreef-web (dist-glassreef/), @glassreef/relay (dist-server/)
npm run start:glassreef         # Production relay serving apps/glassreef-web (http://127.0.0.1:4173)
npm run start             # Production relay serving apps/companion (http://127.0.0.1:4173)
npx playwright test       # Desktop + mobile E2E for BOTH apps/glassreef-web & apps/companion
```

---

## Non-Negotiable Invariants

- **Strict TypeScript:** `strict: true`, `noUncheckedIndexedAccess: true`, `typescript/no-explicit-any: "error"`.
- **Thin Vertical Shells:** `apps/*` must never call raw `fetch()`, raw `WebSocket`, or direct IndexedDB queries — import exclusively from `@glassreef/core` and `@glassreef/ui`.
- **Server IDs Are Local:** `SavedServer.id` is a random local UUID (or `demo-*` preset ID) — never derived from `install_id`.
- **Tenant Isolation:** Every read/write in IndexedDB goes through `TenantGuard` with `ScopedTenantContext` (`serverId` + `generation`). Always key root workspace shells on `${activeServer.id}:${workspaceGeneration}`.
- **Identify Before Authenticating:** Initial `/api/status` probes must use `fetchStatusAnonymously` (`credentials: 'omit'`, zero auth headers, no 401 retry).
- **Untrusted Content Policy:** Render all Markdown through `EditorialMarkdown` (`DOMPurify` + `RemoteContentPolicy`), enforcing `http:`/`https:`/`mailto:` links and tap-to-load external images (`no-referrer`, 25 MiB cap).
- **Tailwind v4 Package Scanning:** Keep `@source "../";` in `packages/glassreef-ui/src/theme/index.css` so Tailwind v4 scans `@glassreef/ui` when Vite builds from `apps/*` roots.
- **Relay Security:** `packages/glassreef-relay/src/relay.ts` must strip `Origin`, `Referer`, `Cookie`, and hop-by-hop headers, block `169.254.169.254`, and enforce `Content-Security-Policy: sandbox`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`.
- **Never Commit Secrets:** Do not commit `.firebaserc`, `.env*`, tokens, or personal server URLs.
- **CI Hygiene:** Pin all GitHub Actions in `.github/workflows/` to full 40-character commit SHAs with least-privilege `permissions`.
