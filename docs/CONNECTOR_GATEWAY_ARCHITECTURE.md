# GlassReef Platform — Unified Connector, OAuth & LLM/MCP Gateway Architecture

> **Document Status:** Architectural Design & Technical Specification (`RFC-001` · Target: `glassreef-platform` `v0.3+`)  
> **Date:** 2026-12-18  
> **Commercial Scope:** Closed-Source Commercial Platform using **one unified architecture** across **Local Dev**, **Commercial Self-Hosted (Customer VPC / On-Prem)**, and **GlassReef (Managed Hosting)** — eliminating separate dev-only Hermes config paths.  
> **Companion Specs:** [ARCHITECTURE.md](./ARCHITECTURE.md) · [DEPLOYMENT_ARCHITECTURE.md](./DEPLOYMENT_ARCHITECTURE.md) · [BLUEPRINT_SPEC.md](../builder-kit/BLUEPRINT_SPEC.md)

---

## 1. Executive Summary & Architectural Thesis

As GlassReef verticals move beyond internal software-factory workflows into customer-facing operations (e.g., an **Etsy + Gmail Shop Assistant**, a **Venture/CRM Ops Desk**, or **Eidolon Personal Companions**), two foundational infrastructure problems converge:

1. **External SaaS Connectors & 3-Legged User OAuth:** Non-technical end users cannot edit YAML files, paste rotating API keys, or run CLI OAuth scripts on a server. They need a 1-click **"Connect Etsy" / "Connect Gmail"** flow in the Web, iOS, and Android Go-Live Setup Wizard—backed by encrypted token vaulting and automatic refresh loops.
2. **Unified Agent Governance (LLM + Tool Access):** Running autonomous multi-agent fleets (4–10 Hermes profiles on 24/7 crons) inside a commercial customer VPC or GlassReef requires hard, out-of-band controls: per-agent model allowlists, hard USD spend caps, tool-level RBAC, PII/prompt guardrails, and immutable audit logs—enforced **outside** the agent runtime so prompt injection cannot bypass them.

### Core Decision: `agentgateway.dev` (Apache 2.0) + Proprietary `glassreef-connect`

Instead of building a custom MCP/LLM proxy from scratch—or scattering raw API keys and OAuth tokens inside Hermes containers—GlassReef adopts a **two-component Control Plane**:

1. **`agentgateway.dev` (Apache 2.0, Linux Foundation, Rust):** Serves as the **single data-plane gateway** for **both** outbound LLM traffic and outbound MCP tool calls. Every Hermes profile points at one LLM base URL and one federated MCP endpoint.
2. **`glassreef-connect` (Proprietary GlassReef Service):** A lean, closed-source **OAuth Broker & Envelope-Encrypted Token Vault** that handles 3-legged OAuth 2.0/2.1 user flows (Gmail, Etsy, Shopify, Slack, etc.), proactive token rotation, connection health, and short-lived token injection into MCP connector servers.

> [!IMPORTANT]
> **Why not an off-the-shelf OAuth broker (AGPL / ELv2)?**  
> Because GlassReef is a closed-source commercial product distributed for both customer VPC deployments and managed GlassReef hosting, `agentgateway.dev` (**Apache 2.0**) is license-safe to embed and ship commercially, whereas many third-party OAuth managers use AGPL or source-available (ELv2) licenses that restrict commercial bundling or hosted SaaS operation. Keeping `glassreef-connect` lean and proprietary (~1,500–2,500 LOC) eliminates licensing friction while letting `agentgateway` do all heavy networking, MCP federation, LLM routing, and policy enforcement.

---

## 2. System Architecture & Trust Boundaries

Across **all** environments (Local Dev, Commercial VPC, and GlassReef), `hermes-gateway` **never holds raw LLM provider keys or SaaS OAuth tokens**, and every Hermes profile uses a single static boilerplate config pointing at `http://glassreef-gateway:3000/v1` and `http://glassreef-gateway:3000/mcp`. In K8s deployments, `NetworkPolicy` further locks `hermes-gateway` egress exclusively to the active gateway.

```mermaid
flowchart LR
    subgraph Clients["GlassReef Client Surfaces (Web · iOS · Android)"]
        Wizard["Go-Live Setup Wizard\n(1-Click OAuth Connect &\nConnection Health)"]
        App["Command Center / Companion\n(Kanban · Chat · Approvals)"]
    end

    subgraph ControlPlane["GlassReef Commercial Control Plane (Customer VPC or GlassReef)"]
        Relay["glassreef-web / @glassreef/relay"]
        Hermes["hermes-gateway\n(Profiles · SOUL.md · Crons)\nZERO raw LLM/SaaS secrets"]

        subgraph Governance["Unified Governance & Connector Plane"]
            GW["agentgateway.dev (Rust · Apache 2.0)\nSingle LLM + Federated MCP Endpoint\nPer-Profile JWT · CEL RBAC · Budgets · Audit"]
            Connect["glassreef-connect (Proprietary)\nOAuth 2.0/2.1 Broker · Refresh Worker\nEnvelope-Encrypted Token Vault (KMS)"]
            MCPs["Curated Connector MCP Servers\n(mcp-gmail · mcp-etsy · OpenAPI Bridges)\nStateless · Risk-Tiered Tools"]
        end
    end

    subgraph External["External APIs"]
        LLMs["LLM Providers\n(Anthropic · Gemini · OpenAI\nBedrock · Vertex · Private vLLM)"]
        SaaS["External SaaS APIs\n(Gmail · Etsy · Shopify · Linear)"]
        AuditSink["Enterprise Audit / Billing Sink\n(OTLP · SIEM · Usage Meter)"]
    end

    App -->|"HTTPS/WSS"| Relay --> Hermes
    Wizard -->|"1. Start OAuth / Check Health"| Connect
    Wizard -.->|"2. OAuth Consent Redirect"| SaaS
    SaaS -.->|"3. Auth Code Callback"| Connect

    Hermes -->|"4. LLM + MCP Requests ONLY\n(Short-lived Profile JWT)"| GW
    GW -->|"5a. Metered LLM Traffic"| LLMs
    GW -->|"5b. Policy-Checked MCP Call"| MCPs
    MCPs <-->|"6. Resolve Fresh Access Token\n(mTLS Internal API)"| Connect
    MCPs -->|"7. Scoped SaaS API Call"| SaaS
    GW -.->|"8. Structured Audit & Metering"| AuditSink
```

