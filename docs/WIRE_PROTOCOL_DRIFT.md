# Hermes Wire Protocol Stability & Drift Guide

Canonical reference for tracking upstream changes in `hermes-agent` that affect **GlassReef Platform SDKs** (`@glassreef/core`, `GlassReefKit` / `glassreef-ios`, `:glassreef-core` / `glassreef-android`) and all verticals built on them (including **GlassReef** and custom verticals).

> **Baseline snapshot:** Measured against `hermes-agent` `main` on **2026-12-17** (`hermes-gateway-v1`, OpenRPC `version: "1"`).

---

## 1. Executive Summary

- **Framing & major version are stable:** `hermes-gateway-v1` (ticketed WebSocket JSON-RPC 2.0) launched on **2026-09-08** and has had **0 major version bumps** since.
- **The formal contract is machine-readable and CI-enforced:** Since **2026-09-14**, upstream generates `apps/shared/src/gateway-contract.openrpc.json` directly from Pydantic models in `tui_gateway/contracts/`.
- **Two very different drift tiers exist on the same socket:**
  - **Canonical `hermes-gateway-v1` (`x-canonical-methods`):** Calm and additive-only (**48** methods on Nov 1 → **56** on Dec 1 → **62** on Dec 17; **0 removals**).
  - **Broader TUI/Desktop RPC (`methods`):** Moves rapidly (**~3.6 commits/day** across Sep–Dec 2026; **342 first-parent commits** across 83 of 94 calendar days), with occasional removals.

### Historical Timeline (`hermes-agent` Feb – Dec 2026)

| Date | Milestone | Notes |
|---|---|---|
| **Feb – Mar 2026** | Pre-gateway era | Classic CLI + messaging adapters; ACP editor server (`acp_adapter/`) landed 2026-03-14. |
| **2026-04-02** | `tui_gateway/` (stdio JSON-RPC) | Introduced with Ink TUI. |
| **2026-04-21** | WebSocket transport (`tui_gateway/ws.py`) | Hand-typed wire shapes in Python/TS (~988 commits across Apr–Aug). |
| **2026-09-08** | **`hermes-gateway-v1`** | Canonical session authority (`gateway/session_controls.py`) + ticketed WS subprotocol. |
| **2026-09-14** | Formal OpenRPC contract | `tui_gateway/contracts/` + `apps/shared/src/gateway-contract.openrpc.json` committed & CI-checked. |

### Measured Contract Churn (2026-09-14 → 2026-12-17)

| Surface in OpenRPC | Sep 14 | Dec 17 | Added | Removed (Breaking) |
|---|---:|---:|---:|---:|
| `methods` (TUI/Desktop RPC) | 215 | 271 | +61 | **−5** (`browser.controller.{detach,heartbeat,register,result}`, `profiles.remember_onboarding`) |
| `x-canonical-methods` (`hermes-gateway-v1`) | 0 | 62 | +62 | **0** |
| `x-server-requests` (server → client prompts) | 13 | 21 | +9 | **−1** (`mcp.setup`) |
| `x-notifications` (server → client events) | 67 | 82 | +18 | **−3** (`browser.controller.{cancel,command}`, `layout.apply`) |
| `components.schemas` | 610 | 969 | +383 | **−24** |

---

## 2. Upstream Sources of Truth to Watch

When checking for upstream drift in `hermes-agent`, monitor these exact paths:

| Upstream Path | What It Defines | Drift Risk |
|---|---|---|
| `apps/shared/src/gateway-contract.openrpc.json` | Complete generated wire spec (methods, canonical methods, server requests, notifications, JSON schemas) | **Primary diff target** |
| `tui_gateway/contracts/canonical*.py` | Canonical `hermes-gateway-v1` methods, hello handshake, session snapshots | Low (additive) |
| `tui_gateway/contracts/events.py` | Server → client `x-notifications` payload models | Medium (additive fields daily) |
| `tui_gateway/contracts/server_requests.py` | Server → client interactive prompts (`approval`, `clarify`, `sudo`, `secret`, `connection`, etc.) | Medium |
| `gateway/session_controls.py` | Authority parameter validation (`4001 invalid_params`) and ticketed session routing | Low–Medium |
| `hermes_cli/web_routers/` | HTTP REST endpoints (`/api/status`, tickets, files, audio, cron, skills, MCP, kanban) | Medium–High (~1,328 commits since Jul 29) |

---

## 3. SDK Resilience Rules (Anti-Drift Guardrails)

Every GlassReef SDK (`@glassreef/core`, `GlassReefCore`, `:glassreef-core`) and client must follow these rules to survive server upgrades and older self-hosted servers:

