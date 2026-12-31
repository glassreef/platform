# GlassReef Blueprint Specification (`glassreef.dev/v1`)

A **GlassReef Blueprint** (`apiVersion: glassreef.dev/v1`) declaratively defines a multi-agent workspace topology—pairing **GlassReef Control Plane** agent profiles (`SOUL.md` personas, model tiers, tool policies), Kanban boards & deterministic gate policies, Markdown `SKILL.md` runbooks, scheduled cron routines, and multi-agent War Rooms with the **GlassReef Web Command Center** (`apps/glassreef-web`).

Starter packs in [`glassreef/control-plane/blueprints/*.yaml`](https://github.com/glassreef/control-plane/tree/main/blueprints) (`software-factory.yaml`, `business-gtm-cos.yaml`, `product-design-cos.yaml`) can be bootstrapped atomically from the UI or authored via the AI Blueprint Architect Interview.

---

## 1. Control Plane Blueprint Schema (`glassreef.dev/v1`)

```yaml
apiVersion: glassreef.dev/v1
kind: GlassReefBlueprint
id: software-factory
name: GlassReef Software Factory
tagline: Board-first autonomous engineering factory with strict QA & evidence gates.
default_workspace_mode: factory

gate_policy:
  mode: strict_software_factory
  require_body_for_start: true
  require_evidence_for_review: true
  require_review_before_done: true
  require_qa_pass_for_done: true

profiles:
  - name: reef
    display_name: GlassReef
    model: fast # Portable tier alias resolved to GLASSREEF_FAST_MODEL / GLASSREEF_PRO_MODEL
    description: Software Factory Orchestrator — coordinates R&D, Architecture, Build, QA, and Retro.
    soul: |
      # GlassReef — Software Factory Orchestrator
      Turn user goals into bounded, verifiable Kanban cards, enforce --frozen paths,
      dispatch work to Architect/Runner/QA, and gate risky rollouts via human approval.
  - name: factory-architect
    display_name: Architect
    model: fast
    description: Spec & Systems Architect — authors bounded contracts and acceptance criteria.
    soul: |
      # Architect
      Author falsifiable acceptance criteria, contract specs, and --frozen path lists.
  - name: factory-runner
    display_name: Runner
    model: fast
    description: Bounded Software Engineer — executes one verifiable change per card.
    soul: |
      # Runner
      Implement one surgical change per card, attach sandbox test evidence, and move to review.
  - name: factory-qa
    display_name: QA
    model: fast
    description: Independent QA Verifier — classifies SAFETY vs LIVENESS findings.
    soul: |
      # QA
      Perform blind verification of build evidence and issue binary PASS/FAIL verdicts.

boards:
  - slug: glassreef
    name: GlassReef Factory
    description: Bounded software delivery board gated by evidence checks and independent QA.
    columns: [triage, todo, ready, running, review, blocked, done]
  - slug: rd-lab
    name: R&D Lab Candidates
    description: Weekly R&D spikes, architecture proposals, and retro improvements.
    columns: [triage, todo, ready, running, review, blocked, done]

skills:
  - name: factory-spec-intake
    category: intake
    description: Capture outcome, scope, non-goals, --frozen paths, and executable acceptance criteria.
    content: |
      # Factory Spec Intake
      1. Define bounded outcome & non-goals.
      2. List --frozen paths.
      3. Stage structured Kanban cards.

cron_jobs:
  - id: cron-self-review
    name: Self-Review Skill Curator
    schedule: "0 */6 * * *"
    profile: reef
    prompt: Review recent sessions and propose or refine procedural skills in the Skills Registry.
    paused: false
  - id: cron-daily-retro
    name: Daily Factory Retro
    schedule: "0 8 * * *"
    profile: reef
    prompt: Summarize board velocity, QA pass rate, and open incidents into the Daily Retro room.
    paused: false

rooms:
  - room_id: war-room
    name: Factory War Room
    participants: [reef, factory-architect, factory-runner, factory-qa]
  - room_id: daily-retro
    name: Daily Factory Retro
    participants: [reef, factory-qa]
```

---

## 2. Client-Side Blueprint Resolution & Policy Compilation (`@glassreef/core`)

`@glassreef/core` includes client-side blueprint validation, live server slug mapping, and `agentgateway.dev` policy compilation (`packages/glassreef-core/src/lib/blueprint/blueprint.ts` and `compiler.ts`):

- **`validateGlassReefBlueprint(blueprint)`**: Deterministic schema & cross-reference validator checking board slugs, room member profile references, routine targets, unique connector IDs, and risk-tier approval rules.
- **`compileGlassReefBlueprint(blueprint, options)`**: Compiles declarative `connectors` and `governance` rules into ready-to-run `agentgateway.yaml` (RS256 JWKS `jwtAuth` + per-profile CEL `mcpAuthorization` rules) as well as a gateway-agnostic `PortableGovernanceManifest` (`glassreef.governance/v1`) for enterprise BYO gateways (AWS AgentCore Gateway, Azure APIM, Kong AI, Envoy Agent Router, LiteLLM).
- **`resolveBlueprintBoardMap(blueprint, liveBoards, overrides)`**: Maps logical blueprint board slugs (`rd-lab`) onto live Control Plane board slugs via exact match, normalized `aliases`, primary fallback, and per-server overrides (`glassreef.blueprint.boards.<serverId>`, wiped automatically by `TenantGuard.purgeServerTenant()`).
- **`resolveBlueprintRoom(blueprint, roomId, liveRooms)`** & **`resolveBlueprintOrchestratorProfile(blueprint, liveProfiles)`**: Resolve live War Rooms and the primary orchestrator profile cleanly across custom workspace configurations.

---

## 3. Validation Invariants

1. Every `boards[].slug` referenced by UI loop stages must exist in the blueprint's declared `boards` list.
2. Every room member and routine target profile must exist in `profiles`.
3. At most one board may declare `primary: true`.
4. All synthetic demo metrics and offline world fixtures must stay strictly gated behind `server.isDemo === true`.
5. Destructive connector tools without explicit `requireApproval` emit a deterministic validation warning; server-side `gates.py` and `langgraph_engine.py` enforce transition guards and HITL `interrupt()` checkpoints independently of the client UI.
