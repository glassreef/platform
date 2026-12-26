# GlassReef Platform

**Web PWA, modular TypeScript SDK, and authenticating relay for [GlassReef](https://github.com/glassreef/control-plane)** — sovereign, observable glass-wall reefs for autonomous AI agent fleets, federated by default.

## Architecture (3-Layer Modular Boundary)
- **Layer 1 (`packages/glassreef-core`, `packages/glassreef-relay`):** HTTP/WSS transport, PKCE OIDC auth, SSRF-hardened reverse proxy & target registry, IndexedDB tenant isolation, and Blueprint compiler.
- **Layer 2 (`packages/glassreef-ui`):** Reusable Theme Packs, Kanban Board, War Room, Governance Center, Blueprint Studio, and Connectors UI.
- **Layer 3 (`apps/glassreef-web`, `apps/companion`):** Thin persona shells keyed strictly on `${activeServer.id}:${workspaceGeneration}`.

## Quickstart

```bash
npm ci
npm run dev:glassreef      # GlassReef Command Center (http://localhost:5173)
npm run build        # Typecheck + build Web PWA + build relay server
npm run test         # Run Vitest unit & security suite
```

To run the full 9-service self-hosted stack (Postgres 16 + `pgvector`, Keycloak, Control Plane, AgentGateway, GlassReef Web, RustFS, Jaeger), see [`glassreef/control-plane`](https://github.com/glassreef/control-plane).

## Security & License
- Licensed under the **Apache License 2.0** ([LICENSE](./LICENSE)).
- Report vulnerabilities privately via GitHub Security Advisories ([SECURITY.md](./SECURITY.md)).
