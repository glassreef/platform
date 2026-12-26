import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { HermesDatabase } from '@glassreef/core/lib/db/database';
import { TenantGuard } from '@glassreef/core/lib/db/tenant-guard';
import { WebCredentialVault } from '@glassreef/core/lib/security/credential-vault';
import { DEMO_SERVER_PRESETS } from '@glassreef/core/lib/demo/demo-catalog';
import {
  DEMO_DIALOG_GRAPH,
  DemoDialogEngine,
  registerBlueprintDialogPersonas,
} from '@glassreef/core/lib/demo/demo-dialog-engine';
import type { GlassReefBlueprint } from '@glassreef/core/lib/blueprint/blueprint';
import { seedDemoWorld } from '@glassreef/core/lib/demo/demo-seeder';
import { DemoTransport } from '@glassreef/core/lib/demo/demo-transport';

describe('NPC Demo Dialog State Machine (demo-dialog-v1)', () => {
  it('covers every companion persona across all 5 demo worlds with valid arcs and transitions', () => {
    const allSlugs = new Set(
      DEMO_SERVER_PRESETS.flatMap((preset) => preset.companions.map((c) => c.personaSlug)),
    );
    for (const slug of allSlugs) {
      const persona = DEMO_DIALOG_GRAPH.personas[slug];
      expect(persona, `Missing dialog graph for persona ${slug}`).toBeDefined();
      expect(persona!.arcs.length).toBeGreaterThanOrEqual(1);
      for (const arc of persona!.arcs) {
        expect(arc.nodes[arc.entryNodeId]).toBeDefined();
        for (const node of Object.values(arc.nodes)) {
          for (const tr of node.transitions) {
            expect(arc.nodes[tr.nextNodeId]).toBeDefined();
          }
          if (node.defaultNextNodeId) {
            expect(arc.nodes[node.defaultNextNodeId]).toBeDefined();
          }
        }
      }
    }
  });

  it('maintains multi-turn branching dialog state, transitions on option choice, and triggers approval cards', () => {
    const engine = new DemoDialogEngine();

    // Turn 1: Enter GlassReef War Room arc
    const t1 = engine.planReply({
      serverId: 'demo-glassreef',
      profileName: 'default',
      personaSlug: 'glassreef',
      displayName: 'GlassReef',
      conversationKey: 'glassreef-main',
      userText: 'Give me the status briefing on DISCUSS Card size',
    });
    expect(t1.activeArcId).toBe('war-room-card-size');
    expect(t1.nodeId).toBe('wr-open');
    expect(t1.toolCall?.toolName).toBe('kanban_dispatch');

    // Turn 2: Choose Option A (auto-split >3 acceptance areas)
    const t2 = engine.planReply({
      serverId: 'demo-glassreef',
      profileName: 'default',
      personaSlug: 'glassreef',
      displayName: 'GlassReef',
      conversationKey: 'glassreef-main',
      userText: 'Let us go with Option A and auto-split at staging',
    });
    expect(t2.nodeId).toBe('wr-autosplit');
    expect(t2.text).toContain('80%');

    // Turn 3: Follow up affirmatively to stage the Weekly R&D Pick approval card
    const t3 = engine.planReply({
      serverId: 'demo-glassreef',
      profileName: 'default',
      personaSlug: 'glassreef',
      displayName: 'GlassReef',
      conversationKey: 'glassreef-main',
      userText: 'Yes, stage it now',
    });
    expect(t3.nodeId).toBe('wr-approve');
    expect(t3.approval?.title).toContain('SPEC-RULE-GATE');
    expect(t3.text).toContain('MEDIA:/demo/demo_media_war_room_topology.jpg');
  });

  it('varies responses across repeated turns, supports voice-concise mode, and triggers Easter eggs', () => {
    const engine = new DemoDialogEngine();

    const g1 = engine.planReply({
      serverId: 'demo',
      profileName: 'default',
      personaSlug: 'hermes',
      displayName: 'Hermes',
      conversationKey: 'hermes-greeting-test',
      userText: 'hello',
    });
    const g2 = engine.planReply({
      serverId: 'demo',
      profileName: 'default',
      personaSlug: 'hermes',
      displayName: 'Hermes',
      conversationKey: 'hermes-greeting-test',
      userText: 'hello',
    });
    expect(g1.text).not.toBe(g2.text);

    // Becky Easter egg
    const egg = engine.planReply({
      serverId: 'demo-muses',
      profileName: 'becky',
      personaSlug: 'becky',
      displayName: 'Becky',
      conversationKey: 'becky-main',
      userText: 'wait are you secretly taylor swift?',
    });
    expect(egg.text.toLowerCase()).toContain('becky');

    // Voice-concise turn omits MEDIA: markdown and tool calls
    const voiceReply = engine.planReply({
      serverId: 'demo',
      profileName: 'atlas',
      personaSlug: 'atlas',
      displayName: 'Atlas',
      conversationKey: 'atlas-voice',
      userText: 'Give me the NixOS cutover status',
      isVoiceTurn: true,
    });
    expect(voiceReply.toolCall).toBeUndefined();
    expect(voiceReply.text).not.toContain('MEDIA:');
  });

  it('choreographs multi-agent room banter using pairDynamics and lead bridges', () => {
    const engine = new DemoDialogEngine();
    const turns = engine.planRoomReplies({
      serverId: 'demo',
      roomId: 'room-homelab-upgrade',
      userText: 'Are we ready for the NixOS cutover before Saturday?',
      responders: [
        { profileName: 'default', personaSlug: 'hermes', displayName: 'Hermes' },
        { profileName: 'atlas', personaSlug: 'atlas', displayName: 'Atlas' },
        { profileName: 'lyra', personaSlug: 'lyra', displayName: 'Lyra' },
      ],
    });

    expect(turns).toHaveLength(3);
    expect(turns[0]?.role).toBe('lead');
    expect(turns[1]?.role).toBe('react');
    expect(turns[2]?.role).toBe('synthesize');
    // Atlas -> Hermes pair dynamic references Hermes and movie night
    expect(turns[1]?.text).toContain('Hermes');
    // Lyra synthesizes referencing Atlas
    expect(turns[2]?.text).toContain('Atlas');
  });

  it('reacts to live DemoTransport world mutations (approvals & Kanban moves)', async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const db = new HermesDatabase(`test_dialog_world_${suffix}`);
    const vault = new WebCredentialVault(`test_dialog_ks_${suffix}`, `test_dialog_vt_${suffix}`);
    const guard = new TenantGuard(db, vault);
    const transport = new DemoTransport({ db, guard, wordDelayMs: 0 });

    try {
      const { context, preset } = await seedDemoWorld('demo', { db, guard });
      await transport.resolvePendingDecision(
        context,
        preset.pendingApproval.requestId,
        'allow_once',
      );

      const reply = await transport.streamDirectMessage(
        context,
        'default',
        'demo-hermes-main',
        'hello',
      );
      expect(reply.content).toContain(preset.pendingApproval.title);
    } finally {
      await db.delete();
    }
  });

  it('synthesizes stateful multi-turn dialog arcs for custom GlassReefBlueprint vertical profiles', () => {
    const customBlueprint: GlassReefBlueprint = {
      apiVersion: 'glassreef.dev/v1',
      kind: 'Blueprint',
      metadata: {
        id: 'solstice-jewelry',
        name: 'Solstice Jewelry Studio',
        description: 'Custom bespoke jewelry ops',
      },
      hermesBackend: {
        profiles: [
          {
            name: 'bench-jeweler',
            displayName: 'Clara',
            role: 'Master Bench Jeweler',
            primaryOrchestrator: true,
          },
        ],
        boards: [
          {
            slug: 'bench-queue',
            name: 'Bench Queue',
            columns: ['intake', 'in_progress', 'done'],
          },
        ],
        rooms: [{ id: 'studio-floor', title: 'Studio Floor', members: ['bench-jeweler'] }],
        routines: [
          {
            name: 'Morning Bench Sync',
            schedule: '0 9 * * *',
            targetProfile: 'bench-jeweler',
          },
        ],
      },
      uiComposition: {
        themePack: 'muse-warm',
        entrySurface: 'kanban-command-center',
      },
    };

    registerBlueprintDialogPersonas(customBlueprint);
    const engine = new DemoDialogEngine();

    const turn1 = engine.planReply({
      serverId: 'demo-solstice-jewelry',
      profileName: 'bench-jeweler',
      personaSlug: 'bench-jeweler',
      displayName: 'Clara',
      conversationKey: 'custom-conv-1',
      userText: 'Can you triage our board priorities?',
      worldState: { pendingApprovalCount: 0, doneCount: 4 },
    });
    expect(turn1.text).toContain('Bench Queue');
    expect(turn1.text).toContain('Solstice Jewelry Studio');
    expect(turn1.toolCall?.toolName).toBe('kanban_list_tasks');

    const turn2 = engine.planReply({
      serverId: 'demo-solstice-jewelry',
      profileName: 'bench-jeweler',
      personaSlug: 'bench-jeweler',
      displayName: 'Clara',
      conversationKey: 'custom-conv-1',
      userText: 'Option B — stage the approval gate',
      worldState: { pendingApprovalCount: 0, doneCount: 4 },
    });
    expect(turn2.approval?.title).toContain('Morning Bench Sync');
  });
});
