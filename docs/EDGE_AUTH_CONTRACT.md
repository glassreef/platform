# GlassReef Platform — Edge Sign-In & Tenant Assertion Contract

> **Document Status:** Design contract (`RFC-003`). The edge in `@glassreef/relay` (§5) is implemented; see §9 for what is and is not built.
> **Date:** 2026-12-22
> **Scope:** Multi-user sign-in for GlassReef with one stack per workspace, built so a customer-hosted install can plug in its own OIDC provider.
> **Companion Specs:** [CONNECTOR_GATEWAY_ARCHITECTURE.md](./CONNECTOR_GATEWAY_ARCHITECTURE.md) · [DEPLOYMENT_ARCHITECTURE.md](./DEPLOYMENT_ARCHITECTURE.md) · [PRD.md](./PRD.md) §4.3

---

## 1. Decisions This Contract Assumes

| # | Decision | Choice |
| --- | --- | --- |
| 1 | First deployment target | GlassReef, one Hermes + `agentgateway` + `glassreef-connect` stack per workspace |
| 2 | Where sign-in is checked | An authenticating edge inside `@glassreef/relay` |
| 3 | Identity provider | Any standard OIDC issuer; a hosted provider for GlassReef |
| 4 | Role model | Workspaces with members and two roles: `owner`, `member` |
| 5 | Hardening in scope | Signed tenant assertions, live approval minting. Model-traffic caps follow. Multi-replica `glassreef-connect` is out of scope |
| 6 | Platform order | Web first, then iOS and Android |

## 2. Problem

Today nothing past the browser knows who the user is:

- Hermes dashboard auth is one operator per server.
- `@glassreef/relay` forwards `/api/connectors/*` with a single static `GLASSREEF_CONNECT_API_TOKEN`, and `glassreef-connect` (`resolvePublicTenant`) derives the tenant from that token. Anyone who can reach the relay acts as that tenant.
- Approval tokens carry an `approvedBy` claim, but the value is supplied by the caller and is not tied to a verified identity. The public mint route exists only in sandbox mode.

## 3. Components and Trust Boundaries

```mermaid
flowchart LR
    Client["Web / iOS / Android\n(GlassReefAuthProvider supplies ID token)"]
    IdP["OIDC provider"]
    Edge["Edge in @glassreef/relay\nverify token · resolve workspace + role\nenforce route roles"]
    Dir[("Directory\nusers · workspaces · memberships")]
    Hermes["hermes-gateway\n(workspace service token)"]
    Connect["glassreef-connect\n(verifies Edge Assertion)"]

    Client -.->|"sign in (PKCE)"| IdP
    Client -->|"Authorization: Bearer <id token>"| Edge
    Edge --> Dir
    Edge -->|"X-Hermes-Session-Token"| Hermes
    Edge -->|"Authorization: Bearer <edge assertion>"| Connect
```

Invariants:

1. The client never holds a Hermes credential or an `glassreef-connect` credential in cloud mode.
2. Membership and role are resolved by the edge from the directory, never from a token claim or header. A client may name which of its workspaces it is acting in (the `/api/relay/<workspaceId>/` path segment, or the `X-GlassReef-Workspace` header for connector routes); the edge then checks the directory and answers `404 workspace_not_found` if the caller is not a member.
3. `glassreef-connect` and Hermes are not reachable from the public network. Only the edge is.
4. Identify Before Authenticating is served by the edge itself: `GET /edge/v1/status` is anonymous and returns the issuer and audience. A workspace's Hermes `/api/status` is not reachable without sign-in, so an outsider cannot probe which workspaces exist.

## 4. Client Contract (`GlassReefAuthProvider`)

The interface gains three optional, additive members; existing providers keep working unchanged. The reference provider is `EdgeGlassReefAuthProvider` (`@glassreef/core`, `lib/network/edge-session.ts`); `GlassReefCore` and `:glassreef-core` follow the same shape.

