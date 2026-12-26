/**
 * Persisted UI preferences, per-server BudgetPreferences, efficiency insights,
 * and DOM theme/canvas/font synchronization.
 */

import { atom } from 'nanostores';
import { migrateLegacyLocalStorageKeys } from '../lib/db/legacy-migration';
import type { UsageAnalyticsResponse } from '../lib/protocol/dtos';
import type { SpeechRate } from '../lib/voice/speech-controller';

export type ThemeMode = 'system' | 'light' | 'dark';
export type DarkCanvas = 'oled' | 'midnight' | 'graphite';
export type LightCanvas = 'warm-paper' | 'white';
export type FontStyle = 'default' | 'friendly' | 'editorial';
export type ChatStyle = 'standard' | 'bubbles';
export type CollapsedMicAction = 'ambient' | 'dictate';

export interface UserPreferences {
  readonly themeMode: ThemeMode;
  readonly darkCanvas: DarkCanvas;
  readonly lightCanvas: LightCanvas;
  readonly fontStyle: FontStyle;
  readonly chatStyle: ChatStyle;
  readonly streamReplies: boolean;
  readonly showToolCallsDefault: boolean;
  readonly foldFinishedTurns: boolean;
  readonly showMemoryUpdates: boolean;
  readonly showMessagePreviews: boolean;
  readonly animateCompanionPresence: boolean;
  readonly hapticsEnabled: boolean;
  readonly readRepliesAloud: boolean;
  readonly useServerVoice: boolean;
  readonly speechRate: SpeechRate;
  readonly voiceByProfile: Readonly<Record<string, string>>;
  readonly collapsedMicAction: CollapsedMicAction;
  readonly notificationsEnabled: boolean;
  readonly notifyReplies: boolean;
  readonly notifyApprovals: boolean;
  /** Strictly opt-in; always defaults to false. */
  readonly crashReportingEnabled: boolean;
  readonly favoriteModels: readonly string[];
}

export interface BudgetPreferences {
  readonly monthlyLimitUsd?: number;
  readonly dailyLimitUsd?: number;
}

export interface BudgetInsight {
  readonly id: 'low-cache-hit' | 'high-thinking-overhead' | 'projected-monthly-overrun';
  readonly severity: 'info' | 'warning' | 'critical';
  readonly title: string;
  readonly description: string;
  readonly actionable?: 'lower-thinking-effort';
}

const PREFS_STORAGE_KEY = 'glassreef.ui.preferences.v1';

export const DEFAULT_PREFERENCES: UserPreferences = {
  themeMode: 'dark',
  darkCanvas: 'oled',
  lightCanvas: 'warm-paper',
  fontStyle: 'default',
  chatStyle: 'standard',
  streamReplies: true,
  showToolCallsDefault: false,
  foldFinishedTurns: true,
  showMemoryUpdates: true,
  showMessagePreviews: true,
  animateCompanionPresence: true,
  hapticsEnabled: true,
  readRepliesAloud: false,
  useServerVoice: false,
  speechRate: 1.0,
  voiceByProfile: {},
  collapsedMicAction: 'ambient',
  notificationsEnabled: false,
  notifyReplies: true,
  notifyApprovals: true,
  crashReportingEnabled: false,
  favoriteModels: [],
};

function loadInitialPreferences(): UserPreferences {
  if (typeof localStorage === 'undefined') return DEFAULT_PREFERENCES;
  migrateLegacyLocalStorageKeys();
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return DEFAULT_PREFERENCES;
    }
    const obj = parsed as Partial<UserPreferences>;
    return {
      ...DEFAULT_PREFERENCES,
      ...obj,
      crashReportingEnabled: obj.crashReportingEnabled === true,
      voiceByProfile:
        obj.voiceByProfile && typeof obj.voiceByProfile === 'object'
          ? obj.voiceByProfile
          : {},
      favoriteModels: Array.isArray(obj.favoriteModels)
        ? obj.favoriteModels.filter((m): m is string => typeof m === 'string')
        : [],
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export const $preferences = atom<UserPreferences>(loadInitialPreferences());

export function updatePreferences(patch: Partial<UserPreferences>): void {
  const next: UserPreferences = {
    ...$preferences.get(),
    ...patch,
  };
  $preferences.set(next);
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
  }
  syncPreferencesToDom(next);
}

export function setProfileVoiceOverride(profile: string, voiceURI: string | null): void {
  const current = $preferences.get().voiceByProfile;
  const nextMap: Record<string, string> = { ...current };
  if (!voiceURI) {
    delete nextMap[profile];
  } else {
    nextMap[profile] = voiceURI;
  }
  updatePreferences({ voiceByProfile: nextMap });
}

