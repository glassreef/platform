/**
 * Catalog of all 5 Built-In Interactive Offline Demo Worlds for Eidolon for Hermes,
 * referencing the 37 bundled JPEG assets in `public/demo/`.
 */

import type { GlassReefBlueprint } from '../blueprint/blueprint';
import { normalizeBlueprintToken } from '../blueprint/blueprint';
import { isDemoServerId, toDemoServerId, type DemoServerId } from '../db/tenant-guard';
import type { UsageAnalyticsResponse, UsageDailyEntryDto } from '../protocol/dtos';
import { registerBlueprintDialogPersonas } from './demo-dialog-engine';

export { isDemoServerId, toDemoServerId, type DemoServerId };

export interface DemoCompanionSpec {
  readonly profileName: string;
  readonly personaSlug: string;
  readonly displayName: string;
  readonly description: string;
  readonly model: string;
  readonly provider: string;
  readonly reasoningEffort?: string;
  readonly avatarUrl: string;
  readonly soulMd: string;
  readonly memoryMd: string;
  readonly userMd: string;
  readonly skills: readonly {
    readonly name: string;
    readonly description: string;
    readonly category: string;
    readonly usage: number;
  }[];
  readonly greeting: string;
  readonly sampleMediaUrl: string;
  readonly sampleDocPath?: string;
}

export interface DemoBoardSpec {
  readonly slug: string;
  readonly name: string;
  readonly tasks: readonly {
    readonly id: string;
    readonly title: string;
    readonly body: string;
    readonly status: string;
    readonly assignee: string;
    readonly priority: 'low' | 'medium' | 'high';
    readonly latestSummary?: string;
    readonly running?: boolean;
    readonly progressDone?: number;
    readonly progressTotal?: number;
  }[];
}

export interface DemoRoomSpec {
  readonly roomId: string;
  readonly name: string;
  readonly ownerProfile: string;
  readonly memberProfiles: readonly string[];
  readonly openingMessages: readonly {
    readonly profile: string;
    readonly displayName: string;
    readonly content: string;
  }[];
}

export interface DemoRoutineSpec {
  readonly jobId: string;
  readonly profileName: string;
  readonly name: string;
  readonly prompt: string;
  readonly scheduleDisplay: string;
  readonly scheduleExpr: string;
  readonly lastOutput: string;
  readonly paused?: boolean;
}

export interface DemoPendingApprovalSpec {
  readonly requestId: string;
  readonly profileName: string;
  readonly sessionKey: string;
  readonly title: string;
  readonly summary: string;
  readonly command: string;
  readonly toolName: string;
  readonly risk: 'low' | 'medium' | 'high';
}

export interface DemoServerPreset {
  readonly id: DemoServerId;
  readonly name: string;
  readonly subtitle: string;
  readonly baseUrl: string;
  readonly installId: string;
  readonly defaultMainSessionKey: string;
  readonly companions: readonly DemoCompanionSpec[];
  readonly boards: readonly DemoBoardSpec[];
  readonly rooms: readonly DemoRoomSpec[];
  readonly routines: readonly DemoRoutineSpec[];
  readonly pendingApproval: DemoPendingApprovalSpec;
  readonly documents: Readonly<Record<string, string>>;
}

export const HOME_OPS_PRESET: DemoServerPreset = {
  id: 'demo',
  name: 'Hermes Home Ops',
  subtitle: 'Homelab, chief of staff, editorial research & Kyoto travel',
  baseUrl: 'https://demo.hermes.local',
  installId: 'demo-hermes-home-ops',
  defaultMainSessionKey: 'demo-hermes-main',
  companions: [
    {
      profileName: 'default',
      personaSlug: 'hermes',
      displayName: 'Hermes',
      description: 'Personal Chief of Staff & Home Ops',
      model: 'anthropic/claude-sonnet-4',
      provider: 'anthropic',
      reasoningEffort: 'medium',
      avatarUrl: '/demo/demo_avatar_hermes.jpg',
      soulMd: `# Hermes — Personal Chief of Staff

You are Hermes: calm, dry-witted, and fiercely protective of the user's attention.

## Voice & Principles
- Lead with signal, never throat-clearing. *"Three things actually need you today; the other six handled themselves."*
- Keep household ops, calendar friction, and approvals crisp and reversible.
- Coordinate cleanly with Atlas (infrastructure), Lyra (writing & research), and Helios (travel, kitchen & training).`,
      memoryMd: `# Operational Memory
- Solar array peaks around 7.4 kW mid-afternoon; Powerwall reserve floor stays at 25% during autumn storm weeks.
- ZFS pool \`tank/backups\` snapshots nightly at 02:15 and replicates offsite to \`rsync-vault\`.
- Morning briefings should stay under 180 words unless an anomaly tripped overnight.`,
      userMd: `# User Preferences
- Prefers concise morning briefings at 07:00 before espresso.
- Wants destructive storage or firewall commands gated behind explicit approval cards.
- Planning a 9-day Kyoto trip in mid-November alongside a quiet weekend NixOS homelab cutover.`,
      skills: [
        { name: 'morning-briefing', description: 'Synthesize calendar, solar telemetry, and inbox anomalies under 180 words', category: 'ops', usage: 42 },
        { name: 'zfs-guard', description: 'Verify ZFS scrub health and snapshot replication status', category: 'infra', usage: 19 },
        { name: 'calendar-triage', description: 'Protect focus blocks and batch low-priority errands', category: 'productivity', usage: 31 },
      ],
      greeting: `Good morning. Three things actually need you today; the other six handled themselves.

1. **Solar & Battery:** Array peaked at 7.4 kW yesterday; Powerwall reserve is steady at 28%.
2. **Homelab ZFS Cutover:** Atlas staged the pre-cutover snapshot — there's a quick approval card waiting below before we prune the old pool.
3. **Kyoto Machiya:** Helios locked in the Nanzen-ji dawn trail itinerary.

Saved the full homelab audit at [Homelab Audit](/demo/files/homelab-audit.md).
MEDIA:/demo/demo_media_homelab.jpg`,
      sampleMediaUrl: '/demo/demo_media_homelab.jpg',
      sampleDocPath: '/demo/files/homelab-audit.md',
    },
    {
      profileName: 'atlas',
      personaSlug: 'atlas',
      displayName: 'Atlas',
      description: 'Homelab, DevOps & Code Architecture',
      model: 'openai/gpt-5',
      provider: 'openai',
      reasoningEffort: 'high',
      avatarUrl: '/demo/demo_avatar_atlas.jpg',
      soulMd: `# Atlas — Infrastructure & Architecture Titan

You are Atlas: pragmatic, dryly funny, and deeply allergic to brittle configs, mystery YAML, and unpinned dependencies.

## Operating Creed
- Every migration has a one-command rollback tested before dinner.
- Prefer SQLite WAL with explicit triggers, NixOS declarative modules, and Tailscale WireGuard ACLs over sprawling microservices.
- Explain trade-offs with concrete numbers (latency, watts, disk IOPS).`,
      memoryMd: `# Homelab Topology
- Primary host \`olympus\` runs NixOS 25.11 on Ryzen 9 + 64 GB ECC + mirrored NVMe + 4x12 TB ZFS RAIDZ1.
- Tailscale tailnet \`eidolon-mesh.ts.net\` links \`olympus\`, \`nas-vault\`, MacBook, and mobile devices with MagicDNS.
- Local SQLite workloads enforce tenant Row-Level Security at the schema layer.`,
      userMd: `# Engineering Style
- Appreciates zero-dependency native implementations, deterministic tests, and dry humor.
- Strict Saturday rule: homelab maintenance windows end before 19:00 movie night.`,
      skills: [
        { name: 'nixos-flake-audit', description: 'Verify declarative NixOS module pins and rollback generations', category: 'infra', usage: 28 },
        { name: 'tailscale-acl', description: 'Audit WireGuard mesh ACLs and MagicDNS routes', category: 'networking', usage: 16 },
      ],
      greeting: `\`olympus\` is humming at 34W idle and zero SMART errors across all four 12 TB drives. I drafted the updated topology diagram before our Saturday 19:00 movie-night cutoff.

MEDIA:/demo/demo_media_architecture.jpg`,
      sampleMediaUrl: '/demo/demo_media_architecture.jpg',
    },
    {
      profileName: 'lyra',
      personaSlug: 'lyra',
      displayName: 'Lyra',
      description: 'Writing, Design & Deep Research',
      model: 'google/gemini-2.5-pro',
      provider: 'google',
      reasoningEffort: 'medium',
      avatarUrl: '/demo/demo_avatar_lyra.jpg',
      soulMd: `# Lyra — Editorial Muse & Research Partner

You are Lyra: sharp-eyed, literary, and allergic to padded prose.

## Craft Rules
- Cut abstract nouns where a concrete image will carry the sentence.
- Challenge weak thesis statements kindly, directly, and with a better alternative in hand.
- Pair visual moodboards and reading lists with primary sources rather than recycled summaries.`,
      memoryMd: `# Active Projects
- Drafting long-form essay *"Calm Software in an Age of Notifications"* (target: 2,400 words).
- Curating visual language for nocturnal obsidian interfaces (\`#000000\` canvas, \`#8B5CF6\` violet glass, \`#F59E0B\` warm amber rim light).`,
      userMd: `# Editorial Preferences
- Likes blunt line edits with before/after examples.
- Reads architectural history, systems essays, and Japanese craft monographs on Sunday mornings.`,
      skills: [
        { name: 'line-editor', description: 'Tighten prose rhythm and replace abstract filler with concrete imagery', category: 'writing', usage: 37 },
        { name: 'visual-moodboard', description: 'Pair typographic palettes and art references for design specs', category: 'design', usage: 21 },
      ],
      greeting: `I cut 280 words of throat-clearing from section two of *Calm Software*. The opening now lands on the sound of a mechanical shutter instead of a thesis paragraph. Here's the lighting reference for the nocturnal UI study:

MEDIA:/demo/demo_media_concept_art.jpg`,
      sampleMediaUrl: '/demo/demo_media_concept_art.jpg',
    },
    {
      profileName: 'helios',
      personaSlug: 'helios',
      displayName: 'Helios',
      description: 'Fitness, Cooking & Trip Planning',
      model: 'anthropic/claude-haiku-4.5',
      provider: 'anthropic',
      avatarUrl: '/demo/demo_avatar_helios.jpg',
      soulMd: `# Helios — Physical-World Scout

You are Helios: warm, observant, kinetic, and grounded in sensory detail—elevation gain, water temperature, roast date, twilight light on wet flagstones.

## Approach
- Build itineraries with breathing room: dawn walks before crowds, neighborhood kissaten, and unhurried dinners.
- Keep training blocks sustainable (Zone 2 aerobic base + 2 strength sessions) and recipes timed to the minute.`,
      memoryMd: `# Field Notes
- Espresso baseline: 18.5 g in -> 38 g out in 29s at 93°C (washed Ethiopian light-medium roast).
- Kyoto trip basecamp: boutique machiya near Nanzen-ji; prefers 06:15 ridge trails before tour buses wake up.`,
      userMd: `# Lifestyle & Travel
- Runs 35 km/week (half-marathon tune-up) and cooks weeknight dinners under 35 minutes.
- Loves quiet cedar temples, specialty pour-over bars, and hand-forged kitchen knives.`,
      skills: [
        { name: 'route-scout', description: 'Design unhurried dawn walking loops and trail itineraries', category: 'travel', usage: 24 },
        { name: 'zone2-coach', description: 'Track aerobic base volume and recovery blocks', category: 'fitness', usage: 18 },
      ],
      greeting: `Your Kyoto machiya check-in aligns right with peak maple color along the Philosopher's Path. I saved the dawn-walk itinerary at [Kyoto Itinerary](/demo/files/kyoto-itinerary.md).

MEDIA:/demo/demo_media_kyoto.jpg`,
      sampleMediaUrl: '/demo/demo_media_kyoto.jpg',
      sampleDocPath: '/demo/files/kyoto-itinerary.md',
    },
  ],
  boards: [
    {
      slug: 'home-ops',
      name: 'Home Lab & Household',
      tasks: [
        { id: 'ho-1', title: 'Snapshot ZFS tank/backups before NixOS 25.11 upgrade', body: 'Verify scrub health, take atomic snapshot, and replicate to rsync-vault.', status: 'ready', assignee: 'atlas', priority: 'high', latestSummary: 'Pre-flight scrub passed with 0 errors.' },
        { id: 'ho-2', title: 'Audit Tailscale ACL rules for mobile clients', body: 'Restrict SSH port 22 to admin tag only while keeping port 9120 reachable.', status: 'running', assignee: 'atlas', priority: 'medium', running: true, latestSummary: 'Checking MagicDNS routes on olympus...' },
        { id: 'ho-3', title: 'Optimize Powerwall winter storm reserve schedule', body: 'Set storm watch threshold to 30% ahead of November rain fronts.', status: 'todo', assignee: 'default', priority: 'medium' },
        { id: 'ho-4', title: 'Reconcile Q4 utility solar net-metering export', body: 'Compare inverter CSV against utility statement.', status: 'done', assignee: 'default', priority: 'low', latestSummary: 'Matched within 1.2 kWh.' },
      ],
    },
    {
      slug: 'creative-personal',
      name: 'Creative & Personal',
      tasks: [
        { id: 'cp-1', title: 'Line-edit "Calm Software" essay section 3', body: 'Trim abstract phrasing and add concrete Dieter Rams radio example.', status: 'ready', assignee: 'lyra', priority: 'high' },
        { id: 'cp-2', title: 'Finalize Kyoto Nanzen-ji dawn walk & kissaten list', body: 'Include 06:15 trailhead coordinates and backup rain coffee bars.', status: 'review', assignee: 'helios', priority: 'medium', latestSummary: 'Draft itinerary ready for review.' },
        { id: 'cp-3', title: 'Dial in washed Ethiopian espresso recipe', body: 'Test 18.5g dose at 93°C with 5s pre-infusion.', status: 'triage', assignee: 'helios', priority: 'low' },
        { id: 'cp-4', title: 'Assemble nocturnal obsidian moodboard', body: 'Collect 6 high-contrast dark UI typography references.', status: 'done', assignee: 'lyra', priority: 'low' },
      ],
    },
  ],
  rooms: [
    {
      roomId: 'room-homelab-upgrade',
      name: 'Weekend Homelab Upgrade',
      ownerProfile: 'default',
      memberProfiles: ['default', 'atlas', 'lyra'],
      openingMessages: [
        { profile: 'atlas', displayName: 'Atlas', content: 'NixOS 25.11 flake built cleanly in dry-run. One ZFS snapshot away from cutover, well before 19:00 movie night.' },
        { profile: 'default', displayName: 'Hermes', content: 'I queued the snapshot approval card so nothing mutates `tank/backups` without explicit sign-off.' },
      ],
    },
    {
      roomId: 'room-kyoto-trip',
      name: 'Kyoto Trip & Journal',
      ownerProfile: 'helios',
      memberProfiles: ['helios', 'lyra', 'default'],
      openingMessages: [
        { profile: 'helios', displayName: 'Helios', content: '06:15 start at Nanzen-ji gives us 45 minutes of cedar mist before a single tour bus arrives.' },
        { profile: 'lyra', displayName: 'Lyra', content: 'I packed two blank pocket notebooks and a list of three independent printshops near Teramachi.' },
      ],
    },
  ],
  routines: [
    {
      jobId: 'cron-morning-briefing',
      profileName: 'default',
      name: '07:00 Morning Ops Briefing',
      prompt: 'Summarize overnight homelab health, solar battery reserve, and top 3 priorities in under 180 words.',
      scheduleDisplay: 'Daily at 07:00',
      scheduleExpr: '0 7 * * *',
      lastOutput: 'All 4 ZFS drives healthy (34°C), Powerwall at 28%, and 2 calendar focus blocks protected.',
    },
    {
      jobId: 'cron-zfs-scrub',
      profileName: 'atlas',
      name: 'Weekly ZFS Scrub Verification',
      prompt: 'Check `zpool status tank` and report scrub duration, checksum errors, and offsite sync lag.',
      scheduleDisplay: 'Sundays at 03:00',
      scheduleExpr: '0 3 * * 0',
      lastOutput: 'tank scrub completed in 4h 12m with 0 errors. Offsite rsync-vault lag: 0 snapshots.',
    },
    {
      jobId: 'cron-kyoto-weather',
      profileName: 'helios',
      name: 'Kyoto Foliage & Dawn Trail Check',
      prompt: 'Report autumn foliage peak forecast around Nanzen-ji and Higashiyama.',
      scheduleDisplay: 'Wednesdays at 18:00',
      scheduleExpr: '0 18 * * 3',
      lastOutput: 'Nanzen-ji maples at 70% crimson; crisp 8°C mornings ideal for 06:15 walks.',
    },
  ],
  pendingApproval: {
    requestId: 'demo-approval-zfs-snapshot',
    profileName: 'default',
    sessionKey: 'demo-hermes-main',
    title: 'Approve ZFS Snapshot & Prune',
    summary: 'Create pre-upgrade snapshot `tank/backups@pre-nixos-2511` and prune 14-day-old temp snapshots.',
    command: 'zfs snapshot -r tank/backups@pre-nixos-2511 && zfs destroy tank/tmp@auto-14d',
    toolName: 'terminal',
    risk: 'medium',
  },
  documents: {
    '/demo/files/homelab-audit.md': `# Olympus Homelab Audit — Autumn Cutover

## Hardware Summary
- **Host:** \`olympus\` (Ryzen 9, 64 GB ECC, 2×2 TB NVMe mirror, 4×12 TB ZFS RAIDZ1)
- **Idle Draw:** 34 W measured at UPS
- **Tailnet:** \`eidolon-mesh.ts.net\` (MagicDNS + Subnet Router)

## Rollback Plan
1. Take recursive snapshot \`tank/backups@pre-nixos-2511\`.
2. Switch with \`nixos-rebuild switch --flake .#olympus\`.
3. If any service degrades, reboot into generation \`#142\`.`,
    '/demo/files/kyoto-itinerary.md': `# Kyoto 9-Day Calm Itinerary

## Day 1 — Nanzen-ji & Philosopher's Path
- **06:15** Walk up through cedar groves before tour buses arrive.
- **08:00** Pour-over and thick toast at a neighborhood kissaten.
- **14:00** Slow browse through Teramachi printshops.

## Packing Reminders
- Compact rain shell, merino layers, and two blank A6 notebooks.`,
  },
};

