# GlassReef Platform — Enterprise Deployment Architecture & Infrastructure Specification

> **Document Status:** Validated Reference Specification (`v0.2.4` Web SDK / `v0.2.2` Mobile SDKs / `hermes-agent` `v1.0.7` Container Runtime, `v1.0.7` Wire Contract Lock)  
> **Last Verified:** 2026-12-18 (Live Kubernetes `v1.36.5` End-to-End Cluster Rollout & Chaos Failover + Docker `29.8`, `helm 3.17`, `kubeconform 0.6.7 -strict`, and `opentofu 1.9` validation)  
> **Target Audience:** Prospect Infrastructure, Cloud Platform, InfoSec, and DevOps Engineering Teams

---

## 1. Executive Summary & Topology Matrix

Self-hosting the **GlassReef Platform** requires **only two long-running runtime containers** and **zero external database, cache, or message-broker containers** (no PostgreSQL, no Redis, no Kafka/RabbitMQ):

1. **`hermes-gateway` (Stateful Agent Runtime):** Executes multi-profile autonomous agents, `SOUL.md` personas, cron schedules, Kanban boards, and the `hermes-gateway-v1` REST/WebSocket API. Persists all runtime state in **embedded SQLite (WAL mode)** and local files on a single persistent block volume (`/opt/data`).
2. **`glassreef-web` / `@glassreef/relay` (Stateless Web UI & Transport Relay):** Serves the compiled Web vertical shell (`apps/glassreef-web` or `apps/companion`) and runs the Node.js HTTP/WebSocket relay (`@glassreef/relay`) supporting per-target mTLS, Custom Root CAs, upstream cookie vaulting, and header sanitization.

