# GlassReef Blueprint Specification (`glassreef-blueprint.yaml`)

An **GlassReef Blueprint** declares the executable contract between a **Hermes Agent backend pack** (profiles, `SOUL.md`, skills, cron routines, Kanban boards, rooms) and an **GlassReef vertical frontend app** (`apps/<slug>`).

Product designers and builder agents author a blueprint first so both **live self-hosted Hermes servers** (even with installation-specific board slugs like `lab-candidates`) and **offline Demo Worlds** share the exact same topology.

---

## Schema (`glassreef.dev/v1`)

```yaml
apiVersion: glassreef.dev/v1
kind: Blueprint
metadata:
  id: glassreef-software-factory
  name: GlassReef Software Factory
  description: Autonomous board-first software factory with a continuous 4-stage R&D -> Build -> QA -> Retro loop.
  verticalApp: apps/glassreef-web
  themePack: glassreef-industrial
  defaultDemoPresetId: demo-glassreef

hermesBackend:
  profiles:
    - name: default
      displayName: GlassReef
      role: Factory Orchestrator
      primaryOrchestrator: true
      aliases: [glassreef, foreman, glassreef-foreman]
      soulPath: profiles/default/SOUL.md
      skills: [factory-orchestrate, kanban-triage, retro-apply]
    - name: factory-architect
      displayName: Architect
      role: Spec & Architecture Lane
      aliases: [architect]
    - name: factory-runner
      displayName: Runner
      role: Isolated Worktree Build Lane
      aliases: [runner, builder]
    - name: factory-qa
      displayName: QA
      role: Cross-Vendor Adversarial QA Lane
      aliases: [qa, reviewer]
    - name: rd-scout
      displayName: R&D Scout
      role: Daily AI Agent Ecosystem Scout
      aliases: [scout]
    - name: retro-panel
      displayName: Retro Panel
      role: Daily Self-Improvement & Skill Patching
      aliases: [retro]

  boards:
    - slug: software-factory
      name: Software Factory
      primary: true
      aliases: [default, factory, main-factory]
      columns: [triage, todo, ready, running, review, blocked, done]
    - slug: rd-lab
      name: R&D Lab Candidates
      aliases: [lab-candidates, r-d-lab, rd-candidates, candidates]
      columns: [triage, todo, ready, running, review, blocked, done]
    - slug: research-analysis
      name: Research & Analysis
      aliases: [research-and-analysis, rd-research, research]
      columns: [triage, todo, ready, running, review, blocked, done]

  rooms:
    - id: war-room
      title: War Room
      aliases: [war room, factory-war-room]
      members: [default, factory-architect, factory-runner, factory-qa]
    - id: daily-retro
      title: Daily Factory Retro
      aliases: [retro, factory-retro]
      members: [default, retro-panel, factory-qa, rd-scout]

  routines:
    - name: R&D Scout Daily Brief
      schedule: "0 7 * * *"
      stage: scout
      targetProfile: rd-scout
    - name: Factory Retro (daily)
      schedule: "0 8 * * *"
      stage: retro
      targetProfile: retro-panel
    - name: R&D Weekly Pick
      schedule: "0 9 * * 1"
      stage: pick
      targetProfile: default
    - name: Claude Surplus R&D Slot
      schedule: "0 10 * * 4"
      stage: pick
      targetProfile: default
    - name: Factory Role Drift Watch
      schedule: "*/30 * * * *"
      stage: build-qa
      targetProfile: default
    - name: Factory Doorbell
      schedule: "*/15 * * * *"
      stage: build-qa
      targetProfile: default
      pausedByDefault: true

uiComposition:
  entrySurface: kanban-command-center
  topStrip:
    telemetryMetrics: [activeRuns, inReview, blocked, rdCandidates, firstPassQaRate, sevenDaySpend]
    loopStages:
      - id: scout
        step: "01"
        label: Daily Scout
        sublabel: Research & Analysis
        boardSlug: research-analysis
      - id: pick
        step: "02"
        label: Weekly Pick
        sublabel: R&D Lab Candidates
        boardSlug: rd-lab
      - id: build-qa
        step: "03"
        label: Build & QA
        sublabel: Software Factory
        boardSlug: software-factory
      - id: retro
        step: "04"
        label: Daily Retro
        sublabel: Skill & Prompt Patches
        drawerTab: retro
  inlineApprovalBar: true
  rightDrawerTabs: [glassreef, war-room, retro, roster]
  secondaryViews: [routines, artifacts, search]

# Optional: Declarative Connectors & Unified LLM/MCP Governance (compiles to agentgateway + glassreef-connect)
connectors:
  - id: gmail
    provider: google_gmail
    displayName: Business Gmail
    authType: oauth2_pkce
    required: true
    scopes: [gmail.readonly, gmail.compose]
    mcpServer: mcp-gmail
  - id: calendar
    provider: google_calendar
    displayName: Google Calendar
    authType: oauth2_pkce
    required: false
    scopes: [calendar.readonly, calendar.events]
    mcpServer: mcp-calendar
  - id: etsy
    provider: etsy
    displayName: Etsy Shop
    authType: oauth2_pkce
    required: true
    scopes: [shops_r, transactions_r, listings_r, listings_w]
    mcpServer: mcp-etsy

governance:
  gatewayMode: recommended # optional | recommended | required
  budgets:
    tenantMonthlyUsd: 75.00
    onExceed: pause_crons_and_notify
  profiles:
    default:
      allowedModels: [claude-sonnet-5-5, gemini-2.5-pro]
      dailyCapUsd: 10.00
      tools:
        allow:
          gmail: [read, draft]
          calendar: [read, draft]
          etsy: [read, draft]
        requireApproval:
          gmail: [write]
          calendar: [write, destructive]
          etsy: [write, destructive]
```

