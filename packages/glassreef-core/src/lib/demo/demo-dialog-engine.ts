/**
 * Stateful NPC Dialog Engine (`demo-dialog-v1`) for Eidolon & GlassReef offline Demo Worlds.
 * Driven by the canonical `demo-dialog-graph.json` shared across Web, iOS, and Android.
 */

import type { GlassReefBlueprint, GlassReefBlueprintProfile } from '../blueprint/blueprint';
import { normalizeBlueprintToken } from '../blueprint/blueprint';
import rawGraph from './demo-dialog-graph.json';

const customDialogPersonas = new Map<string, PersonaDialogGraph>();

/** Registers a custom `PersonaDialogGraph` (used by vertical Blueprint Demo Worlds). */
export function registerCustomDialogPersona(persona: PersonaDialogGraph): void {
  customDialogPersonas.set(persona.personaSlug, persona);
}

/**
 * Synthesizes a stateful, domain-native `PersonaDialogGraph` for any custom
 * `glassreef-blueprint.yaml` profile so vertical apps scaffolded by GlassReef get
 * rich multi-turn NPC arcs, tool calls, approvals, and world reactions offline.
 */
export function synthesizeBlueprintPersonaDialog(
  profile: GlassReefBlueprintProfile,
  blueprint: GlassReefBlueprint,
): PersonaDialogGraph {
  const slug = normalizeBlueprintToken(profile.name) || 'agent';
  const appName = blueprint.metadata.name || 'GlassReef Workspace';
  const displayName = profile.displayName || profile.name;
  const roleLabel = profile.role || 'Specialist';
  const primaryBoard = blueprint.hermesBackend.boards[0]?.name ?? 'Operations Board';
  const primaryBoardSlug = blueprint.hermesBackend.boards[0]?.slug ?? 'main';
  const primaryRoutine = blueprint.hermesBackend.routines?.[0]?.name ?? 'Daily Sync';
  const primaryRoom = blueprint.hermesBackend.rooms?.[0]?.title ?? 'Operations Room';
  const summary = `${roleLabel} coordinating workflows for ${appName}.`;

  return {
    personaSlug: slug,
    displayName,
    voiceStyle: `${roleLabel} — concise, operational, domain-native`,
    openers: {
      default: [`${displayName} (${roleLabel}) online.`, `Checked ${primaryBoard}.`],
      stressed: [
        `Take a breath — ${displayName} has ${primaryBoard} locked down.`,
        `I've triaged the highest-leverage item on ${primaryBoard} first.`,
      ],
      excited: [`Love the momentum on ${appName}.`, `Great timing — ${primaryBoard} is moving fast.`],
      analytical: [`Pulled the latest telemetry from ${primaryBoard}.`, `Here is the structured breakdown.`],
      decisive: [`Locked in.`, `Ready to execute on your call.`],
    },
    closers: {
      default: [`Want me to queue the next action on ${primaryBoard}?`, `Which option should we move first?`],
      decisive: [`Say the word and I'll dispatch it.`, `Ready for your approval.`],
    },
    greetings: {
      text: [
        `${displayName} here (${roleLabel} for **${appName}**). ${summary} **${primaryBoard}** currently has **{{doneCount}}** completed items. Want a board triage or should we kick off **${primaryRoutine}**?`,
      ],
      voice: [
        `${displayName} here for ${appName}. ${primaryBoard} is synced and ready. What should we tackle first?`,
      ],
    },
    easterEggs: [],
    worldReactions: {
      approvalResolved: [
        `Approval confirmed for **{{pendingApprovalTitle}}** — ${displayName} is advancing **${primaryBoard}** now.`,
      ],
      kanbanProgressed: [
        `Board sync detected: **{{doneTaskTitle}}** moved to Done ({{doneCount}} shipped on **${primaryBoard}**).`,
      ],
      routineTriggered: [
        `**{{lastRoutineName}}** completed — ${displayName} logged the latest output into the ${appName} inbox.`,
      ],
    },
    arcs: [
      {
        id: `${slug}-board-triage`,
        title: `${primaryBoard} Triage`,
        entryKeywords: ['status', 'board', 'priority', 'priorities', 'task', 'tasks', 'queue', 'triage', 'plan', primaryBoardSlug],
        entryIntents: ['status', 'plan', 'action'],
        entryNodeId: 'open',
        nodes: {
          open: {
            id: 'open',
            stage: 'open',
            variants: [
              `Scanned **${primaryBoard}** for **${appName}** ({{doneCount}} shipped, focus: **{{topic}}**).\n\nTwo high-leverage moves ready for your call:\n- **Option A:** Advance the top priority item on **${primaryBoard}** and post a summary in **${primaryRoom}**.\n- **Option B:** Stage a gated approval before running **${primaryRoutine}**.`,
            ],
            voiceVariants: [
              `Scanned ${primaryBoard} for ${appName}. I can advance the top item now, or stage an approval first. Which call do you want?`,
            ],
            toolCall: {
              toolName: 'kanban_list_tasks',
              context: `Inspecting ${primaryBoard} (${primaryBoardSlug})`,
              outputJson: JSON.stringify({
                board: primaryBoardSlug,
                owner: profile.name,
                status: 'synced',
              }),
            },
            transitions: [
              {
                onIntents: ['approve', 'action'],
                onKeywords: ['option a', 'advance', 'go', 'ship', 'first', 'yes'],
                nextNodeId: 'execute',
                slotCapture: { key: 'chosenPath', value: 'Option A (Advance Board)' },
              },
              {
                onIntents: ['clarify', 'status'],
                onKeywords: ['option b', 'approval', 'gate', 'routine', 'second'],
                nextNodeId: 'stage_approval',
                slotCapture: { key: 'chosenPath', value: 'Option B (Gated Approval)' },
              },
            ],
            defaultNextNodeId: 'execute',
            rapportDelta: 1,
          },
          execute: {
            id: 'execute',
            stage: 'payoff',
            variants: [
              `On it — advancing **{{topic}}** on **${primaryBoard}** and syncing **${primaryRoom}**. I'll ping you as soon as the next checkpoint is ready for review.`,
            ],
            voiceVariants: [
              `Done — advancing ${primaryBoard} and syncing ${primaryRoom}. I will flag you at the next checkpoint.`,
            ],
            transitions: [],
            rapportDelta: 1,
            memoryNote: `User chose to advance {{topic}} on ${primaryBoard} with ${displayName}.`,
          },
          stage_approval: {
            id: 'stage_approval',
            stage: 'branch',
            variants: [
              `Staged a gated approval for **${primaryRoutine}** on **${appName}** so nothing ships without your explicit sign-off.`,
            ],
            voiceVariants: [
              `Staged an approval card for ${primaryRoutine}. Approve it whenever you are ready.`,
            ],
            approval: {
              title: `Approve ${primaryRoutine} (${displayName})`,
              summary: `Execute ${primaryRoutine} and sync updates to ${primaryBoard}.`,
              command: `hermes cron trigger ${normalizeBlueprintToken(primaryRoutine) || 'daily-sync'}`,
              toolName: 'cron_trigger',
              risk: 'low',
            },
            transitions: [],
            rapportDelta: 1,
          },
        },
      },
    ],
    fallbackPool: {
      curious: [
        `Good question on **{{topic}}**. From my seat as ${roleLabel} for **${appName}**, I'd check **${primaryBoard}** first and align with **${primaryRoom}**. Want me to run a quick triage?`,
      ],
      reflective: [
        `Noted on **{{topic}}** — I'll keep that in my ${appName} operating context for **${primaryBoard}** and **${primaryRoutine}**.`,
      ],
      action: [
        `Ready to move on **{{topic}}** for **${appName}**. Say "triage board" to inspect **${primaryBoard}** or trigger **${primaryRoutine}**.`,
      ],
      general: [
        `${displayName} (${roleLabel}) tracking **{{topic}}** on **${appName}**. Ask for a **${primaryBoard}** status check or **${primaryRoutine}** run anytime.`,
      ],
      voice: [
        `${displayName} here for ${appName}. Tracking that on ${primaryBoard}. Want me to run a quick triage?`,
      ],
    },
  };
}