### Hard Trust-Boundary Invariants

1. **Zero-Secret Agent Runtime:** `hermes-gateway` pods receive only a short-lived **Profile Identity JWT** (or per-profile internal gateway token). Even if an agent is compromised via prompt injection in an untrusted Etsy buyer message or Gmail email, reading `/proc/self/environ` or `/opt/data` yields **zero** OpenAI/Anthropic keys and **zero** Gmail/Etsy OAuth tokens.
2. **Strict Egress Locking (`NetworkPolicy`):** `hermes-gateway` outbound egress is locked to `agentgateway:3000` (and cluster DNS). It cannot reach `api.openai.com`, `gmail.googleapis.com`, `openapi.etsy.com`, or `glassreef-connect`'s internal token-resolution endpoint directly.
3. **Out-of-Band Policy Enforcement:** Tool allowlists, read-vs-write permissions, and USD spend caps are enforced by `agentgateway` CEL policies—never solely by `SOUL.md` system prompts.
4. **Tenant & Workspace Isolation:** Every token row in `glassreef-connect` and every policy evaluation in `agentgateway` is strictly keyed by `(tenant_id, connection_id)`. Cross-tenant token resolution is impossible by construction.

---

## 3. Commercial Deployment Modes

The exact same `glassreef-blueprint.yaml` and Web/iOS/Android vertical apps run across all three deployment modes with **zero frontend code changes**:

| Dimension | Mode 1: Local Dev (Docker Compose) | Mode 2: Commercial Self-Hosted (Customer VPC / On-Prem) | Mode 3: GlassReef (Managed Hosting) |
| :--- | :--- | :--- | :--- |
| **Target Persona** | GlassReef engineers & vertical builders iterating locally | Enterprise & mid-market teams running the whole platform in AWS/GCP/Azure/On-Prem | SMBs & consumers (Etsy sellers, Eidolon users) buying a turnkey hosted vertical |
| **`agentgateway` + `glassreef-connect`** | **Enabled by Default** (`agentgateway` ~40 MiB RSS + `glassreef-connect` on embedded SQLite; zero Postgres/Redis) | **Bundled (`governance.enabled: true`) OR Pluggable BYO Gateway** (split LLM / MCP bindings) | **Mandatory Core Infrastructure** (multi-tenant control plane on PostgreSQL + KMS) |
| **LLM Routing** | `agentgateway` -> dev API keys / local Ollama (hot-reloaded via Setup Wizard; zero Hermes `.env` editing) | Bundled `agentgateway` **or** customer BYO Gateway (LiteLLM, Kong, Envoy AI, Azure APIM, Apigee, Bedrock/Vertex proxy) | `agentgateway` -> GlassReef pooled provider keys with per-tenant token metering & billing |
| **OAuth App Ownership** | **Offline Mock/Sandbox OAuth** by default, or dev BYO OAuth App (+ optional HTTPS tunnel) | **BYO OAuth App** (customer supplies Client ID/Secret in KMS/Vault) or optional GlassReef OAuth Proxy | **GlassReef-Owned Verified OAuth Apps** (Google-verified Gmail app, approved Etsy app) for 1-click connect |
| **Spend & Abuse Controls** | Optional local dev budget cap (prevents runaway local crons) | Per-department / per-profile daily & monthly USD caps in `agentgateway` | Per-subscription-tier hard caps + runaway-cron circuit breakers |
| **Audit & Compliance** | Local structured JSONL logs | OTLP / JSONL export to customer SIEM (Datadog, Splunk, CloudWatch) | Multi-tenant audit log viewer + billing ledger |

> [!TIP]
> **Why Dev == Prod (No Separate Dev Wiring Path):**  
> Running `agentgateway` + `glassreef-connect` (SQLite) in local Docker Compose eliminates messy per-profile Hermes `.env` and `config.yaml` duplication. Every Hermes profile keeps a single static boilerplate config forever, while LLM keys, model routes, budgets, and OAuth connectors hot-reload through one identical API across Local Dev, Customer VPC, and GlassReef.

### Commercial License Compliance Matrix

| Component | Source / Owner | License | Commercial VPC & Cloud Status |
| :--- | :--- | :--- | :--- |
| **`agentgateway`** | Linux Foundation (`agentgateway.dev`) | **Apache 2.0** | Safe to bundle, modify, and operate commercially |
| **`glassreef-connect`** | GlassReef Platform (Proprietary) | Commercial | Owned 100% by GlassReef; zero third-party license risk |
| **Curated MCP Connectors** (`mcp-gmail`, `mcp-etsy`, etc.) | GlassReef Platform (Proprietary) | Commercial | Owned 100% by GlassReef; tailored to vertical UX |
| **`hermes-gateway`** | NousResearch (`hermes-agent`) | Upstream OSS | Executed as isolated container image per [DEPLOYMENT_ARCHITECTURE.md](./DEPLOYMENT_ARCHITECTURE.md) |

---

## 4. Core Component Specifications

### 4.1 Unified Data Plane (`agentgateway.dev`)

`agentgateway` runs as a stateless, horizontally scalable Rust Deployment (`replicas: 2+` in K8s, `~30–60 MiB` RSS per replica) exposing two internal listeners to `hermes-gateway`:
- **LLM Proxy Listener (`:3000/v1/*`):** OpenAI-compatible unified API routed to Anthropic, Gemini, OpenAI, Bedrock, Vertex, or private vLLM.
- **Federated MCP Listener (`:3000/mcp`):** Streamable HTTP MCP endpoint aggregating all enabled connector MCP servers and OpenAPI-to-MCP bridges for that tenant/blueprint.

#### Identity Propagation (Profile JWTs)
Each Hermes profile authenticates to `agentgateway` with a signed JWT carrying:
```json
{
  "iss": "glassreef-control-plane",
  "sub": "profile:shop-support",
  "tid": "tenant_01J...",
  "bp": "etsy-shop-assistant",
  "tier": "pro",
  "exp": 1766100000
}
```