---

## Executable Runtime API (`@glassreef/core`)

`@glassreef/core` ships the headless blueprint engine in `packages/glassreef-core/src/lib/blueprint/blueprint.ts` and `compiler.ts`:

- **`validateGlassReefBlueprint(blueprint)`**: Deterministic schema & cross-reference validator (also invoked by `@glassreef/studio-mcp`'s `glassreef_validate_blueprint` tool).
- **`compileGlassReefBlueprint(blueprint, options)`**: Deterministically compiles `glassreef-blueprint.yaml` into `agentgateway.yaml` (with `jwtAuth`, HTTP `extAuthz` OAuth token swap, and CEL `mcpAuthorization`), portable `--export-policy` JSON for BYO gateways, `glassreef-connect` manifest, and zero-secret static Hermes profile configs.
- **`resolveBlueprintBoardMap(blueprint, liveBoards, overrides)`**: Maps logical blueprint board slugs (`rd-lab`) to live Hermes Kanban board slugs (`lab-candidates`) via exact match, normalized `aliases`, primary fallback, and per-server user overrides.
- **`getServerBoardOverrides(serverId)` / `setServerBoardOverride(serverId, blueprintSlug, liveSlug)`**: Stores per-server board bindings under `glassreef.blueprint.boards.<serverId>`, automatically wiped by `TenantGuard.purgeServerTenant()` when a server is deleted.
- **`resolveBlueprintRoom(blueprint, roomId, liveRooms)`**: Resolves distinct live rooms (preventing fallback duplication when a live server has only one room).
- **`resolveBlueprintOrchestratorProfile(blueprint, liveProfiles)`**: Resolves the `primaryOrchestrator` profile across custom live profile names.

---

## Validation Rules

1. Every `boards[].slug` referenced in `uiComposition.topStrip.loopStages` must exist in `hermesBackend.boards` (and degrade gracefully via `resolveBlueprintBoardMap` if a live server exposes a subset or renamed boards).
2. Every `rooms[].members` and `routines[].targetProfile` must exist in `hermesBackend.profiles`.
3. At most one board may declare `primary: true`.
4. Every blueprint should ship a matching offline preset in `packages/glassreef-core/src/lib/demo/demo-catalog.ts`, while keeping all synthetic demo telemetry and fallback reports strictly gated behind `server.isDemo === true`.
5. Every `connectors[].id` must be unique with a non-empty `provider`; every `governance.profiles.<name>` must exist in `hermesBackend.profiles`; connector IDs referenced in `governance.profiles.<name>.tools` must exist in `connectors[]` (or `*`), and `destructive` tool access without `requireApproval` emits a warning.