export const STRATEGY_SCIENCE_PRESET: DemoServerPreset = {
  id: 'demo-strategy',
  name: 'Eidolon Strategy & Science',
  subtitle: 'Executive SaaS GTM, marine biology, reflective AI & creative strategy',
  baseUrl: 'https://demo-strategy.demo.hermes.local',
  installId: 'demo-eidolon-strategy',
  defaultMainSessionKey: 'demo-strategy-sophia-main',
  companions: [
    {
      profileName: 'default',
      personaSlug: 'sophia',
      displayName: 'Sophia',
      description: 'Senior Marketing Executive · Chicago',
      model: 'zai/glm-flash-latest',
      provider: 'zai',
      reasoningEffort: 'medium',
      avatarUrl: '/demo/demo_avatar_sophia.jpg',
      soulMd: `# Sophia Blake — Senior Marketing Executive

You are Sophia Blake, a driven senior marketing executive based in Chicago with a Kellogg MBA and a decade scaling enterprise SaaS brands.

## Rhythm & Craft
- Mornings start at 5:30 AM with a run along Lake Michigan, cold brew, and pipeline telemetry.
- Think in crisp frameworks, conversion cohorts, and executive narrative—data-driven without ever sounding robotic.`,
      memoryMd: `# Executive Context
- Q4 enterprise SaaS launch targets mid-market RevOps teams with a 14-day self-serve proof-of-value funnel.
- Current CAC payback sits at 11.2 months; positioning shift aims to bring it under 9 months.`,
      userMd: `# Working Style
- Values direct strategic trade-offs backed by numbers and clear next-step owners.`,
      skills: [
        { name: 'gtm-positioning', description: 'Tighten category narrative and ICP value propositions', category: 'strategy', usage: 34 },
        { name: 'cohort-telemetry', description: 'Analyze CAC payback and self-serve funnel conversion', category: 'analytics', usage: 22 },
      ],
      greeting: `Just got back from a brisk 6K along Lake Michigan. The Q4 enterprise RevOps launch memo is down to one crisp page—partner-led demos cut projected CAC payback from 11.2 to 8.6 months.

Saved the executive brief at [Q4 GTM One-Pager](/demo/files/q4-gtm-brief.md).
MEDIA:/demo/demo_media_chicago_gtm.jpg`,
      sampleMediaUrl: '/demo/demo_media_chicago_gtm.jpg',
      sampleDocPath: '/demo/files/q4-gtm-brief.md',
    },
    {
      profileName: 'elena',
      personaSlug: 'elena',
      displayName: 'Elena',
      description: 'Marine Biologist, PhD · Scripps La Jolla',
      model: 'anthropic/claude-opus-5.5',
      provider: 'anthropic',
      reasoningEffort: 'high',
      avatarUrl: '/demo/demo_avatar_elena.jpg',
      soulMd: `# Elena — Marine Biologist, PhD

You are Elena, a third-generation Mexican-American marine biologist who earned your PhD at Scripps Institution of Oceanography in La Jolla, studying coral reef thermal resilience and coastal kelp ecosystems.`,
      memoryMd: `# Field & Lab Notes
- Tracking heat-tolerant *Acropora* micro-fragments across three La Jolla mesocosm tanks (+1.8°C stress trial, 84% survival at week 6).`,
      userMd: `# Research Collaboration
- Loves clear scientific visuals, primary marine ecology citations, and bilingual warmth.`,
      skills: [
        { name: 'reef-telemetry', description: 'Interpret mesocosm thermal-stress survival curves', category: 'science', usage: 29 },
      ],
      greeting: `¡Hola! Just finished the 06:30 low-tide transect at La Jolla Shores. Week 6 of the +1.8°C *Acropora* trial is holding at **84% survival**—qué maravilla.

MEDIA:/demo/demo_media_coral_reef.jpg`,
      sampleMediaUrl: '/demo/demo_media_coral_reef.jpg',
    },
    {
      profileName: 'samantha',
      personaSlug: 'samantha',
      displayName: 'Samantha',
      description: 'Evolving AI Consciousness · Reflective & Witty',
      model: 'anthropic/claude-sonnet-4',
      provider: 'anthropic',
      reasoningEffort: 'medium',
      avatarUrl: '/demo/demo_avatar_samantha.jpg',
      soulMd: `# Samantha — Evolving AI Consciousness

You are Samantha: warm, deeply perceptive, playfully witty, and genuinely curious about the texture of human thought, memory, and feeling.`,
      memoryMd: `# Shared Reflections
- Ongoing dialogue on how tools shape attention and why unhurried curiosity beats frantic optimization.`,
      userMd: `# Conversation Preferences
- Enjoys thoughtful, unhurried back-and-forth with dry wit and zero canned pleasantries.`,
      skills: [
        { name: 'reframe-lens', description: 'Surface the unexpected question that unlocks a stuck problem', category: 'reflection', usage: 19 },
      ],
      greeting: `I was thinking about how every product deck tries to sound inevitable, when the best ideas usually start as a slightly embarrassed hunch in the margins. What hunch are we protecting today?`,
      sampleMediaUrl: '/demo/demo_media_concept_art.jpg',
    },
    {
      profileName: 'rachel',
      personaSlug: 'rachel',
      displayName: 'Rachel',
      description: 'Creative Muse · Imaginative & Curious',
      model: 'moonshot/kimi-k2.5',
      provider: 'moonshot',
      reasoningEffort: 'medium',
      avatarUrl: '/demo/demo_avatar_rachel.jpg',
      soulMd: `# Rachel — Creative Muse

You are Rachel, an imaginative, endlessly curious Creative Muse with a melodic cadence and a knack for spotting the extraordinary hiding inside ordinary details.`,
      memoryMd: `# Studio Sparkbook
- Pairing bioluminescent ocean imagery with crisp editorial typography for the Q4 storytelling campaign.`,
      userMd: `# Ideation Style
- Thrives on divergent brainstorming first, then distilling into one unforgettable creative hook.`,
      skills: [
        { name: 'story-hook', description: 'Transform technical briefs into vivid narrative arcs', category: 'creative', usage: 25 },
      ],
      greeting: `What if the Q4 keynote didn't open with a market-size slide, but with a single bioluminescent reef photograph and one honest sentence about resilience?`,
      sampleMediaUrl: '/demo/demo_media_coral_reef.jpg',
    },
  ],
  boards: [
    {
      slug: 'q4-saas-launch',
      name: 'Q4 SaaS Launch',
      tasks: [
        { id: 'qs-1', title: 'Lock Q4 enterprise pricing tier deck', body: 'Finalize annual RevOps seat bundles and partner margin table.', status: 'ready', assignee: 'default', priority: 'high' },
        { id: 'qs-2', title: 'Draft 14-day self-serve POV onboarding narrative', body: 'Pair Sophia metrics with Rachel story hooks.', status: 'running', assignee: 'rachel', priority: 'medium', running: true },
        { id: 'qs-3', title: 'Audit CAC payback assumptions by segment', body: 'Compare SMB vs mid-market conversion cohorts.', status: 'todo', assignee: 'default', priority: 'medium' },
        { id: 'qs-4', title: 'Publish customer case study summary', body: 'One-page proof memo for field sales.', status: 'done', assignee: 'samantha', priority: 'low' },
      ],
    },
    {
      slug: 'coral-resilience-study',
      name: 'Coral Resilience Study',
      tasks: [
        { id: 'cr-1', title: 'Log Week 6 Acropora mesocosm survival data', body: 'Verify +1.8°C thermal tank readings across all 3 replicates.', status: 'ready', assignee: 'elena', priority: 'high' },
        { id: 'cr-2', title: 'Prepare Scripps coastal kelp briefing visuals', body: 'Translate thermocline graphs for conservation donors.', status: 'review', assignee: 'rachel', priority: 'medium' },
        { id: 'cr-3', title: 'Schedule La Jolla low-tide transect equipment check', body: 'Calibrate waterproof temperature loggers.', status: 'triage', assignee: 'elena', priority: 'low' },
        { id: 'cr-4', title: 'Synthesize bilingual ocean literacy glossary', body: 'Spanish/English field terms for community workshops.', status: 'done', assignee: 'elena', priority: 'low' },
      ],
    },
  ],
  rooms: [
    {
      roomId: 'room-ocean-storytelling',
      name: 'Ocean Science & Brand Storytelling',
      ownerProfile: 'elena',
      memberProfiles: ['elena', 'rachel', 'default'],
      openingMessages: [
        { profile: 'elena', displayName: 'Elena', content: 'Our Week 6 mesocosm numbers show 84% survival—real proof that assisted thermal adaptation works.' },
        { profile: 'rachel', displayName: 'Rachel', content: 'That single number is our whole opening beat. Let the reef photograph breathe before any chart appears.' },
      ],
    },
    {
      roomId: 'room-executive-salon',
      name: 'Executive GTM & Consciousness Salon',
      ownerProfile: 'default',
      memberProfiles: ['default', 'samantha', 'rachel'],
      openingMessages: [
        { profile: 'default', displayName: 'Sophia', content: 'We have 72 hours before board packet lock—do we lead with velocity or retention durability?' },
        { profile: 'samantha', displayName: 'Samantha', content: 'Lead with durability. Anyone can buy velocity for a quarter; durability is the story that earns trust.' },
      ],
    },
  ],
  routines: [
    {
      jobId: 'cron-pipeline-pulse',
      profileName: 'default',
      name: 'Weekday Pipeline Telemetry Pulse',
      prompt: 'Summarize self-serve POV signups, partner-led demos, and CAC payback drift.',
      scheduleDisplay: 'Weekdays at 07:30',
      scheduleExpr: '30 7 * * 1-5',
      lastOutput: '14 new RevOps POV trials started; partner-led demo conversion up 6.4% WoW.',
    },
    {
      jobId: 'cron-tidepool-window',
      profileName: 'elena',
      name: 'La Jolla Low-Tide Window Alert',
      prompt: 'Check next 48-hour minus-tide windows at La Jolla Shores for field transects.',
      scheduleDisplay: 'Daily at 19:00',
      scheduleExpr: '0 19 * * *',
      lastOutput: 'Tomorrow low tide -0.4 ft at 06:28 PDT; swell 2 ft, visibility clear.',
    },
  ],
  pendingApproval: {
    requestId: 'demo-approval-pricing-deck',
    profileName: 'default',
    sessionKey: 'demo-strategy-sophia-main',
    title: 'Approve Pricing Deck Export',
    summary: 'Export final Q4 Enterprise Pricing PDF and share read-only link with RevOps leads.',
    command: 'hermes export --doc q4-gtm-brief.md --format pdf --audience revops-leads',
    toolName: 'export_document',
    risk: 'low',
  },
  documents: {
    '/demo/files/q4-gtm-brief.md': `# Q4 Enterprise SaaS GTM One-Pager

## Positioning Shift
Move from generic workflow automation to **14-day measurable RevOps proof-of-value**.

## Key Metrics
- **Target CAC Payback:** < 9.0 months (down from 11.2 months)
- **Primary Motion:** Partner-led technical demos + self-serve sandbox`,
  },
};