export function toggleFavoriteModel(modelId: string): void {
  const current = $preferences.get().favoriteModels;
  const exists = current.includes(modelId);
  const next = exists ? current.filter((m) => m !== modelId) : [...current, modelId];
  updatePreferences({ favoriteModels: next });
}

export function resolveEffectiveTheme(mode: ThemeMode): 'dark' | 'light' {
  if (mode === 'dark' || mode === 'light') return mode;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

/**
 * Applies `data-theme`, `data-canvas`, and `data-font` to `document.documentElement`.
 */
export function syncPreferencesToDom(prefs: UserPreferences = $preferences.get()): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const effectiveTheme = resolveEffectiveTheme(prefs.themeMode);
  const canvas = effectiveTheme === 'dark' ? prefs.darkCanvas : prefs.lightCanvas;
  root.dataset.theme = effectiveTheme;
  root.dataset.canvas = canvas;
  root.dataset.font = prefs.fontStyle;
}

// --- Per-Server Budget Preferences & Efficiency Insights ---

function budgetKey(serverId: string): string {
  return `glassreef.spend_budget.v1.${serverId}`;
}

export function loadBudgetPreferences(serverId: string): BudgetPreferences {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(budgetKey(serverId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {};
    const obj = parsed as Partial<BudgetPreferences>;
    return {
      monthlyLimitUsd:
        typeof obj.monthlyLimitUsd === 'number' && obj.monthlyLimitUsd > 0
          ? obj.monthlyLimitUsd
          : undefined,
      dailyLimitUsd:
        typeof obj.dailyLimitUsd === 'number' && obj.dailyLimitUsd > 0
          ? obj.dailyLimitUsd
          : undefined,
    };
  } catch {
    return {};
  }
}

export function saveBudgetPreferences(serverId: string, budget: BudgetPreferences): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(budgetKey(serverId), JSON.stringify(budget));
}

export function evaluateBudgetInsights(
  usage: UsageAnalyticsResponse | null,
  budget: BudgetPreferences,
): BudgetInsight[] {
  if (!usage) return [];
  const insights: BudgetInsight[] = [];

  const totalInput = usage.totals.total_input ?? 0;
  const totalCacheRead = usage.totals.total_cache_read ?? 0;
  const totalOutput = usage.totals.total_output ?? 0;
  const totalReasoning = usage.totals.total_reasoning ?? 0;
  const totalPromptTokens = totalInput + totalCacheRead;

  if (totalPromptTokens > 50_000) {
    const cacheHitRatio = totalCacheRead / totalPromptTokens;
    if (cacheHitRatio < 0.35) {
      insights.push({
        id: 'low-cache-hit',
        severity: 'warning',
        title: `Low prompt cache hit rate (${Math.round(cacheHitRatio * 100)}%)`,
        description:
          'Avoid switching models mid-conversation or frequently editing system prompts to preserve cached prefixes.',
      });
    }
  }

  const totalGenTokens = totalOutput + totalReasoning;
  if (totalGenTokens > 20_000) {
    const thinkingRatio = totalReasoning / totalGenTokens;
    if (thinkingRatio > 0.45) {
      insights.push({
        id: 'high-thinking-overhead',
        severity: 'info',
        title: `High thinking token share (${Math.round(thinkingRatio * 100)}%)`,
        description:
          'Lowering reasoning effort on routine chats can significantly reduce latency and spend.',
        actionable: 'lower-thinking-effort',
      });
    }
  }

  const periodDays = Math.max(1, usage.period_days || usage.daily.length || 30);
  const totalSpend = usage.totals.total_actual_cost || usage.totals.total_estimated_cost;
  const dailyAvg = totalSpend / periodDays;
  const projectedMonthly = dailyAvg * 30;

  if (budget.monthlyLimitUsd && projectedMonthly > budget.monthlyLimitUsd) {
    insights.push({
      id: 'projected-monthly-overrun',
      severity: 'critical',
      title: `Projected monthly spend ($${projectedMonthly.toFixed(2)}) exceeds $${budget.monthlyLimitUsd.toFixed(2)} limit`,
      description: `Current daily average is $${dailyAvg.toFixed(2)}/day across the last ${periodDays} days.`,
    });
  } else if (budget.dailyLimitUsd && dailyAvg > budget.dailyLimitUsd) {
    insights.push({
      id: 'projected-monthly-overrun',
      severity: 'warning',
      title: `Daily average ($${dailyAvg.toFixed(2)}) exceeds $${budget.dailyLimitUsd.toFixed(2)}/day target`,
      description: `Projected 30-day total is $${projectedMonthly.toFixed(2)}.`,
    });
  }

  return insights;
}