/**
 * Registers synthesized `PersonaDialogGraph` entries for every profile in `blueprint`
 * that does not already exist in the built-in `demo-dialog-graph.json`.
 */
export function registerBlueprintDialogPersonas(blueprint: GlassReefBlueprint): void {
  for (const profile of blueprint.hermesBackend.profiles) {
    const slug = normalizeBlueprintToken(profile.name) || 'agent';
    if (!DEMO_DIALOG_GRAPH.personas[slug]) {
      registerCustomDialogPersona(synthesizeBlueprintPersonaDialog(profile, blueprint));
    }
  }
}

export type DialogMood =
  | 'default'
  | 'stressed'
  | 'excited'
  | 'analytical'
  | 'playful'
  | 'decisive';

export interface DialogToolSpec {
  readonly toolName: string;
  readonly context: string;
  readonly outputJson: string;
}

export interface DialogApprovalSpec {
  readonly title: string;
  readonly summary: string;
  readonly command: string;
  readonly toolName: string;
  readonly risk: 'low' | 'medium' | 'high';
}

export interface DialogTransition {
  readonly onIntents?: readonly string[];
  readonly onKeywords?: readonly string[];
  readonly nextNodeId: string;
  readonly slotCapture?: { readonly key: string; readonly value: string };
}

export interface DialogNode {
  readonly id: string;
  readonly stage: 'open' | 'explore' | 'branch' | 'payoff' | 'wrap';
  readonly variants: readonly string[];
  readonly voiceVariants: readonly string[];
  readonly transitions: readonly DialogTransition[];
  readonly defaultNextNodeId?: string;
  readonly toolCall?: DialogToolSpec;
  readonly approval?: DialogApprovalSpec;
  readonly mediaUrl?: string;
  readonly rapportDelta?: number;
  readonly memoryNote?: string;
}