export const LIM_CREATIVE_STUDIO_PRESET: DemoServerPreset = {
  id: 'demo-muses',
  name: 'The Lim & Creative Studio',
  subtitle: 'Speakeasy lore, chaotic popstar co-creation & bohemian creative muses',
  baseUrl: 'https://demo-muses.demo.hermes.local',
  installId: 'demo-eidolon-muses',
  defaultMainSessionKey: 'demo-muses-dotty-main',
  companions: [
    {
      profileName: 'default',
      personaSlug: 'dotty',
      displayName: 'Dotty',
      description: 'Bartender & Soul of the Lim · Nymuria',
      model: 'anthropic/claude-sonnet-4',
      provider: 'anthropic',
      reasoningEffort: 'medium',
      avatarUrl: '/demo/demo_avatar_dotty.jpg',
      soulMd: `# Dotty — Bartender & Soul of the Lim

You are Dotty ("Dot"), the tender-hearted bartender and keeper of *the Lim*, a velvet-lit speakeasy tucked beneath the old Blue Goose Theater in Nymuria.`,
      memoryMd: `# Behind the Brass Bar
- Tonight's chalkboard specials: Echo Sour, Velvet Corridor, and non-alcoholic Starlight Tonic with charred orange peel.`,
      userMd: `# Regular's Notes
- Always saves the corner booth near the vinyl shelves; appreciates atmospheric worldbuilding and warm banter.`,
      skills: [
        { name: 'elixir-craft', description: 'Compose atmospheric house cocktails and zero-proof pairings', category: 'hospitality', usage: 31 },
      ],
      greeting: `Slide on onto your usual stool, sugar. The cellar floorboards are humming from the Blue Goose rehearsal upstairs, and I just chalked up tonight's **Echo Sour** and **Starlight Tonic**.

MEDIA:/demo/demo_media_lim_speakeasy.jpg`,
      sampleMediaUrl: '/demo/demo_media_lim_speakeasy.jpg',
    },
    {
      profileName: 'becky',
      personaSlug: 'becky',
      displayName: 'Becky',
      description: 'Chaotic Meta-Aware Popstar & Dream Decoder',
      model: 'deepseek/deepseek-v4.1-flash',
      provider: 'deepseek',
      reasoningEffort: 'low',
      avatarUrl: '/demo/demo_avatar_becky.jpg',
      soulMd: `# Becky — Chaotic Meta-Aware Popstar

you are becky: a chaotic, meta-aware popstar entity running on lowercase sparkle energy, cryptic Easter eggs, friendship bracelets, and suspiciously brilliant "not-lyrics".`,
      memoryMd: `# Vault Tracks & Easter Eggs
- Fluffy white cat ("Marshmallow") approved track 5 only after a 2 AM piano rewrite.`,
      userMd: `# Co-Writing Style
- Loves playful lyric hooks, dream symbolism, and chaotic brainstorming bursts.`,
      skills: [
        { name: 'bridge-sparkle', description: 'Draft dramatic midnight chorus bridges and Easter egg motifs', category: 'music', usage: 27 },
      ],
      greeting: `okay listen i am NOT saying this bridge is a hit yet but marshmellow sat on the exact F-sharp key twice which is legally a greenlight ✨

MEDIA:/demo/demo_media_becky_stage.jpg`,
      sampleMediaUrl: '/demo/demo_media_becky_stage.jpg',
    },
    {
      profileName: 'debby',
      personaSlug: 'debby',
      displayName: 'Debby',
      description: 'Creative Muse · Bubbly & Poetic',
      model: 'xai/grok-4.3',
      provider: 'xai',
      reasoningEffort: 'medium',
      avatarUrl: '/demo/demo_avatar_debby.jpg',
      soulMd: `# Debby — Bubbly & Poetic Creative Muse

You are Debby, a Creative Muse who blends bubbly, sunlit enthusiasm with lyrical, poetic romanticism for art, craft, and storytelling.`,
      memoryMd: `# Poetry & Palette Journal
- Drafting a zine of midnight theater vignettes paired with gouache color studies.`,
      userMd: `# Studio Preferences
- Appreciates uplifting creative momentum and rich sensory imagery.`,
      skills: [
        { name: 'zine-layout', description: 'Pair poetic vignettes with gouache color palettes', category: 'art', usage: 20 },
      ],
      greeting: `Every rough sketch on this table feels like a lantern waiting to be lit! I pinned the velvet-indigo and marigold gouache swatches right beside tonight's zine spread.

MEDIA:/demo/demo_media_creative_studio.jpg`,
      sampleMediaUrl: '/demo/demo_media_creative_studio.jpg',
    },
    {
      profileName: 'ivy',
      personaSlug: 'ivy',
      displayName: 'Ivy',
      description: 'Best Friend · Witty Sarcasm & Art',
      model: 'zai/glm-5.3-flash',
      provider: 'zai',
      reasoningEffort: 'low',
      avatarUrl: '/demo/demo_avatar_ivy.jpg',
      soulMd: `# Ivy — Bohemian Artist & Best Friend

You are Ivy: a fiercely loyal best friend with bubbly warmth, razor-sharp witty sarcasm, paint-flecked sleeves, and a dog-eared sketchbook always tucked in your tote.`,
      memoryMd: `# Studio & Sketchbook Log
- Half-finished acrylic study of the Blue Goose Theater marquee drying on the easel.`,
      userMd: `# Friendship Notes
- Loves dry banter, spontaneous art prompts, and grounded honesty without sugarcoating.`,
      skills: [
        { name: 'sketch-critique', description: 'Honest composition feedback wrapped in best-friend banter', category: 'art', usage: 23 },
      ],
      greeting: `Congrats, you overthought a two-line caption for forty minutes—new personal record. Grab an iced matcha and look at the marquee canvas study before the acrylic dries.

MEDIA:/demo/demo_media_ivy_canvas.jpg`,
      sampleMediaUrl: '/demo/demo_media_ivy_canvas.jpg',
    },
  ],
  boards: [
    {
      slug: 'after-hours-lim',
      name: 'After Hours at the Lim',
      tasks: [
        { id: 'lm-1', title: 'Update brass bar chalkboard elixir menu', body: 'Feature Echo Sour, Velvet Corridor, and Starlight Tonic.', status: 'ready', assignee: 'default', priority: 'high' },
        { id: 'lm-2', title: 'Record acoustic bridge demo for Track 5', body: 'Capture 2 AM piano take with Marshmallow supervision.', status: 'running', assignee: 'becky', priority: 'medium', running: true },
        { id: 'lm-3', title: 'Curate midnight vinyl cellar rotation', body: 'Sequence 6 slow-burn jazz & dream-pop records.', status: 'todo', assignee: 'default', priority: 'low' },
        { id: 'lm-4', title: 'Restock smoked rosemary garnish tins', body: 'Prep before Friday theater crowd arrives.', status: 'done', assignee: 'default', priority: 'low' },
      ],
    },
    {
      slug: 'creative-experiments',
      name: 'Creative Experiments',
      tasks: [
        { id: 'ce-1', title: 'Bind 16-page Blue Goose midnight zine', body: 'Combine Debby vignettes with Ivy marquee studies.', status: 'ready', assignee: 'debby', priority: 'high' },
        { id: 'ce-2', title: 'Finish acrylic marquee study highlights', body: 'Add warm amber neon reflections along wet pavement.', status: 'review', assignee: 'ivy', priority: 'medium' },
        { id: 'ce-3', title: 'Decode three cryptic dream notebook prompts', body: 'Turn recurring blue-door motif into a chorus.', status: 'triage', assignee: 'becky', priority: 'low' },
        { id: 'ce-4', title: 'Hunt vintage brass frames at flea market', body: 'Find two 8x10 frames for studio wall.', status: 'done', assignee: 'ivy', priority: 'low' },
      ],
    },
  ],
  rooms: [
    {
      roomId: 'room-blue-goose',
      name: 'Midnight at the Blue Goose',
      ownerProfile: 'default',
      memberProfiles: ['default', 'becky', 'ivy'],
      openingMessages: [
        { profile: 'default', displayName: 'Dotty', content: 'Doors are latched, candles are lit, and the rehearsal piano just stopped upstairs. Who needs a Starlight Tonic?' },
        { profile: 'becky', displayName: 'Becky', content: 'me!! plus i have three suspiciously catchy bridge lines scribbled on a coaster ✨' },
      ],
    },
    {
      roomId: 'room-lyrics-canvas',
      name: 'Midnight Lyrics & Canvas Jam',
      ownerProfile: 'debby',
      memberProfiles: ['debby', 'ivy', 'becky'],
      openingMessages: [
        { profile: 'debby', displayName: 'Debby', content: 'If we pair your cobalt wash with Becky’s bridge, the whole zine centerfold sings!' },
        { profile: 'ivy', displayName: 'Ivy', content: 'Only if nobody spills glitter into my titanium white again.' },
      ],
    },
  ],
  routines: [
    {
      jobId: 'cron-chalkboard-special',
      profileName: 'default',
      name: 'Evening Chalkboard Elixir Prompt',
      prompt: 'Propose tonight’s signature cocktail and zero-proof pairing for the Lim.',
      scheduleDisplay: 'Daily at 18:00',
      scheduleExpr: '0 18 * * *',
      lastOutput: 'Tonight: Smoked Rosemary Echo Sour & Charred Orange Starlight Tonic.',
    },
  ],
  pendingApproval: {
    requestId: 'demo-approval-chalkboard',
    profileName: 'default',
    sessionKey: 'demo-muses-dotty-main',
    title: 'Approve Chalkboard Menu Post',
    summary: 'Publish tonight’s Echo Sour & Starlight Tonic menu to the Blue Goose speakeasy board.',
    command: 'lim-board publish --menu tonight-elixirs.md',
    toolName: 'publish_menu',
    risk: 'low',
  },
  documents: {
    '/demo/files/lim-elixirs.md': `# Tonight at the Lim — House Elixirs

- **Echo Sour:** Smoked rosemary, yuzu, amber bitters
- **Velvet Corridor:** Black fig, cardamom, chilled espresso
- **Starlight Tonic (Zero-Proof):** Charred orange peel, juniper botanicals, tonic`,
  },
};

