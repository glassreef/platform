import type { GlassReefBlueprint } from '@glassreef/core/lib/blueprint/blueprint';

const STANDARD_KANBAN_COLUMNS = [
  'triage',
  'todo',
  'ready',
  'running',
  'review',
  'blocked',
  'done',
] as const;

export const GLASSREEF_FACTORY_BLUEPRINT: GlassReefBlueprint = {
  apiVersion: 'glassreef.dev/v1',
  kind: 'Blueprint',
  metadata: {
    id: 'glassreef-software-factory',
    name: 'GlassReef Software Factory',
    description:
      'Autonomous board-first software factory with a continuous 4-stage R&D -> Build -> QA -> Retro loop.',
    verticalApp: 'apps/glassreef-web',
    themePack: 'glassreef-industrial',
    defaultDemoPresetId: 'demo-glassreef',
  },
  hermesBackend: {
    profiles: [
      {
        name: 'default',
        displayName: 'GlassReef',
        role: 'Factory Orchestrator',
        primaryOrchestrator: true,
        aliases: ['glassreef', 'foreman', 'glassreef-foreman', 'orchestrator'],
        soulPath: 'profiles/default/SOUL.md',
        skills: ['factory-orchestrate', 'kanban-triage', 'retro-apply'],
      },
      {
        name: 'factory-architect',
        displayName: 'Architect',
        role: 'Spec & Architecture Lane',
        aliases: ['architect'],
      },
      {
        name: 'factory-runner',
        displayName: 'Runner',
        role: 'Isolated Worktree Build Lane',
        aliases: ['runner', 'builder', 'factory-builder'],
      },
      {
        name: 'factory-qa',
        displayName: 'QA',
        role: 'Cross-Vendor Adversarial QA Lane',
        aliases: ['qa', 'reviewer', 'factory-reviewer'],
      },
      {
        name: 'rd-scout',
        displayName: 'R&D Scout',
        role: 'Daily AI Agent Ecosystem Scout',
        aliases: ['scout', 'research-scout'],
      },
      {
        name: 'retro-panel',
        displayName: 'Retro Panel',
        role: 'Daily Self-Improvement & Skill Patching',
        aliases: ['retro'],
      },
    ],
    boards: [
      {
        slug: 'software-factory',
        name: 'Software Factory',
        primary: true,
        aliases: ['default', 'factory', 'main-factory', 'glassreef-web'],
        columns: STANDARD_KANBAN_COLUMNS,
      },
      {
        slug: 'rd-lab',
        name: 'R&D Lab Candidates',
        aliases: [
          'lab-candidates',
          'r-d-lab',
          'rd-candidates',
          'r-d-candidates',
          'candidates',
          'rd-lab-candidates',
        ],
        columns: STANDARD_KANBAN_COLUMNS,
      },
      {
        slug: 'research-analysis',
        name: 'Research & Analysis',
        aliases: [
          'research-and-analysis',
          'r-d-research',
          'rd-research',
          'research',
          'r-d',
        ],
        columns: STANDARD_KANBAN_COLUMNS,
      },
    ],
    rooms: [
      {
        id: 'war-room',
        title: 'War Room',
        aliases: ['war room', 'factory-war-room', 'ops-war-room'],
        members: ['default', 'factory-architect', 'factory-runner', 'factory-qa'],
      },
      {
        id: 'daily-retro',
        title: 'Daily Factory Retro',
        aliases: ['retro', 'factory-retro', 'daily retro'],
        members: ['default', 'retro-panel', 'factory-qa', 'rd-scout'],
      },
    ],
    routines: [
      {
        name: 'R&D Scout Daily Brief',
        schedule: '0 7 * * *',
        stage: 'scout',
        targetProfile: 'rd-scout',
      },
      {
        name: 'Factory Retro (daily)',
        schedule: '0 8 * * *',
        stage: 'retro',
        targetProfile: 'retro-panel',
      },
      {
        name: 'R&D Weekly Pick',
        schedule: '0 9 * * 1',
        stage: 'pick',
        targetProfile: 'default',
      },
      {
        name: 'Claude Surplus R&D Slot',
        schedule: '0 10 * * 4',
        stage: 'pick',
        targetProfile: 'default',
      },
      {
        name: 'Factory Role Drift Watch',
        schedule: '*/30 * * * *',
        stage: 'build-qa',
        targetProfile: 'default',
      },
      {
        name: 'Factory Doorbell',
        schedule: '*/15 * * * *',
        stage: 'build-qa',
        targetProfile: 'default',
        pausedByDefault: true,
      },
    ],
  },
  uiComposition: {
    entrySurface: 'kanban-command-center',
    topStrip: {
      telemetryMetrics: [
        'activeRuns',
        'inReview',
        'blocked',
        'rdCandidates',
        'firstPassQaRate',
        'sevenDaySpend',
      ],
      loopStages: [
        {
          id: 'scout',
          step: '01',
          label: 'Daily Scout',
          sublabel: 'Research & Analysis',
          boardSlug: 'research-analysis',
        },
        {
          id: 'pick',
          step: '02',
          label: 'Weekly Pick',
          sublabel: 'R&D Lab Candidates',
          boardSlug: 'rd-lab',
        },
        {
          id: 'build-qa',
          step: '03',
          label: 'Build & QA',
          sublabel: 'Software Factory',
          boardSlug: 'software-factory',
        },
        {
          id: 'retro',
          step: '04',
          label: 'Daily Retro',
          sublabel: 'Skill & Prompt Patches',
          drawerTab: 'retro',
        },
      ],
    },
    inlineApprovalBar: true,
    rightDrawerTabs: ['glassreef', 'war-room', 'retro', 'roster'],
    secondaryViews: ['routines', 'artifacts', 'search'],
  },
};