export interface DialogArc {
  readonly id: string;
  readonly title: string;
  readonly entryKeywords: readonly string[];
  readonly entryIntents?: readonly string[];
  readonly entryNodeId: string;
  readonly nodes: Readonly<Record<string, DialogNode>>;
}

export interface DialogEasterEgg {
  readonly id: string;
  readonly keywords: readonly string[];
  readonly replies: readonly string[];
  readonly voice?: readonly string[];
}

export interface PersonaDialogGraph {
  readonly personaSlug: string;
  readonly displayName: string;
  readonly voiceStyle: string;
  readonly openers: Readonly<Record<string, readonly string[]>>;
  readonly closers: Readonly<Record<string, readonly string[]>>;
  readonly greetings: {
    readonly text: readonly string[];
    readonly voice: readonly string[];
  };
  readonly easterEggs: readonly DialogEasterEgg[];
  readonly worldReactions: {
    readonly approvalResolved: readonly string[];
    readonly kanbanProgressed: readonly string[];
    readonly routineTriggered: readonly string[];
  };
  readonly arcs: readonly DialogArc[];
  readonly fallbackPool: {
    readonly curious: readonly string[];
    readonly reflective: readonly string[];
    readonly action: readonly string[];
    readonly general: readonly string[];
    readonly voice: readonly string[];
  };
}

export interface RoomPairDynamic {
  readonly from: string;
  readonly to: string;
  readonly lines: readonly string[];
}

export interface DemoDialogGraph {
  readonly version: string;
  readonly intents: Readonly<Record<string, readonly string[]>>;
  readonly moodLexicon: Readonly<Record<string, readonly string[]>>;
  readonly stopPhrases: readonly string[];
  readonly personas: Readonly<Record<string, PersonaDialogGraph>>;
  readonly roomChoreography: {
    readonly leadBridges: Readonly<Record<string, readonly string[]>>;
    readonly pairDynamics: readonly RoomPairDynamic[];
  };
}

export interface DemoWorldSnapshot {
  readonly pendingApprovalCount: number;
  readonly pendingApprovalTitle?: string;
  readonly resolvedApprovalTitle?: string;
  readonly doneCount: number;
  readonly latestDoneTaskTitle?: string;
  readonly lastTriggeredRoutineName?: string;
}

export interface DemoDialogSessionState {
  activeArcId?: string;
  currentNodeId?: string;
  turnCount: number;
  rapport: number;
  lastMood: DialogMood;
  lastTopic: string;
  slots: Record<string, string>;
  usedVariants: string[];
  seenApprovalResolved?: string;
  seenDoneTask?: string;
  seenRoutine?: string;
}

export interface DemoDialogReply {
  readonly text: string;
  readonly toolCall?: DialogToolSpec;
  readonly approval?: DialogApprovalSpec;
  readonly mediaUrl?: string;
  readonly memoryNote?: string;
  readonly activeArcId?: string;
  readonly nodeId?: string;
  readonly detectedMood: DialogMood;
  readonly detectedIntents: readonly string[];
}

export interface DemoRoomMemberInput {
  readonly profileName: string;
  readonly personaSlug: string;
  readonly displayName: string;
}