#### Policy Capabilities Enforced by `agentgateway`
1. **LLM Governance:**
   - Per-profile model allowlists (e.g., `triage-scout` restricted to fast/cheap models; `orchestrator` allowed frontier models).
   - Hard token & USD budgets (per profile/hour and per tenant/month) returning HTTP `429` with a structured `glassreef_budget_exceeded` error surfaced in the GlassReef Command Center.
   - Automatic provider failover (e.g., primary Anthropic -> fallback Bedrock/Gemini on `5xx`/`429`).
2. **MCP Tool Governance (CEL / RBAC):**
   - **Tool Visibility Filtering (`tools/list`):** A profile only sees tools permitted by its blueprint policy—reducing prompt bloat and preventing unauthorized tool discovery.
   - **Call-Time Authorization (`tools/call`):** Enforces per-profile tool rules and risk tiers:
     - `read` & `draft` tools -> allowed automatically if profile has grant.
     - `write` & `destructive` tools (e.g., `etsy.issue_refund`, `gmail.send_message`) -> require either an explicit **Human Approval Token** minted when a user clicks **Approve** on an GlassReef Kanban/Approval card, or are hard-denied.
   - **OpenAPI-to-MCP Bridging:** For Mode 2 enterprise customers with internal REST APIs (ERP, inventory, internal ticketing), `agentgateway` bridges curated OpenAPI 3.1 specs directly into governed MCP tools without writing custom servers.
3. **Unified Telemetry & Metering:**
   - Emits OpenTelemetry spans + structured audit events for every LLM call and MCP tool invocation:
     `{ timestamp, tenantId, profile, sessionId, kind: "llm"|"mcp", target, tokensIn, tokensOut, estimatedUsd, decision: "allow"|"deny"|"approval_required", latencyMs }`.

---

### 4.2 Proprietary OAuth Broker & Token Vault (`glassreef-connect`)

`glassreef-connect` is a small, stateless TypeScript/Go/Rust HTTP service backed by PostgreSQL (Mode 3 Cloud / Enterprise K8s) or encrypted SQLite (Single-VM Compose).

#### Data Model
```sql
-- OAuth client credentials (Mode 2: customer BYO; Mode 3: GlassReef global apps)
CREATE TABLE oauth_apps (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT,                       -- NULL for GlassReef shared apps
  provider        TEXT NOT NULL,              -- 'google_gmail' | 'etsy' | 'shopify' | ...
  client_id       TEXT NOT NULL,
  client_secret_enc BYTEA NOT NULL,           -- Envelope-encrypted via KMS / Master Key
  redirect_uri    TEXT NOT NULL,
  default_scopes  TEXT[] NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- User-authorized external account connections
CREATE TABLE connections (
  id              TEXT PRIMARY KEY,           -- e.g. 'conn_01J...'
  tenant_id       TEXT NOT NULL,
  provider        TEXT NOT NULL,
  external_account_id TEXT,                   -- e.g. Gmail email or Etsy shop_id
  account_label   TEXT NOT NULL,              -- Shown in Setup Wizard ("studio@acme.com")
  granted_scopes  TEXT[] NOT NULL,
  status          TEXT NOT NULL,              -- 'connected' | 'expiring' | 'needs_reauth' | 'revoked'
  last_refreshed_at TIMESTAMPTZ,
  last_error_code TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Envelope-encrypted OAuth tokens (NEVER returned to browsers, mobile apps, or Hermes)
CREATE TABLE connection_tokens (
  connection_id     TEXT PRIMARY KEY REFERENCES connections(id) ON DELETE CASCADE,
  tenant_id         TEXT NOT NULL,
  dek_encrypted     BYTEA NOT NULL,           -- Per-row Data Encryption Key wrapped by KMS
  access_token_enc  BYTEA NOT NULL,           -- AES-256-GCM(access_token, DEK)
  refresh_token_enc BYTEA,                    -- AES-256-GCM(refresh_token, DEK)
  expires_at        TIMESTAMPTZ NOT NULL,
  token_version     INT NOT NULL DEFAULT 1
);
```