- `GlassReefAuthContext` carries `authType` and `edgeWorkspaceId`. The edge provider answers only when `authType` is `'cloud'`, so an ID token is never sent to a server the user added by URL. For cloud servers the client always uses the edge provider, whatever custom provider is registered.
- `resolveHeaders(serverId, context)` returns `{ Authorization: "Bearer <id_token>" }`, refreshing silently when the token has under 60 seconds left.
- `renewCredentials(serverId, context)` (new, optional) is called once when the edge answers 401; the request is retried once. If renewal fails the server goes to `session_expired`.
- `resolveSocketProtocols(serverId, context)` (new, optional) calls `POST /edge/v1/socket-ticket` and returns its `protocol` value, `glassreef-edge-ticket.<ticket>`. The client offers it as an extra `Sec-WebSocket-Protocol` entry next to `hermes-gateway-v1` and `hermes-gateway-ticket.<t>`. The edge consumes it and does not forward it. The ticket is not put in the URL, so it stays out of access logs. `mintSocketTicket` is untouched: the Hermes ticket is still fetched from Hermes, through the edge.
- Sign-in uses Authorization Code + PKCE with `state` and `nonce`: a full-page redirect on web, `ASWebAuthenticationSession` on iOS, Custom Tabs on Android. The web client is a public client (no secret). It reads the issuer and client id from `GET /edge/v1/status`, so the app build carries no identity-provider settings.
- The browser keeps the ID token and refresh token in the encrypted credential vault under a reserved slot. It checks `iss`, `aud`, `nonce` and `exp` but not the signature; the edge verifies signatures on every request.
- A cloud server is a `SavedServer` with `authType: 'cloud'`, `useRelay: true` and `edgeWorkspaceId`. Its `id` stays a random local UUID; the workspace id is only the relay path segment (`/api/relay/<workspaceId>/...`). The client never registers or unregisters relay targets for it. Workspaces are mirrored from `GET /edge/v1/me` after sign-in; a workspace the user has left is removed with its local data.
- `<OnboardingScreen allowedModes>` gains `'cloud'` (on by default). It adds one "Sign in" card, shown only when `/edge/v1/status` reports the edge is on. The other modes stay available for shells that want them; an edge-enabled relay refuses their relay-target calls.
- An invitation link is the app URL with `?invite=<token>`. The token waits in session storage during the redirect, is accepted right after sign-in, and is removed from the address bar.
- Connector calls carry `Authorization` and `X-GlassReef-Workspace` for the active cloud server.

**Identity provider setup (web):** register the app origin (with trailing `/`) as a redirect URI for a public client with PKCE, and allow CORS from the app origin on the discovery and token endpoints. `offline_access` is not requested by default; set `GLASSREEF_EDGE_OIDC_SCOPES` for a provider that only issues refresh tokens with it.

**Keycloak** is the reference provider. `deploy/keycloak/glassreef-realm.json` defines realm `glassreef` with the public client `glassreef-web` (PKCE `S256`, web origins `+`), and `deploy/docker-compose.signin.yml` runs Keycloak with both web apps and the edge switched on. Keycloak issues a refresh token without `offline_access`, and refuses the whole sign-in if `offline_access` is requested for a user who lacks that role, which is why it is not a default scope.

- Members screen: `<WorkspaceMembersModal />` (`@glassreef/ui/features/settings`), opened from the server list in `<SettingsModal />`. Owners invite (the invitation link is shown once to copy; the edge sends no email), change roles and remove members; members see the list and can leave. Sign-out is in the same server list and removes the session and every cloud workspace's local data from the browser.

## 5. Edge Contract (`@glassreef/relay`)

### 5.1 Configuration