export interface DemoRoomDialogTurn {
  readonly profileName: string;
  readonly personaSlug: string;
  readonly displayName: string;
  readonly role: 'lead' | 'react' | 'synthesize';
  readonly text: string;
  readonly toolCall?: DialogToolSpec;
  readonly approval?: DialogApprovalSpec;
}

export const DEMO_DIALOG_GRAPH: DemoDialogGraph = rawGraph as unknown as DemoDialogGraph;

const MAX_LRU_VARIANTS = 24;

function normalizeText(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ');
}

function containsPhrase(haystack: string, phrase: string): boolean {
  const needle = phrase.toLowerCase();
  if (needle.length <= 2) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|\\b)${escaped}(?:\\b|$)`, 'i').test(haystack);
  }
  return haystack.includes(needle);
}

export function extractDialogTopic(rawInput: string, stopPhrases: readonly string[]): string {
  const cleaned = rawInput
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[?!.]+$/g, '');
  let lower = cleaned.toLowerCase();
  let startOffset = 0;

  for (const phrase of stopPhrases) {
    if (lower.startsWith(phrase)) {
      startOffset = phrase.length;
      lower = lower.slice(phrase.length).trimStart();
      break;
    }
  }

  const sliced = cleaned.slice(startOffset).trim();
  const candidate = sliced.length >= 3 ? sliced : cleaned;
  return candidate.slice(0, 72) || 'that';
}

export function classifyIntents(
  lower: string,
  intentLexicon: Readonly<Record<string, readonly string[]>>,
): string[] {
  const scored: Array<{ intent: string; score: number }> = [];
  for (const [intent, phrases] of Object.entries(intentLexicon)) {
    let score = 0;
    for (const phrase of phrases) {
      if (containsPhrase(lower, phrase)) {
        score += phrase.includes(' ') ? 3 : 2;
      }
    }
    if (score > 0) {
      scored.push({ intent, score });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.intent);
}

export function detectMood(
  lower: string,
  moodLexicon: Readonly<Record<string, readonly string[]>>,
): DialogMood {
  let bestMood: DialogMood = 'default';
  let bestScore = 0;
  for (const [mood, keywords] of Object.entries(moodLexicon)) {
    let score = 0;
    for (const kw of keywords) {
      if (containsPhrase(lower, kw)) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestMood = mood as DialogMood;
    }
  }
  return bestMood;
}

export class DemoDialogEngine {
  private readonly graph: DemoDialogGraph;
  private readonly sessions = new Map<string, DemoDialogSessionState>();

  constructor(graph: DemoDialogGraph = DEMO_DIALOG_GRAPH) {
    this.graph = graph;
  }

  private sessionKey(serverId: string, profileName: string, conversationKey: string): string {
    return `${serverId}::${profileName}::${conversationKey}`;
  }

  getSessionState(
    serverId: string,
    profileName: string,
    conversationKey: string,
  ): DemoDialogSessionState {
    const key = this.sessionKey(serverId, profileName, conversationKey);
    const existing = this.sessions.get(key);
    if (existing) return existing;
    const fresh: DemoDialogSessionState = {
      turnCount: 0,
      rapport: 0,
      lastMood: 'default',
      lastTopic: '',
      slots: {},
      usedVariants: [],
    };
    this.sessions.set(key, fresh);
    return fresh;
  }

  resetSession(serverId: string, profileName: string, conversationKey: string): void {
    this.sessions.delete(this.sessionKey(serverId, profileName, conversationKey));
  }

  resetServer(serverId: string): void {
    const prefix = `${serverId}::`;
    for (const key of this.sessions.keys()) {
      if (key.startsWith(prefix)) {
        this.sessions.delete(key);
      }
    }
  }

  private pickVariant(
    pool: readonly string[],
    state: DemoDialogSessionState,
    bucketKey: string,
  ): string {
    if (pool.length === 0) return '';
    if (pool.length === 1) return pool[0]!;

    const unusedIndices: number[] = [];
    for (let i = 0; i < pool.length; i += 1) {
      const id = `${bucketKey}#${i}`;
      if (!state.usedVariants.includes(id)) {
        unusedIndices.push(i);
      }
    }

    const chosenIndex =
      unusedIndices.length > 0
        ? unusedIndices[state.turnCount % unusedIndices.length]!
        : state.turnCount % pool.length;

    const chosenId = `${bucketKey}#${chosenIndex}`;
    state.usedVariants.push(chosenId);
    if (state.usedVariants.length > MAX_LRU_VARIANTS) {
      state.usedVariants.splice(0, state.usedVariants.length - MAX_LRU_VARIANTS);
    }
    return pool[chosenIndex]!;
  }

  private interpolate(
    template: string,
    vars: Readonly<Record<string, string>>,
  ): string {
    return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => vars[key] ?? '');
  }

  private buildWorldReactionPrefix(
    persona: PersonaDialogGraph,
    state: DemoDialogSessionState,
    world: DemoWorldSnapshot | undefined,
    vars: Readonly<Record<string, string>>,
  ): string | undefined {
    if (!world) return undefined;

    if (
      world.resolvedApprovalTitle &&
      world.resolvedApprovalTitle !== state.seenApprovalResolved &&
      persona.worldReactions.approvalResolved.length > 0
    ) {
      state.seenApprovalResolved = world.resolvedApprovalTitle;
      const line = this.pickVariant(
        persona.worldReactions.approvalResolved,
        state,
        `${persona.personaSlug}:wr:approval`,
      );
      return this.interpolate(line, vars);
    }

    if (
      world.latestDoneTaskTitle &&
      world.doneCount > 0 &&
      world.latestDoneTaskTitle !== state.seenDoneTask &&
      persona.worldReactions.kanbanProgressed.length > 0
    ) {
      state.seenDoneTask = world.latestDoneTaskTitle;
      const line = this.pickVariant(
        persona.worldReactions.kanbanProgressed,
        state,
        `${persona.personaSlug}:wr:kanban`,
      );
      return this.interpolate(line, vars);
    }

    if (
      world.lastTriggeredRoutineName &&
      world.lastTriggeredRoutineName !== state.seenRoutine &&
      persona.worldReactions.routineTriggered.length > 0
    ) {
      state.seenRoutine = world.lastTriggeredRoutineName;
      const line = this.pickVariant(
        persona.worldReactions.routineTriggered,
        state,
        `${persona.personaSlug}:wr:routine`,
      );
      return this.interpolate(line, vars);
    }

    return undefined;
  }

  private findBestArcEntry(
    persona: PersonaDialogGraph,
    lower: string,
    intents: readonly string[],
    excludeArcId?: string,
  ): DialogArc | undefined {
    let bestArc: DialogArc | undefined;
    let bestScore = 0;

    for (const arc of persona.arcs) {
      if (arc.id === excludeArcId) continue;
      let score = 0;
      for (const kw of arc.entryKeywords) {
        if (containsPhrase(lower, kw)) {
          score += 3;
        }
      }
      for (const intent of arc.entryIntents ?? []) {
        if (intents.includes(intent)) {
          score += 2;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestArc = arc;
      }
    }

    return bestScore >= 2 ? bestArc : undefined;
  }

  private matchTransition(
    node: DialogNode,
    lower: string,
    intents: readonly string[],
  ): DialogTransition | undefined {
    let best: DialogTransition | undefined;
    let bestScore = 0;

    for (const tr of node.transitions) {
      let score = 0;
      for (const kw of tr.onKeywords ?? []) {
        if (containsPhrase(lower, kw)) {
          score += 4;
        }
      }
      for (const intent of tr.onIntents ?? []) {
        if (intents.includes(intent)) {
          score += 3;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        best = tr;
      }
    }
    return best;
  }

  planReply(params: {
    readonly serverId: string;
    readonly profileName: string;
    readonly personaSlug: string;
    readonly displayName: string;
    readonly conversationKey: string;
    readonly userText: string;
    readonly isVoiceTurn?: boolean;
    readonly worldState?: DemoWorldSnapshot;
  }): DemoDialogReply {
    const state = this.getSessionState(
      params.serverId,
      params.profileName,
      params.conversationKey,
    );
    state.turnCount += 1;

    const trimmed = params.userText.trim();
    const lower = normalizeText(trimmed);
    const intents = classifyIntents(lower, this.graph.intents);
    const mood = detectMood(lower, this.graph.moodLexicon);
    const topic = extractDialogTopic(trimmed, this.graph.stopPhrases);
    state.lastMood = mood;
    if (topic && topic !== 'that') {
      state.lastTopic = topic;
    }

    const persona =
      this.graph.personas[params.personaSlug] ?? customDialogPersonas.get(params.personaSlug);
    if (!persona) {
      return {
        text: `${params.displayName} here — noted "${topic}". Ready for your next move.`,
        detectedMood: mood,
        detectedIntents: intents,
      };
    }

    const vars: Record<string, string> = {
      topic,
      lastTopic: state.lastTopic || topic,
      userMood: mood,
      rapport: String(state.rapport),
      doneCount: String(params.worldState?.doneCount ?? 0),
      doneTaskTitle: params.worldState?.latestDoneTaskTitle ?? 'your latest card',
      pendingApprovalTitle:
        params.worldState?.resolvedApprovalTitle ??
        params.worldState?.pendingApprovalTitle ??
        'the pending approval',
      lastRoutineName: params.worldState?.lastTriggeredRoutineName ?? 'your scheduled routine',
      ...state.slots,
    };

    // 1. Slash commands
    if (trimmed.startsWith('/')) {
      return this.handleSlashCommand(persona, trimmed, state, mood, intents, params.worldState);
    }

    // 2. Easter eggs (high-priority delight!)
    for (const egg of persona.easterEggs) {
      if (egg.keywords.some((kw) => containsPhrase(lower, kw))) {
        const pool = params.isVoiceTurn && egg.voice && egg.voice.length > 0 ? egg.voice : egg.replies;
        const reply = this.interpolate(
          this.pickVariant(pool, state, `${persona.personaSlug}:egg:${egg.id}`),
          vars,
        );
        state.rapport = Math.min(5, state.rapport + 1);
        return {
          text: reply,
          activeArcId: state.activeArcId,
          nodeId: state.currentNodeId,
          detectedMood: mood,
          detectedIntents: intents,
        };
      }
    }

    // 3. World reaction prefix (only when a live demo DB mutation happened since last turn)
    const worldPrefix = this.buildWorldReactionPrefix(persona, state, params.worldState, vars);

    // 4. Explicit topic switch clears active arc
    if (intents.includes('switch_topic')) {
      state.activeArcId = undefined;
      state.currentNodeId = undefined;
    }

    // 5. Greeting on first turn (or explicit pure greeting with no active arc)
    const isPureGreeting =
      intents.includes('greeting') &&
      trimmed.length <= 48 &&
      !intents.some((i) => i !== 'greeting' && i !== 'gratitude');
    if (isPureGreeting && !state.activeArcId) {
      const pool = params.isVoiceTurn ? persona.greetings.voice : persona.greetings.text;
      const greeting = this.interpolate(
        this.pickVariant(pool, state, `${persona.personaSlug}:greeting`),
        vars,
      );
      return {
        text: worldPrefix ? `${worldPrefix}\n\n${greeting}` : greeting,
        detectedMood: mood,
        detectedIntents: intents,
      };
    }

    // 6. Active Arc continuation (or explicit jump to another arc if strongly matched)
    let activeArc = state.activeArcId
      ? persona.arcs.find((a) => a.id === state.activeArcId)
      : undefined;
    let nextNode: DialogNode | undefined;

    if (activeArc && state.currentNodeId) {
      const currentNode = activeArc.nodes[state.currentNodeId];
      if (currentNode) {
        const matchedTr = this.matchTransition(currentNode, lower, intents);
        if (matchedTr) {
          if (matchedTr.slotCapture) {
            state.slots[matchedTr.slotCapture.key] = matchedTr.slotCapture.value;
          }
          nextNode = activeArc.nodes[matchedTr.nextNodeId];
        } else {
          // Check if user strongly triggered a *different* arc
          const otherArc = this.findBestArcEntry(persona, lower, intents, activeArc.id);
          if (otherArc) {
            activeArc = otherArc;
            nextNode = otherArc.nodes[otherArc.entryNodeId];
          } else if (
            currentNode.defaultNextNodeId &&
            (intents.includes('affirmative') ||
              intents.includes('elaborate') ||
              intents.includes('negative') ||
              intents.includes('gratitude') ||
              intents.includes('why') ||
              intents.includes('challenge') ||
              trimmed.length <= 64)
          ) {
            nextNode = activeArc.nodes[currentNode.defaultNextNodeId];
          }
        }
      }
    }

    // 7. Enter a new arc if not continuing one
    if (!nextNode) {
      const matchedArc = this.findBestArcEntry(persona, lower, intents);
      if (matchedArc) {
        activeArc = matchedArc;
        nextNode = matchedArc.nodes[matchedArc.entryNodeId];
      }
    }

    // 8. Render matched FSM node
    if (activeArc && nextNode) {
      state.activeArcId = activeArc.id;
      state.currentNodeId = nextNode.id;
      if (nextNode.rapportDelta) {
        state.rapport = Math.min(5, state.rapport + nextNode.rapportDelta);
      }

      const pool = params.isVoiceTurn ? nextNode.voiceVariants : nextNode.variants;
      let body = this.interpolate(
        this.pickVariant(pool, state, `${persona.personaSlug}:${activeArc.id}:${nextNode.id}`),
        vars,
      );

      if (worldPrefix) {
        body = `${worldPrefix}\n\n${body}`;
      }
      if (!params.isVoiceTurn && nextNode.mediaUrl && !body.includes('MEDIA:')) {
        body = `${body}\n\nMEDIA:${nextNode.mediaUrl}`;
      }

      // If wrap node, gently release active arc after delivering wrap
      if (nextNode.stage === 'wrap') {
        state.activeArcId = undefined;
        state.currentNodeId = undefined;
      }

      return {
        text: body,
        toolCall: params.isVoiceTurn ? undefined : nextNode.toolCall,
        approval: nextNode.approval,
        mediaUrl: nextNode.mediaUrl,
        memoryNote: nextNode.memoryNote,
        activeArcId: activeArc.id,
        nodeId: nextNode.id,
        detectedMood: mood,
        detectedIntents: intents,
      };
    }

    // 9. High-variation mood-aware fallback composition
    const fallbackText = this.composeFallback(
      persona,
      state,
      trimmed,
      mood,
      intents,
      vars,
      Boolean(params.isVoiceTurn),
      worldPrefix,
    );

    return {
      text: fallbackText,
      activeArcId: state.activeArcId,
      nodeId: state.currentNodeId,
      detectedMood: mood,
      detectedIntents: intents,
    };
  }

  private composeFallback(
    persona: PersonaDialogGraph,
    state: DemoDialogSessionState,
    trimmed: string,
    mood: DialogMood,
    intents: readonly string[],
    vars: Readonly<Record<string, string>>,
    isVoiceTurn: boolean,
    worldPrefix: string | undefined,
  ): string {
    if (isVoiceTurn) {
      const voiceLine = this.interpolate(
        this.pickVariant(persona.fallbackPool.voice, state, `${persona.personaSlug}:fb:voice`),
        vars,
      );
      return worldPrefix ? `${worldPrefix} ${voiceLine}` : voiceLine;
    }

    let pool: readonly string[] = persona.fallbackPool.general;
    let bucket = 'general';
    if (trimmed.endsWith('?') || intents.includes('why')) {
      pool = persona.fallbackPool.curious;
      bucket = 'curious';
    } else if (mood === 'stressed' || intents.includes('gratitude')) {
      pool = persona.fallbackPool.reflective;
      bucket = 'reflective';
    } else if (mood === 'decisive' || intents.includes('approve_action')) {
      pool = persona.fallbackPool.action;
      bucket = 'action';
    }

    const core = this.interpolate(
      this.pickVariant(pool, state, `${persona.personaSlug}:fb:${bucket}`),
      vars,
    );

    const openerKey =
      mood !== 'default' && persona.openers[mood]?.length
        ? mood
        : state.turnCount > 2 && persona.openers['returning']?.length
          ? 'returning'
          : 'default';
    const openerPool = persona.openers[openerKey] ?? persona.openers['default'] ?? [];
    const opener =
      openerPool.length > 0 && state.turnCount % 2 === 0
        ? this.pickVariant(openerPool, state, `${persona.personaSlug}:op:${openerKey}`)
        : '';

    const closerPool =
      state.turnCount % 3 === 0
        ? persona.closers['question'] ?? []
        : persona.closers['nudge'] ?? [];
    const closer =
      closerPool.length > 0 && !core.endsWith('?')
        ? this.pickVariant(closerPool, state, `${persona.personaSlug}:cl`)
        : '';

    const parts = [worldPrefix, opener ? `${opener} ${core}` : core, closer].filter(
      (p): p is string => Boolean(p && p.trim().length > 0),
    );
    return parts.join('\n\n');
  }

  private handleSlashCommand(
    persona: PersonaDialogGraph,
    trimmed: string,
    state: DemoDialogSessionState,
    mood: DialogMood,
    intents: readonly string[],
    worldState?: DemoWorldSnapshot,
  ): DemoDialogReply {
    const cmd = trimmed.split(/\s+/)[0]?.toLowerCase() ?? '/';
    if (cmd === '/reset' || cmd === '/clear') {
      state.activeArcId = undefined;
      state.currentNodeId = undefined;
      state.slots = {};
      return {
        text: `${persona.displayName}: cleared our current conversation thread — fresh slate. What would you like to explore next?`,
        detectedMood: mood,
        detectedIntents: intents,
      };
    }
    if (cmd === '/status') {
      const arcLabel = state.activeArcId ? `active arc \`${state.activeArcId}\`` : 'idle (ready for any topic)';
      const done = worldState?.doneCount ?? 0;
      const pending = worldState?.pendingApprovalCount ?? 0;
      return {
        text: `**${persona.displayName} Demo Status:** ${arcLabel} · turn \`${state.turnCount}\` · rapport \`${state.rapport}/5\` · board done \`${done}\` · pending approvals \`${pending}\`.`,
        detectedMood: mood,
        detectedIntents: intents,
      };
    }
    const arcTitles = persona.arcs.map((a) => `**${a.title}**`).join(', ');
    return {
      text: `${persona.displayName} here (offline Demo Mode). Try asking about ${arcTitles}, say \`approve\` to test an approval card, or use \`/status\` / \`/reset\`.`,
      detectedMood: mood,
      detectedIntents: intents,
    };
  }

  /**
   * Choreographs a 2-to-3 beat multi-agent Group Room exchange:
   * Lead responds directly to the user -> Reactor riffs on/challenges Lead (using pairDynamics when available) -> Synthesizer lands the next step.
   */
  planRoomReplies(params: {
    readonly serverId: string;
    readonly roomId: string;
    readonly userText: string;
    readonly responders: readonly DemoRoomMemberInput[];
    readonly worldState?: DemoWorldSnapshot;
  }): DemoRoomDialogTurn[] {
    const turns: DemoRoomDialogTurn[] = [];
    const activeResponders = params.responders.slice(0, 3);
    if (activeResponders.length === 0) return turns;

    const lead = activeResponders[0]!;
    const leadPlan = this.planReply({
      serverId: params.serverId,
      profileName: lead.profileName,
      personaSlug: lead.personaSlug,
      displayName: lead.displayName,
      conversationKey: `${params.roomId}::${lead.profileName}`,
      userText: params.userText,
      worldState: params.worldState,
    });

    turns.push({
      profileName: lead.profileName,
      personaSlug: lead.personaSlug,
      displayName: lead.displayName,
      role: 'lead',
      text: leadPlan.text,
      toolCall: leadPlan.toolCall,
      approval: leadPlan.approval,
    });

    for (let i = 1; i < activeResponders.length; i += 1) {
      const member = activeResponders[i]!;
      const prev = activeResponders[i - 1]!;
      const role: 'react' | 'synthesize' = i === 1 ? 'react' : 'synthesize';
      const state = this.getSessionState(
        params.serverId,
        member.profileName,
        `${params.roomId}::${member.profileName}`,
      );
      state.turnCount += 1;

      const pair = this.graph.roomChoreography.pairDynamics.find(
        (d) => d.from === member.personaSlug && d.to === prev.personaSlug,
      );

      let replyText: string;
      if (pair && pair.lines.length > 0 && state.turnCount % 2 === 1) {
        replyText = this.pickVariant(
          pair.lines,
          state,
          `room:${params.roomId}:${member.personaSlug}:${prev.personaSlug}`,
        );
      } else {
        const bridgeKind =
          role === 'synthesize' ? 'synthesize' : state.turnCount % 2 === 0 ? 'pushback' : 'agree';
        const bridgePool = this.graph.roomChoreography.leadBridges[bridgeKind] ?? [];
        const bridge = this.interpolate(
          this.pickVariant(bridgePool, state, `room:bridge:${bridgeKind}`),
          { prevSpeaker: prev.displayName },
        );
        const memberPlan = this.planReply({
          serverId: params.serverId,
          profileName: member.profileName,
          personaSlug: member.personaSlug,
          displayName: member.displayName,
          conversationKey: `${params.roomId}::${member.profileName}`,
          userText: params.userText,
          isVoiceTurn: true,
          worldState: params.worldState,
        });
        replyText = bridge ? `${bridge} ${memberPlan.text}` : memberPlan.text;
      }

      turns.push({
        profileName: member.profileName,
        personaSlug: member.personaSlug,
        displayName: member.displayName,
        role,
        text: replyText,
      });
    }

    return turns;
  }
}