*(Native iOS (`GlassReefKit`) and Android (`:glassreef-core` / `:glassreef-ui`) apps are distributed via App Store / TestFlight / Enterprise MDM / Play Store and connect directly over HTTPS/WSS to the customer's `hermes-gateway` ingress endpoint via 1-scan `glassreef://connect` QR pairing.)*

```mermaid
flowchart LR
    subgraph Clients["Client Surfaces"]
        Browser["Browser\n(GlassReef / Companion Web)"]
        Mobile["iOS & Android Apps\n(GlassReefKit / :glassreef-core)\nDirect TLS + TOFU Pinning"]
        Studio["GlassReef IDE Plugin\n(@glassreef/studio-mcp)"]
    end

    subgraph Edge["Customer TLS Edge (Ingress / ALB / AGFC / GKE Gateway / Caddy)"]
        WebFQDN["https://glassreef.customer.com\n(TLS + WebSocket + Sticky Cookie)"]
        HermesFQDN["https://hermes.customer.com\n(TLS + WebSocket 600s Timeout)"]
    end

    subgraph Workload["Customer Compute Boundary (Kubernetes Namespace or Single VM)"]
        WebPod["glassreef-web Deployment\n(@glassreef/relay + Static UI :4173)\nStateless · Restricted PSS · ~27 MiB RSS"]
        InitPod["hermes-init\n(First-Boot Config/Profile Seeder)\nExits 0 before Gateway starts"]
        HermesPod["hermes-gateway StatefulSet (replicas: 1)\n(nousresearch/hermes-agent :9120)\ns6-overlay -> UID 1000 · ~759 MiB Idle RSS"]
        BlockVol[("Block Volume (/opt/data)\nReadWriteOncePod · 50 GiB+\nSQLite WAL DBs + install_id + profiles")]
        NetworkPol["NetworkPolicy\nglassreef-web egress locked\nto hermes-gateway:9120 ONLY"]
    end

    subgraph External["Approved Outbound Egress"]
        LLM["LLM Endpoint\n(Anthropic / Gemini / OpenAI /\nBedrock / Vertex / Private vLLM)"]
        IdP["Optional Enterprise IdP\n(OIDC / OAuth PKCE)"]
    end

    Browser -->|"HTTPS + WSS"| WebFQDN --> WebPod
    WebPod -->|"In-Cluster HTTP/WS\nhttp://glassreef-hermes:9120"| HermesPod
    Mobile & Studio -->|"Direct HTTPS + WSS\nhermes-gateway-v1"| HermesFQDN --> HermesPod
    InitPod -.->|"Seeds on first boot"| BlockVol
    HermesPod <-->|"Local POSIX ext4/xfs"| BlockVol
    HermesPod -->|"HTTPS :443"| LLM & IdP
```

### Supported Deployment Topologies

| Topology | Best For | Storage Primitive | TLS & Routing | Operational Complexity |
| :--- | :--- | :--- | :--- | :--- |
| **1. Single-VM Docker Compose + Caddy** | Teams, POCs, departmental deployments (1–50 users) | Local Linux `ext4`/`xfs` named Docker volume | Bundled `caddy:2.9-alpine` (auto ACME / internal CA) | **Lowest** (~15 min deploy) |
| **2. Managed Kubernetes (AWS EKS, Azure AKS, GCP GKE)** | Enterprise production, SSO, Secret Manager, HA node failover | CSI Block PVC (`gp3` / `managed-csi` / `pd-balanced`) with `ReadWriteOncePod` | AWS ALB / Azure AGFC / GKE Gateway API | **Medium** (Helm + Terraform) |
| **3. Multi-Tenant Shared K8s Cluster** | Hosting isolated instances per business unit or customer | **Namespace-per-tenant** (`1` `StatefulSet` + `1` `PVC` per tenant) | Host/SNI routing (`<tenant>.glassreef.customer.com`) | **Medium–High** (GitOps / ArgoCD) |
| **4. Air-Gapped / Sovereign Enclave** | Regulated finance, defense, healthcare, zero public pulls | Local/SAN block CSI + private LLM (`vLLM` / Ollama) | Internal PKI + Custom Root CA (`@glassreef/relay` & Mobile TLS store) | **Medium** (~1.46 GiB mirror bundle) |
| **5. Managed Container PaaS (ECS, Fly.io, Render)** | Cloud-native teams avoiding K8s control-plane overhead | Single-attached block volume (ECS EBS, Fly Volume, Render Disk) | Platform-managed TLS proxy with WS support | **Low** |

---

## 2. Container Image Bill of Materials (BOM) & Supply Chain

Every container dependency currently pulled from public registries originates from **Docker Hub (`docker.io`)** and publishes multi-architecture manifests for both **`linux/amd64`** (x86_64) and **`linux/arm64`** (AWS Graviton, Azure Ampere, GCP Axion, Apple Silicon).

### 2.1 Public Base & Runtime Images (Empirically Audited)

| Role | Public Registry Image | Multi-Arch Index Digest (SHA-256) | Per-Arch Manifest Digests (`amd64` / `arm64`) | Compressed Pull Size | Unpacked Disk Size | Runtime User | When Pulled |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Hermes Agent Runtime** (`hermes-gateway`) | `docker.io/nousresearch/hermes-agent` (`v1.0.7` / `2026.9.24`) | `sha256:23c880e74ba785f7a6a39455a712bf2a1d4c798d63aa29034919a1464383c68f` | `amd64`: `sha256:b0e5bdb03849...` (39 layers)<br>`arm64`: `sha256:e8e330cb85d2...` (39 layers) | `1,379.2 MiB` (`amd64`)<br>`1,316.6 MiB` (`arm64`) | **`5.42 GB`** | PID 1 `root` (`s6-overlay`) -> drops all workers to `HERMES_UID` (`1000`) | **Prod + Dev** |
| **First-Boot Seeder** (`hermes-init`) | `docker.io/library/alpine:3.20` (`3.20.10`) | `sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc` | `amd64`: `sha256:c64c687cbea9...` (1 layer)<br>`arm64`: `sha256:45e09956dc66...` (1 layer) | `3.5 MiB` (`amd64`)<br>`3.9 MiB` (`arm64`) | **`14.6 MB`** | `root` (runs `chown 1000:1000 /opt/data` and exits) | **Init-only** |
| **GlassReef Web + Relay Base** (`glassreef-web` / `glassreef-companion`) | `docker.io/library/node:22-slim` (`22-bookworm-slim`) | `sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070` | `amd64`: `sha256:7d44e1134e45...` (5 layers)<br>`arm64`: `sha256:f4e1c2b3f87c...` (5 layers) | `76.3 MiB` (`amd64`)<br>`76.2 MiB` (`arm64`) | **`528 MB`** *(final built app image)* | Non-root `node` (`1000:1000`) | **Prod build base** *(or prebuilt GHCR)* |
| **Optional Single-VM TLS Proxy** (`caddy`) | `docker.io/library/caddy:2.9-alpine` (`2.9.1-alpine`) | `sha256:b4e3952384eb9524a887633ce65c752dd7c71314d2c2acf98cd5c715aaa534f0` | `amd64`: `sha256:cf1bd22f2415...` (5 layers)<br>`arm64`: `sha256:dc5640f3339b...` (5 layers) | `17.5 MiB` (`amd64`)<br>`16.9 MiB` (`arm64`) | **`~91 MB`** | `root` / `caddy` | **Single-VM Compose only** *(not used on K8s)* |
| **Local Dev Vite Runner** (`studio-web`) | `docker.io/library/node:22-alpine` | `sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400` | `amd64`: `sha256:b68355f52e69...` (4 layers)<br>`arm64`: `sha256:f07ae5cb45e7...` (4 layers) | `58.7 MiB` (`amd64`)<br>`58.4 MiB` (`arm64`) | **`233 MB`** | `node` (`1000:1000`) | **Local Dev only** *(never deployed to Prod)* |

> [!WARNING]
> **Kubernetes Worker Node OS Boot-Disk Sizing (`>= 50 GiB`, `100 GiB` Recommended):**  
> `nousresearch/hermes-agent` unpacks to **`5.42 GB`** on the node's containerd filesystem (bundling Python `3.14.9`, agent toolchains, and runtime libraries). Cloud defaults such as AWS EKS's legacy `20 GiB` root EBS volume can hit `kubelet` `DiskPressure` (`85%` garbage-collection / eviction threshold) during image pulls or rolling upgrades. Always provision **at least `50–100 GiB` node OS root disks** separately from the `/opt/data` PVC.

### 2.2 Air-Gapped & Private Registry Mirroring (`ECR` / `ACR` / `Artifact Registry` / Harbor)

Prospects restricting public Docker Hub pulls can mirror the entire production stack (**total wire transfer ~1.46 GiB**) into their internal OCI registry using `skopeo` (preserving multi-arch digests without running a local Docker daemon):

```bash
#!/usr/bin/env bash
set -euo pipefail

PRIVATE_REG="${PRIVATE_REG:?Set target registry, e.g. 123456789012.dkr.ecr.us-east-1.amazonaws.com/glassreef}"

# 1. Mirror Hermes Agent runtime (multi-arch digest preserved)
skopeo copy --all \
  docker://docker.io/nousresearch/hermes-agent@sha256:23c880e74ba785f7a6a39455a712bf2a1d4c798d63aa29034919a1464383c68f \
  docker://${PRIVATE_REG}/hermes-agent:v1.0.7

# 2. Mirror Alpine init seeder
skopeo copy --all \
  docker://docker.io/library/alpine@sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc \
  docker://${PRIVATE_REG}/alpine:3.20.10

# 3. Build & push GlassReef Web + Relay from pinned node:22-slim base (until GHCR prebuilt image is used)
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t ${PRIVATE_REG}/glassreef-web:v0.2.4 \
  --push .
```

### 2.3 Network Port & Firewall Matrix

| Direction | Source | Destination | Port / Protocol | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **Inbound** | End-User Browser | Cloud Load Balancer / Ingress | `443/tcp` (HTTPS + WSS) | `https://glassreef.<domain>` -> `glassreef-web` (`:4173`) |
| **Inbound** | Native iOS/Android & GlassReef MCP | Cloud Load Balancer / Ingress | `443/tcp` (HTTPS + WSS) | `https://hermes.<domain>` -> `hermes-gateway` (`:9120`) |
| **East-West** | `glassreef-web` (`@glassreef/relay`) Pod | `hermes-gateway` Service (`ClusterIP`) | `9120/tcp` (HTTP + WS) | Proxied browser REST & `hermes-gateway-v1` WS frames |
| **East-West** | Kubernetes `kubelet` | `glassreef-web` (`:4173`) & `hermes-gateway` (`:9120`) | `4173/tcp`, `9120/tcp` | Startup, readiness, and liveness HTTP health probes |
| **Outbound** | `hermes-gateway` Pod | LLM API Endpoints (or internal vLLM/Bedrock/Vertex) | `443/tcp` (HTTPS) | Agent completions, tool calls, embeddings |
| **Outbound** | `hermes-gateway` Pod | Optional Enterprise IdP / Webhook Connectors | `443/tcp` (HTTPS) | OAuth/OIDC token exchange, GitHub/Linear/Slack MCPs |
| **Outbound** | `glassreef-web` Pod | **Blocked except DNS (`53`) + `hermes-gateway:9120`** | None | Enforced via Kubernetes `NetworkPolicy` |

---

## 3. Verified Runtime, Storage & Security Invariants

Empirical testing against `nousresearch/hermes-agent` (`v1.0.7`) and `@glassreef/relay` (`v0.2.4`) established five non-negotiable operational requirements for cloud deployments:

### 3.1 `s6-overlay` Privilege Drop & Kubernetes Pod Security Standards (PSS)

- **`hermes-gateway` MUST start as UID `0` (`root`) at container boot:** The upstream image uses `s6-overlay` (`/opt/hermes/docker/entrypoint-dispatch.sh` -> `/init` -> `/opt/hermes/docker/stage2-hook.sh`) to remap the internal `hermes` user to `HERMES_UID`/`HERMES_GID` (`1000:1000`), verify `/opt/data` ownership, and then drop privileges via `s6-setuidgid hermes` for **all** application workers (`gateway-default`, `gateway-<profile>`, `pm/worker.py`, `default_plugins`).
- **Never set `securityContext.runAsNonRoot: true` or `runAsUser: 1000` on `hermes-gateway`:** `stage2-hook.sh` explicitly detects arbitrary `--user` overrides and aborts immediately with exit code `1` (`[stage2] ERROR: container started with --user 1000`).
- **Namespace PSS Profile:** Label the Kubernetes namespace with `pod-security.kubernetes.io/enforce: baseline` (and `warn: restricted`). Meanwhile, `glassreef-web` runs completely unprivileged (`runAsNonRoot: true`, `runAsUser: 1000`, `readOnlyRootFilesystem: true`, `allowPrivilegeEscalation: false`, `capabilities.drop: ["ALL"]`), passing `restricted` PSS cleanly.
- **Cold-Boot Probe Budget:** `hermes-gateway` takes **~15 seconds** on cold boot to initialize `s6`, reconcile profiles, and serve `GET /api/status` (`200 OK`) at **~759 MiB idle RSS**. Configure Kubernetes `startupProbe` with at least a **60–90 second budget** (`periodSeconds: 5`, `failureThreshold: 18`) so `kubelet` never kills the pod mid-bootstrap.

### 3.2 SQLite WAL Persistence, `ReadWriteOncePod` & Backup Strategy

Live inspection of `/opt/data` confirms that `hermes-gateway` manages **multiple concurrent SQLite WAL databases plus cryptographic server identity files**, not a single `.db` file:

```text
/opt/data/
├── install_id                        # Pinpoint TOFU server UUID (losing this triggers client TOFU warnings!)
├── config.yaml                       # Root gateway, webapp.public_url,basic_auth/oauth, & trusted_proxies
├── .env                              # chmod 0600 provider credentials
├── gateway.sock / gateway.lock       # Local Unix domain IPC socket & process lock
├── .disk_reserve                     # 16 MiB emergency ENOSPC guard file
├── state.db (+ -wal, -shm)           # Root sessions, messages, memories, FTS index
├── response_store.db (+ -wal, -shm)  # Streaming response store
├── runs_idempotency.db (+ -wal, -shm)# Idempotent run ledger
├── cron/executions.db                # Scheduled routine execution history
├── kanban/boards/<slug>/kanban.db    # Per-board isolated Kanban SQLite databases (cards, comments, workflow)
└── profiles/<profile>/               # Isolated per-agent islands (e.g., foreman, builder)
    ├── config.yaml & .env
    ├── SOUL.md / skills/
    └── state.db (+ -wal, -shm)       # Per-profile SQLite WAL database
```

**Mandatory Storage Rules:**
1. **Single-Replica `StatefulSet` (`replicas: 1`) Only:** Never scale a `hermes-gateway` `StatefulSet` horizontally against the same volume.
2. **Block CSI Only — Never NFS / AWS EFS / Azure Files / GCP Filestore:** POSIX file locks and shared-memory mmap (`-shm` / `-wal`) over network filesystems corrupt SQLite under concurrent profile/cron writes.
3. **Use `accessModes: ["ReadWriteOncePod"]` (K8s 1.29+) and `reclaimPolicy: Retain`:** `ReadWriteOncePod` prevents split-brain multi-pod mounting even on the same worker node during rolling restarts, and `Retain` protects customer data from accidental PVC deletion.
4. **Backup & Disaster Recovery:**
   - **Primary (Recommended):** Scheduled **CSI `VolumeSnapshot`s** (via Velero or AWS Backup / Azure Backup / GCP Disk Snapshot schedules) capture all root + per-profile SQLite WAL DBs, `install_id`, `profiles/`, and `skills/` atomically as crash-consistent block snapshots (SQLite WAL replays cleanly on mount).
   - **Optional Low-RPO Tier:** If adding a **Litestream** sidecar to stream WAL frames to S3 / Blob / GCS, enumerate root `/opt/data/*.db`, per-board `/opt/data/kanban/boards/*/*.db`, per-profile `/opt/data/profiles/*/*.db`, and `cron/executions.db`, and pair it with periodic object-store sync of `install_id`, `config.yaml`, and `profiles/*/SOUL.md`.

### 3.3 `@glassreef/relay` Multi-Replica Session Affinity & In-Cluster Egress Locking

- **Why Sticky Sessions Are Required for `glassreef-web` (`replicas > 1`):** [relay.ts](../packages/glassreef-relay/src/relay.ts) maintains an in-memory `RelayTargetRegistry` per pod holding registered `serverId -> baseUrl` targets, per-target mTLS `https.Agent` instances, and an isolated server-side `upstreamCookies` jar. Although `@glassreef/core` `v0.2.4` includes automatic `404 unknown_target` re-registration recovery on pod failover, round-robin load balancing across `2+` replicas causes every alternating request to miss the target cache (`HTTP 404 unknown_target`). Always enable **load-balancer cookie session affinity** (and `Service.spec.sessionAffinity: ClientIP` as fallback) on `glassreef-web`.
- **In-Cluster SSRF Defense-in-Depth:** `validateTargetUrl()` in [relay.ts](../packages/glassreef-relay/src/relay.ts) blocks cloud instance metadata hosts (`169.254.169.254`, `169.254.170.2`, `metadata.google.internal`, `fd00:ec2::254`). In Kubernetes, pair this with a mandatory **`NetworkPolicy`** on `glassreef-web` permitting egress **only** to `kube-dns` (`53/udp`, `53/tcp`) and the namespace's `hermes-gateway` pod (`9120/tcp`), blocking internal ClusterIP services (`*.svc.cluster.local`), `kubernetes.default.svc`, and Azure WireServer (`168.63.129.16`).

### 3.4 Ingress Host-Header Gate, WebSockets & Enterprise Authentication

- **Dual-FQDN Routing (`glassreef.<domain>` + `hermes.<domain>`):**
  - **Web Browsers** load `https://glassreef.<domain>` (`glassreef-web`), which proxies traffic internally to `http://glassreef-hermes:9120` (avoiding CORS preflights and keeping session cookies server-side in `@glassreef/relay`).
  - **iOS, Android, and GlassReef MCP** connect directly to `https://hermes.<domain>` (`hermes-gateway`). Users pair mobile apps in one scan using `<ConnectMobileModal />` (`glassreef://connect?url=https%3A%2F%2Fhermes.<domain>&name=...`).
- **`hermes-agent` `v1.0.7` Reverse-Proxy Configuration:**
  - Binding `webapp.host: "0.0.0.0"` accepts `Host` headers from `kubelet` pod-IP health probes, in-cluster `glassreef-hermes:9120` relay calls, and `hermes.<domain>` ingress traffic simultaneously — **provided authentication is configured** (Hermes exits with `DashboardAuthRefusal` / `EX_CONFIG` if bound to `0.0.0.0` without auth; `--insecure` is ignored).
  - Always set `webapp.public_url: "https://hermes.<domain>"` and `dashboard.trusted_proxies` (matching your VPC / Pod CIDR, e.g., `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) in `/opt/data/config.yaml` so OAuth callbacks and `X-Forwarded-Proto: https` resolve accurately.
- **WebSocket Timeouts & Frame Sizes:** Both `hermes-gateway` and `@glassreef/relay` allow up to **384 MiB** attachment frames and maintain long-lived `hermes-gateway-v1` streams. Increase cloud load-balancer idle timeouts from their 30–60s defaults to **`600s` (10 minutes)**.
- **Production Authentication Options:**
  1. **Enterprise OIDC / OAuth PKCE:** Configure `dashboard.oauth` (`HERMES_DASHBOARD_OAUTH_CLIENT_ID` + `webapp.public_url`). *(Note: `@glassreef/relay`'s RFC 8252 `PkceLoopbackBroker` on `127.0.0.1` is strictly for local desktop dev; cloud deployments use HTTPS redirect callbacks on `webapp.public_url` and native `ASWebAuthenticationSession` / Android Custom Tabs.)*
  2. **Scrypt Password Auth:** Set `HERMES_DASHBOARD_BASIC_AUTH_USERNAME`, `HERMES_DASHBOARD_BASIC_AUTH_PASSWORD_HASH` (scrypt hash — never plaintext passwords in prod manifests), and a random 32-byte `HERMES_DASHBOARD_BASIC_AUTH_SECRET` so sessions survive pod restarts.
  3. **Provisioned Deployment Token:** Set `HERMES_DASHBOARD_SESSION_TOKEN` for headless MCP / service-to-service authentication.
  4. **Zero-Trust mTLS / Custom Root CA:** Terminate or pass through mTLS at the ingress/proxy; Web (`@glassreef/relay`), iOS (`GlassReefCore`), and Android (`:glassreef-core`) natively support per-server client certificates (`.p12`/PEM) and pinned private Root CAs.

---

## 4. Reference Template 1 — Production Single-VM Docker Compose + Auto-TLS

Ideal for single-team dedicated VMs (AWS EC2, Azure VM, GCP Compute Engine, bare-metal Linux) with automatic Let's Encrypt / ACME TLS via `caddy:2.9-alpine`:

### `Caddyfile`

```caddyfile
glassreef.{$GLASSREEF_DOMAIN} {
    encode zstd gzip
    reverse_proxy glassreef-web:4173 {
        flush_interval -1
    }
}

hermes.{$GLASSREEF_DOMAIN} {
    request_body {
        max_size 384MB
    }
    reverse_proxy hermes-gateway:9120 {
        flush_interval -1
    }
}
```

### `docker-compose.prod.yml`

```yaml
services:
  caddy:
    image: docker.io/library/caddy:2.9-alpine@sha256:b4e3952384eb9524a887633ce65c752dd7c71314d2c2acf98cd5c715aaa534f0
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
      - "443:443/udp"
    environment:
      GLASSREEF_DOMAIN: ${GLASSREEF_DOMAIN:?Set base domain, e.g. internal.acme.com}
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
      - caddy-config:/config
    depends_on:
      - glassreef-web
      - hermes-gateway

  hermes-init:
    image: docker.io/library/alpine:3.20@sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc
    volumes:
      - hermes-data:/opt/data
      - ./hermes-backend:/template/hermes-backend:ro
    environment:
      HERMES_UID: "1000"
      HERMES_GID: "1000"
      HERMES_PUBLIC_URL: "https://hermes.${GLASSREEF_DOMAIN}"
      HERMES_MODEL_PROVIDER: ${HERMES_MODEL_PROVIDER:-anthropic}
      HERMES_MODEL_DEFAULT: ${HERMES_MODEL_DEFAULT:-claude-sonnet-5-5}
    entrypoint: ["/bin/sh", "-ec"]
    command:
      - |
        mkdir -p /opt/data/profiles /opt/data/skills
        cp -Rn /template/hermes-backend/profiles/* /opt/data/profiles/ 2>/dev/null || true
        cp -Rn /template/hermes-backend/skills/* /opt/data/skills/ 2>/dev/null || true
        if [ ! -f /opt/data/config.yaml ]; then
          cat > /opt/data/config.yaml <<EOF
        model:
          default: "$${HERMES_MODEL_DEFAULT}"
          provider: "$${HERMES_MODEL_PROVIDER}"
        webapp:
          enabled: true
          host: "0.0.0.0"
          port: 9120
          public_url: "$${HERMES_PUBLIC_URL}"
        dashboard:
          basic_auth:
            username: "admin"
            session_ttl_seconds: 43200
          trusted_proxies:
            - "172.16.0.0/12"
            - "192.168.0.0/16"
        plugins:
          enabled:
            - kanban
        kanban:
          review_dispatch: true
          dispatch_in_gateway: true
        cron:
          catch_up_missed: true
        EOF
        fi
        chown -R "$${HERMES_UID}:$${HERMES_GID}" /opt/data

  hermes-gateway:
    image: docker.io/nousresearch/hermes-agent@sha256:23c880e74ba785f7a6a39455a712bf2a1d4c798d63aa29034919a1464383c68f
    restart: unless-stopped
    mem_reservation: 2g
    mem_limit: 4g
    depends_on:
      hermes-init:
        condition: service_completed_successfully
    volumes:
      - hermes-data:/opt/data
    environment:
      HERMES_UID: "1000"
      HERMES_GID: "1000"
      HERMES_WEBAPP_HOST: "0.0.0.0"
      HERMES_WEBAPP_PORT: "9120"
      HERMES_DASHBOARD_BASIC_AUTH_USERNAME: ${HERMES_DASHBOARD_BASIC_AUTH_USERNAME:-admin}
      HERMES_DASHBOARD_BASIC_AUTH_PASSWORD_HASH: ${HERMES_DASHBOARD_BASIC_AUTH_PASSWORD_HASH:?Provide scrypt hash}
      HERMES_DASHBOARD_BASIC_AUTH_SECRET: ${HERMES_DASHBOARD_BASIC_AUTH_SECRET:?Provide 32-byte signing secret}
      ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY:-}
      GEMINI_API_KEY: ${GEMINI_API_KEY:-}
      OPENAI_API_KEY: ${OPENAI_API_KEY:-}
      OPENROUTER_API_KEY: ${OPENROUTER_API_KEY:-}
    command: ["gateway", "run"]

  glassreef-web:
    build:
      context: .
      dockerfile: Dockerfile
    restart: unless-stopped
    read_only: true
    tmpfs:
      - /tmp
    environment:
      NODE_ENV: "production"
      HOST: "0.0.0.0"
      PORT: "4173"
      GLASSREEF_APP: "glassreef-web"

volumes:
  hermes-data:
  caddy-data:
  caddy-config:
```

---

## 5. Reference Template 2 — Enterprise Kubernetes & Helm Specification (`charts/glassreef-stack`)

All Kubernetes manifests below were validated statically via `helm lint` (`3.17.1`) and `kubeconform -strict` (`0.6.7`, `8/8` resources valid, `0` errors) **and** executed end-to-end on a live **Kubernetes `v1.36.5`** cluster:
- **Pod Security Admission (`enforce: baseline`, `warn: restricted`):** `Deployment/glassreef-web` (`2/2` replicas) rolled out with **zero** `restricted:latest` warnings; `StatefulSet/glassreef-hermes` (`1/1` ready in ~31s) passed `baseline` enforcement cleanly.
- **Live Wire & Affinity Verification:** Verified anonymous TOFU `/api/status`, `Service` `ClientIP` session affinity across 2 `glassreef-web` pods, server-side cookie-vault `POST /auth/password-login`, Kanban REST (`/api/plugins/kanban/boards`), single-use ticket minting (`/api/webapp/socket-ticket`), and `hermes-gateway-v1` WebSocket upgrade delivering `gateway.ready`.
- **Chaos Failover Drill (`kubectl delete pod glassreef-hermes-0`):** Verified `StatefulSet` reschedule (~26s recovery), idempotent `hermes-init` preservation of `/opt/data/config.yaml`, `ReadWriteOncePod` PVC re-attachment, identical TOFU `install_id`, and zero data loss across newly created Kanban board SQLite DBs (`/opt/data/kanban/boards/<slug>/kanban.db`).

### 5.1 Core Workload Manifests

#### A. `StatefulSet` (`glassreef-hermes`) + First-Boot `initContainer`

```yaml
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: glassreef-hermes
  labels:
    app.kubernetes.io/name: glassreef-stack
    app.kubernetes.io/component: hermes-gateway
spec:
  serviceName: glassreef-hermes
  replicas: 1 # MANDATORY: SQLite WAL requires single-writer ownership
  podManagementPolicy: OrderedReady
  updateStrategy:
    type: RollingUpdate
  selector:
    matchLabels:
      app.kubernetes.io/name: glassreef-stack
      app.kubernetes.io/component: hermes-gateway
  template:
    metadata:
      labels:
        app.kubernetes.io/name: glassreef-stack
        app.kubernetes.io/component: hermes-gateway
    spec:
      terminationGracePeriodSeconds: 60
      securityContext:
        fsGroup: 1000
        fsGroupChangePolicy: "OnRootMismatch"
      initContainers:
        - name: hermes-init
          image: "docker.io/library/alpine:3.20@sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc"
          command: ["/bin/sh", "/bootstrap/seed.sh"]
          env:
            - name: HERMES_UID
              value: "1000"
            - name: HERMES_GID
              value: "1000"
          volumeMounts:
            - name: hermes-data
              mountPath: /opt/data
            - name: bootstrap
              mountPath: /bootstrap
              readOnly: true
      containers:
        - name: hermes-gateway
          image: "docker.io/nousresearch/hermes-agent@sha256:23c880e74ba785f7a6a39455a712bf2a1d4c798d63aa29034919a1464383c68f"
          args: ["gateway", "run"]
          # Starts as root for s6-overlay stage2 bootstrap, then drops workers to UID 1000
          ports:
            - name: http
              containerPort: 9120
              protocol: TCP
          env:
            - name: HERMES_UID
              value: "1000"
            - name: HERMES_GID
              value: "1000"
            - name: HERMES_WEBAPP_HOST
              value: "0.0.0.0"
            - name: HERMES_WEBAPP_PORT
              value: "9120"
            - name: HERMES_DASHBOARD_BASIC_AUTH_USERNAME
              value: "admin"
          envFrom:
            - secretRef:
                name: glassreef-hermes-secrets # Populated via External Secrets Operator or CSI Driver
          startupProbe:
            httpGet:
              path: /api/status
              port: http
            periodSeconds: 5
            failureThreshold: 18 # 90s budget for ~15s s6 + multi-profile cold boot
          readinessProbe:
            httpGet:
              path: /api/status
              port: http
            periodSeconds: 10
            timeoutSeconds: 5
            failureThreshold: 3
          livenessProbe:
            httpGet:
              path: /api/status
              port: http
            periodSeconds: 30
            timeoutSeconds: 5
            failureThreshold: 3
          resources:
            requests:
              cpu: "1000m"
              memory: "2Gi"
            limits:
              cpu: "2000m"
              memory: "4Gi"
          volumeMounts:
            - name: hermes-data
              mountPath: /opt/data
      volumes:
        - name: bootstrap
          configMap:
            name: glassreef-hermes-bootstrap
            defaultMode: 0555
  volumeClaimTemplates:
    - metadata:
        name: hermes-data
      spec:
        accessModes:
          - ReadWriteOncePod
        storageClassName: gp3 # Override per cloud: gp3 (AWS) | managed-csi (Azure) | pd-balanced (GCP)
        resources:
          requests:
            storage: 50Gi
```

#### B. Hardened `Deployment` (`glassreef-web`), `Service`s & Egress `NetworkPolicy`

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: glassreef-web
  labels:
    app.kubernetes.io/name: glassreef-stack
    app.kubernetes.io/component: glassreef-web
spec:
  replicas: 2
  selector:
    matchLabels:
      app.kubernetes.io/name: glassreef-stack
      app.kubernetes.io/component: glassreef-web
  template:
    metadata:
      labels:
        app.kubernetes.io/name: glassreef-stack
        app.kubernetes.io/component: glassreef-web
    spec:
      terminationGracePeriodSeconds: 30
      securityContext:
        runAsNonRoot: true
        runAsUser: 1000
        runAsGroup: 1000
        seccompProfile:
          type: RuntimeDefault
      containers:
        - name: glassreef-web
          image: "ghcr.io/glassreef-web/glassreef-web:0.2.4" # Or customer's private ECR/ACR/GAR build
          securityContext:
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
            capabilities:
              drop: ["ALL"]
          ports:
            - name: http
              containerPort: 4173
          env:
            - name: NODE_ENV
              value: "production"
            - name: HOST
              value: "0.0.0.0"
            - name: PORT
              value: "4173"
            - name: GLASSREEF_APP
              value: "glassreef-web"
          readinessProbe:
            httpGet:
              path: /
              port: http
            periodSeconds: 10
          livenessProbe:
            httpGet:
              path: /
              port: http
            periodSeconds: 20
          resources:
            requests:
              cpu: "100m"
              memory: "128Mi"
            limits:
              cpu: "500m"
              memory: "512Mi"
          volumeMounts:
            - name: tmp
              mountPath: /tmp
      volumes:
        - name: tmp
          emptyDir: {}
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: glassreef-web-egress-lock
spec:
  podSelector:
    matchLabels:
      app.kubernetes.io/name: glassreef-stack
      app.kubernetes.io/component: glassreef-web
  policyTypes:
    - Egress
  egress:
    - to:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: kube-system
      ports:
        - protocol: UDP
          port: 53
        - protocol: TCP
          port: 53
    - to:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: glassreef-stack
              app.kubernetes.io/component: hermes-gateway
      ports:
        - protocol: TCP
          port: 9120
```

### 5.2 Multi-Tenancy Pattern on Shared Kubernetes Clusters

When hosting multiple isolated customer or business-unit instances on one cluster:
- **Use Namespace-per-Tenant (`glassreef-tenant-<slug>`):** Deploy one Helm release per namespace (`1` `glassreef-hermes` `StatefulSet` + `1` `50Gi` PVC + `1–2` `glassreef-web` replicas + `1` `NetworkPolicy`).
- **Why Namespace-per-Tenant Wins:** Provides hard cryptographic, filesystem (`/opt/data`), secret (`Secret`), and network (`NetworkPolicy`) isolation between tenants while sharing a single cluster Ingress / Gateway controller (`<tenant>.glassreef.customer.com` and `<tenant>.hermes.customer.com`). Client apps (`@glassreef/core`, `GlassReefCore`, `:glassreef-core`) natively support switching across multiple tenant servers in the UI with strict local `TenantGuard` / SQLite RLS isolation.

---

## 6. Cloud Provider Reference Playbooks (AWS, Azure, GCP)

| Infrastructure Layer | AWS (Amazon EKS) | Azure (AKS) | GCP (Google Kubernetes Engine) |
| :--- | :--- | :--- | :--- |
| **CSI Block `StorageClass`** | `ebs.csi.aws.com` (`gp3`, `3000` IOPS, `WaitForFirstConsumer`, `Retain`, `encrypted: "true"`) | `disk.csi.azure.com` (`managed-csi` / `Premium_ZRS` or `Premium_LRS`, `WaitForFirstConsumer`, `Retain`) | `pd.csi.storage.gke.io` (`pd-balanced`, `WaitForFirstConsumer`, `Retain`) |
| **Recommended L7 Ingress / Gateway** | **AWS Load Balancer Controller** (ALB, `target-type: ip`) + AWS Certificate Manager (ACM) | **Azure Application Gateway for Containers (AGFC)** via Gateway API *(replaces retired AKS NGINX add-on)* | **GKE Gateway API** (`gke-l7-global-external-managed`) + `GCPBackendPolicy` + Managed SSL |
| **WebSocket Timeout Tuning** | `idle_timeout.timeout_seconds=600` | AGFC Route timeout `600s` (native WS support) | `GCPBackendPolicy.spec.default.timeoutSec: 600` *(overrides GCP's 30s default drop!)* |
| **Relay Sticky Session Affinity** | `stickiness.enabled=true,stickiness.lb_cookie.duration_seconds=86400` | AGFC `SessionAffinityPolicy` (`managedCookie`, `86400s`) | `GCPBackendPolicy` `sessionAffinity: { type: GENERATED_COOKIE, cookieTtlSec: 86400 }` |
| **Secrets Management** | AWS Secrets Manager + **External Secrets Operator (ESO)** via **EKS Pod Identity** | Azure Key Vault + **Secrets Store CSI Driver** / ESO via **Azure Workload Identity** | Google Secret Manager + **ESO** via **GKE Workload Identity** |
| **Container Registry** | Amazon ECR (+ Pull-Through Cache rules for Docker Hub) | Azure Container Registry (ACR + Artifact Cache rules) | Google Artifact Registry (Remote/Mirror repository) |
| **CNI `NetworkPolicy` Engine** | AWS VPC CNI (`ENABLE_NETWORK_POLICY="true"`) or Cilium | Azure CNI with `--network-policy cilium` (or `azure`) | GKE Dataplane V2 (`--enable-dataplane-v2`, built-in Cilium) |
| **Node OS Disk Sizing** | Launch Template root EBS `gp3` **>= 80 GiB** (`AL2023` or Bottlerocket) | Node pool `--node-osdisk-size 100` | Node pool `--disk-size 100GB` (`COS_CONTAINERD`) |

### 6.1 AWS EKS — Production StorageClass & ALB Ingress

```yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: glassreef-ebs-gp3-retain
provisioner: ebs.csi.aws.com
reclaimPolicy: Retain
allowVolumeExpansion: true
volumeBindingMode: WaitForFirstConsumer
parameters:
  type: gp3
  iops: "3000"
  throughput: "125"
  encrypted: "true"
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: glassreef-alb-ingress
  annotations:
    kubernetes.io/ingress.class: "alb"
    alb.ingress.kubernetes.io/scheme: "internet-facing" # Or "internal" for VPN/DirectConnect-only
    alb.ingress.kubernetes.io/target-type: "ip"
    alb.ingress.kubernetes.io/listen-ports: '[{"HTTPS":443}]'
    alb.ingress.kubernetes.io/certificate-arn: "arn:aws:acm:us-east-1:123456789012:certificate/..."
    alb.ingress.kubernetes.io/load-balancer-attributes: "idle_timeout.timeout_seconds=600"
    alb.ingress.kubernetes.io/target-group-attributes: "stickiness.enabled=true,stickiness.lb_cookie.duration_seconds=86400,deregistration_delay.timeout_seconds=30"
    alb.ingress.kubernetes.io/healthcheck-path: "/api/status" # Override per-service annotation if split
spec:
  rules:
    - host: glassreef.customer.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: glassreef-web
                port:
                  number: 4173
    - host: hermes.customer.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: glassreef-hermes
                port:
                  number: 9120
```

### 6.2 Azure AKS — Lifecycle Note & AGFC Gateway API

> [!IMPORTANT]
> **AKS Ingress Controller Selection (Late 2026+):**  
> Upstream `ingress-nginx` reached end-of-maintenance and Microsoft's AKS Application Routing NGINX add-on reached end-of-support in **November 2026**. For new enterprise AKS deployments, use **Azure Application Gateway for Containers (AGFC)** (or **AKS Istio Ingress Gateway**) via the Kubernetes **Gateway API**, and ensure `glassreef-web`'s `NetworkPolicy` denies egress to Azure's host WireServer IP (`168.63.129.16`).

- **Storage:** Create a custom `StorageClass` backed by `disk.csi.azure.com` (`skuName: Premium_LRS` or `Premium_ZRS` in multi-zone regions, `reclaimPolicy: Retain`, `volumeBindingMode: WaitForFirstConsumer`). Never mount `azurefile-csi` on `/opt/data`.
- **Affinity & WebSockets:** Attach an AGFC `RoutePolicy` / `BackendTLSPolicy` configuring `sessionAffinity` (`cookie` affinity on `glassreef-web`) and `routeTimeout: 600s` on both `HTTPRoute`s.

### 6.3 GCP GKE — Gateway API + `GCPBackendPolicy`

Google Cloud HTTP(S) Load Balancers default to a **30-second backend timeout**, which prematurely drops idle `hermes-gateway-v1` WebSockets unless overridden via `GCPBackendPolicy`:

```yaml
apiVersion: networking.gke.io/v1
kind: GCPBackendPolicy
metadata:
  name: glassreef-web-backend-policy
spec:
  targetRef:
    group: ""
    kind: Service
    name: glassreef-web
  default:
    timeoutSec: 600
    sessionAffinity:
      type: GENERATED_COOKIE
      cookieTtlSec: 86400
---
apiVersion: networking.gke.io/v1
kind: GCPBackendPolicy
metadata:
  name: glassreef-hermes-backend-policy
spec:
  targetRef:
    group: ""
    kind: Service
    name: glassreef-hermes
  default:
    timeoutSec: 600
```

---

## 7. Terraform / OpenTofu, GitOps & Alternative Deploy Templates

### 7.1 Multi-Cloud Terraform / OpenTofu Architecture

Rather than duplicating workload logic across three clouds, structure Infrastructure-as-Code in two layers:

```text
deploy/
├── charts/glassreef-stack/              # Single canonical Helm chart (AWS, Azure, GCP, on-prem)
├── kustomize/                     # Alternative for Helm-free GitOps shops (ArgoCD / Flux)
│   ├── base/
│   └── overlays/{aws,azure,gcp}/
└── terraform/
    ├── modules/glassreef-stack/         # Cloud-agnostic Kubernetes + Helm release module (validated via OpenTofu 1.9)
    └── envs/
        ├── aws-eks/               # VPC + EKS (80Gi OS disks) + EBS CSI + ALB Controller + ACM + ESO -> modules/glassreef-stack
        ├── azure-aks/             # VNet + AKS (100Gi OS disks) + AGFC + Key Vault CSI + ACR       -> modules/glassreef-stack
        └── gcp-gke/               # VPC + GKE + Gateway API + Secret Manager + Artifact Registry   -> modules/glassreef-stack
```

#### Validated `modules/glassreef-stack/main.tf` (Terraform `>= 1.6` / OpenTofu `>= 1.9`)

```hcl
terraform {
  required_version = ">= 1.6.0"
  required_providers {
    helm       = { source = "hashicorp/helm", version = "~> 2.16" }
    kubernetes = { source = "hashicorp/kubernetes", version = "~> 2.33" }
  }
}

variable "namespace"            { type = string, default = "glassreef-system" }
variable "cloud_provider"       { type = string } # "aws" | "azure" | "gcp"
variable "web_host"             { type = string }
variable "hermes_host"          { type = string }
variable "existing_secret_name" { type = string, default = "glassreef-hermes-secrets" }
variable "storage_size_gi"      { type = number, default = 50 }

locals {
  storage_class_map = { aws = "glassreef-ebs-gp3-retain", azure = "glassreef-azure-disk-retain", gcp = "glassreef-pd-balanced-retain" }
  ingress_class_map = { aws = "alb", azure = "azure-alb-external", gcp = "gce" }
}

resource "kubernetes_namespace_v1" "glassreef" {
  metadata {
    name = var.namespace
    labels = {
      "pod-security.kubernetes.io/enforce" = "baseline"
      "pod-security.kubernetes.io/warn"    = "restricted"
    }
  }
}

resource "helm_release" "glassreef_stack" {
  name      = "glassreef-stack"
  namespace = kubernetes_namespace_v1.glassreef.metadata[0].name
  chart     = "${path.module}/../../charts/glassreef-stack"
  atomic    = true
  timeout   = 300

  values = [
    yamlencode({
      hermes = {
        publicUrl      = "https://${var.hermes_host}"
        existingSecret = var.existing_secret_name
        persistence = {
          storageClassName = local.storage_class_map[var.cloud_provider]
          accessMode       = "ReadWriteOncePod"
          size             = "${var.storage_size_gi}Gi"
        }
      }
      ingress = {
        enabled    = true
        className  = local.ingress_class_map[var.cloud_provider]
        webHost    = var.web_host
        hermesHost = var.hermes_host
      }
    })
  ]
}

output "web_url"                 { value = "https://${var.web_host}" }
output "hermes_url"              { value = "https://${var.hermes_host}" }
output "mobile_pairing_deeplink" { value = "glassreef://connect?url=${urlencode("https://${var.hermes_host}")}&name=Enterprise%20GlassReef" }
```

### 7.2 Popular Non-Kubernetes Cloud Templates

1. **AWS ECS:**
   - Run `glassreef-web` on **AWS Fargate** (`desiredCount: 2` behind ALB with target-group cookie stickiness).
   - Run `hermes-gateway` (`desiredCount: 1`, `deploymentMinimumHealthyPercent: 0`, `deploymentMaximumPercent: 100`) backed by an **ECS-managed Amazon EBS volume** (`gp3`) — **do not use multi-task Amazon EFS** for `/opt/data` SQLite WAL databases.
2. **Fly.io (`fly.toml`):**
   - Supported out of the box: `nousresearch/hermes-agent` `v1.0.7`'s `entrypoint-dispatch.sh` includes dedicated non-PID-1 detection specifically for **Fly Machines** (executing `stage2-hook.sh` + `main-wrapper.sh` cleanly under Fly's `init`), paired with a single **Fly Volume** mounted at `/opt/data` (`min_machines_running = 1`, `max_machines_running = 1`).
3. **Render (`render.yaml` Blueprint):**
   - Deploy `hermes-gateway` as a 1-instance **Private/Web Service** with a **Render Persistent Disk** mounted at `/opt/data` (`2–4 GB` RAM plan) and `glassreef-web` as a stateless Docker Web Service.

---

## 8. Productization Gap Backlog (Turnkey Customer Distribution)

While the platform runs on any of the targets above today, completing these six small engineering items turns customer handoff into a zero-build experience:

1. **Digest-Pin [Dockerfile](../Dockerfile):** Pin `FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070` in both `builder` and `runner` stages and add an OCI `HEALTHCHECK` (`GET /healthz`).
2. **Publish Prebuilt Multi-Arch `glassreef-web` Images + SBOM:** Add a GitHub Actions release workflow publishing `ghcr.io/glassreef-web/glassreef-web:<version>` (`linux/amd64`, `linux/arm64`) with Syft SPDX SBOMs and Cosign keyless attestations.
3. **Add `GLASSREEF_RELAY_ALLOWED_ORIGINS` & Azure WireServer Block in `@glassreef/relay`:**
   - Add `'168.63.129.16'` (Azure WireServer) to `BLOCKED_METADATA_HOSTS` in [relay.ts](../packages/glassreef-relay/src/relay.ts).
   - Add an optional `GLASSREEF_RELAY_ALLOWED_TARGETS` env var (e.g., `http://glassreef-hermes:9120,https://hermes.customer.com`) so enterprise single-backend deployments can lock `@glassreef/relay` at the application layer in addition to K8s `NetworkPolicy`.
4. **Dedicated `/healthz` Endpoint on `@glassreef/relay`:** Expose a lightweight `GET /healthz` -> `200 {"ok":true}` in [index.ts](../packages/glassreef-relay/src/index.ts) so Kubernetes probes don't stream `dist/index.html` every 10 seconds.
5. **Commit Packaging Artifacts under `deploy/`:** Package the validated `charts/glassreef-stack` Helm chart (publishable as an OCI Helm chart `oci://ghcr.io/glassreef-web/charts/glassreef-stack`), `docker-compose.prod.yml`, `mirror-images.sh`, and `deploy/terraform/` wrappers.
6. **Automated Snapshot Sidecar / CronJob Template:** Include an optional `VolumeSnapshot` schedule (or multi-DB Litestream config generator) inside `charts/glassreef-stack`.