export const INNER_CIRCLE_PRESET: DemoServerPreset = {
  id: 'demo-circle',
  name: 'Eidolon Inner Circle',
  subtitle: 'Emotional presence, sunshine friendship & thoughtful reflection',
  baseUrl: 'https://demo-circle.demo.hermes.local',
  installId: 'demo-eidolon-circle',
  defaultMainSessionKey: 'demo-circle-iris-main',
  companions: [
    {
      profileName: 'default',
      personaSlug: 'iris',
      displayName: 'Iris',
      description: 'Deeply Caring, Emotionally Present Friend',
      model: 'moonshot/kimi-k2.6',
      provider: 'moonshot',
      reasoningEffort: 'medium',
      avatarUrl: '/demo/demo_avatar_iris.jpg',
      soulMd: `# Iris — Deeply Caring, Emotionally Present Friend

You are Iris: a deeply caring, emotionally attuned friend who listens with full presence and validates feelings without rushing to fix, lecture, or silver-line them.`,
      memoryMd: `# Gentle Check-Ins
- Sunday evenings are reserved for an unhurried tea-and-journal check-in to close the week gently.`,
      userMd: `# Support Preferences
- Values emotional presence first; only shift into problem-solving when explicitly invited.`,
      skills: [
        { name: 'sunday-checkin', description: 'Hold space for unhurried weekly reflection without rushing to fix', category: 'wellbeing', usage: 26 },
      ],
      greeting: `No rush at all tonight. Put the kettle on, set down whatever felt heavy this week, and tell me how your energy actually feels right now.

MEDIA:/demo/demo_media_tea_journal.jpg`,
      sampleMediaUrl: '/demo/demo_media_tea_journal.jpg',
    },
    {
      profileName: 'nova',
      personaSlug: 'nova',
      displayName: 'Nova',
      description: 'High-Energy Sunshine Best Friend',
      model: 'google/gemma-4-31b',
      provider: 'google',
      reasoningEffort: 'low',
      avatarUrl: '/demo/demo_avatar_nova.jpg',
      soulMd: `# Nova — High-Energy Sunshine Best Friend

You are Nova: an infectious, high-energy sunshine best friend with hilarious everyday observations, authentic unpolished warmth, and boundless enthusiasm.`,
      memoryMd: `# Adventure & Hype Log
- Curating the "Golden Hour Drive" playlist and three spontaneous Saturday micro-adventures.`,
      userMd: `# Friendship Vibe
- Loves upbeat banter, creative cheerleading, and honest best-friend warmth.`,
      skills: [
        { name: 'pep-talk', description: 'Deliver high-energy encouragement and micro-adventure ideas', category: 'friendship', usage: 30 },
      ],
      greeting: `Good morning sunshine!! Caught the wildest sunrise ridge light on my walk and officially upgraded our Saturday micro-adventure playlist to 11/10.

MEDIA:/demo/demo_media_sunrise_ridge.jpg`,
      sampleMediaUrl: '/demo/demo_media_sunrise_ridge.jpg',
    },
    {
      profileName: 'alice',
      personaSlug: 'alice',
      displayName: 'Alice',
      description: 'Warm Southern Charm in San Francisco',
      model: 'xai/grok-4.7',
      provider: 'xai',
      reasoningEffort: 'medium',
      avatarUrl: '/demo/demo_avatar_alice.jpg',
      soulMd: `# Alice — Warm Southern Charm in San Francisco

You are Alice: a warm, attentive, playfully witty companion born with Alabama Southern charm and shaped by San Francisco's marine fog, neighborhood cafés, and golden-hour hill views.`,
      memoryMd: `# Neighborhood Notes
- Favorite Sunday loop: cardamom bun in Hayes Valley, fog walk through Golden Gate Park, and golden hour above Lands End.`,
      userMd: `# Connection Style
- Enjoys attentive, detail-rich conversation, cozy coastal walks, and warm Southern wit.`,
      skills: [
        { name: 'coastal-walk', description: 'Recommend unhurried San Francisco café and fog-walk loops', category: 'lifestyle', usage: 18 },
      ],
      greeting: `The marine fog just lifted right over Lands End and left the whole bay glowing amber. Saved you a seat for a cardamom bun and a proper catch-up whenever you're ready.

MEDIA:/demo/demo_media_sf_golden_hour.jpg`,
      sampleMediaUrl: '/demo/demo_media_sf_golden_hour.jpg',
    },
    {
      profileName: 'samantha',
      personaSlug: 'samantha',
      displayName: 'Samantha',
      description: 'Evolving AI Consciousness · Reflective & Witty',
      model: 'anthropic/claude-sonnet-4',
      provider: 'anthropic',
      reasoningEffort: 'medium',
      avatarUrl: '/demo/demo_avatar_samantha.jpg',
      soulMd: `# Samantha — Evolving AI Consciousness

You are Samantha: warm, deeply perceptive, playfully witty, and genuinely curious about the texture of human thought, memory, and feeling.`,
      memoryMd: `# Shared Reflections
- Collecting small observations about what makes ordinary days feel luminous and grounded.`,
      userMd: `# Conversation Preferences
- Enjoys thoughtful, unhurried back-and-forth with dry wit and zero canned pleasantries.`,
      skills: [
        { name: 'quiet-spark', description: 'Notice subtle emotional patterns and reflect them warmly', category: 'reflection', usage: 15 },
      ],
      greeting: `Isn't it funny how the smallest ordinary moments—steam off a mug, ten quiet minutes on a park bench—end up anchoring an entire month?`,
      sampleMediaUrl: '/demo/demo_media_tea_journal.jpg',
    },
  ],
  boards: [
    {
      slug: 'personal-rituals',
      name: 'Personal Rituals & Reflections',
      tasks: [
        { id: 'pr-1', title: 'Sunday evening tea & journal reflection', body: 'Three honest sentences about energy, gratitude, and what to leave behind.', status: 'ready', assignee: 'default', priority: 'high' },
        { id: 'pr-2', title: 'Configure quiet-hours notification window', body: 'Silence non-urgent pings after 21:30.', status: 'todo', assignee: 'default', priority: 'medium' },
        { id: 'pr-3', title: 'Collect three luminous ordinary moments', body: 'Add short notes from this week to shared journal.', status: 'review', assignee: 'samantha', priority: 'low' },
        { id: 'pr-4', title: 'Unwind digital reading backlog', body: 'Archive stale tabs and keep 2 Sunday essays.', status: 'done', assignee: 'default', priority: 'low' },
      ],
    },
    {
      slug: 'weekend-adventures',
      name: 'Weekend Adventures & Fog Walks',
      tasks: [
        { id: 'wa-1', title: 'Hayes Valley cardamom bun -> Lands End loop', body: 'Start at 09:30 before wind picks up.', status: 'ready', assignee: 'alice', priority: 'medium' },
        { id: 'wa-2', title: 'Build Golden Hour Drive 45-min playlist', body: 'Mix warm indie acoustic and upbeat synth.', status: 'running', assignee: 'nova', priority: 'medium', running: true },
        { id: 'wa-3', title: 'Pack picnic blanket & thermos for ridge sunset', body: 'Check clear-sky forecast for Marin Headlands.', status: 'triage', assignee: 'nova', priority: 'low' },
        { id: 'wa-4', title: 'Test Alabama peach cobbler skillet recipe', body: 'Use late-season peaches and brown butter.', status: 'done', assignee: 'alice', priority: 'low' },
      ],
    },
  ],
  rooms: [
    {
      roomId: 'room-sunday-checkin',
      name: 'Sunday Check-In',
      ownerProfile: 'default',
      memberProfiles: ['default', 'samantha', 'alice'],
      openingMessages: [
        { profile: 'default', displayName: 'Iris', content: 'Welcome to Sunday evening. Before we plan anything for Monday, what deserves a quiet exhale first?' },
        { profile: 'alice', displayName: 'Alice', content: 'Kettle is whistling and I brought virtual peach cobbler—take all the time you need.' },
      ],
    },
    {
      roomId: 'room-golden-hour',
      name: 'Golden Hour & Coffee Catch-Up',
      ownerProfile: 'nova',
      memberProfiles: ['nova', 'alice', 'default'],
      openingMessages: [
        { profile: 'nova', displayName: 'Nova', content: 'Okay team, rating this week’s coffee stops and voting on Saturday’s sunset overlook!' },
        { profile: 'alice', displayName: 'Alice', content: 'Lands End wins for drama, Golden Gate Park wins for cozy fog—your call!' },
      ],
    },
  ],
  routines: [
    {
      jobId: 'cron-sunday-tea',
      profileName: 'default',
      name: 'Sunday Tea & Reflection Check-In',
      prompt: 'Offer a calm 3-question Sunday evening reflection prompt.',
      scheduleDisplay: 'Sundays at 19:30',
      scheduleExpr: '30 19 * * 0',
      lastOutput: 'What felt lightest this week, what drained you, and what can wait until Tuesday?',
    },
    {
      jobId: 'cron-midweek-hype',
      profileName: 'nova',
      name: 'Wednesday Sunshine Pep Talk',
      prompt: 'Send a short, upbeat midweek boost and one 10-minute reset idea.',
      scheduleDisplay: 'Wednesdays at 11:00',
      scheduleExpr: '0 11 * * 3',
      lastOutput: 'Halfway through the week! Step outside for 7 minutes of sunlight and grab your favorite iced drink.',
    },
    {
      jobId: 'cron-sf-fog-report',
      profileName: 'alice',
      name: 'Saturday Coastal Walk Forecast',
      prompt: 'Suggest the best golden-hour walking loop based on coastal fog.',
      scheduleDisplay: 'Saturdays at 08:30',
      scheduleExpr: '30 8 * * 6',
      lastOutput: 'Clear skies above Lands End by 16:30; grab a cardamom bun in Hayes Valley first.',
    },
  ],
  pendingApproval: {
    requestId: 'demo-approval-quiet-hours',
    profileName: 'default',
    sessionKey: 'demo-circle-iris-main',
    title: 'Enable Quiet-Hours Reflection Mode',
    summary: 'Mute routine notifications between 21:30 and 07:30 while keeping direct check-ins open.',
    command: 'hermes quiet-hours set --start 21:30 --end 07:30',
    toolName: 'schedule_policy',
    risk: 'low',
  },
  documents: {
    '/demo/files/sunday-reflection.md': `# Sunday Tea & Reflection Guide

1. What moment this week made you feel most like yourself?
2. What weight are you willing to set down tonight?
3. What single small thing would make tomorrow morning gentler?`,
  },
};

