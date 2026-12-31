# GlassReef Platform — Relay OIDC Edge & Tenant Assertion Contract

> **Document Status:** Design & Implementation Reference for `@glassreef/relay` Edge Mode (`packages/glassreef-relay/src/edge/*`)  
> **Scope:** Optional multi-user OIDC authenticating edge inside `@glassreef/relay` for workspace directory routing, invite-based membership (`owner` / `member`), and signed RS256 Edge Assertions.  
> **Note on Standard Self-Hosted Deployments:** In the standard [`glassreef/control-plane`](https://github.com/glassreef/control-plane) Docker Compose and Kubernetes Helm stack (`glassreef-stack`), OIDC RS256 verification and PostgreSQL `NOBYPASSRLS` multi-tenant isolation are enforced directly by `control-plane` (`auth.py`) and `AgentGateway`. The `@glassreef/relay` authenticating edge documented below is an **optional** mode (off by default unless `GLASSREEF_EDGE_OIDC_ISSUER` is set) used when fronting isolated single-workspace upstream endpoints behind one multi-workspace web relay.

---

## 1. Architecture & Trust Boundaries

```mermaid
flowchart LR
    Client["Web / Mobile Client\n(EdgeGlassReefAuthProvider supplies OIDC ID token)"]
    IdP["OIDC Provider\n(Keycloak 26 · Entra ID · Okta)"]
    Edge["Authenticating Edge in @glassreef/relay\nVerifies RS256/ES256 JWT · Resolves workspace + role\nEnforces owner vs. member route permissions"]
    Dir[("Edge Workspace Directory\nusers · workspaces · memberships · invitations")]
    Upstream["Upstream Workspace Control Plane\n(Service token injected server-side)"]
    Connect["Connector / Approval Service\n(Verifies 60s single-use RS256 Edge Assertion)"]

    Client -.->|"1. Authorization Code + PKCE"| IdP
    Client -->|"2. Authorization: Bearer <id_token>"| Edge
    Edge --> Dir
    Edge -->|"3. Service session token"| Upstream
    Edge -->|"4. Authorization: Bearer <edge_assertion>"| Connect
```

### Core Invariants
1. **Zero Upstream Credentials in the Browser:** In edge mode (`authType: 'cloud'`), the browser holds only its OIDC ID/refresh token; upstream workspace service tokens and connector secrets stay strictly inside `@glassreef/relay`.
2. **Directory-Authoritative Membership:** Workspace access and role (`owner` | `member`) are resolved exclusively from the edge directory (`(iss, sub)` → `memberships`), never from client-supplied headers or unverified claims. Non-members receive `404 workspace_not_found`.
3. **Anonymous Edge Discovery:** `GET /edge/v1/status` and `GET /edge/v1/jwks.json` are anonymous so clients discover the OIDC `issuer`, `audience`, and `scopes` without baking IdP config into static frontend bundles, while individual workspaces cannot be enumerated without signing in.
4. **Subprotocol WebSocket Tickets:** `POST /edge/v1/socket-ticket` mints a single-use 30-second ticket passed via `Sec-WebSocket-Protocol` (`glassreef-edge-ticket.<ticket>`), consumed and stripped at the edge so credentials never appear in URL query strings or access logs.

---

## 2. Configuration (`@glassreef/relay`)

With `GLASSREEF_EDGE_OIDC_ISSUER` unset, edge mode is disabled and `@glassreef/relay` operates in standard passthrough relay mode. When enabled, startup fails closed unless the first four variables are set:

| Variable | Purpose |
| :--- | :--- |
| `GLASSREEF_EDGE_OIDC_ISSUER` | Public OIDC issuer URL (discovered via `/.well-known/openid-configuration`). |
| `GLASSREEF_EDGE_OIDC_AUDIENCE` | Required `aud` claim on incoming RS256/ES256 ID tokens (e.g., `glassreef-web`). |
| `GLASSREEF_EDGE_SIGNING_KEY_DIR` | Directory holding the edge's RS256 signing keypair for `/edge/v1/jwks.json` assertions. |
| `GLASSREEF_EDGE_DIRECTORY_URL` | Path to the SQLite workspace directory database. |
| `GLASSREEF_EDGE_OIDC_JWKS_URL` | Optional internal JWKS URL override (e.g., `http://keycloak:8080/realms/glassreef/protocol/openid-connect/certs` inside Docker/K8s while browsers use the public issuer). |
| `GLASSREEF_EDGE_OIDC_SCOPES` | Optional space-separated OIDC scopes (must include `openid`; defaults to `openid email profile`). |

---

## 3. Edge Routes & Role Matrix

### 3.1 Edge Directory & Session Endpoints

| Route | Method | Required Role | Purpose |
| :--- | :--- | :--- | :--- |
| `/edge/v1/status` | `GET` | Anonymous | Returns `{ enabled: true, issuer, audience, scopes }`. |
| `/edge/v1/jwks.json` | `GET` | Anonymous | Publishes the RS256 public key verifying Edge Assertions. |
| `/edge/v1/me` | `GET` | Signed in | Lists the caller identity and their workspaces + roles. |
| `/edge/v1/workspaces/{id}/members` | `GET` | `member` | Lists workspace members and roles. |
| `/edge/v1/workspaces/{id}/invitations` | `POST` | `owner` | Creates an email-bound invitation token (returned once). |
| `/edge/v1/invitations/accept` | `POST` | Signed in | Redeems an invitation (`email_verified: true` must match invited email). |
| `/edge/v1/workspaces/{id}/members/{userId}` | `PATCH` | `owner` | Updates member role (the last `owner` cannot be demoted or removed). |
| `/edge/v1/workspaces/{id}/members/{userId}` | `DELETE` | `owner` or self | Removes a member or leaves the workspace. |
| `/edge/v1/socket-ticket` | `POST` | `member` | Mints a 30s single-use WebSocket upgrade ticket bound to `(user, workspace)`. |
| `/api/connectors/approvals/mint` | `POST` | `member` | Mints an argument-hashed (`argsHash`) single-use Human Approval Token via signed Edge Assertion. |

### 3.2 Workspace Role Enforcement

| Surface | `member` | `owner` |
| :--- | :---: | :---: |
| Chat, sessions, Kanban boards, War Rooms, Routine Inbox | Yes | Yes |
| `GET /api/connectors`, `GET /api/connectors/usage` | Yes | Yes |
| Connector OAuth connect, credentials, test, disconnect | No (`403 glassreef_role_required`) | Yes |
| Approve `write`-tier connector action | Yes | Yes |

---

## 4. Signed Edge Assertion Format

For `/api/connectors/*` requests, the edge signs a single-use, 60-second RS256 JWT (`jti` tracked until expiry; lifetimes >120s rejected):

```json
{
  "iss": "glassreef-edge",
  "aud": "glassreef-connect",
  "tid": "ws_01J...",
  "sub": "user_01J...",
  "role": "owner",
  "jti": "9f8c...",
  "iat": 1766100000,
  "exp": 1766100060
}
```

Verified by `tests/edge-auth.test.ts`, `tests/edge-connect.test.ts`, `tests/edge-web-signin.test.ts`, and `tests/edge-onboarding.test.tsx`.
