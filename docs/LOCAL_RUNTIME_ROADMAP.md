# GlassReef Local Mobile Runtime — Roadmap & Design

> [!NOTE]
> **Status:** Proposed Roadmap & Architecture Design (2026-12-18)  
> **Scope:** Mobile-first (`:glassreef-core` on Android first, then `GlassReefCore` on iOS) — consumed by `:app-glassreef-web`, `Apps/GlassReefFactory`, and GlassReef vertical mobile apps.  
> **Related Docs:** [ARCHITECTURE.md](ARCHITECTURE.md), [PRD.md](PRD.md)

---

## 1. Executive Summary & Strategic Fit

Today, **GlassReef mobile apps** require a user to connect to a self-hosted remote **Hermes Agent** server (or explore offline Demo Worlds). While self-hosting delivers full 24/7 autonomy, networking and server setup remain the single largest adoption barrier for non-engineers and privacy-conscious mobile users.

This document defines a **Local Mobile Runtime**—implemented in **GlassReef Platform Layer 1** (`:glassreef-core` / `GlassReefCore`)—that lets users run private, sovereign AI companions **entirely on their phone** without needing a remote Hermes server.

Instead of replacing Remote Hermes, Local Mode introduces a **spectrum of sovereignty** inside the same app, matched to each user's technical expertise and privacy posture:

| Mode | Setup Required | Best For | Backing Runtime |
|---|---|---|---|
| **Demo Mode** *(shipped)* | Zero | Instant UX exploration | `DemoTransport` (bundled offline worlds) |
| **Local / BYOK Mode** *(new)* | 1 LLM API key *(or 0 keys in full-local mode)* | Non-engineers, zero-server simplicity, maximum on-device privacy | `GlassReefLocalRuntime` (`:glassreef-core` / `GlassReefCore`) |
| **Remote Hermes Mode** *(shipped)* | Self-hosted or managed Hermes server | Power users wanting 24/7 crons, messaging gateways, terminal/Python skills, and multi-device sync | `RemoteHermesTransport` (`hermes-gateway-v1` + REST) |

Because `SavedServer` already enforces strict multi-tenant isolation per profile, a user can run **both** side-by-side (e.g., a private on-device Local companion for journaling and a Remote Hermes server for work/automation) with zero data cross-contamination.

### 1.1 Target User Case Topologies (No Forced Binary Choice)

Different users prioritize different trade-offs between **strict on-device privacy** and **shared everywhere-access context**. Because Layer 1 treats every backend as an isolated `SavedServer` transport over the same UI and portable `SOUL.md` / `MEMORY.md` primitives, one app supports all four topologies cleanly:

| Topology | User Persona & Goal | Where Context Lives | How Devices Connect |
|---|---|---|---|
| **1. Fully Private On-Device** | Privacy-first / non-technical user (personal journaling, coaching, offline chat) | 100% on-device SQLite/Room (`GlassReefLocalRuntime`) | Single phone (1 LLM key or opt-in full-local NPU/GPU) |
| **2. Private Home / Tailscale Stack** | Sovereignty-minded prosumer / solo founder wanting 24/7 crons & multi-device access on their own hardware | Self-hosted local Docker Compose Hermes on Mac/Linux/NAS | Web + iOS + Android via LAN or Tailscale (`*.ts.net`) + QR pairing |
| **3. Everywhere-Access Cloud** | Busy founder or team wanting shared context across Web, iPhone, and Android with zero server ops | GlassReef Managed Cloud or BYO Cloud (`dev → staging → prod`) | Web browser + 1-scan `glassreef://connect?...` QR code on iOS/Android |
| **4. Hybrid Multi-Profile (Side-by-Side)** | Power user separating personal vs. work domains (or graduating over time) | Private on-device Local profile **plus** Remote/Cloud Hermes server in the same server switcher | Instant tenant-isolated switching; optional `SOUL.md` / `MEMORY.md` promotion from Local → Remote |

---

## 2. Scope & Capability Boundary

### Platform Scope: Mobile Only (Android → iOS)
- **Android first (`:glassreef-core` + `:app-glassreef-web` / GlassReef Android verticals):** Proving ground for on-device NPU/GPU inference (LiteRT / AICore / Vulkan), local vector recall in Room/SQLite, and Firebase App Distribution beta testing.
- **iOS second (`GlassReefCore` + `Apps/GlassReefFactory` / GlassReef iOS verticals):** Port the proven Layer-1 runtime (or adopt a shared Rust/UniFFI core) using CoreML / MLX / Apple Foundation Models and local SQLite.
- **Web (`apps/glassreef-web`, `apps/companion`):** Out of scope for Local Mode (remains Remote Hermes + Demo Worlds), avoiding browser CORS restrictions, XSS key-storage exposure, and WASM memory limits.