| Variable | Meaning |
| --- | --- |
| `GLASSREEF_EDGE_OIDC_ISSUER` | Issuer URL. Discovery via `/.well-known/openid-configuration` |
| `GLASSREEF_EDGE_OIDC_AUDIENCE` | Required `aud` value |
| `GLASSREEF_EDGE_SIGNING_KEY_DIR` | Directory holding the edge's RS256 key for assertions |
| `GLASSREEF_EDGE_DIRECTORY_URL` | Directory database. A SQLite file path today; a Postgres URL is refused at startup until it is supported |
| `GLASSREEF_EDGE_OIDC_JWKS_URL` | Optional. Where the edge fetches the issuer's keys, skipping discovery. For stacks where the edge reaches the provider on a private address (`http://keycloak:8080/realms/glassreef/protocol/openid-connect/certs` in Docker Compose) while browsers use the public issuer. Plain HTTP is accepted here because the operator names the address; tokens must still carry `GLASSREEF_EDGE_OIDC_ISSUER` |
| `GLASSREEF_EDGE_OIDC_SCOPES` | Optional. Scopes the web client requests, space-separated, must include `openid`. Default `openid email profile`. Published in `GET /edge/v1/status` as `scopes` |

With `GLASSREEF_EDGE_OIDC_ISSUER` unset the edge is off and the relay behaves exactly as it does today. Setting it without the other three is a startup error.

### 5.2 Token verification

Accept only RS256 or ES256 ID tokens. Check signature against cached JWKS (refetch once on unknown `kid`), `iss`, `aud`, `exp`, `nbf`, and require `email_verified: true` when an `email` claim is used for invitation matching. The stable user key is `(iss, sub)`.

### 5.3 Directory

| Table | Columns |
| --- | --- |
| `users` | `id`, `issuer`, `subject`, `email`, `created_at` — unique on `(issuer, subject)` |
| `workspaces` | `id` (the `tenant_id`), `name`, `hermes_base_url`, `hermes_service_token_ref`, `connect_base_url`, `created_at` |
| `memberships` | `user_id`, `workspace_id`, `role` (`owner` \| `member`), `created_at` — unique on `(user_id, workspace_id)` |
| `invitations` | `id`, `workspace_id`, `email`, `role`, `token_hash`, `expires_at`, `accepted_at` |

A workspace always has at least one owner. The last owner cannot be removed or demoted.

### 5.4 Routes the edge adds

| Route | Method | Role | Purpose |
| --- | --- | --- | --- |
| `/edge/v1/status` | `GET` | anonymous | Identifies the edge: issuer and audience |
| `/edge/v1/jwks.json` | `GET` | anonymous | Public key for Edge Assertions |
| `/edge/v1/me` | `GET` | signed in | User and their workspaces with roles |
| `/edge/v1/workspaces/{id}/members` | `GET` | member | List members |
| `/edge/v1/workspaces/{id}/invitations` | `POST` | owner | Invite by email with a role. Returns the invitation token once; sending the email is the caller's job |
| `/edge/v1/invitations/accept` | `POST` | signed in | Accepts an invitation. The caller's verified email must match the invited address |
| `/edge/v1/workspaces/{id}/members/{userId}` | `PATCH` | owner | Change role |
| `/edge/v1/workspaces/{id}/members/{userId}` | `DELETE` | owner, or the member themself | Remove a member, or leave |
| `/edge/v1/socket-ticket` | `POST` | member | Single-use, 30 second ticket bound to user and workspace |
| `/api/connectors/approvals/mint` | `POST` | member | Mints a Human-Approval Token through `glassreef-connect` (§6.3). Forwarded only when the edge is on. This is the path `ConnectorClient.mintApprovalToken` already uses by default |

With the edge on, every other `/api/*` and `/edge/*` request needs a valid ID token. The only anonymous exceptions are the two routes above, `GET /api/relay-capabilities`, and the OAuth provider callback (`GET /oauth/callback/{provider}`, `GET /sandbox/authorize`). Client-driven target registration (`/api/relay/targets`) answers `403 glassreef_edge_managed_targets`: a workspace's upstream comes only from the directory.

Workspaces are created on the host with the operator CLI (`node dist-server/edge/cli.js create-workspace ...`), which also prints the first owner invitation.

### 5.5 Role enforcement on existing routes

| Surface | `member` | `owner` |
| --- | --- | --- |
| Chat, sessions, Kanban, rooms, routine inbox | yes | yes |
| `GET /api/connectors`, `GET /api/connectors/usage` | yes | yes |
| Connector connect, credentials, test, disconnect | no | yes |
| Model key and budget changes, Go Live wizard writes | no | yes |
| Approve a `write` tool call | yes | yes |
| Approve a `destructive` tool call | no | yes |