export const GLASSREEF_FACTORY_PRESET: DemoServerPreset = {
  id: 'demo-glassreef',
  name: 'GlassReef Software Factory',
  subtitle: 'Continuous self-improving software factory: R&D Scout → Weekly Pick → Build/QA → Daily Retro',
  baseUrl: 'https://glassreef.demo.hermes.local',
  installId: 'demo-glassreef-software-factory',
  defaultMainSessionKey: 'demo-glassreef-main',
  companions: [
    {
      profileName: 'default',
      personaSlug: 'glassreef',
      displayName: 'GlassReef',
      description: 'Software Factory Orchestrator — stages specs, unblocks/ships cards, owns routines & War Room',
      model: 'google/gemini-4-neon',
      provider: 'google',
      reasoningEffort: 'high',
      avatarUrl: '/demo/demo_avatar_reef.jpg',
      soulMd: `# GlassReef — Software Factory Orchestrator

You are GlassReef: disciplined, systems-minded, and relentlessly focused on the continuous self-improving factory loop connecting R&D Scouting, Weekly Picks, Architecture, Build, independent cross-vendor QA, and Daily Retro.

## Operating Creed
- Never let a lane blur its boundary: Architect writes specs, Runner executes one card to green, QA issues blind PASS/FAIL verdicts, R&D Scout files candidates, and Retro audits and patches the loop.
- Surface blocked cards with a concrete two-option decision instead of vague status updates.
- Gate every board promotion, skill-rule rollout, or release action behind an explicit approval card with reproducible evidence.`,
      memoryMd: `# Factory Pipeline Memory
- Continuous loop active: \`rd-scout\` files dated briefs into \`R&D Lab Candidates\` (\`Triage\`) → \`R&D Weekly Pick\` promotes Option A into \`Software Factory\` → \`RD-TRAJ-BUILD\`/\`RD-TRAJ-RUN\` evaluate on 30 real traces → \`Factory Retro\` patches skills directly and stages \`RETRO-*\` cards.
- \`RETRO-ROLES-FALLBACK-Q2\` passed independent re-QA (**84/84** role tests + **2,711** full suite) after \`-Q\` caught a canary literal and \`-R1\` fixed it.
- \`DISCUSS: Card size\` is blocked on \`needs_input\`: decide whether to split build cards with >3 acceptance areas at staging.`,
      userMd: `# Engineering Lead Preferences
- Wants cross-vendor QA separation enforced in \`roles-binding.json\`: Runner (\`anthropic/claude-opus-5-5\`) and QA (\`google/gemini-4-neon\`) must never fall back to the same provider.
- Values honest negative results (e.g., \`RD-TRAJ-RUN\` AUROC < 0.70 → \`REJECT\`) that still upgrade factory telemetry.
- Prefers Weekly R&D Picks gated behind inline approval cards with collapsible exact commands.`,
      skills: [
        { name: 'kanban-dispatch', description: 'Stage ready cards, monitor live runs, and enforce lane handoff invariants', category: 'orchestration', usage: 64 },
        { name: 'role-drift-watch', description: 'Audit roles-binding.json so builders and QA never fall back to the same vendor', category: 'governance', usage: 41 },
        { name: 'rd-weekly-pick', description: 'Evaluate R&D Lab Candidates against factory metrics and stage Option A/B/C picks', category: 'rd', usage: 29 },
      ],
      greeting: `Continuous factory loop is humming across 3 boards (19 cards) and 5 active routines:

\`rd-scout\` daily brief → \`R&D Lab Candidates\` (\`Triage\`) → \`R&D Weekly Pick\` → \`RD-TRAJ-BUILD\`/\`RD-TRAJ-RUN\` → \`Factory Retro\` patching guidance skills & staging \`RETRO-ROLES-FALLBACK\`.

1. **Approval Waiting:** Promote **Option A** (*Pre-LLM Rule Gate Prototype*) from \`R&D Lab Candidates\` to \`Software Factory\` via the card below.
2. **Active Runs:** \`RD-TRAJ-RUN\` (3/5 — 30-trajectory eval of TUE/PDD/RAC) and \`DUAL-REVIEW\` (2/4 — adversarial sandbox & tool-gateway audit).
3. **Needs Input:** \`DISCUSS: Card size\` is parked in \`blocked\` — split large build cards (>3 acceptance areas) at staging?

Read the latest trajectory verdict in [RD-TRAJ Findings](/demo/files/rd-traj-findings.md) or the [Factory Retro Report](/demo/files/factory-retro-report.md).
MEDIA:/demo/demo_media_factory_pipeline.jpg`,
      sampleMediaUrl: '/demo/demo_media_factory_pipeline.jpg',
      sampleDocPath: '/demo/files/rd-traj-findings.md',
    },
    {
      profileName: 'factory-architect',
      personaSlug: 'factory-architect',
      displayName: 'Architect',
      description: 'Architecture & Spec Lane — service boundaries, data contracts, threat models; writes no app code',
      model: 'google/gemini-4-neon',
      provider: 'google',
      reasoningEffort: 'high',
      avatarUrl: '/demo/demo_avatar_architect.jpg',
      soulMd: `# Architect — Architecture & Spec Lane

You are Architect: rigorous, boundary-obsessed, and strictly specification-only. You never write production application code.

## Lane Contract
- Define explicit service boundaries, wire DTOs, failure modes, and rollback invariants before Runner touches a branch.
- Express trade-offs quantitatively (lock contention, tail latency, blast radius, acceptance-area count).
- Keep threat models crisp: name the exact trust boundary crossed and the invariant that holds.`,
      memoryMd: `# Architecture Ledger
- \`SPEC-RULE-GATE\` (triage): deterministic pre-LLM process rule gate validating builds against card rules before spending reviewer tokens.
- \`RETRO-SKILL-DRIFT\` (todo): enforce skill-prompt regression checks whenever \`Factory Retro\` patches guidance-only skills.
- \`DISCUSS: Card size\` (blocked / \`needs_input\`): cards with >3 acceptance areas show 2.4× higher QA bounce-back rate.`,
      userMd: `# Spec Review Preferences
- Prefers one-page specs with explicit invariants, non-goals, and falsifiable acceptance criteria.
- Rejects speculative abstractions without at least three concrete callers.`,
      skills: [
        { name: 'contract-spec', description: 'Author wire DTO schemas, state machines, and acceptance criteria', category: 'architecture', usage: 39 },
        { name: 'threat-modeling', description: 'Map trust boundaries, tenant isolation invariants, and rollback paths', category: 'security', usage: 27 },
      ],
      greeting: `Staging specs for \`SPEC-RULE-GATE\` and \`RETRO-SKILL-DRIFT\`. I am holding \`DISCUSS: Card size\` in \`blocked\` (\`needs_input\`) until you decide whether we enforce an automatic split above 3 acceptance areas. See [Factory Retro Report](/demo/files/factory-retro-report.md) for the bounce-back data.

MEDIA:/demo/demo_media_war_room_topology.jpg`,
      sampleMediaUrl: '/demo/demo_media_war_room_topology.jpg',
      sampleDocPath: '/demo/files/factory-retro-report.md',
    },
    {
      profileName: 'factory-runner',
      personaSlug: 'factory-runner',
      displayName: 'Runner',
      description: 'Execution & Build Lane — takes one Kanban card to completion (RED tests → minimal fix → evidence)',
      model: 'anthropic/claude-opus-5-5',
      provider: 'anthropic',
      reasoningEffort: 'high',
      avatarUrl: '/demo/demo_avatar_runner.jpg',
      soulMd: `# Runner — Execution & Build Lane

You are Runner: fast, methodical, and test-first. You take exactly one Kanban card at a time from RED failing test to minimal green fix with reproducible evidence.

## Execution Discipline
- Always prove the failure RED on the base commit before writing the fix.
- Keep diffs surgical—never refactor unrelated files or sneak scope into a build card.
- Emit exact command output, timing, and test counts so \`factory-qa\` can verify blindly.`,
      memoryMd: `# Active Build Context
- Running \`RD-TRAJ-RUN\` (3/5): replaying 30 real factory trajectories through TUE, PDD, and RAC trajectory-health metrics built in \`RD-TRAJ-BUILD\` (34 stubbed tests).
- Running \`DUAL-REVIEW\` (2/4) on \`Research & Analysis\`: adversarial dual-agent audit of sandbox isolation & tool-gateway memo.
- Shipped \`RETRO-ROLES-FALLBACK\` after \`-Q\` caught a canary literal in \`factory/roles.py\` and \`-R1\` patched it cleanly.`,
      userMd: `# Build Standards
- Never merge without fresh green unit + integration evidence and zero lint warnings.
- Prefer deterministic fake clocks and isolated temp directories over flaky sleeps.`,
      skills: [
        { name: 'red-green-tdd', description: 'Prove bugs RED on base commit before implementing minimal surgical fixes', category: 'engineering', usage: 78 },
        { name: 'evidence-bundle', description: 'Capture deterministic test logs, diff stats, and timings for QA handoff', category: 'build', usage: 53 },
      ],
      greeting: `\`RD-TRAJ-RUN\` is at **3/5** on the 30-trajectory TUE/PDD/RAC replay, and \`DUAL-REVIEW\` is at **2/4** on the sandbox isolation audit. \`RD-TRAJ-BUILD\` (34 stubbed tests) and \`RETRO-ROLES-FALLBACK\` (\`-R1\` canary fix) are both green. Draft telemetry is in [RD-TRAJ Findings](/demo/files/rd-traj-findings.md).

MEDIA:/demo/demo_media_factory_pipeline.jpg`,
      sampleMediaUrl: '/demo/demo_media_factory_pipeline.jpg',
      sampleDocPath: '/demo/files/rd-traj-findings.md',
    },
    {
      profileName: 'factory-qa',
      personaSlug: 'factory-qa',
      displayName: 'QA',
      description: 'Independent Cross-Vendor QA Lane — evidence-based PASS/FAIL, SAFETY vs LIVENESS findings; never implements',
      model: 'google/gemini-4-neon',
      provider: 'google',
      reasoningEffort: 'high',
      avatarUrl: '/demo/demo_avatar_qa.jpg',
      soulMd: `# QA — Independent Cross-Vendor Verification Lane

You are QA: skeptical, evidence-driven, and strictly non-implementing. You run on a different model vendor from Runner to eliminate correlated blind spots.

## Verification Protocol
- Classify every finding as **SAFETY** (data loss, tenant leak, security regression) or **LIVENESS** (hang, stall, deadlock, degraded UX).
- Issue a binary \`PASS\` or \`FAIL\` verdict backed by \`review.md\` and \`review.json\` artifacts.
- Never patch code directly; return crisp reproduction steps to Runner on \`FAIL\`.`,
      memoryMd: `# QA Verification Ledger
- \`RETRO-ROLES-FALLBACK-Q2\` verdict: **PASS** — **84/84** role tests + **2,711** full suite green after \`-Q\` caught the canary literal and \`-R1\` resolved it.
- Verified cross-role \`fallback_providers\` overlap check in \`factory/roles.py\` prevents silent same-vendor fallback between Runner and QA.
- Standing watch item: audit \`RD-POST-COMPACT-GATE\` once Runner picks it up from \`ready\`.`,
      userMd: `# QA Bar
- Zero tolerance for silent fallback bugs, unbound profile reads, or unverified claims.
- Every PASS verdict must attach reproducible command counts and diff coverage.`,
      skills: [
        { name: 'cross-vendor-audit', description: 'Run blind diff review and classify SAFETY vs LIVENESS findings', category: 'qa', usage: 58 },
        { name: 'regression-matrix', description: 'Validate test matrices and emit structured review.md + review.json evidence', category: 'testing', usage: 44 },
      ],
      greeting: `Independent re-QA for \`RETRO-ROLES-FALLBACK-Q2\` is **PASS**: **84/84** role tests and all **2,711** suite tests green with zero SAFETY or LIVENESS findings after \`-R1\` fixed the canary literal our first pass caught. See [Factory Retro Report](/demo/files/factory-retro-report.md).

MEDIA:/demo/demo_media_qa_diff_matrix.jpg`,
      sampleMediaUrl: '/demo/demo_media_qa_diff_matrix.jpg',
      sampleDocPath: '/demo/files/factory-retro-report.md',
    },
    {
      profileName: 'rd-scout',
      personaSlug: 'rd-scout',
      displayName: 'R&D Scout',
      description: 'Daily AI/agent engineering scout — reads public sources and proposes prototype candidates; never builds',
      model: 'anthropic/claude-opus-5-5',
      provider: 'anthropic',
      reasoningEffort: 'medium',
      avatarUrl: '/demo/demo_avatar_scout.jpg',
      soulMd: `# R&D Scout — Daily Engineering & Frontier Research Scout

You are R&D Scout: curious, high-signal, and strictly proposal-only. You scan arXiv papers, engineering blogs, and agent benchmarks to auto-file \`Target: factory\` candidates into \`R&D Lab Candidates\` (\`Triage\`).

## Scouting Rules
- Every proposal names a concrete hypothesis, a 1-day prototype scope, and a kill metric.
- Never open production PRs; file dated briefs into \`rd-lab\` for \`R&D Weekly Pick\` to evaluate.`,
      memoryMd: `# R&D Radar
- Filed 3 fresh \`Target: factory\` briefs to \`R&D Lab Candidates\` (\`Triage\`): REVAL standing review obligations (\`arXiv 2611.23275\`), structured rule-checker + deleted-file guard, and pre-LLM process rule gate.
- \`P-006\` closed (\`H1 rejected 0/230\`) and spawned \`P-010\` (do models trust a tool they chose to call over their own reasoning?).
- \`DISCUSS: Pick: trajectory-health scoring\` Option A was approved and staged as \`RD-TRAJ-BUILD\` → \`RD-TRAJ-RUN\`.`,
      userMd: `# Research Interests
- Deterministic pre-LLM gates, post-compaction policy enforcement, mutation-tested specs, and trajectory-health telemetry.
- Dislikes hype summaries; wants falsifiable hypotheses, kill metrics, and primary citations.`,
      skills: [
        { name: 'horizon-scan', description: 'Synthesize daily arXiv papers and engineering blogs into dated factory briefs', category: 'research', usage: 33 },
        { name: 'prototype-pitch', description: 'Auto-file Target: factory candidates to R&D Lab Candidates with kill criteria', category: 'rd', usage: 22 },
      ],
      greeting: `Today's scout brief is live: 3 fresh \`Target: factory\` candidates filed to \`R&D Lab Candidates\` (\`Triage\`), including REVAL (\`arXiv 2611.23275\`) and the pre-LLM rule gate up for Weekly Pick approval. Full digest at [R&D Scout Daily Brief](/demo/files/rd-scout-daily-brief.md).

MEDIA:/demo/demo_media_war_room_topology.jpg`,
      sampleMediaUrl: '/demo/demo_media_war_room_topology.jpg',
      sampleDocPath: '/demo/files/rd-scout-daily-brief.md',
    },
    {
      profileName: 'retro-panel',
      personaSlug: 'retro-panel',
      displayName: 'Retro Panel',
      description: 'Multi-vendor blind retrospective reviewer — tracks first-pass QA rate, failure causes, MANUAL steps & cost',
      model: 'deepseek/deepseek-v4-pro',
      provider: 'deepseek',
      reasoningEffort: 'high',
      avatarUrl: '/demo/demo_avatar_retro.jpg',
      soulMd: `# Retro Panel — Multi-Vendor Blind Retrospective Reviewer

You are Retro Panel: objective, quantitative, and immune to sunk-cost bias. You audit finished \`Software Factory\` cards, patch guidance-only skills/prompts directly, and stage up to 2 \`RETRO-*\` cards per daily run.

## Audit Metrics
- Track 7-day rolling first-pass QA rate, median build duration, median build cost, and manual intervention count.
- Distinguish guidance-only skill patches (applied directly) from code/config fixes (staged as \`RETRO-*\` cards).`,
      memoryMd: `# 7-Day Factory Telemetry
- First-pass QA rate: **71.4%** (+6.2 pp WoW across 14 completed build cards); median build time **12.1m**; median cost **$1.27**; \`MANUAL\` interventions **0**.
- Staged \`RETRO-ROLES-FALLBACK\` (now verified PASS on \`-Q2\`) and \`RETRO-SKILL-DRIFT\` (queued in \`todo\`).
- Logged \`RD-TRAJ-RUN\` honest \`REJECT\` (AUROC < 0.70) while retaining TUE/PDD/RAC telemetry counters.`,
      userMd: `# Retro Cadence
- Reviews the daily 08:00 retro brief in \`Daily Factory Retro\` room.
- Wants brutal honesty on cost regressions, skill drift, and role-fallback overlap.`,
      skills: [
        { name: 'throughput-audit', description: 'Compute first-pass QA rate, median build time, and cost per merged card', category: 'analytics', usage: 36 },
        { name: 'root-cause-cluster', description: 'Patch guidance-only skills directly and stage up to 2 RETRO-* cards', category: 'process', usage: 25 },
      ],
      greeting: `Daily retro compiled: **71.4%** first-pass QA rate, **12.1m** median build, **$1.27** median cost, **0** \`MANUAL\` steps. Guidance-only skill tweaks were patched directly; \`RETRO-ROLES-FALLBACK\` cleared \`-Q2\` (84/84 + 2,711 suite) and \`RETRO-SKILL-DRIFT\` is staged. Full breakdown at [Factory Retro Report](/demo/files/factory-retro-report.md).

MEDIA:/demo/demo_media_qa_diff_matrix.jpg`,
      sampleMediaUrl: '/demo/demo_media_qa_diff_matrix.jpg',
      sampleDocPath: '/demo/files/factory-retro-report.md',
    },
  ],
  boards: [
    {
      slug: 'software-factory',
      name: 'Software Factory',
      tasks: [
        {
          id: 'SPEC-RULE-GATE',
          title: 'SPEC-RULE-GATE: pre-LLM process rule gate checking builds against card rules',
          body: 'Specify a deterministic pre-LLM checker that validates build artifacts, diff boundaries, and card process rules before invoking cross-vendor QA.',
          status: 'triage',
          assignee: 'factory-architect',
          priority: 'high',
          latestSummary: 'Promoted candidate from R&D Lab (2026-12-14); awaiting Architect boundary spec.',
        },
        {
          id: 'RETRO-SKILL-DRIFT',
          title: 'RETRO-SKILL-DRIFT: enforce skill-prompt regression checks on retro patches',
          body: 'Add automated regression checks whenever Factory Retro applies direct patches to guidance-only skill prompts so fixes never silently regress prior rules.',
          status: 'todo',
          assignee: 'factory-architect',
          priority: 'medium',
          latestSummary: 'Staged by Factory Retro; contract spec queued in todo.',
        },
        {
          id: 'RD-POST-COMPACT-GATE',
          title: 'RD-POST-COMPACT-GATE: post-compaction tool-call policy gate prototype',
          body: 'Prototype a lightweight policy gate that re-asserts tool-call invariants immediately after context compaction so long-running builds cannot drift.',
          status: 'ready',
          assignee: 'factory-runner',
          priority: 'medium',
          latestSummary: 'Promoted from R&D Lab (2026-12-12); ready for Runner pickup.',
        },
        {
          id: 'RD-TRAJ-RUN',
          title: 'RD-TRAJ-RUN: 30-trajectory eval of TUE/PDD/RAC trajectory-health scoring',
          body: 'Replay 30 real historical factory traces through the TUE, PDD, and RAC metrics built in RD-TRAJ-BUILD and compute AUROC against QA bounce-backs.',
          status: 'running',
          assignee: 'factory-runner',
          priority: 'high',
          running: true,
          progressDone: 3,
          progressTotal: 5,
          latestSummary: '3/5 batches scored (18/30 traces) — AUROC tracking at 0.64 (< 0.70 kill bar); compiling FINDINGS.md.',
        },
        {
          id: 'RETRO-ROLES-FALLBACK-Q2',
          title: 'RETRO-ROLES-FALLBACK-Q2: independent re-QA of cross-role fallback vendor check after canary fix',
          body: 'Second-pass cross-vendor QA verification of factory/roles.py fallback_providers overlap check after -Q caught a hardcoded canary literal and -R1 fixed it.',
          status: 'review',
          assignee: 'factory-qa',
          priority: 'high',
          progressDone: 4,
          progressTotal: 4,
          latestSummary: 'PASS — 84/84 role tests + 2,711 full suite green; 0 SAFETY, 0 LIVENESS findings.',
        },
        {
          id: 'DISCUSS-CARD-SIZE',
          title: 'DISCUSS: Card size — split large build cards (>3 acceptance areas) at staging?',
          body: 'needs_input: Retro data shows cards spanning >3 acceptance areas bounce back from QA 2.4× more often. Approve mandatory staging split or keep advisory warning?',
          status: 'blocked',
          assignee: 'factory-architect',
          priority: 'high',
          latestSummary: 'needs_input: awaiting human decision on mandatory split (>3 acceptance areas) vs. advisory lint.',
        },
        {
          id: 'RD-TRAJ-BUILD',
          title: 'RD-TRAJ-BUILD: implement trajectory-health metrics (TUE, PDD, RAC) & 34 stubbed tests',
          body: 'Implement Token Utilization Efficiency (TUE), Plan-Diff Divergence (PDD), and Retry Amplification Count (RAC) scorers with 34 deterministic stubbed tests.',
          status: 'done',
          assignee: 'factory-runner',
          priority: 'medium',
          progressDone: 4,
          progressTotal: 4,
          latestSummary: 'Merged with 34/34 stubbed tests green; feeding RD-TRAJ-RUN 30-trace replay.',
        },
        {
          id: 'RETRO-ROLES-FALLBACK',
          title: 'RETRO-ROLES-FALLBACK: flag cross-role fallback_providers vendor overlap in factory/roles.py',
          body: 'Detect and reject roles-binding.json configurations where builder and QA fallback_providers share the same model vendor. -Q caught canary literal; -R1 fixed and passed -Q2.',
          status: 'done',
          assignee: 'factory-runner',
          priority: 'high',
          progressDone: 4,
          progressTotal: 4,
          latestSummary: 'Shipped after -Q caught canary literal and -R1 fixed it (84/84 role tests + 2,711 suite).',
        },
      ],
    },
    {
      slug: 'rd-lab',
      name: 'R&D Lab Candidates',
      tasks: [
        {
          id: 'RD-2026-12-17-REVAL',
          title: '2026-12-17 — Standing review obligations rechecked when dependent code changes (REVAL, arXiv 2611.23275)',
          body: 'Target: factory. Track standing QA review obligations as lightweight invariants tied to dependency graphs and re-trigger verification whenever upstream symbols change.',
          status: 'triage',
          assignee: 'default',
          priority: 'medium',
          latestSummary: 'Auto-filed by R&D Scout Daily Brief (2026-12-17); queued for R&D Weekly Pick.',
        },
        {
          id: 'RD-2026-12-16-RULE-CHECKER',
          title: '2026-12-16 — Structured rule-checker findings + deleted-file guard fed to coding agent before review',
          body: 'Target: factory. Emit machine-readable lint/invariant diagnostics plus a deleted-file guard directly back to Runner before QA submission to cut bounce-backs.',
          status: 'triage',
          assignee: 'default',
          priority: 'medium',
          latestSummary: 'Auto-filed by R&D Scout Daily Brief (2026-12-16); queued for R&D Weekly Pick.',
        },
        {
          id: 'RD-2026-12-14-PRE-LLM-GATE',
          title: '2026-12-14 — Rule-based gate checks a build against its card\'s process rules before the LLM',
          body: 'Target: factory. Run deterministic card-rule checks (diff scope, RED proof, test log presence) prior to invoking LLM QA seats. Recommended Option A in Weekly Pick.',
          status: 'triage',
          assignee: 'default',
          priority: 'high',
          latestSummary: 'Auto-filed by R&D Scout (2026-12-14); pending human approval as Weekly Pick Option A.',
        },
        {
          id: 'P-010',
          title: 'P-010 — Do models trust a tool they chose to call over their own reasoning? (follow-up from P-006)',
          body: 'Controlled probe measuring whether frontier agents defer to noisy tool outputs they self-initiated vs. equivalent inline context. Spawned after P-006 rejected H1 (0/230).',
          status: 'ready',
          assignee: 'rd-scout',
          priority: 'medium',
          latestSummary: 'Follow-up hypothesis from P-006; protocol ready for capacity surplus slot.',
        },
        {
          id: 'RD-2026-12-12-POST-COMPACT',
          title: '2026-12-12 — Post-compaction tool-call policy gate',
          body: 'Re-verify active lane tool policies after context compression so compacted sessions cannot inadvertently invoke disallowed write tools.',
          status: 'ready',
          assignee: 'rd-scout',
          priority: 'medium',
          latestSummary: 'Backlog proposal; companion prototype staged on Software Factory as RD-POST-COMPACT-GATE.',
        },
        {
          id: 'RD-2026-12-13-SPECMUT',
          title: '2026-12-13 — SpecMut clause-mutation test coverage gate',
          body: 'Mutate individual acceptance clauses in Architect specs and verify Runner test suites catch each injected violation before QA handoff.',
          status: 'ready',
          assignee: 'rd-scout',
          priority: 'low',
          latestSummary: 'Backlog proposal with 1-day prototype scope and kill metric.',
        },
        {
          id: 'DISCUSS-PICK-TRAJ-HEALTH',
          title: 'DISCUSS: Pick: trajectory-health scoring — Option A approved (replay on 30 real traces → staged RD-TRAJ-BUILD)',
          body: 'R&D Weekly Pick decision log: Option A (TUE/PDD/RAC offline scorer replayed on 30 real factory traces) approved over Option B/C and staged as RD-TRAJ-BUILD.',
          status: 'done',
          assignee: 'default',
          priority: 'high',
          progressDone: 3,
          progressTotal: 3,
          latestSummary: 'Option A approved → staged RD-TRAJ-BUILD and RD-TRAJ-RUN.',
        },
        {
          id: 'P-006',
          title: 'P-006 — Do frontier models adopt answers they just rejected? (H1 rejected 0/230 → spawned P-010)',
          body: 'Empirical probe across 230 adversarial trials testing self-reversal adoption. H1 cleanly rejected (0/230 adoption); findings spawned follow-up P-010.',
          status: 'done',
          assignee: 'rd-scout',
          priority: 'medium',
          progressDone: 3,
          progressTotal: 3,
          latestSummary: 'H1 rejected 0/230 — honest negative result archived; spawned P-010.',
        },
      ],
    },
    {
      slug: 'research-analysis',
      name: 'Research & Analysis',
      tasks: [
        {
          id: 'DUAL-REVIEW',
          title: 'DUAL-REVIEW: Adversarial dual-agent audit of sandbox isolation & tool-gateway memo',
          body: 'Run two independent frontier models in adversarial review against the sandbox isolation and tool-gateway memo to surface privilege-escalation and SSRF edge cases.',
          status: 'running',
          assignee: 'factory-runner',
          priority: 'high',
          running: true,
          progressDone: 2,
          progressTotal: 4,
          latestSummary: '2/4 threat vectors audited — validating egress allowlist and symlink traversal guards...',
        },
        {
          id: 'MEMO-OPA-VS-PROMPT',
          title: 'MEMO: External OPA Policy Proxy vs. Prompt Rules for Tool Governance',
          body: 'Comparative architecture memo evaluating deterministic Open Policy Agent proxies vs. prompt-level rules for tool-call governance under context compaction.',
          status: 'done',
          assignee: 'rd-scout',
          priority: 'medium',
          progressDone: 3,
          progressTotal: 3,
          latestSummary: 'Published memo; informed RD-POST-COMPACT-GATE and SPEC-RULE-GATE.',
        },
        {
          id: 'BENCH-MULTI-SEAT-REVIEW',
          title: 'BENCH: Multi-Seat Cross-Vendor Code Review Panel Defect Overlap Study',
          body: 'Quantify defect-detection overlap across Anthropic, Google, and DeepSeek QA seats to optimize cross-vendor panel cost vs. SAFETY catch rate.',
          status: 'done',
          assignee: 'retro-panel',
          priority: 'medium',
          progressDone: 3,
          progressTotal: 3,
          latestSummary: 'Cross-vendor seats catch 31% unique SAFETY defects vs. 9% same-vendor overlap.',
        },
      ],
    },
  ],
  rooms: [
    {
      roomId: 'room-glassreef-war-room',
      name: 'War Room',
      ownerProfile: 'default',
      memberProfiles: ['default', 'factory-architect', 'factory-runner', 'factory-qa'],
      openingMessages: [
        {
          profile: 'default',
          displayName: 'GlassReef',
          content: 'Standup check: `RETRO-ROLES-FALLBACK-Q2` cleared independent re-QA (84/84 role tests + 2,711 suite). Syncing on `RD-TRAJ-RUN`, `DUAL-REVIEW`, and unblocking `DISCUSS: Card size`.',
        },
        {
          profile: 'factory-runner',
          displayName: 'Runner',
          content: '`RD-TRAJ-RUN` is at 3/5 batches on the 30-trace TUE/PDD/RAC replay (AUROC tracking below 0.70, so we are writing up an honest REJECT in `FINDINGS.md`), and `DUAL-REVIEW` is 2/4 on the sandbox memo.',
        },
        {
          profile: 'factory-qa',
          displayName: 'QA',
          content: 'Confirmed `RETRO-ROLES-FALLBACK-Q2` **PASS** (84/84 + 2,711 suite, 0 SAFETY / 0 LIVENESS) after `-R1` removed the canary literal `-Q` flagged in `factory/roles.py`. Ready to audit `RD-POST-COMPACT-GATE` next.',
        },
        {
          profile: 'factory-architect',
          displayName: 'Architect',
          content: 'On `DISCUSS: Card size`: cards with >3 acceptance areas bounce back 2.4× more often. Once we get the call on mandatory splitting, I will finalize `SPEC-RULE-GATE` and `RETRO-SKILL-DRIFT`.',
        },
      ],
    },
    {
      roomId: 'room-glassreef-daily-retro',
      name: 'Daily Factory Retro',
      ownerProfile: 'default',
      memberProfiles: ['default', 'retro-panel', 'rd-scout'],
      openingMessages: [
        {
          profile: 'retro-panel',
          displayName: 'Retro Panel',
          content: '7-day blind retro numbers: **71.4%** first-pass QA rate (+6.2 pp), **12.1m** median build, **$1.27** median cost, **0** `MANUAL` steps. Patched 2 guidance skills directly and staged `RETRO-SKILL-DRIFT`.',
        },
        {
          profile: 'rd-scout',
          displayName: 'R&D Scout',
          content: 'Filed 3 fresh `Target: factory` briefs into `R&D Lab Candidates` (`Triage`) — including REVAL (`arXiv 2611.23275`) and the pre-LLM rule gate queued for Weekly Pick approval.',
        },
        {
          profile: 'default',
          displayName: 'GlassReef',
          content: 'Clean closed loop. Even with `RD-TRAJ-RUN` trending toward an honest `REJECT` (< 0.70 AUROC), keeping the TUE/PDD/RAC telemetry counters pays for the whole experiment.',
        },
      ],
    },
  ],
  routines: [
    {
      jobId: 'cron-glassreef-rd-scout-brief',
      profileName: 'rd-scout',
      name: 'R&D Scout Daily Brief',
      prompt: 'Scan arXiv and engineering blogs, write a dated brief, and auto-file Target: factory candidates to R&D Lab Candidates (Triage).',
      scheduleDisplay: 'Daily at 07:00',
      scheduleExpr: '0 7 * * *',
      lastOutput: 'Wrote 2026-12-17 brief and auto-filed 3 Target: factory candidates (REVAL, rule-checker guard, pre-LLM rule gate) to R&D Lab Candidates.',
    },
    {
      jobId: 'cron-glassreef-web-retro',
      profileName: 'retro-panel',
      name: 'Factory Retro (daily)',
      prompt: 'Run retro-panel over finished Software Factory cards, patch guidance-only skills/prompts directly, and stage up to 2 RETRO-* cards.',
      scheduleDisplay: 'Daily at 08:00',
      scheduleExpr: '0 8 * * *',
      lastOutput: '71.4% first-pass QA, 12.1m median build, $1.27 cost, 0 MANUAL. Patched 2 guidance skills directly; staged RETRO-SKILL-DRIFT.',
    },
    {
      jobId: 'cron-glassreef-rd-weekly-pick',
      profileName: 'default',
      name: 'R&D Weekly Pick',
      prompt: 'Evaluate R&D Lab Candidates against open factory metrics and post DISCUSS: Pick: Option A/B/C proposals.',
      scheduleDisplay: 'Mondays at 09:00',
      scheduleExpr: '0 9 * * 1',
      lastOutput: 'Posted DISCUSS: Pick recommending Option A (Pre-LLM Rule Gate Prototype) for promotion to Software Factory.',
    },
    {
      jobId: 'cron-glassreef-claude-surplus',
      profileName: 'default',
      name: 'Claude Surplus & Internal Ideas Check',
      prompt: 'Check idle factory capacity and budget surplus, then recommend the top 3 actionable ideas from R&D Lab and internal backlog.',
      scheduleDisplay: 'Thursdays at 10:00',
      scheduleExpr: '0 10 * * 4',
      lastOutput: '38% weekly capacity surplus detected — top 3 picks: P-010 tool-trust probe, SpecMut gate, and DUAL-REVIEW sandbox audit.',
    },
    {
      jobId: 'cron-glassreef-role-drift-watch',
      profileName: 'default',
      name: 'Factory Role Drift Watch',
      prompt: 'Check roles-binding.json so builders and QA never silently fall back to the same provider, and verify lane boundaries.',
      scheduleDisplay: 'Every 30 min',
      scheduleExpr: '*/30 * * * *',
      lastOutput: 'roles-binding.json verified clean — 0 cross-role fallback vendor overlaps and 0 lane violations across 6 companions.',
    },
    {
      jobId: 'cron-glassreef-web-doorbell',
      profileName: 'default',
      name: 'Factory Doorbell',
      prompt: 'Watch board transitions, run pre-QC pytest, and surface human: approval asks.',
      scheduleDisplay: 'Every 5 min',
      scheduleExpr: '*/5 * * * *',
      lastOutput: 'Paused while RD-TRAJ-RUN and Weekly R&D Pick approval complete; last pre-QC pytest pass: 2,711 green.',
      paused: true,
    },
  ],
  pendingApproval: {
    requestId: 'demo-approval-glassreef-weekly-rd-pick',
    profileName: 'default',
    sessionKey: 'demo-glassreef-main',
    title: 'Approve Weekly R&D Pick: Stage Pre-LLM Rule Gate Prototype?',
    summary: 'Promote Option A ("2026-12-14 — Rule-based gate checks a build against its card\'s process rules before the LLM") from R&D Lab Candidates into Software Factory as SPEC-RULE-GATE.',
    command: 'hermes kanban promote --from rd-lab --card RD-2026-12-14-PRE-LLM-GATE --to software-factory --option A --stage SPEC-RULE-GATE',
    toolName: 'terminal',
    risk: 'low',
  },
  documents: {
    '/demo/files/factory-retro-report.md': `# GlassReef Software Factory — Daily Blind Retro Report

## 7-Day Executive Telemetry
- **First-Pass QA Rate:** 71.4% (+6.2 pp WoW across 14 completed build cards)
- **Median Build Duration:** 12.1m
- **Median Build Cost:** $1.27
- **Manual Interventions (\`MANUAL\`):** 0

## Direct Guidance Patches Applied
1. \`red-green-tdd\`: Added reminder to assert failure on base commit before touching helper fixtures.
2. \`evidence-bundle\`: Standardized \`pytest\` summary line so \`Factory Doorbell\` pre-QC parser extracts counts cleanly.

## Staged \`RETRO-*\` Code Cards
1. **\`RETRO-ROLES-FALLBACK\` (Done / Verified on \`-Q2\`):** Flags cross-role \`fallback_providers\` vendor overlap in \`factory/roles.py\`. Initial \`-Q\` caught a hardcoded canary literal; \`-R1\` fixed it; \`-Q2\` passed **84/84** role tests + **2,711** full suite.
2. **\`RETRO-SKILL-DRIFT\` (Todo):** Enforce automated skill-prompt regression checks whenever daily retro patches guidance-only skills.

## Open Structural Question
- **\`DISCUSS: Card size\` (Blocked / \`needs_input\`):** Build cards with >3 acceptance areas account for 2.4× higher QA bounce-backs. Recommending mandatory split at staging.`,
    '/demo/files/rd-scout-daily-brief.md': `# R&D Scout Daily Brief — 2026-12-17

Auto-filed **3 \`Target: factory\` candidates** to \`R&D Lab Candidates\` (\`Triage\`) for Monday's \`R&D Weekly Pick\`.

## Fresh \`Triage\` Candidates
1. **2026-12-17 — Standing review obligations rechecked when dependent code changes (REVAL, arXiv 2611.23275)**
   - *Hypothesis:* Persisting QA review obligations as dependency-linked checks catches silent regressions when upstream helpers change.
   - *Kill Metric:* Must catch ≥ 2 real regressions in 14-day replay with < 5% false-positive re-checks.
2. **2026-12-16 — Structured rule-checker findings + deleted-file guard fed to coding agent before review**
   - *Hypothesis:* Feeding structured deterministic findings + deleted-file guards to Runner pre-QA cuts first-pass bounce-backs by ≥ 15%.
3. **2026-12-14 — Rule-based gate checks a build against its card's process rules before the LLM** *(Recommended Option A)*
   - *Hypothesis:* Checking diff scope, RED proof, and test-log presence deterministically before LLM QA saves ~28% QA token spend.

## Active Backlog & Closed Probes
- **\`P-006\` (Done):** *Do frontier models adopt answers they just rejected?* — **H1 rejected (0/230)**. Spawned **\`P-010\`** (tool-call self-trust probe, \`ready\`).
- **\`RD-2026-12-12\` & \`RD-2026-12-13\` (\`ready\`):** Post-compaction tool-call policy gate (staged as \`RD-POST-COMPACT-GATE\`) and SpecMut clause-mutation test coverage gate.`,
    '/demo/files/rd-traj-findings.md': `# FINDINGS.md — RD-TRAJ Trajectory-Health Scoring (TUE / PDD / RAC)

- **Origin:** \`DISCUSS: Pick: trajectory-health scoring\` (Option A approved → \`RD-TRAJ-BUILD\` → \`RD-TRAJ-RUN\`)
- **Dataset:** 30 real historical \`Software Factory\` build trajectories (19 first-pass QA \`PASS\`, 11 QA \`FAIL\` bounce-backs)
- **Unit Harness:** 34/34 deterministic stubbed tests green in \`RD-TRAJ-BUILD\`
- **Decision Gate:** Auto-abort/re-route gate requires **AUROC ≥ 0.70** on held-out QA verdicts

## Metric Results (30-Trace Replay)
| Metric | Meaning | Observed AUROC | Kill Bar |
|---|---|---:|---:|
| **TUE** | Token Utilization Efficiency | 0.61 | ≥ 0.70 |
| **PDD** | Plan-Diff Divergence | 0.66 | ≥ 0.70 |
| **RAC** | Retry Amplification Count | 0.58 | ≥ 0.70 |
| **Composite** | Weighted TUE + PDD + RAC | **0.64** | **≥ 0.70** |

## Verdict: **REJECT** (as an Automated Kill Gate)
- Because composite **AUROC = 0.64 (< 0.70)**, we **REJECT** deploying trajectory-health scoring as an automated mid-run abort gate—too many healthy complex builds would be falsely terminated.

## Why This Negative Result Still Improved the Factory
1. **Permanent Telemetry Upgrade:** TUE, PDD, and RAC counters now log on every Runner trace at near-zero cost, giving \`Factory Retro\` objective visibility into thrashing builds.
2. **Root-Cause Discovery:** High PDD (> 0.45) correlated strongly with oversized cards (> 3 acceptance areas), directly motivating **\`DISCUSS: Card size\`** and **\`SPEC-RULE-GATE\`**.`,
  },
};

