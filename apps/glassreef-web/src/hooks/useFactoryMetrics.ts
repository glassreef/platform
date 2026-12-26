import { useStore } from '@nanostores/react';
import { useMemo } from 'react';

import {
  resolveBlueprintBoardMap,
  type GlassReefBlueprint,
} from '@glassreef/core/lib/blueprint/blueprint';
import {
  $activeServer,
  $companions,
  $cronJobs,
  $kanbanBoards,
  $kanbanTasks,
  $pendingDecisions,
  $selectedBoardSlug,
  $usageTotals,
} from '@glassreef/core/store';

export type LoopStageId = 'scout' | 'pick' | 'build-qa' | 'retro';

export interface FactoryMetrics {
  readonly activeRuns: number;
  readonly inReview: number;
  readonly blockedTasks: number;
  readonly pendingApprovals: number;
  readonly rdCandidates: number;
  readonly researchNotes: number;
  readonly doneCount: number;
  readonly activeRoutines: number;
  readonly totalRoutines: number;
  readonly workingLanes: number;
  readonly totalLanes: number;
  readonly firstPassQaLabel: string;
  readonly sevenDaySpendLabel: string;
  readonly activeLoopStage: LoopStageId;
  readonly boardMap: Readonly<Record<string, string>>;
}

export function useFactoryMetrics(
  blueprint: GlassReefBlueprint,
  drawerRetroActive: boolean,
  boardOverrides: Readonly<Record<string, string>> = {},
): FactoryMetrics {
  const activeServer = useStore($activeServer);
  const boards = useStore($kanbanBoards);
  const selectedBoardSlug = useStore($selectedBoardSlug);
  const tasks = useStore($kanbanTasks);
  const cronJobs = useStore($cronJobs);
  const decisions = useStore($pendingDecisions);
  const companions = useStore($companions);
  const usageTotals = useStore($usageTotals);

  return useMemo(() => {
    const boardMap = resolveBlueprintBoardMap(blueprint, boards, boardOverrides);
    const rdLabLiveSlug = boardMap['rd-lab'] ?? 'rd-lab';
    const researchLiveSlug = boardMap['research-analysis'] ?? 'research-analysis';

    let activeRuns = 0;
    let inReview = 0;
    let blockedTasks = 0;
    let rdCandidates = 0;
    let researchNotes = 0;
    let doneCount = 0;

    for (const task of tasks) {
      if (task.status === 'running') activeRuns += 1;
      if (task.status === 'review') inReview += 1;
      if (task.status === 'blocked') blockedTasks += 1;
      if (task.status === 'done') doneCount += 1;
      if (task.boardSlug === rdLabLiveSlug) rdCandidates += 1;
      if (task.boardSlug === researchLiveSlug) researchNotes += 1;
    }

    const activeRoutines = cronJobs.filter((j) => !j.paused).length;
    const workingLanes = companions.filter((c) => c.active).length;

    const isDemoGlassReef = Boolean(activeServer?.isDemo) && activeServer?.id === 'demo-glassreef';
    const firstPassQaLabel = isDemoGlassReef
      ? '71.4%'
      : doneCount > 0
        ? `${Math.round((doneCount / Math.max(doneCount + blockedTasks, 1)) * 100)}%`
        : '—';

    let sevenDaySpendLabel = '—';
    if (isDemoGlassReef) {
      sevenDaySpendLabel = '$14.80';
    } else if (usageTotals !== null) {
      const cost =
        usageTotals.total_actual_cost > 0
          ? usageTotals.total_actual_cost
          : usageTotals.total_estimated_cost;
      sevenDaySpendLabel = `$${(Number.isFinite(cost) ? cost : 0).toFixed(2)}`;
    }

    let activeLoopStage: LoopStageId = 'build-qa';
    if (drawerRetroActive) {
      activeLoopStage = 'retro';
    } else if (selectedBoardSlug === researchLiveSlug) {
      activeLoopStage = 'scout';
    } else if (selectedBoardSlug === rdLabLiveSlug) {
      activeLoopStage = 'pick';
    }

    return {
      activeRuns,
      inReview,
      blockedTasks,
      pendingApprovals: decisions.length,
      rdCandidates,
      researchNotes,
      doneCount,
      activeRoutines,
      totalRoutines: cronJobs.length,
      workingLanes,
      totalLanes: companions.length,
      firstPassQaLabel,
      sevenDaySpendLabel,
      activeLoopStage,
      boardMap,
    };
  }, [
    activeServer?.id,
    activeServer?.isDemo,
    blueprint,
    boardOverrides,
    boards,
    companions,
    cronJobs,
    decisions.length,
    drawerRetroActive,
    selectedBoardSlug,
    tasks,
    usageTotals,
  ]);
}