1. **Prefer `x-canonical-methods`:** Whenever a capability exists in `x-canonical-methods`, use it over non-canonical TUI/Desktop methods.
2. **Never send unnegotiated request fields:** Upstream Pydantic models use `extra="forbid"` by default and reject unknown parameter keys with JSON-RPC error **`4000`** (`tui_gateway`) or **`4001`** (`invalid_params` in canonical authority). Always gate new optional params or methods on capabilities advertised in `gateway.ready` / `runtime.describe` / `client.hello`.
3. **Decode responses & events leniently:** New optional fields and event variants land almost daily. Ignore unknown JSON keys and gracefully skip unrecognized notification types rather than throwing decode errors.
4. **Declare server-request support explicitly:** Send `client.capabilities` (`{ server_requests: true }`) after `gateway.ready`; otherwise upstream fails fast on interactive prompts (`approval`, `clarify`, etc.) instead of waiting for a response.
5. **Respect ticketed subprotocol negotiation:** Dial `/api/ws` with `Sec-WebSocket-Protocol: hermes-gateway-v1, hermes-gateway-ticket.<ticket>` using single-use tickets fetched after anonymous `/api/status` identification.

---

## 4. Client Surface Map (What to Watch)

### Tier 1 — Canonical `hermes-gateway-v1` Methods (Low Drift)
Currently in upstream `x-canonical-methods` (0 removals to date):
- **Sessions:** `session.create`, `session.resume`, `session.events.since`, `session.interrupt`, `session.redirect`, `session.steer`
- **Prompts:** `prompt.submit`, `prompt.cancel`, `prompt.replace_queued`, `prompt.resume_queue`, `prompt.steer_queued`
- **Groups / Profiles:** `groups.create`, `groups.list_all`, `profiles.list`

### Tier 2 — Non-Canonical TUI/Desktop RPC Methods (Watch Closely)
Currently in upstream `methods` only (not in `x-canonical-methods`; higher churn):
- **Handshake / Slash:** `client.capabilities`, `command.dispatch`, `slash.exec`
- **Connections / Connectors:** `connection.respond`, `connectors.accounts`, `connectors.accounts.remove`, `connectors.catalog`, `connectors.list`, `connectors.operation.status`
- **Groups (Rooms):** `groups.continue`, `groups.disband`, `groups.log`, `groups.members.update`, `groups.rename`, `groups.send`, `groups.state`, `groups.stop`
- **Profile Assets:** `profiles.get_asset`, `profiles.set_asset`

### Tier 3 — Divergent / Legacy Calls to Reconcile
Present in client code as of Dec 2026, but **not** declared under these exact names in `gateway-contract.openrpc.json` at `HEAD` — verify against target server versions whenever touching these flows:
- `gateway.ping` (OpenRPC declares `ping`)
- `model.set` (OpenRPC declares `model.options`, `model.save_key`, `model.disconnect`)
- `reasoning.set` (not in OpenRPC)
- `connectors.operation.start` (OpenRPC declares `connectors.operation.status`, `connectors.operation.wake`)

### Tier 4 — HTTP REST Endpoints (`hermes_cli/web_routers/`)
Monitor for response shape or route changes:
- **Discovery & Auth:** `/api/status`, `/api/auth/ws-ticket`, `/api/webapp/socket-ticket`
- **Files & Media:** `/api/chat/upload`, `/api/fs/read`, `/api/fs/read-data-url`, `/api/fs/download`
- **Voice:** `/api/audio/speak`
- **Work & Extensions:** `/api/cron/jobs`, `/api/skills`, `/api/skills/toggle`, `/api/mcp/servers`, `/api/plugins/kanban/{boards,board,tasks}`, `/api/curator/{status,run,pause}`, `/api/learning/{graph,node}`

---

## 5. Drift-Check Runbook

Run this in a local `hermes-agent` checkout before bumping a supported server version or cutting an SDK release (replace `<FROM_REF>` with the last audited commit or tag):

```bash
# 1. Check recent commits touching the wire contract or canonical authority
git log --first-parent --oneline <FROM_REF>..HEAD -- \
  apps/shared/src/gateway-contract.openrpc.json \
  gateway/session_controls.py \
  hermes_cli/web_routers/

# 2. Diff removed/added methods, server requests, and notifications in OpenRPC
python3 - <<'EOF'
import json, subprocess

def load(ref):
    return json.loads(subprocess.check_output(
        ["git", "show", f"{ref}:apps/shared/src/gateway-contract.openrpc.json"], text=True
    ))

old, new = load("<FROM_REF>"), load("HEAD")
for key in ("x-canonical-methods", "methods", "x-server-requests", "x-notifications"):
    s0 = {x["name"] for x in old.get(key, [])}
    s1 = {x["name"] for x in new.get(key, [])}
    removed, added = sorted(s0 - s1), sorted(s1 - s0)
    if removed or added:
        print(f"=== {key} ===")
        if removed:
            print("  REMOVED (check breaking!):", removed)
        if added:
            print("  ADDED:", added)
EOF
```

### When a Drift Check Flags a Change
1. **Removed method / notification / server-request:** Audit `@glassreef/core`, `glassreef-ios`, `glassreef-android`, and downstream verticals; add a capability-gated fallback so older self-hosted servers keep working.
2. **New required param or schema narrowing:** Gate behind `runtime.describe` / `client.hello` capability detection before sending.
3. **Update this doc:** Refresh the baseline date, commit/tag reference, and Tier 1–4 lists in this single canonical file.