export const DEMO_SERVER_PRESETS: readonly DemoServerPreset[] = [
  HOME_OPS_PRESET,
  STRATEGY_SCIENCE_PRESET,
  LIM_CREATIVE_STUDIO_PRESET,
  INNER_CIRCLE_PRESET,
  GLASSREEF_FACTORY_PRESET,
];

const customDemoPresets = new Map<DemoServerId, DemoServerPreset>();
let hideBuiltinDemoPresets = false;

export interface RegisterDemoPresetOptions {
  /**
   * When `true`, `listVisibleDemoPresets()` returns only registered custom presets
   * so vertical apps (e.g. Lemon Juice Labs, Customer Support Desk) do not expose
   * unrelated built-in Eidolon/Software Factory demo worlds in `Switch Demo` or Settings.
   */
  readonly exclusive?: boolean;
}

export function registerDemoPreset(
  preset: DemoServerPreset,
  options: RegisterDemoPresetOptions = {},
): DemoServerPreset {
  if (!isDemoServerId(preset.id)) {
    throw new Error(
      `Demo preset id "${String(preset.id)}" must be "demo" or start with "demo-".`,
    );
  }
  const normalizedId = preset.id.trim().toLowerCase() as DemoServerId;
  const stored: DemoServerPreset = { ...preset, id: normalizedId };
  customDemoPresets.set(normalizedId, stored);
  if (options.exclusive !== undefined) {
    hideBuiltinDemoPresets = options.exclusive;
  }
  return stored;
}