#### Cross-Platform 3-Legged OAuth Flow (Web, iOS, Android)
1. User clicks **"Connect Etsy"** or **"Connect Gmail"** in the GlassReef Go-Live Setup Wizard.
2. Client calls `POST /api/connectors/{provider}/oauth/start` (authenticated with the user's GlassReef session) passing `returnPlatform: "web" | "ios" | "android"`.
3. `glassreef-connect` generates a cryptographic `state` nonce (bound to `tenant_id`, `user_id`, `provider`, 10-minute TTL) + PKCE `code_verifier`, stores it server-side, and returns `{ authorizeUrl }`.
4. Client opens `authorizeUrl`:
   - **Web:** Popup or top-level redirect.
   - **iOS (`GlassReefUI`):** `ASWebAuthenticationSession` with `glassreef://oauth/callback`.
   - **Android (`:glassreef-ui`):** Chrome Custom Tabs with App Link / `glassreef://oauth/callback`.
5. SaaS provider redirects to `https://connect.<domain>/oauth/callback/{provider}?code=...&state=...`.
6. `glassreef-connect` validates `state`, exchanges `code` + `code_verifier` for tokens, fetches account identity (e.g., Etsy shop name / Gmail address), envelope-encrypts the tokens, marks `status = 'connected'`, and redirects back to the client (`returnUrl` or `glassreef://oauth/callback?status=connected&connectionId=...`).
7. **Zero tokens ever touch the browser, iOS Keychain, Android Keystore, or Hermes container.**

#### Proactive Token Refresh Worker
- Runs every 60 seconds scanning `connection_tokens` where `expires_at < now() + interval '10 minutes'` and `status = 'connected'`.
- Acquires a per-`connection_id` distributed lock (prevents double-refresh races on providers with single-use rotating refresh tokens like Etsy).
- On success: updates `access_token_enc`, `refresh_token_enc`, `expires_at`, `token_version`.
- On permanent failure (`invalid_grant`, revoked consent): sets `connections.status = 'needs_reauth'`, records `last_error_code`, and triggers a non-intrusive **"Reconnect Etsy"** banner in the GlassReef Command Center.

#### Internal Token Resolution API (mTLS / Service-to-Service Only)
- `POST /internal/v1/tokens/resolve`
  - **Caller:** Curated Connector MCP Servers (or `agentgateway` `ext_authz` filter) via internal mTLS/ClusterIP only. **Blocked from `hermes-gateway` and public ingress.**
  - **Request:** `{ tenantId, provider, connectionId?, requiredScopes: [...] }`
  - **Response:** `{ accessToken, expiresAt, externalAccountId }` (short-lived in-memory only; never logged or cached on disk).

---

### 4.3 Outgoing MCP Connectors: Direct Remote MCP vs. Curated MCP & `extAuthz` Token Injection

Outgoing MCP connectors come in **two flavors**, and `glassreef-connect` + `agentgateway` handles both with the **exact same user OAuth flow** and **zero OAuth tokens ever touching Hermes**:

- **Flavor A — Direct Upstream Remote MCP** (e.g., **GitHub** `https://api.githubcopilot.com/mcp/`, Linear, Notion, Stripe): `agentgateway` proxies directly to the vendor's remote MCP server—no custom wrapper server needed.
- **Flavor B — REST-Only SaaS via Curated Connector MCP Server** (e.g., **Etsy**, **Gmail**, **Shopify**): Raw SaaS OpenAPI specs often expose 60–150 endpoints that waste agent context tokens and produce brittle tool calls. GlassReef ships lean, stateless MCP servers exposing 5–10 curated, intent-level tools per provider, each tagged with a **Risk Tier**.

#### One-Time User OAuth Flow (Setup Wizard → `glassreef-connect`)
```mermaid
sequenceDiagram
    actor User
    participant App as GlassReef App (Web / iOS / Android)
    participant Connect as glassreef-connect (OAuth Vault)
    participant SaaS as GitHub / Etsy OAuth

    User->>App: Clicks "Connect GitHub" or "Connect Etsy"
    App->>Connect: POST /api/connectors/{provider}/oauth/start
    Connect-->>App: { authorizeUrl } (PKCE + signed state bound to tenant_id)
    App->>SaaS: Opens browser / ASWebAuthenticationSession / Custom Tab
    User->>SaaS: Logs in & clicks "Authorize" (least-privilege scopes)
    SaaS-->>Connect: GET /oauth/callback/{provider}?code=...&state=...
    Connect->>SaaS: Exchanges code + code_verifier for access_token & refresh_token
    Connect->>Connect: Envelope-encrypts tokens (AES-256-GCM + KMS) in vault
    Connect-->>App: Redirects to app / glassreef://oauth/callback?status=connected
```

#### Runtime Outgoing MCP Call (Zero-Secret `extAuthz` Token Swap)
When Hermes invokes an outgoing MCP tool (e.g., `github.create_issue` or `etsy.list_open_orders`), **`agentgateway` swaps the Hermes Profile JWT for the user's fresh OAuth `access_token` on the fly** via its `extAuthz` hook:

```mermaid
sequenceDiagram
    participant Hermes as hermes-gateway (Profile: order-scout)
    participant GW as agentgateway.dev (:3000/mcp)
    participant Connect as glassreef-connect (Internal mTLS)
    participant Target as GitHub Remote MCP / mcp-etsy

    Hermes->>GW: MCP tools/call (Authorization: Bearer <Profile-JWT>)
    GW->>GW: 1. Validate Profile JWT (JWKS)<br/>2. Enforce CEL RBAC (profile allowed to call tool?)
    GW->>Connect: 3. extAuthz: Resolve token for (tid, provider)
    Connect->>Connect: Decrypt fresh access_token (refresh on-demand if <60s left)
    Connect-->>GW: Return header override: Authorization: Bearer <user_oauth_token>
    GW->>Target: 4. Forward MCP tools/call with user's OAuth token<br/>(Profile JWT stripped)
    Target-->>GW: Tool result
    GW-->>Hermes: Tool result (user's OAuth token never exposed to Hermes)
```

> [!NOTE]
> **Graceful Expiry & Revocation (`needs_reauth`):**  
> If a user revokes consent on GitHub/Etsy or token refresh fails with `invalid_grant`, `glassreef-connect` flips `connections.status = 'needs_reauth'` and `extAuthz` rejects the call with a structured `401 glassreef_connector_reauth_required` error. Hermes reports the expiry cleanly, and the GlassReef UI displays the 1-click **`<ReconnectBanner />`** to re-run OAuth without restarting any containers.

#### Curated Connector Tool Risk Tiers (Flavor B Examples)

| Connector | Example Curated Tools | Risk Tier | Default Governance Behavior |
| :--- | :--- | :--- | :--- |
| **`mcp-gmail`** | `gmail.search_threads`, `gmail.get_thread` | `read` | Auto-allowed for authorized profiles |
| **`mcp-gmail`** | `gmail.create_draft`, `gmail.apply_label` | `draft` | Auto-allowed; safe reversible state |
| **`mcp-gmail`** | `gmail.send_message` | `write` | Requires Human Approval Card (unless explicitly auto-approved in blueprint) |
| **`mcp-etsy`** | `etsy.list_open_orders`, `etsy.get_listing`, `etsy.list_messages` | `read` | Auto-allowed for authorized profiles |
| **`mcp-etsy`** | `etsy.draft_listing_update`, `etsy.draft_buyer_reply` | `draft` | Auto-allowed; queued for review |
| **`mcp-etsy`** | `etsy.publish_listing`, `etsy.update_inventory` | `write` | Policy-gated (optional approval) |
| **`mcp-etsy`** | `etsy.issue_refund`, `etsy.cancel_order` | `destructive` | **Hard-gated** on Human Approval Token from GlassReef UI |

---

### 4.4 Pluggable BYO Gateways & Externalized Gateway Authentication

Enterprise customers (Mode 2) frequently standardize on an existing corporate AI or API gateway (e.g., **LiteLLM**, **Kong AI Gateway**, **Envoy AI Gateway**, **Azure APIM**, **GCP Apigee**, **Cloudflare AI Gateway**, or an internal Bedrock/Vertex proxy). GlassReef **never** forces `agentgateway.dev` as a hard dependency.

#### Independent LLM vs. MCP Egress Bindings
LLM egress and MCP egress are configured independently in the deployment chart/environment so customers can choose any of three topologies:

| Topology | `llmGateway` Binding | `mcpGateway` Binding | Bundled `agentgateway` Pod |
| :--- | :--- | :--- | :--- |
| **Turnkey GlassReef (Default)** | Bundled `agentgateway` | Bundled `agentgateway` + `glassreef-connect` | Enabled |
| **Hybrid (Common Enterprise)** | Customer BYO LLM Gateway (e.g., Azure APIM / LiteLLM / Kong) | Bundled `agentgateway` + `glassreef-connect` (for SaaS OAuth connectors) | Enabled (MCP-only) |
| **Full BYO Gateway** | Customer BYO LLM Gateway | Customer BYO MCP Gateway(s) | **Disabled** (`gateway.bundled: false`) |

#### Externalized Gateway Authentication (Outside GlassReef Containers)
Authentication between `hermes-gateway` and an external BYO gateway is **never** hardwired to GlassReef's internal JWT issuer or baked into images/blueprints. Instead, deployment manifests bind one of four standard externalized auth modes per gateway endpoint:

1. **Cloud Workload Identity (Recommended on K8s — Zero Static Secrets):**
   - **AWS EKS:** IRSA / EKS Pod Identity (`aws_sigv4` or projected OIDC token).
   - **GCP GKE:** Workload Identity Federation (metadata OIDC token -> Apigee / Vertex / IAP).
   - **Azure AKS:** Managed Identity (Entra ID token -> Azure APIM / Azure OpenAI).
2. **Service Mesh / mTLS:**
   - Ambient/sidecar mTLS (Istio, Linkerd, Cilium) or a mounted client certificate + private key (`clientCertPath`, `clientKeyPath`, `caBundlePath`) terminating at the customer's gateway.
3. **OAuth2 `client_credentials` (External IdP):**
   - Short-lived bearer token fetched from Okta, Entra ID, or Keycloak using client credentials injected via External Secrets Operator / HashiCorp Vault CSI.
4. **Mounted Header / Bearer Secret:**
   - Standard `Authorization: Bearer <secret>` or custom gateway header (`x-api-key`, `Ocp-Apim-Subscription-Key`, `x-litellm-api-key`) mounted from a K8s `Secret` / cloud Secret Manager, optionally mapped per Hermes profile.

#### Example Helm / Deployment Binding (`gateway-bindings.yaml`)
```yaml
gateway:
  bundled: false # Disable bundled agentgateway.dev when customer brings their own

  llm:
    provider: external-openai-compatible
    baseUrl: https://ai-gateway.corp.internal/v1
    auth:
      mode: workload_identity # workload_identity | mtls | oauth2_client_credentials | mounted_header
      audience: api://corp-ai-gateway
      # Optional custom header or per-profile secret mount when mode == mounted_header:
      # headerName: Ocp-Apim-Subscription-Key
      # secretRef: { name: corp-gateway-keys, key: hermes-llm-key }
    tls:
      caBundleSecretRef: corp-root-ca

  mcp:
    provider: external-streamable-http # or "bundled-agentgateway" for Hybrid mode
    endpoints:
      - name: corp-mcp-hub
        url: https://mcp.corp.internal/mcp
        auth:
          mode: mtls
          clientCertSecretRef: hermes-mcp-client-cert
```

> [!NOTE]
> **Guardrails & Policy Export in BYO Mode:**  
> When `gateway.bundled: false`, GlassReef cannot directly mutate a customer's Kong/APIM/LiteLLM instance. Instead:
> 1. `glassreef blueprint compile --export-policy` emits a **portable Governance Manifest** (required models, spend caps, and per-profile MCP tool allowlists) that the customer's platform team imports into their own gateway/GitOps pipeline.
> 2. **Human-Approval Guardrails** for `write`/`destructive` actions continue to be enforced inside Hermes + the GlassReef Command Center UI before invoking the external MCP tool, while the customer's gateway owns network-level RBAC, rate limiting, and audit logging.

---

## 5. Declarative Blueprint Extension (`glassreef-blueprint.yaml`)

To preserve GlassReef's **"CAD for Agentic Systems"** model, `glassreef.dev/v1` gains two optional top-level sections: `connectors` and `governance`. When present, the **GlassReef Blueprint Compiler** deterministically generates the `agentgateway` policy config and the `glassreef-connect` Setup Wizard manifest.

```yaml
apiVersion: glassreef.dev/v1
kind: Blueprint
metadata:
  id: etsy-shop-assistant
  name: Etsy Shop Operations Center
  verticalApp: apps/etsy-ops
  themePack: muse-warm

# NEW: Declarative Connector Inventory (drives Setup Wizard + glassreef-connect)
connectors:
  - id: etsy
    provider: etsy
    displayName: Etsy Shop
    authType: oauth2_pkce
    required: true
    scopes: [shops_r, transactions_r, listings_r, listings_w]
    mcpServer: mcp-etsy
  - id: gmail
    provider: google_gmail
    displayName: Support Gmail
    authType: oauth2_pkce
    required: true
    scopes: [gmail.readonly, gmail.compose]
    mcpServer: mcp-gmail

# NEW: Unified LLM & MCP Governance (compiles directly to agentgateway config)
governance:
  gatewayMode: required # optional | recommended | required
  budgets:
    tenantMonthlyUsd: 75.00
    onExceed: pause_crons_and_notify # hard_stop | degrade_model | pause_crons_and_notify
  profiles:
    default: # Shop Orchestrator
      allowedModels: [claude-sonnet-5-5, gemini-2.5-pro]
      dailyCapUsd: 10.00
      tools:
        allow:
          - etsy: [read, draft]
          - gmail: [read, draft]
        requireApproval:
          - etsy: [write, destructive] # e.g. publish_listing, issue_refund
          - gmail: [write]             # e.g. send_message
    order-scout: # Background Cron Agent
      allowedModels: [gemini-2.5-flash, claude-haiku-4-5]
      dailyCapUsd: 2.00
      tools:
        allow:
          - etsy: [read]
          - gmail: [read]
        deny:
          - "*:write"
          - "*:destructive"
```

### Compilation Pipeline (`glassreef blueprint compile`)

```mermaid
flowchart LR
    BP["glassreef-blueprint.yaml\n(Single Source of Truth)"] --> Compiler["GlassReef Blueprint Compiler"]
    Compiler --> HermesOut["1. Hermes Profile Configs\n(LLM URL + MCP URL -> Bundled or BYO Gateway)"]
    Compiler --> GWOut["2a. agentgateway.yaml (Bundled Mode)\n(Routes · Budgets · CEL Tool Policies)"]
    Compiler --> ExportOut["2b. Portable Governance Manifest (BYO Mode)\n(Models · Caps · Tool Allowlists for Kong/APIM/LiteLLM)"]
    Compiler --> ConnectOut["3. glassreef-connect Manifest\n(Required Providers · Least-Privilege Scopes)"]
    Compiler --> WizardOut["4. Setup Wizard Schema\n(Web / iOS / Android Checklist)"]
```

---

## 6. Client & Go-Live Setup Wizard Contract (Web, iOS, Android)

Per GlassReef's **3-Layer Modular Boundary**, Layer-3 vertical apps never implement OAuth flows or connector APIs directly. Layer 1 (`@glassreef/core`, `GlassReefCore`, `:glassreef-core`) exposes a single backend-agnostic `ConnectorClient` consumed by the reusable Layer-2 `<ConnectorsSetupStep />` widget:

| Endpoint | Method | Purpose | Behavior (Unified Across Local Dev, VPC & Cloud) |
| :--- | :--- | :--- | :--- |
| `/api/connectors` | `GET` | List required blueprint connectors + live status (`missing`, `connected`, `needs_reauth`) | Queries `glassreef-connect` for active tenant (SQLite in Dev; Postgres in VPC/Cloud) |
| `/api/connectors/{provider}/oauth/start` | `POST` | Returns `{ authorizeUrl }` for 3-legged OAuth | Generates PKCE + `state` OAuth URL (points to built-in Mock OAuth screen in Dev Sandbox mode) |
| `/api/connectors/{provider}/credentials` | `POST` | Submit manual API key (for LLM keys or non-OAuth connectors) | Stores envelope-encrypted secret in `glassreef-connect` and hot-reloads `agentgateway` |
| `/api/connectors/{id}/test` | `POST` | Smoke-tests connection (e.g., `etsy.get_shop`) | Calls connector MCP health check via `agentgateway` |
| `/api/connectors/{id}` | `DELETE` | Revokes token & disconnects account | Revokes upstream token + purges `connection_tokens` |

---

## 7. Operational Mechanics & Production Hardening

### 7.1 Inbound Webhooks & Event Triggers (The Other Half of Connectors)
Outbound MCP tools let agents act on external SaaS APIs, but real vertical operations also require **inbound event triggers** (e.g., *"new Etsy order placed"* or *"VIP buyer emailed Gmail"* -> create a Kanban `triage` card or wake a specialist profile without polling every 60 seconds).

- **Ingress Ownership:** `glassreef-connect` exposes `POST /webhooks/{provider}` (publicly reachable in Mode 2/3, or via local tunnel in Mode 1).
- **Processing Pipeline:**
  1. **Signature Verification:** Validates provider signatures (HMAC-SHA256 for Etsy/Shopify/GitHub, Google Pub/Sub JWT for Gmail).
  2. **Idempotency & Deduplication:** Deduplicates retries by `(provider, delivery_id)` with a 24-hour TTL.
  3. **Tenant Resolution:** Maps external `shop_id` / `email` -> `(tenant_id, connection_id)` via the `connections` table.
  4. **Hermes Dispatch:** Emits a normalized event to `hermes-gateway` (e.g., creating a Kanban `triage` task via `POST /api/plugins/kanban/tasks` or waking a blueprint-configured target profile).

### 7.2 Zero-Downtime Hot Reload (Never Restart Hermes)
When a user pastes an LLM API key, connects Gmail/Etsy, or adjusts a budget cap in the Go-Live Setup Wizard, **restarting `hermes-gateway` is unacceptable** (it drops active WebSocket sessions and interrupts running tasks).
- Because every Hermes profile points to static `http://glassreef-gateway:3000`, `glassreef-connect` pushes config/credential deltas directly to `agentgateway` (via xDS / file watch / control-plane reload), applying new providers, budgets, and MCP routes in milliseconds with **zero Hermes downtime**.

### 7.3 Local Dev OAuth Ergonomics & Offline Sandbox
While Google allows `http://localhost` OAuth callbacks, providers such as Shopify, Slack, and many enterprise IdPs strictly require `https://` redirect URIs even in development. `glassreef-connect` addresses this with two built-in dev features:
1. **Offline Mock / Sandbox OAuth Mode (`GLASSREEF_CONNECT_SANDBOX=1`):** Serves a local consent page simulating the full 3-legged PKCE redirect, token issuance, 60s token refresh, and forced `needs_reauth` expiry—letting developers test the entire Web/iOS/Android Setup Wizard offline without registering real Etsy or Google apps.
2. **Configurable Public Callback Origin (`GLASSREEF_CONNECT_PUBLIC_URL`):** Supports pointing local dev callbacks through Tailscale Funnel, Caddy local HTTPS, or `cloudflared` when testing live HTTPS-strict SaaS providers.

### 7.4 Dynamic Model Catalog Sync (`/v1/models`)
To prevent split-brain where a user selects a model in the GlassReef UI that the gateway subsequently rejects:
- `hermes-gateway` and the GlassReef UI model picker query `GET /v1/models` through `agentgateway` (or the customer's BYO LLM gateway) using the active profile's identity.
- Only models allowed by that profile's `governance.profiles.<name>.allowedModels` policy are returned.

### 7.5 Streaming, Long-Running MCP Tools & Upstream Rate-Limit Backpressure
- **Timeouts:** `agentgateway` enforces generous streaming idle timeouts (`600s`, matching `@glassreef/relay` and K8s Ingress WebSocket posture) for long SSE LLM completions and slow MCP tools (e.g., batch Gmail thread exports).
- **Per-Tenant Upstream Rate Limiting:** Curated MCP connector servers enforce per-`(tenant_id, provider)` token buckets and `Retry-After` backoff (critical for Etsy v3 and Gmail API QPS caps) so a bursty cron job cannot trigger a shop-wide upstream ban.

### 7.6 Per-Profile Tool Context Hygiene
Connecting 6–8 SaaS apps can easily expose 50+ tools, degrading LLM accuracy and inflating token costs if dumped into every prompt. `agentgateway` filters `tools/list` responses per profile based on `glassreef-blueprint.yaml` so each specialist agent only sees the 5–10 tools relevant to its role.

---

## 8. Security & Threat Model Summary

| Threat Vector | Mitigation in This Architecture |
| :--- | :--- |
| **Prompt injection in external email / Etsy message steals API keys or OAuth tokens** | `hermes-gateway` holds **zero** LLM keys or SaaS tokens. `NetworkPolicy` blocks Hermes from calling `glassreef-connect` or external SaaS endpoints directly. |
| **Prompt-injected agent tries to issue unauthorized Etsy refund or send spam email** | Curated MCP connectors refuse `write`/`destructive` tools (fail closed) unless a single-use RS256 **Human Approval Token** verifies against `glassreef-connect` `/internal/v1/approvals/verify` (wired via `GLASSREEF_CONNECT_URL` + `GLASSREEF_CONNECT_INTERNAL_SECRET`). Tokens are minted only through the internal `/internal/v1/approvals/mint` route (the public alias exists in sandbox mode only). *Not yet:* gateway-central enforcement and binding tokens to a hash of the tool arguments. |
| **Runaway cron loop drains LLM budget overnight** | *Partial:* `glassreef-connect` returns `429 glassreef_budget_exceeded` on the MCP `extAuthz` path once a tenant cap is set. *Not yet:* persisted ledger, metering of `/v1` LLM traffic, per-profile daily caps. |
| **Cross-tenant token leakage in GlassReef (Mode 3)** | `glassreef-connect` binds every token row to `tenant_id` with per-row KMS envelope encryption (`dek_encrypted`); `agentgateway` extracts `tid` exclusively from verified Profile JWTs (never from LLM tool arguments). |
| **Stolen DB backup of `glassreef-connect`** | All `client_secret`, `access_token`, and `refresh_token` columns are AES-256-GCM encrypted using KMS-wrapped per-row DEKs; DB dumps alone are unreadable. |
| **Spoofed inbound webhook injects fake Kanban cards** | `glassreef-connect` verifies cryptographic provider signatures (HMAC / PubSub JWT) and deduplicates delivery IDs before dispatching any event to Hermes. |
| **Browser/relay client reaches the internal control plane or another tenant** | `@glassreef/relay` forwards only an exact allowlist of normalised public routes (dot-segment / encoded / backslash traversal rejected), strips `Cookie`, `Authorization`, `x-glassreef-internal-*`, `x-glassreef-tenant-id` and hop-by-hop headers, and injects `GLASSREEF_CONNECT_API_TOKEN` server-side. `glassreef-connect` derives the tenant only from that bearer token (`GLASSREEF_CONNECT_API_TOKENS`), rejects conflicting tenant headers, and requires `x-glassreef-internal-secret` on every `/internal/*` route. |
| **One tenant overwrites the LLM key used by everyone** | Only `GLASSREEF_CONNECT_GATEWAY_TENANT` may hot-reload the shared `agentgateway` key files; other tenants' keys stay in the encrypted vault. |

### 8.1 Live-Mode Fail-Closed Configuration (Required)

With `GLASSREEF_CONNECT_SANDBOX` unset/`0`, `glassreef-connect` **refuses to start** unless all of the following are set:

| Variable | Requirement |
| :--- | :--- |
| `GLASSREEF_CONNECT_MASTER_KEY` | Unique secret, at least 32 characters (64-hex recommended). Published dev keys are rejected. |
| `GLASSREEF_CONNECT_INTERNAL_SECRET` | Shared with `agentgateway` (compile with `--internal-secret-env GLASSREEF_CONNECT_INTERNAL_SECRET`) and the curated MCP connectors. |
| `GLASSREEF_CONNECT_API_TOKENS` | `tenantId:token[,tenantId:token]` (tokens at least 24 characters). The relay sends one via `GLASSREEF_CONNECT_API_TOKEN`. |

Also in live mode: sandbox consent pages and `sandbox_code_*` exchanges are disabled, a provider without a configured client ID returns `400 oauth_provider_not_configured` instead of silently using the sandbox, and arbitrary loopback OAuth return URLs are only allowed when `GLASSREEF_CONNECT_PUBLIC_URL` is itself loopback.

> **Not yet production-ready:** multi-replica HA (JWKS signing key, consumed approval `jti`s, metering ledger and pending OAuth `state` are in process memory; the Helm chart refuses `databaseUrlSecretRef`), envelope-encryption AAD / KEK rotation, and live Etsy refund/reply implementations.

---

## 9. Phased Implementation Roadmap

### Phase 0 — Contract & Blueprint Foundation (No New Runtime Services Yet)
- Add optional `connectors` and `governance` schema definitions to `builder-kit/BLUEPRINT_SPEC.md` and `@glassreef/core` `validateGlassReefBlueprint()`.
- Ship the reusable Layer-2 **Go-Live Setup Wizard** (`@glassreef/ui`, `GlassReefUI`, `:glassreef-ui`) talking to the unified `/api/connectors` contract.

### Phase 1 — Unified `agentgateway.dev` Sidecar (Default in Local Dev + Enterprise Helm)
- Add `agentgateway` (pinned multi-arch digest, Apache 2.0) as the default LLM + MCP egress layer in both local Docker Compose and the Enterprise Helm chart (`gateway.bundled: true`, with BYO gateway bindings supported via `gateway-bindings.yaml`).
- Simplify Hermes profile seeding to a single static boilerplate config pointing at `http://glassreef-gateway:3000`, with `/v1/models` catalog sync, spend caps, and hot-reload.
- Lock `hermes-gateway` Kubernetes `NetworkPolicy` egress to the configured gateway endpoint.

### Phase 2 — Proprietary `glassreef-connect` OAuth Vault, Webhooks & Flagship Connectors
- Implement `glassreef-connect` (SQLite in Dev / Postgres + KMS in VPC & Cloud) with OAuth 2.0/2.1 PKCE broker, Offline Dev Sandbox mode, 60s refresh worker, internal mTLS token-resolution API, and `/webhooks/{provider}` inbound trigger ingress.
- Wire native mobile OAuth callbacks (`ASWebAuthenticationSession` on iOS, Chrome Custom Tabs on Android) into the Setup Wizard.
- Build the first two curated Connector MCP Servers (`mcp-gmail`, `mcp-etsy`) with `read` / `draft` / `write` / `destructive` risk tiers, per-tenant QPS backoff, and Approval Token verification.

### Phase 3 — Blueprint-to-Policy Compiler, Multi-Vendor Routing & GlassReef Multi-Tenancy
- Build `glassreef blueprint compile` (including `--export-policy` for BYO gateways) to generate `agentgateway.yaml`, portable Governance Manifests, and `glassreef-connect` manifests directly from `glassreef-blueprint.yaml`.
- **Multi-Vendor Per-Profile LLM Routing & Provider Telemetry:** Emit multiple upstream LLM backends per compile so mixed-vendor rosters (e.g., distinct providers per specialist role) route through one `agentgateway` instance, paired with per-provider quality, cost, and P50/P90 latency observability.
- **Progressive Autonomy ("Trust Ladder") Policy Graduation:** Support hot-reloaded per-tool risk transitions (`requireApproval` → bounded auto-approval spend/rate caps → `autonomous`) alongside argument-bound single-use Approval Tokens minted from `@glassreef/ui`.
- Register GlassReef verified OAuth apps (Google Workspace / Gmail, Etsy, Shopify) and connect `agentgateway` OTLP usage streams to GlassReef tenant billing & metering.

---

## Appendix A: Empirical Spike Validation (`2026-12-18`)

Validated live against **`cr.agentgateway.dev/agentgateway:latest` (`v1.8.1`)** and **`nousresearch/hermes-agent` (`v1.0.7`)** on Docker `29.8.2`:

| Check | Result | Verified Detail |
| :--- | :--- | :--- |
| **Container BOM & Security** | **PASS** | `cr.agentgateway.dev/agentgateway@sha256:d6298255637ec9712b02287d7eb097dc419dd2093b0946567714b51838b9b695` (`v1.8.1`, Rust `1.100.0`, `aws-lc-rs`), `148 MB` unpacked (~40 MiB pull), non-root **`UID 65532`** (K8s `restricted:latest` PSS ready) |
| **Live Memory Footprint** | **PASS** | **`13.87 MiB` RSS** under live LLM + MCP traffic (`docker stats`) |
| **Offline Config Validation** | **PASS** | `agentgateway --validate-only -f config.yaml` validates syntax/policies deterministically (usable in `glassreef blueprint compile` CI) |
| **Single-Port JWT Enforcement** | **PASS** | Unauthenticated `/mcp` and `/v1/models` rejected with `401`; RS256 Profile JWTs validated via JWKS (`jwtAuth`) |
| **Per-Profile `tools/list` CEL Filtering** | **PASS** | `profile:order-scout` saw only `["etsy_list_orders"]`; `profile:shop-orchestrator` saw `["etsy_list_orders", "gmail_create_draft"]`; `etsy_issue_refund` hidden from both |
| **Per-Profile `tools/call` RBAC** | **PASS** | `etsy_list_orders` allowed (`200 OK`); `etsy_issue_refund` blocked at gateway (`-32602 unknown resource`) and **never reached** the upstream MCP server |
| **Zero-Downtime Hot Reload** | **PASS** | Editing `config.yaml` on disk reloaded live within `2s` with zero container restart; newly granted tool appeared immediately in `tools/list` |
| **HTTP `extAuthz` OAuth Token Swap** | **PASS** | `agentgateway` validated Profile JWT -> called `glassreef-connect` (`x-glassreef-tenant-id: jwt.tid`) -> swapped `Authorization` header via `includeResponseHeaders: [authorization]` -> upstream MCP received **only** user OAuth token (`profileJwtLeakedToUpstream: false`) |
| **`needs_reauth` Expiry Propagation** | **PASS** | When `glassreef-connect` returned `401 {"error":"glassreef_connector_reauth_required","provider":"etsy"}`, `agentgateway` blocked the call immediately (`401`) and never forwarded to upstream MCP |
| **Hermes `v1.0.7` Client Fit** | **PASS** | `MCPServerTask._REMOTE_REBIND_KEYS` natively supports `url`, `headers` (for `Authorization: Bearer <profile-jwt>`), `transport` (Streamable HTTP/SSE), and mTLS `client_cert`/`client_key`; LLM supports custom `model.base_url` |

### Verified Nuances / Implementation Notes
1. **Persistent Monthly USD Caps:** `agentgateway` natively enforces two-phase **token rate limits** (RPM/TPM, local or remote gRPC) and emits accurate token telemetry (including Anthropic cached tokens), while persistent monthly USD ledger tracking across restarts is handled by `glassreef-connect` / the GlassReef metering worker aggregating gateway telemetry and hot-reloading policy caps when exceeded.
2. **Database Requirement:** `agentgateway` is 100% stateless (zero DB). `glassreef-connect` defaults to **embedded SQLite (WAL mode)** behind a thin `ConnectionStore` interface for Local Dev and Single-Tenant VPC (preserving GlassReef's zero-external-DB self-hosting invariant), switching to PostgreSQL only when `DATABASE_URL` is provided for HA VPC or Multi-Tenant GlassReef.

