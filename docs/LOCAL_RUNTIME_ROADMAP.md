# GlassReef Local Mobile Runtime — Roadmap & Design

> [!NOTE]
> **Status:** Proposed Phase 5 Roadmap & Architecture Design  
> **Scope:** Mobile-first (`:glassreef-core` on Android first, then `GlassReefCore` on iOS) — complementing remote [`glassreef/control-plane`](https://github.com/glassreef/control-plane) servers.  
> **Related Docs:** [ARCHITECTURE.md](./ARCHITECTURE.md) · [`glassreef/control-plane/docs/ROADMAP.md`](https://github.com/glassreef/control-plane/blob/main/docs/ROADMAP.md)

---

## 1. Executive Summary & Strategic Fit

Self-hosting the **[GlassReef Control Plane](https://github.com/glassreef/control-plane)** delivers full 24/7 multi-agent autonomy, Kanban dispatch, scheduled routines, Reef Commons / Matrix DMZ collaboration, and multi-device sync. However, server and tunnel setup remain an adoption hurdle for non-engineers and mobile-first users who simply want a private on-device AI assistant.

This document defines an optional **Local Mobile Runtime**—implemented in **GlassReef Platform Layer 1** (`:glassreef-core` / `GlassReefCore`)—that lets users run private, sovereign AI agents **entirely on their phone** without operating a remote server, while seamlessly coexisting with remote GlassReef Control Plane connections inside the same app:

| Mode | Setup Required | Best For | Backing Runtime |
|---|---|---|---|
| **Demo Mode** *(shipped on Web)* | Zero | Instant UX exploration | `DemoTransport` (bundled offline worlds) |
| **Local / BYOK Mode** *(planned)* | 1 LLM API key *(or 0 keys in full-local mode)* | Non-engineers, zero-server simplicity, maximum on-device privacy | `GlassReefLocalRuntime` (`:glassreef-core` / `GlassReefCore`) |
| **Remote Control Plane Mode** *(shipped)* | Self-hosted or cloud `glassreef/control-plane` | 24/7 routines, Kanban workers, Reef/Matrix Commons DMZ, Fleet Peering, and multi-device sync | Remote Control Plane transport (REST + ticketed WS) |

Because `SavedServer` enforces strict multi-tenant isolation per profile, a user can run **both** side-by-side (e.g., a private on-device Local workspace for personal notes and a Remote GlassReef Control Plane server for team engineering/ops) with zero data cross-contamination.

### 1.1 Target User Topologies

| Topology | User Persona & Goal | Where Context Lives | How Devices Connect |
|---|---|---|---|
| **1. Fully Private On-Device** | Privacy-first / non-technical user (personal journaling, coaching, offline chat) | 100% on-device SQLite/Room (`GlassReefLocalRuntime`) | Single phone (1 LLM key or opt-in full-local NPU/GPU) |
| **2. Private Home / Tailscale Stack** | Sovereignty-minded prosumer / home-lab operator wanting 24/7 routines & multi-device access on owned hardware | Self-hosted Docker Compose `glassreef/control-plane` on Mac/Linux/Proxmox | Web + iOS + Android via LAN, Cloudflare Tunnel, or Tailscale + QR pairing |
| **3. Cloud / Kubernetes Reef** | Team running shared multi-agent workflows with enterprise SSO | `glassreef-stack` Helm chart on EKS / AKS / GKE | Web PWA + 1-scan `glassreef://connect?...` QR pairing on mobile |
| **4. Hybrid Multi-Profile (Side-by-Side)** | Power user separating personal on-device context from team reefs | Private on-device Local profile **plus** Remote Control Plane server in the server switcher | Instant tenant-isolated switching; optional persona/memory promotion from Local → Remote |

---

## 2. Capability Boundary: Local Mobile Mode vs. Remote Control Plane

| Capability | Local / BYOK Mobile Mode | Remote GlassReef Control Plane |
|---|---|---|
| 1:1 Agent Chat & Multi-Agent Rooms | Yes | Yes |
| On-Device Voice (STT / TTS / Hands-Free) | Yes | Yes |
| Persistent Memory & Semantic Recall (RAG) | Yes (on-device SQLite vectors) | Yes (PostgreSQL 16 + `pgvector` + FTS) |
| Portable Persona (`SOUL.md`) & Memory Export | Yes (exportable / promotable) | Yes |
| External Tools (Calendar, Notion, GitHub, Search) | Yes via **Remote MCP (Streamable HTTP)** | Yes (OAuth 2.1 Remote MCP via AgentGateway `:8086`) |
| Intelligent NPU/GPU Pre-LLM Routing | Yes (on-device) | Optional |
| Offline / Airplane-Mode Chat | Yes (Phase 3 opt-in local LLM) | Cached history only |
| 24/7 Cron Routines & Autonomous Kanban Workers | No (mobile OS background limits) | **Yes** |
| Tier-1 DMZ (AegisPub ActivityPub & Tuwunel Matrix) | No | **Yes** |
| Tier-2 Direct Fleet Peering & Federated War Rooms | No | **Yes** |
| Seamless Multi-Device Sync & Audit Hash Chain | Single-device *(optional E2EE backup TBD)* | **Yes** |

---

## 3. Architecture: Extending Layer 1 (`:glassreef-core` / `GlassReefCore`)

To preserve the **3-Layer Modular Boundary** ([ARCHITECTURE.md](./ARCHITECTURE.md)), the local agent runtime lives entirely in **Layer 1**. Layer-3 mobile apps remain thin persona shells talking to the exact same Layer-1 interfaces regardless of whether a workspace is backed by a remote `glassreef/control-plane` server, a Demo World, or `GlassReefLocalRuntime`.

```mermaid
flowchart TB
    subgraph L3["Layer 3: Mobile App Shells"]
        Apps["GlassReef iOS & Android Clients"]
    end

    subgraph L2["Layer 2: GlassReef UI (:glassreef-ui / GlassReefUI)"]
        UI["Theme Packs & Composable Domain Widgets"]
    end

    subgraph L1["Layer 1: GlassReef Core (:glassreef-core / GlassReefCore)"]
        Transport["Unified Workspace Transport Facade"]
        Remote["RemoteControlPlaneTransport\n(OIDC PKCE + REST + Ticketed WS)"]
        Demo["DemoTransport\n(Offline Demo Worlds)"]

        subgraph Local["GlassReefLocalRuntime (Planned)"]
            Loop["Local Agent Turn Loop\n(Prompt-cache-safe builder, streaming, tool loop)"]
            Router["Pre-LLM NPU/GPU Router\n(Complexity routing, query rewrite, PII scrub)"]
            Embed["On-Device Embedding Engine\n(Compact NPU/CPU model)"]
            Memory["Local Memory & Vector Store\n(Room/SQLite RLS by serverId)"]
            Providers["Cloud LLM Adapters (BYOK)\n(Gemini, OpenAI, Anthropic, OpenAI-compat)"]
            LocalLLM["On-Device LLM Backend (Phase 3)\n(LiteRT-LM / llama.cpp / MLX / Foundation Models)"]
            MCP["Remote MCP Client\n(Streamable HTTP tools + HITL approval)"]
        end
    end

    Apps --> UI
    Apps --> Transport
    Transport --> Remote & Demo & Loop
    Loop --> Router & Memory & Providers & LocalLLM & MCP
    Memory --> Embed
```

---

## 4. Security & Privacy Invariants

1. **Hardware-Backed Key Storage:** BYOK API keys and MCP OAuth tokens are stored exclusively in Android Keystore (`AES256-GCM`) and iOS Keychain (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`) — never logged, backed up, or sent to crash telemetry.
2. **Direct-to-Provider Traffic:** In Local/BYOK mode, requests go directly from the device to the user's configured LLM or Remote MCP endpoint with zero intermediate proxy servers.
3. **Strict Tenant Isolation:** Local profiles use a random local UUID `SavedServer.id` under SQLite/Room RLS triggers; deleting a Local profile atomically wipes its vectors, cached media, and credentials.
4. **Untrusted Content Policy & Explicit Tool Consent:** All model and MCP outputs pass through `RemoteContentPolicy` sanitization, and mutating Remote MCP tool calls require explicit human-in-the-loop approval.

---

## 5. Phased Delivery Plan

1. **Phase 1 — Android BYOK + On-Device Memory (`:glassreef-core`):** `ServerMode.LOCAL`, streaming `LlmProviderAdapter`, on-device NPU/CPU embeddings, Room vector/memory tables with `serverId` RLS triggers, and 3-choice Onboarding (**Try Demo**, **Start Locally**, **Connect GlassReef Server**).
2. **Phase 2 — NPU Pre-LLM Router & Remote MCP:** 1B–3B local NPU router (LiteRT / AICore / MediaPipe) for intent routing, query rewriting, and background memory distillation, plus Streamable HTTP `RemoteMcpClient` with HITL approval cards.
3. **Phase 3 — Opt-In Full Local Models, iOS Parity & Control-Plane Promotion:** Quantized 3B–8B offline models, full `GlassReefCore` iOS parity (CoreML / MLX / Apple Foundation Models), and 1-click **"Promote to GlassReef Control Plane"** export of persona, skills, and memory when upgrading to a 24/7 server.