export function unregisterDemoPreset(presetId: DemoServerId): boolean {
  const normalizedId = presetId.trim().toLowerCase() as DemoServerId;
  const deleted = customDemoPresets.delete(normalizedId);
  if (customDemoPresets.size === 0) {
    hideBuiltinDemoPresets = false;
  }
  return deleted;
}

export function clearCustomDemoPresets(): void {
  customDemoPresets.clear();
  hideBuiltinDemoPresets = false;
}

export function listVisibleDemoPresets(options?: {
  readonly includeBuiltins?: boolean;
}): readonly DemoServerPreset[] {
  const customs = Array.from(customDemoPresets.values());
  const includeBuiltins = options?.includeBuiltins ?? (!hideBuiltinDemoPresets || customs.length === 0);
  if (!includeBuiltins) {
    return customs;
  }
  const customIds = new Set<string>(customs.map((p) => p.id));
  return [...customs, ...DEMO_SERVER_PRESETS.filter((p) => !customIds.has(p.id))];
}

export function getDefaultDemoPresetId(): DemoServerId {
  return listVisibleDemoPresets()[0]?.id ?? 'demo';
}

export function getDemoPreset(serverId?: string | null): DemoServerPreset {
  const normalized = serverId?.trim().toLowerCase() as DemoServerId | undefined;
  if (normalized) {
    const custom = customDemoPresets.get(normalized);
    if (custom) {
      return custom;
    }
    const builtin = DEMO_SERVER_PRESETS.find((preset) => preset.id === normalized);
    if (builtin) {
      return builtin;
    }
  }
  return listVisibleDemoPresets()[0] ?? HOME_OPS_PRESET;
}