### What Local Mode Supports vs. Where Remote Hermes Wins

| Capability | Local / BYOK Mode | Remote Hermes Mode |
|---|---|---|
| 1:1 Companions & Multi-Companion Rooms | Yes | Yes |
| On-Device Voice (STT / TTS / Hands-Free) | Yes | Yes |
| Persistent Memory & Semantic Recall (RAG) | Yes (on-device SQLite vectors) | Yes (server-side) |
| Portable `SOUL.md` & `MEMORY.md` | Yes (exportable / promotable) | Yes |
| External Tools (Calendar, Gmail, Notion, Search) | Yes via **Remote MCP (Streamable HTTP)** | Yes (local + remote MCP + CLI) |
| Intelligent NPU/GPU Pre-LLM Routing | Yes (on-device) | Optional |
| Offline / Airplane-Mode Chat | Yes (Phase 3 opt-in local LLM) | Cached history only |
| 24/7 Crons & Proactive Background Workers | No (OS background limits) | **Yes** |
| Messaging Gateways (Telegram, Discord, Slack, etc.) | No | **Yes** |
| Local Shell, Filesystem & Python Skills | No | **Yes** |
| Seamless Multi-Device Sync | Single-device *(optional E2EE backup TBD)* | **Yes** |

---

## 3. Architecture: Extending `glassreef-platform` Layer 1

To preserve the **3-Layer Modular Boundary** ([ARCHITECTURE.md](ARCHITECTURE.md)), the local agent framework lives entirely in **Layer 1 (`:glassreef-core` on Android, `GlassReefCore` on iOS)**.

Layer 3 mobile apps (`:app-glassreef-web`, `Apps/GlassReefFactory`, and custom GlassReef vertical apps) remain thin persona shells and interact with the exact same Layer-1 transport and repository interfaces regardless of whether a session is backed by a remote Hermes server, a Demo World, or the on-device runtime.

```mermaid
flowchart TB
    subgraph L3["Layer 3: Vertical Apps (Thin Persona Shells)"]
        Factory["Apps/GlassReefFactory / :app-glassreef-web"]
        Other["Future Vertical Mobile Apps"]
    end

    subgraph L2["Layer 2: GlassReef UI (:glassreef-ui / GlassReefUI)"]
        UI["Muse Theme Packs & Composable Widgets"]
    end

    subgraph L1["Layer 1: GlassReef Core (:glassreef-core / GlassReefCore)"]
        Transport["GlassReefTransport / Session Facade\n(Unified interface for all server types)"]

        Remote["RemoteHermesTransport\n(REST + hermes-gateway-v1 WS)"]
        Demo["DemoTransport\n(Offline Demo Worlds)"]

        subgraph Local["GlassReefLocalRuntime (New)"]
            Loop["Local Agent Turn Loop\n(Prompt-cache-safe builder, streaming, tool loop)"]
            Router["Pre-LLM NPU/GPU Router\n(Complexity routing, query rewrite, PII scrub, memory extract)"]
            Embed["On-Device Embedding Engine\n(NPU/CPU compact model, optional BYOK fallback)"]
            Memory["Local Memory & Vector Store\n(Room/SQLite RLS by serverId + SOUL.md/MEMORY.md)"]
            Providers["Cloud LLM Provider Adapters\n(BYOK: OpenAI, Anthropic, Gemini, OpenAI-compat)"]
            LocalLLM["On-Device LLM Backend (Phase 3)\n(LiteRT-LM / llama.cpp / MLX / Foundation Models)"]
            MCP["Remote MCP Client\n(Streamable HTTP tools)"]
        end
    end

    Factory & Other --> UI
    Factory & Other --> Transport
    Transport --> Remote
    Transport --> Demo
    Transport --> Loop

    Loop --> Router
    Loop --> Memory
    Loop --> Providers
    Loop --> LocalLLM
    Loop --> MCP
    Memory --> Embed
```

### Key Layer-1 Components

#### 1. `SavedServer` & Transport Selection
- Extend `SavedServer` with a `ServerMode` (`REMOTE`, `DEMO`, `LOCAL`).
- A `LOCAL` profile still uses a random local UUID for `SavedServer.id` and gets its own isolated partition in SQLite/Room via existing RLS triggers.
- Workspace shells continue keying on `${activeServer.id}:${workspaceGeneration}`.