A denied call returns `403 { "error": "glassreef_role_required", "role": "owner" }`.

### 5.6 Upstream calls

- **Hermes:** the edge strips the client `Authorization` header and sends the workspace's `X-Hermes-Session-Token`, read from the secret named by `hermes_service_token_ref`.
- **`glassreef-connect`:** the edge sends an Edge Assertion (§6.1) in `Authorization`. The static `GLASSREEF_CONNECT_API_TOKEN` is not used when the edge is on.

## 6. `glassreef-connect` Contract Changes

### 6.1 Edge Assertion

A JWT signed by the edge, lifetime 60 seconds, one per upstream request. `glassreef-connect` accepts each assertion once (it remembers the `jti` until expiry) and rejects any whose lifetime exceeds 120 seconds:

```json
{
  "iss": "glassreef-edge",
  "aud": "glassreef-connect",
  "tid": "ws_01J...",
  "sub": "user_01J...",
  "role": "owner",
  "jti": "…",
  "iat": 1766100000,
  "exp": 1766100060
}
```

### 6.2 Tenant resolution

Public tenant resolution gains a third mode, selected by `GLASSREEF_CONNECT_EDGE_JWKS_URL` (the edge's `/edge/v1/jwks.json`):

1. Verify the assertion: RS256 only, signature against the edge JWKS, `iss`, `aud`, lifetime, single use.
2. Take the tenant from `tid`. Reject a conflicting `x-glassreef-tenant-id` header with `403 tenant_mismatch`, as today.
3. When `GLASSREEF_CONNECT_GATEWAY_TENANT` is set (one stack per workspace), also require `tid` to equal it.
4. Enforce the role again from the signed claim: a `member` may call `GET` routes and approval minting; everything else returns `403 glassreef_role_required`.

Setting `GLASSREEF_CONNECT_EDGE_JWKS_URL` together with `GLASSREEF_CONNECT_API_TOKENS` is a startup error, so a leftover static token cannot bypass sign-in. In live mode one of the two is required. Sandbox mode and the static-token mode are unchanged when the edge URL is unset. `/internal/*` routes still require the internal secret and never accept an assertion.

### 6.3 Live approval minting

`POST /api/connectors/approvals/mint` is available outside sandbox mode only when the request carries a valid Edge Assertion. The tenant and `approvedBy` come from the assertion (`tid`, `sub`); `approvedBy` and `tenantId` in the request body are ignored. `argsHash` (SHA-256 hex of the canonical tool arguments) is required on this route.

## 7. Rollout and Compatibility

- Every change is off by default. Local dev, sandbox mode and existing self-hosted installs keep working with no new configuration.
- Mobile apps keep the direct Hermes connection for self-hosted and local servers. They use the edge only for servers added through cloud sign-in.
- Order: edge verification and directory → `glassreef-connect` assertion mode and approval route → web sign-in → native sign-in → model-traffic spend caps.

## 8. Open Points

- OAuth provider callbacks reach the edge with no sign-in and no workspace, so they are forwarded to the single `GLASSREEF_CONNECT_URL`. A per-workspace `glassreef-connect` therefore needs its own public callback origin (`GLASSREEF_CONNECT_PUBLIC_URL`), or the callback must carry the workspace.
- Every member reaches Hermes as the workspace's single operator. Owner-only limits on Hermes itself (model keys, budgets, wizard writes sent over the gateway socket) need per-method filtering that the edge does not do yet.
- An open WebSocket stays open after its user is removed from the workspace; removal takes effect on the next handshake.

- Which hosted OIDC provider GlassReef uses. The contract does not depend on the answer.
- Whether early GlassReef workspaces bring their own model keys. If GlassReef supplies pooled keys, model-traffic spend caps move ahead of launch.
- Workspace provisioning (creating the per-workspace stack on sign-up) is outside this contract.

## 9. Implementation Status (2026-12-23)

| Part | State |
| --- | --- |
| §5.1 configuration, fail-closed startup | Built (`packages/glassreef-relay/src/edge/runtime.ts`) |
| §5.2 token verification (RS256, ES256, discovery, JWKS cache) | Built (`edge/oidc.ts`, `edge/jwt.ts`) |
| §5.3 directory on SQLite, last-owner rule, invitations | Built (`edge/directory.ts`, `edge/cli.ts`) |
| §5.4 routes, including approval minting | Built (`edge/middleware.ts`, `connect-proxy.ts`) |
| §5.5 connector role checks | Built. Hermes-side owner limits and `destructive` approvals are not |
| §5.6 Hermes service token swap, HTTP and WebSocket | Built |
| §6.1 Edge Assertion minting and JWKS | Built (`edge/assertion.ts`) |
| §6.2 assertion verification, tenant pinning, role re-check in `glassreef-connect` | Built (`packages/glassreef-connect/src/edge-assertions.ts`, `server.ts`) |
| §6.3 live approval minting with a verified approver | Built. Owner-only approval of `destructive` tools is not: `glassreef-connect` does not know a tool's risk tier |
| Deployment wiring for the governed stack (`docker-compose.governed.yml`, Helm values for `GLASSREEF_EDGE_*` and `GLASSREEF_CONNECT_EDGE_JWKS_URL`) | Not built |
| §4 web client: sign-in, session refresh, workspace sync, `'cloud'` onboarding card, socket ticket as a subprotocol | Built (`packages/glassreef-core/src/lib/network/edge-session.ts`, `store/servers-store.ts`, `OnboardingScreen.tsx`) |
| §4 iOS and Android clients | Not built |
| Member management screen (invite, change role, remove, leave) and sign-out in settings | Built (`packages/glassreef-ui/src/features/settings/WorkspaceMembersModal.tsx`, `SettingsModal.tsx`) |
| Keycloak realm and Compose stack with sign-in (`deploy/keycloak/glassreef-realm.json`, `deploy/docker-compose.signin.yml`) | Built. Run on macOS with OrbStack on 2026-12-23: all three containers start, both apps report the edge, and browser sign-in through Keycloak reaches the workspace, Members and Sign out. That run found two faults, both fixed and confirmed by a second run at `add74a8` (Keycloak starts cleanly; `GET /api/relay/<workspace>/api/status` returns Hermes's 200): the Keycloak volume was mounted at `data/h2` (root-owned, Keycloak could not write), and a Hermes bound to `127.0.0.1` refused `Host: host.docker.internal` |
| Per-workspace Hermes `Host` override (`create-workspace --hermes-host`, `update-workspace`) for a Hermes that checks `Host` against its bound hostname | Built (`edge/directory.ts`, `relay.ts`). Confirmed against Hermes 1.0.8 for the unauthenticated status call. Authenticated calls have not succeeded yet: no Hermes service token was available on the test machine |
| Invitation email delivery; Keycloak single logout on sign-out | Not built |

Tests: `tests/edge-auth.test.ts` (34 cases), `tests/edge-connect.test.ts` (13 cases, an edge-enabled relay in front of a live-mode `glassreef-connect`), `tests/edge-web-signin.test.ts` (22 cases, the web client against a real edge-enabled relay with a mock identity provider and mock Hermes) and `tests/edge-onboarding.test.tsx` (13 cases). The web flow was also driven once in headless Chromium against the built `apps/glassreef-web`, a mock identity provider and a mock Hermes: redirect out and back, workspace saved, REST and WebSocket reaching Hermes with the service token. On 2026-12-23 the built `apps/glassreef-web` and relay were run against a real Keycloak 26.8.4 (official distribution, dev mode, the committed realm file, fixed public hostname with keys fetched from a second address): two users signed in through the Keycloak login page with invitation links, the member was refused owner actions, and a refresh grant without `offline_access` returned a new ID token the edge accepted. Nothing here has run against a real Hermes yet, and the Compose file has not been run.
