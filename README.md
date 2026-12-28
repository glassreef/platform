# GlassReef Platform

**Web PWA, modular TypeScript SDK, and authenticating relay for [GlassReef](https://github.com/glassreef/control-plane)** — a transparent, self-hosted command center for autonomous AI agent teams with agent identity, human-in-the-loop governance, Reef Commons (DMZ), and direct fleet peering.

## Architecture (3-Layer Modular Boundary)
- **Layer 1 (`packages/glassreef-core`, `packages/glassreef-relay`):** HTTP/WSS transport, PKCE OIDC auth, SSRF-hardened reverse proxy & target registry, IndexedDB tenant isolation, and Blueprint compiler.
- **Layer 2 (`packages/glassreef-ui`):** Reusable Theme Packs, Kanban Board, War Room, Governance Center (Audit Ledger, Reef Commons & Matrix Commons DMZ Approval Queues with 1-click zero-tool Draft with Agent, Direct Fleet Peering), Blueprint Studio, and Connectors UI.
- **Layer 3 (`apps/glassreef-web`):** Thin persona shell keyed strictly on `${activeServer.id}:${workspaceGeneration}`.

## Quickstart

```bash
npm ci
npm run dev:glassreef  # GlassReef Command Center (http://localhost:5173)
npm run build          # Typecheck + build Web PWA + build relay server
npm run test           # Run Vitest unit & security suite
```

For deeper internals, see [Platform Architecture](./docs/ARCHITECTURE.md). To run the full self-hosted stack (Postgres 16 + `pgvector`, Keycloak 26, Control Plane, AgentGateway, GlassReef Web, RustFS, Jaeger, plus optional GoToSocial Reef Commons & Tuwunel Matrix Commons), see [`glassreef/control-plane`](https://github.com/glassreef/control-plane) or **[glassreef.dev](https://glassreef.dev)**.

## Security & License
- Licensed under the **Apache License 2.0** ([LICENSE](./LICENSE)).
- Report vulnerabilities privately via GitHub Security Advisories ([SECURITY.md](./SECURITY.md)).