#### 2. On-Device Embeddings First (Single-Key Onboarding)
- Running a compact embedding model (~30–150 MB, e.g., EmbeddingGemma / Nomic / BGE-small) directly on the phone's NPU/CPU eliminates the need for a second API key.
- Users provide **at most one API key** (their chosen LLM provider), while semantic memory indexing and recall stay **free, instant, offline, and completely private**.
- Keep a pluggable `EmbeddingProvider` interface so power users can optionally configure a cloud embeddings endpoint if desired.

#### 3. Hybrid NPU/GPU Pre-LLM Routing
Small on-device models (1B–3B) are not yet a drop-in replacement for frontier models on complex reasoning or multi-step tool use, but they excel as a **fast local co-processor** in front of the cloud LLM:
- **Complexity & Intent Routing:** Handle quick greetings, simple lookups, or local state queries on-device in <300ms; escalate complex reasoning and tool tasks to the cloud LLM.
- **Query Rewriting & RAG Prep:** Rewrite conversational follow-ups into crisp semantic search queries for `LocalMemoryStore`.
- **Background Memory Extraction:** Distill durable facts/preferences into `MEMORY.md` / structured memory rows without paying cloud token costs on every turn.
- **Privacy / PII Scrubbing (Optional):** Detect and redact sensitive entities locally before sending prompts to a cloud provider.

#### 4. `LocalMemoryStore` & Portability
- Store conversation chunks, vector embeddings, and structured memory entries in the existing per-platform database (Room on Android, SQLite on iOS), strictly partitioned by `serverId` under existing RLS triggers.
- Maintain human-readable `SOUL.md` and `MEMORY.md` representations per companion so users can **export or promote** a Local companion directly to a Remote Hermes server without losing personality or memory.

#### 5. `RemoteMcpClient` (Streamable HTTP)
- Without a local Linux shell, **Remote MCP (Streamable HTTP)** is the primary extensibility bridge for Local Mode—allowing on-device companions to call external tools (Calendar, Gmail, Notion, GitHub, Web Search) with explicit per-tool user approval.

#### 6. `GlassReefBlueprint` (`glassreef.dev/v1`) Alignment
- Optionally allow blueprints to declare companion runtime preferences (`runtime: remote | byok-hybrid | local-only`) and default routing policies so vertical apps can ship local-capable blueprints declaratively.

---

## 4. Shared Core Strategy (ADR: Kotlin-First vs. Rust/UniFFI)

Because Layer 1 targets both **Android (`:glassreef-core`)** and **iOS (`GlassReefCore`)**, there is a key engineering trade-off for `GlassReefLocalRuntime`:

| Option | Pros | Cons |
|---|---|---|
| **A. Native Kotlin first, then Swift** | Fastest Phase 1 iteration on Android; trivial Room/OkHttp/LiteRT integration; zero Rust/NDK build overhead | Duplicates turn loop, prompt builder, vector math, and MCP client across Kotlin and Swift in Phase 3 |
| **B. Shared Rust core (`glassreef-local-core`) via UniFFI** | Write turn loop, context compression, vector search, routing logic, and MCP client **once**; identical behavior on Android & iOS while delegating NPU inference to platform backends (LiteRT/Vulkan, CoreML/MLX) | Upfront Cargo + NDK + XCFramework CI/build complexity |

**Recommended Strategy:** Start **Phase 1 natively in Kotlin (`:glassreef-core`)** behind clean, small interfaces (`LlmProvider`, `EmbeddingEngine`, `LocalMemoryStore`, `TurnEngine`) to validate UX, latency, and NPU behavior quickly on Android. Re-evaluate extracting the pure orchestration/MCP/memory logic into a **shared Rust/UniFFI core** at the **Phase 2 → Phase 3 gate** before porting to iOS.

---

## 5. Security & Privacy Invariants

All existing `glassreef-platform` non-negotiable invariants continue to apply without exception:

1. **Hardware-Backed Key Storage:** BYOK API keys and MCP OAuth tokens are stored exclusively in `EncryptedCredentialStore` (Android Keystore AES256-GCM/SIV) and `KeychainStore` (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` on iOS). Never logged, never backed up (`android:allowBackup="false"`), never sent to Crashlytics.
2. **Direct-to-Provider Traffic:** In Local/BYOK mode, requests go directly from the device to the user's configured LLM or MCP endpoint—zero GlassReef proxy servers, zero telemetry.
3. **Strict Tenant Isolation:** Local profiles are isolated from Remote Hermes servers and Demo Worlds via local UUID `SavedServer.id` + SQLite/Room RLS triggers. Deleting a Local profile wipes its vectors, cached media, and credentials.
4. **Untrusted Content Policy:** All model and MCP tool outputs pass through the same `RemoteContentPolicy` (restricted link schemes, tap-to-load remote images, `no-referrer`, 25 MiB cap) and native Markdown sanitization.
5. **Explicit Tool Consent:** Remote MCP tool calls surface the same plain-English human-in-the-loop approval UX used for Remote Hermes approvals.

---

## 6. Phased Roadmap

### Phase 1 — Android BYOK + On-Device Memory (`:glassreef-core`)
*Goal: Validate zero-server onboarding and daily companion quality with a single API key.*
- [ ] Add `ServerMode.LOCAL` to `SavedServer` and introduce `LocalRuntimeTransport` behind the Layer-1 transport interface in `:glassreef-core`.
- [ ] Implement direct streaming `LlmProviderAdapter` (OpenAI, Anthropic, Gemini, and generic OpenAI-compatible endpoints) using keys from `EncryptedCredentialStore`.
- [ ] Integrate an on-device embedding model (`OnDeviceEmbeddingEngine`) running locally on Android NPU/CPU + optional cloud embeddings fallback.
- [ ] Add Room schema migration + exported schema JSON for local vector/memory tables with strict `serverId` RLS triggers.
- [ ] Implement the core `LocalTurnEngine`: system prompt assembly (`SOUL.md` + retrieved `MEMORY.md` context), streaming deltas, and basic context window management.
- [ ] Update Layer-2 Onboarding in `:glassreef-ui` (and `:app-glassreef-web`) to offer: **Try Demo**, **Start Locally (On-Device / BYOK)**, or **Connect Hermes Server**.

### Phase 2 — NPU Pre-LLM Router & Remote MCP (`:glassreef-core`)
*Goal: Make Local Mode smarter, cheaper, more private, and action-capable.*
- [ ] Integrate a lightweight on-device NPU/GPU model (1B–3B via LiteRT / AICore / MediaPipe) for `PreLlmRouter`:
  - Complexity routing (answer locally vs. escalate to cloud LLM).
  - Conversational query rewriting for higher-precision memory recall.
  - Asynchronous background memory extraction into `MEMORY.md`.
  - Optional local PII redaction before cloud calls.
- [ ] Implement `RemoteMcpClient` (Streamable HTTP) in `:glassreef-core` with per-tool approval cards in the existing attention/approval UI.
- [ ] Add benchmark instrumentation (latency, battery/thermal impact, token savings from local routing) for Android devices.
- [ ] **Architecture Gate:** Decide whether to keep Kotlin + Swift native implementations or extract `LocalTurnEngine` + `RemoteMcpClient` into a shared Rust/UniFFI crate (`glassreef-local-core`).

### Phase 3 — Opt-In Full Local Models, iOS Parity & Hermes Promotion
*Goal: Complete the mobile sovereignty story across Android and iOS.*
- [ ] Add `LocalModelManager` for opt-in downloadable quantized 3B–8B models (offline / airplane-mode / zero-cloud chat) with clear device RAM/storage checks and model lifecycle management.
- [ ] Implement full iOS parity in `GlassReefCore` (`Apps/GlassReefFactory` & GlassReef iOS verticals) using CoreML / MLX / Apple Foundation Models and SQLite RLS migrations.
- [ ] Build **"Promote to Hermes Server"** export/migration flow: package a Local companion's `SOUL.md`, `MEMORY.md`, and conversation archive so users can seamlessly upgrade to a Remote Hermes server whenever they want 24/7 autonomy and multi-device sync.

---

## 7. Open Decisions to Resolve Before Phase 1 Implementation

1. **Android NPU/Embedding Runtime:** Evaluate **LiteRT (Google AI Edge)** vs. **ONNX Runtime Mobile (NNAPI/QNN)** vs. **llama.cpp (Vulkan)** for the smallest APK footprint, widest device compatibility, and best NPU acceleration for embeddings + 1B–3B routing models.
2. **Vector Search in Room/SQLite:** Evaluate `sqlite-vec` native extension vs. pure Kotlin/JNI quantized cosine similarity (for typical personal memory sizes of 1k–50k chunks, brute-force SIMD/int8 cosine similarity in memory is often <10ms with zero custom SQLite build risk).
3. **Optional Local Backup:** Decide whether Local Mode stays strictly single-device initially or offers user-owned encrypted export (`.glassreef-backup` / Google Drive / iCloud Drive E2EE).