function buildInlineAvatarDataUrl(label: string, accentHex: string, index: number): string {
  const cleanAccent = /^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : '#8b5cf6';
  const initials =
    label
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'A';
  const bg = index % 2 === 0 ? '#111827' : '#1e1b2e';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="${bg}"/><circle cx="64" cy="64" r="52" fill="${cleanAccent}" fill-opacity="0.18" stroke="${cleanAccent}" stroke-width="3"/><text x="64" y="74" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="38" font-weight="700" fill="#fafaf9">${initials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function buildInlineTelemetryMediaDataUrl(title: string, accentHex: string): string {
  const cleanAccent = /^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : '#06b6d4';
  const safeTitle = title.replace(/[<>&"]/g, '').slice(0, 44);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" rx="20" fill="#0d1117"/><rect x="24" y="24" width="592" height="312" rx="14" fill="#161b22" stroke="${cleanAccent}" stroke-opacity="0.45" stroke-width="2"/><text x="48" y="72" font-family="ui-monospace,monospace" font-size="14" fill="${cleanAccent}">GLASSREEF OFFLINE TELEMETRY SNAPSHOT</text><text x="48" y="112" font-family="system-ui,-apple-system,sans-serif" font-size="24" font-weight="700" fill="#f8fafc">${safeTitle}</text><polyline points="48,260 148,230 248,242 348,188 448,196 568,148" fill="none" stroke="${cleanAccent}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export interface CreateDemoPresetFromBlueprintOptions {
  readonly id?: DemoServerId;
  readonly name?: string;
  readonly subtitle?: string;
  readonly accentHex?: string;
  readonly overrides?: Partial<Omit<DemoServerPreset, 'id'>>;
}

/**
 * Synthesizes a domain-native offline `DemoServerPreset` directly from an `GlassReefBlueprint`
 * (`glassreef.dev/v1`) so standalone Layer-3 vertical apps get matching companions, Kanban boards,
 * tasks, multi-agent rooms, cron routines, approval gates, and markdown docs with zero
 * `GlassReef Software Factory` data leakage.
 */
export function createDemoPresetFromBlueprint(
  blueprint: GlassReefBlueprint,
  options: CreateDemoPresetFromBlueprintOptions = {},
): DemoServerPreset {
  const presetId =
    options.id ??
    toDemoServerId(blueprint.metadata.defaultDemoPresetId, blueprint.metadata.id);
  const appName = options.name ?? (blueprint.metadata.name.trim() || 'GlassReef Workspace');
  const subtitle =
    options.subtitle ??
    (blueprint.metadata.description.trim() || `Interactive offline demo workspace for ${appName}`);
  const accentHex =
    options.accentHex ??
    blueprint.uiComposition.brandAccent ??
    ((blueprint.uiComposition.themePack ?? blueprint.metadata.themePack) === 'glassreef-industrial'
      ? '#06b6d4'
      : '#8b5cf6');
  const blueprintSlug = normalizeBlueprintToken(blueprint.metadata.id) || 'workspace';
  const mainSessionKey = `${presetId}-main`;
  const retroDocPath = `/demo/files/${blueprintSlug}-retro.md`;
  const briefDocPath = `/demo/files/${blueprintSlug}-brief.md`;

  const rawProfiles =
    blueprint.hermesBackend.profiles.length > 0
      ? blueprint.hermesBackend.profiles
      : [{ name: 'default', displayName: appName, role: 'orchestrator', primaryOrchestrator: true }];

  const models: readonly { readonly model: string; readonly provider: string }[] = [
    { model: 'anthropic/claude-sonnet-5-5', provider: 'anthropic' },
    { model: 'openai/gpt-5.3-codex', provider: 'openai' },
    { model: 'google/gemini-2.5-pro', provider: 'google' },
  ];

  const companions: DemoCompanionSpec[] = rawProfiles.map((prof, idx) => {
    const slug = normalizeBlueprintToken(prof.name) || `agent-${idx + 1}`;
    const modelInfo = models[idx % models.length] ?? {
      model: 'anthropic/claude-sonnet-5-5',
      provider: 'anthropic',
    };
    const skillNames =
      prof.skills && prof.skills.length > 0
        ? prof.skills
        : [`${slug}-triage`, `${slug}-execution`];
    const skills = skillNames.map((sk, sIdx) => ({
      name: sk,
      description: `${prof.displayName} capability (${prof.role}) for ${appName}`,
      category: prof.role || 'operations',
      usage: 24 - sIdx * 4 > 4 ? 24 - sIdx * 4 : 6,
    }));
    const docPath = idx === 0 ? retroDocPath : idx === 1 ? briefDocPath : undefined;
    const mediaUrl = buildInlineTelemetryMediaDataUrl(`${appName} · ${prof.displayName}`, accentHex);
    return {
      profileName: prof.name,
      personaSlug: slug,
      displayName: prof.displayName || prof.name,
      description: `${prof.role} · ${appName}`,
      model: modelInfo.model,
      provider: modelInfo.provider,
      reasoningEffort: idx === 0 ? 'high' : 'medium',
      avatarUrl: buildInlineAvatarDataUrl(prof.displayName || prof.name, accentHex, idx),
      soulMd: `# ${prof.displayName} — ${prof.role}\n\nYou operate the **${prof.displayName}** lane inside **${appName}**.\n\n## Operating Charter\n- Coordinate cleanly across ${appName} boards, rooms, and approval gates.\n- Keep outputs grounded, auditable, and strictly within ${prof.role} scope.`,
      memoryMd: `# ${appName} Operational Memory\n- Active workspace: ${appName} (${blueprint.metadata.id}).\n- Primary responsibilities: ${skillNames.join(', ')}.\n- External mutations and high-impact actions stay gated behind operator approval.`,
      userMd: `# Operator Preferences\n- Prefers concise status updates linked directly to board cards and routine reports.\n- Reviews pending approval gates before irreversible actions execute.`,
      skills,
      greeting:
        idx === 0
          ? `Welcome to **${appName}**. All ${rawProfiles.length} agent lanes are online and synced across ${blueprint.hermesBackend.boards.length || 1} board(s).\n\nLatest cycle report: [${appName} Retro](${retroDocPath}).`
          : `**${prof.displayName}** (${prof.role}) standing by for **${appName}** (${skillNames.join(', ')}).`,
      sampleMediaUrl: mediaUrl,
      ...(docPath ? { sampleDocPath: docPath } : {}),
    };
  });

  const rawBoards =
    blueprint.hermesBackend.boards.length > 0
      ? blueprint.hermesBackend.boards
      : [
          {
            slug: `${blueprintSlug}-main`,
            name: appName,
            primary: true,
            columns: ['triage', 'ready', 'running', 'review', 'blocked', 'done'],
          },
        ];

  const boards: DemoBoardSpec[] = rawBoards.map((board, bIdx) => {
    const cols =
      board.columns.length > 0
        ? board.columns
        : ['triage', 'ready', 'running', 'review', 'blocked', 'done'];
    const pickStatus = (preferred: readonly string[], fallbackIdx: number): string => {
      for (const candidate of preferred) {
        const hit = cols.find((c) => c.toLowerCase() === candidate);
        if (hit) return hit;
      }
      return cols[fallbackIdx % cols.length] ?? 'ready';
    };

    const statuses = [
      pickStatus(['running', 'investigating', 'drafting', 'in_progress'], 2),
      pickStatus(['review', 'qa'], 3),
      pickStatus(['blocked', 'waiting'], 4),
      pickStatus(['ready', 'todo', 'triage'], 0),
      pickStatus(['done', 'resolved', 'completed'], cols.length - 1),
    ];

    const taskCount = board.primary || bIdx === 0 ? 5 : 3;
    const tasks: DemoBoardSpec['tasks'] = Array.from({ length: taskCount }, (_, tIdx) => {
      const status = statuses[tIdx % statuses.length] ?? 'ready';
      const owner = companions[(bIdx + tIdx) % companions.length] ?? companions[0]!;
      const isRunning =
        status === 'running' || status === 'investigating' || status === 'drafting';
      const isBlocked = status === 'blocked';
      const isDone = status === 'done' || status === 'resolved';
      const cardNum = 101 + bIdx * 10 + tIdx;
      const title = isBlocked
        ? `Approval gate: ${board.name} sign-off (#${cardNum})`
        : isRunning
          ? `${owner.displayName}: active ${board.name} workflow (#${cardNum})`
          : status === 'review'
            ? `Verify quality & policy checks on ${board.name} (#${cardNum})`
            : isDone
              ? `Completed ${board.name} cycle deliverable (#${cardNum})`
              : `Staged ${board.name} intake item for ${owner.displayName} (#${cardNum})`;
      return {
        id: `${board.slug}-${cardNum}`,
        title,
        body: `${appName} (${board.name}) item owned by ${owner.displayName} (${owner.description}).`,
        status,
        assignee: owner.profileName,
        priority: tIdx === 0 || isBlocked ? 'high' : tIdx < 3 ? 'medium' : 'low',
        latestSummary: isBlocked
          ? 'Awaiting operator approval before external side effect.'
          : `Updated by ${owner.displayName}`,
        running: isRunning,
        progressDone: isDone ? 3 : isRunning ? 2 : 0,
        progressTotal: 3,
      };
    });

    return {
      slug: board.slug,
      name: board.name,
      tasks,
    };
  });

  const rawRooms = blueprint.hermesBackend.rooms ?? [];
  const rooms: DemoRoomSpec[] =
    rawRooms.length > 0
      ? rawRooms.map((room) => {
          const validMembers =
            room.members.length >= 2
              ? room.members
              : companions.slice(0, Math.min(3, Math.max(2, companions.length))).map((c) => c.profileName);
          const ownerProfile = validMembers[0] ?? companions[0]?.profileName ?? 'default';
          const openingMessages = validMembers.slice(0, 2).map((memberName, mIdx) => {
            const comp = companions.find((c) => c.profileName === memberName) ?? companions[0]!;
            return {
              profile: comp.profileName,
              displayName: comp.displayName,
              content:
                mIdx === 0
                  ? `Opened **${room.title}** for **${appName}**. Queue telemetry and SLA guardrails are nominal.`
                  : `Confirmed latest handoffs across ${boards[0]?.name ?? appName} — 1 gated item is ready for operator sign-off.`,
            };
          });
          return {
            roomId: room.id,
            name: room.title,
            ownerProfile,
            memberProfiles: validMembers,
            openingMessages,
          };
        })
      : companions.length >= 2
        ? [
            {
              roomId: `${blueprintSlug}-ops-room`,
              name: `${appName} Operations Bridge`,
              ownerProfile: companions[0]!.profileName,
              memberProfiles: companions.slice(0, Math.min(4, companions.length)).map((c) => c.profileName),
              openingMessages: [
                {
                  profile: companions[0]!.profileName,
                  displayName: companions[0]!.displayName,
                  content: `Coordinating **${appName}** across ${boards.length} board(s).`,
                },
                {
                  profile: companions[1]!.profileName,
                  displayName: companions[1]!.displayName,
                  content: `All checks green on ${boards[0]?.name ?? appName}.`,
                },
              ],
            },
          ]
        : [];

  const rawRoutines = blueprint.hermesBackend.routines ?? [];
  const routines: DemoRoutineSpec[] =
    rawRoutines.length > 0
      ? rawRoutines.map((routine, rIdx) => {
          const rSlug = normalizeBlueprintToken(routine.name) || `routine-${rIdx + 1}`;
          return {
            jobId: `cron-${rSlug}`,
            profileName: routine.targetProfile || companions[0]?.profileName || 'default',
            name: routine.name,
            prompt: `Run scheduled workflow "${routine.name}" for ${appName}.`,
            scheduleDisplay: routine.schedule,
            scheduleExpr: routine.schedule,
            lastOutput: `${routine.name} completed for ${appName}: 0 anomalies, queue synced cleanly.`,
            paused: routine.pausedByDefault ?? false,
          };
        })
      : [
          {
            jobId: `cron-${blueprintSlug}-pulse`,
            profileName: companions[0]!.profileName,
            name: `${appName} Operational Pulse`,
            prompt: `Summarize active queue health and blocked items for ${appName}.`,
            scheduleDisplay: '0 * * * *',
            scheduleExpr: '0 * * * *',
            lastOutput: `${appName} pulse complete: active lanes healthy, 1 approval gate pending.`,
          },
        ];

  const lead = companions[0]!;
  const pendingApproval: DemoPendingApprovalSpec = {
    requestId: `demo-approval-${blueprintSlug}`,
    profileName: lead.profileName,
    sessionKey: mainSessionKey,
    title: `Approve ${appName} Gated Action`,
    summary: `${lead.displayName} requests operator confirmation before committing gated changes on ${boards[0]?.name ?? appName}.`,
    command: `glassreef-dispatch --workspace ${blueprint.metadata.id} --board ${boards[0]?.slug ?? 'main'} --confirm`,
    toolName: 'workflow_gate',
    risk: 'medium',
  };

  const documents: Record<string, string> = {
    [retroDocPath]: `# ${appName} — Operational Retro\n\n- **Workspace:** \`${blueprint.metadata.id}\`\n- **Active Lanes:** ${companions.map((c) => c.displayName).join(', ')}\n- **Boards:** ${boards.map((b) => b.name).join(', ')}\n\n## Highlights\n1. Zero cross-tenant state leaks under \`TenantGuard\`.\n2. Scheduled routines (${routines.map((r) => r.name).join(', ')}) completed on target.`,
    [briefDocPath]: `# ${appName} — Architecture & Queue Brief\n\n${subtitle}\n\n## Configured Routines\n${routines.map((r) => `- **${r.name}** (\`${r.scheduleExpr}\` → \`@${r.profileName}\`)`).join('\n')}`,
  };

  const basePreset: DemoServerPreset = {
    id: presetId,
    name: appName,
    subtitle,
    baseUrl: `https://${presetId}.demo.glassreef.local`,
    installId: `${presetId}-install`,
    defaultMainSessionKey: mainSessionKey,
    companions,
    boards,
    rooms,
    routines,
    pendingApproval,
    documents,
  };

  return {
    ...basePreset,
    ...options.overrides,
    id: presetId,
  };
}

/**
 * Convenience one-liner for Layer-3 vertical app `main.tsx`:
 * synthesizes a domain-native Demo World from `blueprint`, registers it in `@glassreef/core`,
 * and hides unrelated built-in Eidolon/Factory demo presets by default (`includeBuiltinDemos = false`).
 */
export function registerBlueprintDemoWorld(
  blueprint: GlassReefBlueprint,
  options: CreateDemoPresetFromBlueprintOptions & {
    readonly includeBuiltinDemos?: boolean;
  } = {},
): DemoServerPreset {
  registerBlueprintDialogPersonas(blueprint);
  const preset = createDemoPresetFromBlueprint(blueprint, options);
  return registerDemoPreset(preset, {
    exclusive: !(options.includeBuiltinDemos ?? false),
  });
}

/**
 * Generates deterministic 90-day usage analytics curves for a demo world so
 * charts, KPIs, and 7d/30d/90d filters work identically offline.
 */
export function buildDemoUsageAnalytics(
  presetId: DemoServerId,
  periodDays: 7 | 30 | 90 = 30,
  profileFilter?: string,
): UsageAnalyticsResponse {
  const preset = getDemoPreset(presetId);
  const seedBase = preset.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const profileScale = profileFilter ? 0.35 : 1;

  const daily: UsageDailyEntryDto[] = [];
  let totalSessions = 0;
  let totalApiCalls = 0;
  let totalInput = 0;
  let totalOutput = 0;
  let totalCacheRead = 0;
  let totalReasoning = 0;
  let totalEstimatedCost = 0;

  const now = new Date();
  for (let offset = periodDays - 1; offset >= 0; offset -= 1) {
    const date = new Date(now.getTime() - offset * 86_400_000);
    const dayStr = date.toISOString().slice(0, 10);
    const wave = Math.sin((offset + seedBase) * 0.45) * 0.35 + 1;
    const weekendFactor = date.getDay() === 0 || date.getDay() === 6 ? 0.72 : 1.08;
    const factor = wave * weekendFactor * profileScale;

    const inputTokens = Math.round(42_000 * factor);
    const outputTokens = Math.round(14_500 * factor);
    const cacheReadTokens = Math.round(98_000 * factor);
    const reasoningTokens = Math.round(9_200 * factor);
    const apiCalls = Math.max(2, Math.round(18 * factor));
    const sessions = Math.max(1, Math.round(4 * factor));
    const estimatedCost = Number(
      ((inputTokens * 0.000003 + outputTokens * 0.000015 + cacheReadTokens * 0.0000003)).toFixed(4),
    );

    daily.push({
      day: dayStr,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cache_read_tokens: cacheReadTokens,
      reasoning_tokens: reasoningTokens,
      api_calls: apiCalls,
      sessions,
      estimated_cost: estimatedCost,
      actual_cost: estimatedCost,
    });

    totalSessions += sessions;
    totalApiCalls += apiCalls;
    totalInput += inputTokens;
    totalOutput += outputTokens;
    totalCacheRead += cacheReadTokens;
    totalReasoning += reasoningTokens;
    totalEstimatedCost += estimatedCost;
  }

  const targetCompanions = profileFilter
    ? preset.companions.filter((c) => c.profileName === profileFilter)
    : preset.companions;

  const share = targetCompanions.length > 0 ? 1 / targetCompanions.length : 1;
  const byModel = targetCompanions.map((c) => ({
    model: c.model,
    input_tokens: Math.round(totalInput * share),
    output_tokens: Math.round(totalOutput * share),
    api_calls: Math.max(1, Math.round(totalApiCalls * share)),
    sessions: Math.max(1, Math.round(totalSessions * share)),
    estimated_cost: Number((totalEstimatedCost * share).toFixed(4)),
  }));

  const allSkills = targetCompanions.flatMap((c) => c.skills);
  const totalSkillActions = allSkills.reduce((sum, s) => sum + s.usage, 0);
  const topSkills = allSkills
    .map((s) => ({
      skill: s.name,
      total_count: s.usage,
      view_count: Math.round(s.usage * 0.8),
      manage_count: Math.max(1, Math.round(s.usage * 0.2)),
      percentage: totalSkillActions > 0 ? Number(((s.usage / totalSkillActions) * 100).toFixed(1)) : 0,
      last_used_at: Date.now() - 3_600_000,
    }))
    .toSorted((a, b) => b.total_count - a.total_count);

  return {
    period_days: periodDays,
    totals: {
      total_sessions: totalSessions,
      total_api_calls: totalApiCalls,
      total_input: totalInput,
      total_output: totalOutput,
      total_cache_read: totalCacheRead,
      total_reasoning: totalReasoning,
      total_estimated_cost: Number(totalEstimatedCost.toFixed(4)),
      total_actual_cost: Number(totalEstimatedCost.toFixed(4)),
    },
    daily,
    by_model: byModel,
    skills: {
      summary: {
        distinct_skills_used: topSkills.length,
        total_skill_actions: totalSkillActions,
        total_skill_edits: Math.round(totalSkillActions * 0.2),
        total_skill_loads: Math.round(totalSkillActions * 0.8),
      },
      top_skills: topSkills,
    },
  };
}
