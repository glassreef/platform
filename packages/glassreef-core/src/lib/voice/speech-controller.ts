/**
 * Voice & TTS playback engine for Eidolon for Hermes.
 *
 * Provides:
 * - `sanitizeMarkdownForSpeech`: strips `MEDIA:` directives, replaces fenced code blocks
 *   with `" Code snippet. "`, unwraps markdown links, and removes formatting tokens.
 * - `extractCompleteSentences`: low-latency streaming sentence splitter for `message.delta`.
 * - `assignCompanionVoices`: deterministic collision-free per-companion voice cohort
 *   assignment preferring local and enhanced voices.
 * - `SpeechPlaybackController`: queued playback with optional Server-Voice (`POST /api/audio/speak`)
 *   and transparent on-device `window.speechSynthesis` fallback, rate control (`0.85 | 1.0 | 1.15 | 1.3`),
 *   and observable speaking state.
 */

import type { AudioSpeakResponse } from '../protocol/dtos';

export type SpeechRate = 0.85 | 1.0 | 1.15 | 1.3;

export const SPEECH_RATE_OPTIONS: readonly SpeechRate[] = [0.85, 1.0, 1.15, 1.3] as const;

/**
 * Structural subset of the browser's `SpeechSynthesisVoice` interface so both
 * native voices and test doubles satisfy the type cleanly.
 */
export interface SpeechVoiceDescriptor {
  readonly voiceURI: string;
  readonly name: string;
  readonly lang: string;
  readonly localService: boolean;
  readonly default?: boolean;
}

export interface SpeechPlaybackState {
  readonly isSpeaking: boolean;
  readonly speakingMessageId: string | null;
  readonly readRepliesAloud: boolean;
  readonly useServerVoice: boolean;
  readonly speechRate: SpeechRate;
  readonly queueLength: number;
}

export type ServerAudioFetcher = (
  text: string,
  profile?: string,
) => Promise<Pick<AudioSpeakResponse, 'data_url' | 'ok' | 'error'> | null>;

export interface AudioElementLike {
  src: string;
  playbackRate: number;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  play(): Promise<void>;
  pause(): void;
}

export interface UtteranceLike {
  text: string;
  lang: string;
  rate: number;
  voice: SpeechSynthesisVoice | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

export interface SpeechSynthesisLike {
  readonly speaking: boolean;
  readonly paused: boolean;
  getVoices(): readonly SpeechVoiceDescriptor[];
  speak(utterance: UtteranceLike): void;
  cancel(): void;
}

export interface SpeechPlaybackControllerOptions {
  readonly readRepliesAloud?: boolean;
  readonly useServerVoice?: boolean;
  readonly speechRate?: SpeechRate;
  readonly voiceOverrides?: Readonly<Record<string, string>>;
  readonly fetchServerAudio?: ServerAudioFetcher;
  readonly onServerVoiceFallback?: (reason: string) => void;
  readonly preferredLang?: string;
  readonly speechSynthesis?: SpeechSynthesisLike | null;
  readonly createUtterance?: (text: string) => UtteranceLike;
  readonly createAudio?: (src: string) => AudioElementLike;
}

export interface SpeakOptions {
  readonly profile?: string;
  readonly onEnd?: () => void;
}

// --- Markdown-to-Speech Sanitization ---

const MEDIA_DIRECTIVE_RE = /[`"']?MEDIA:\s*\S+[`"']?/g;
const FENCED_CODE_BLOCK_RE = /(?:```|~~~)[\s\S]*?(?:```|~~~)/g;
const MARKDOWN_IMAGE_SPEECH_RE = /!\[([^\]]*)\]\([^)]+\)/g;
const MARKDOWN_LINK_SPEECH_RE = /\[([^\]]+)\]\([^)]+\)/g;
const HEADING_MARKER_RE = /^\s{0,3}#{1,6}\s+/gm;
const LIST_BULLET_RE = /^\s*[-*+]\s+/gm;
const BLOCKQUOTE_MARKER_RE = /^\s*>\s?/gm;
const INLINE_MARKERS_RE = /[`*_~#>]+/g;
const WHITESPACE_RE = /\s+/g;

/**
 * Converts assistant markdown into clean, natural-sounding spoken text:
 * - Strips `MEDIA:\S+` delivery tags
 * - Replaces fenced code blocks with `" Code snippet. "`
 * - Unwraps `[label](url)` -> `label` (and `![alt](url)` -> `alt`)
 * - Removes markdown syntax markers `# * _ ~ > \``
 */
export function sanitizeMarkdownForSpeech(markdown: string): string {
  if (!markdown) return '';

  let text = markdown;
  text = text.replace(MEDIA_DIRECTIVE_RE, ' ');
  text = text.replace(FENCED_CODE_BLOCK_RE, ' Code snippet. ');
  text = text.replace(MARKDOWN_IMAGE_SPEECH_RE, '$1');
  text = text.replace(MARKDOWN_LINK_SPEECH_RE, '$1');
  text = text.replace(HEADING_MARKER_RE, '');
  text = text.replace(LIST_BULLET_RE, '');
  text = text.replace(BLOCKQUOTE_MARKER_RE, '');
  text = text.replace(INLINE_MARKERS_RE, '');
  text = text.replace(WHITESPACE_RE, ' ');

  return text.trim();
}

// --- Streaming Sentence Splitter ---

const ABBREVIATIONS = new Set<string>([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'etc',
  'fig',
  'no',
  'inc',
  'ltd',
  'co',
  'e.g',
  'i.e',
  'u.s',
  'u.k',
]);

export interface ExtractedSentences {
  readonly sentences: string[];
  readonly remainder: string;
}

function countCodeFences(text: string): number {
  const matches = text.match(/```/g);
  return matches ? matches.length : 0;
}

function isAbbreviationBeforeDot(text: string, dotIndex: number): boolean {
  let start = dotIndex - 1;
  while (start >= 0 && /[A-Za-z.]/.test(text[start] ?? '')) {
    start -= 1;
  }
  const token = text.slice(start + 1, dotIndex).toLowerCase();
  if (!token) return false;
  if (ABBREVIATIONS.has(token)) return true;
  // Single capital letter initial like "J. K. Rowling"
  if (token.length === 1 && /[A-Z]/.test(text[dotIndex - 1] ?? '')) return true;
  return false;
}

function isDecimalOrVersionDot(text: string, dotIndex: number): boolean {
  const prev = text[dotIndex - 1] ?? '';
  const next = text[dotIndex + 1] ?? '';
  return /\d/.test(prev) && /\d/.test(next);
}

/**
 * Splits a streaming text buffer into complete speakable sentences plus the
 * trailing partial buffer. Holds back text inside an unclosed fenced code block.
 */
export function extractCompleteSentences(buffer: string): ExtractedSentences {
  if (!buffer) {
    return { sentences: [], remainder: '' };
  }

  // If we are currently inside an unclosed fenced code block, only scan up to its opening fence.
  let scanLimit = buffer.length;
  if (countCodeFences(buffer) % 2 === 1) {
    const lastFence = buffer.lastIndexOf('```');
    if (lastFence >= 0) {
      scanLimit = lastFence;
    }
  }

  const sentences: string[] = [];
  let cursor = 0;
  let inCodeFence = false;

  for (let i = 0; i < scanLimit; i += 1) {
    if (buffer.startsWith('```', i)) {
      inCodeFence = !inCodeFence;
      i += 2;
      continue;
    }

    if (inCodeFence) {
      continue;
    }

    const ch = buffer[i];

    // Paragraph break (\n\n) always completes a spoken segment.
    if (ch === '\n' && buffer[i + 1] === '\n') {
      const segment = buffer.slice(cursor, i).trim();
      if (segment.length > 0) {
        sentences.push(segment);
      }
      cursor = i + 2;
      while (cursor < scanLimit && (buffer[cursor] === '\n' || buffer[cursor] === ' ')) {
        cursor += 1;
      }
      i = cursor - 1;
      continue;
    }

    const isSentenceEnd =
      ch === '.' || ch === '!' || ch === '?' || ch === '…' || ch === '。' || ch === '！' || ch === '？';
    if (!isSentenceEnd) continue;

    if (ch === '.') {
      if (isDecimalOrVersionDot(buffer, i)) continue;
      if (isAbbreviationBeforeDot(buffer, i)) continue;
      // Skip ellipsis dots until the final dot
      if (buffer[i + 1] === '.') continue;
    }

    // Consume any closing quotes/parens immediately after punctuation (e.g. `Done." `)
    let endIdx = i + 1;
    while (endIdx < scanLimit && /["')\]”]/.test(buffer[endIdx] ?? '')) {
      endIdx += 1;
    }

    const nextChar = buffer[endIdx];
    const isCjkTerminator = ch === '。' || ch === '！' || ch === '？';
    const followedByBreak = nextChar !== undefined && /\s/.test(nextChar);

    if (followedByBreak || (isCjkTerminator && endIdx <= scanLimit)) {
      const segment = buffer.slice(cursor, endIdx).trim();
      if (segment.length > 0) {
        sentences.push(segment);
      }
      cursor = endIdx;
      while (cursor < scanLimit && /\s/.test(buffer[cursor] ?? '')) {
        cursor += 1;
      }
      i = cursor - 1;
    }
  }

  return {
    sentences,
    remainder: buffer.slice(cursor),
  };
}

// --- Deterministic Collision-Free Per-Companion Voice Assignment ---

export const CANONICAL_COMPANION_PROFILES: readonly string[] = [
  'default',
  'atlas',
  'lyra',
  'helios',
] as const;

export const EIDOLON_VOICE_COHORTS: readonly (readonly string[])[] = [
  ['sophia', 'elena', 'samantha', 'rachel'],
  ['dotty', 'becky', 'debby', 'ivy'],
  ['iris', 'nova', 'alice', 'samantha'],
  ['factory-architect', 'factory-runner', 'factory-qa', 'rd-scout', 'retro-panel'],
] as const;

const PREFERRED_VOICE_NAMES_BY_PROFILE: Readonly<Record<string, readonly string[]>> = {
  // Hermes Home Ops
  default: ['daniel', 'evan', 'oliver', 'arthur', 'jamie', 'alex', 'tom'],
  atlas: ['nathan', 'aaron', 'rishi', 'malcolm', 'gordon', 'fred', 'lee'],
  lyra: ['ava', 'samantha', 'moira', 'serena', 'allison', 'martha', 'nicky'],
  helios: ['karen', 'tessa', 'zoe', 'catherine', 'susan', 'fiona', 'victoria'],
  // Eidolon Strategy & Science
  sophia: ['ava', 'allison', 'susan', 'serena', 'victoria', 'karen', 'zoe'],
  elena: ['paulina', 'monica', 'marisol', 'moira', 'tessa', 'fiona', 'catherine'],
  samantha: ['samantha', 'zoe', 'nicky', 'martha', 'kate', 'ava', 'karen'],
  rachel: ['serena', 'fiona', 'catherine', 'stephanie', 'tessa', 'moira', 'allison'],
  // The Lim & Creative Studio
  dotty: ['allison', 'susan', 'martha', 'karen', 'moira', 'serena', 'victoria'],
  becky: ['zoe', 'nicky', 'samantha', 'tessa', 'ava', 'kate', 'karen'],
  debby: ['serena', 'fiona', 'catherine', 'ava', 'moira', 'allison', 'susan'],
  ivy: ['moira', 'tessa', 'karen', 'victoria', 'nicky', 'zoe', 'martha'],
  // Eidolon Inner Circle
  iris: ['ava', 'serena', 'moira', 'catherine', 'allison', 'fiona', 'susan'],
  nova: ['zoe', 'tessa', 'nicky', 'karen', 'kate', 'samantha', 'victoria'],
  alice: ['allison', 'martha', 'susan', 'fiona', 'catherine', 'moira', 'serena'],
  // GlassReef Software Factory
  'factory-architect': ['arthur', 'oliver', 'gordon', 'malcolm', 'evan', 'daniel', 'alex'],
  'factory-runner': ['nathan', 'aaron', 'jamie', 'tom', 'lee', 'rishi', 'fred'],
  'factory-qa': ['serena', 'catherine', 'martha', 'victoria', 'allison', 'karen', 'ava'],
  'rd-scout': ['tessa', 'zoe', 'nicky', 'moira', 'samantha', 'fiona', 'kate'],
  'retro-panel': ['rishi', 'malcolm', 'evan', 'gordon', 'susan', 'fiona', 'arthur'],
};

const NOVELTY_VOICE_RE =
  /\b(?:albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|organ|superstar|trinoids|whisper|wobble|zarvox)\b/i;

const ENHANCED_VOICE_RE = /\b(?:premium|enhanced|natural|neural|siri)\b/i;

function normalizeProfileSlug(profile: string): string {
  const cleaned = profile.trim().toLowerCase();
  return cleaned === 'hermes' ? 'default' : cleaned;
}

function normalizeVoiceName(name: string): string {
  return name.trim().toLowerCase();
}

function voiceNameMatchesPreference(actualName: string, wantedLower: string): boolean {
  const lower = normalizeVoiceName(actualName);
  if (lower === wantedLower) return true;
  const firstToken = lower.split(/[^a-z]+/)[0] ?? lower;
  return firstToken === wantedLower;
}

function voiceQualityScore(voice: SpeechVoiceDescriptor): number {
  let score = 0;
  if (voice.localService) score += 4;
  if (ENHANCED_VOICE_RE.test(voice.name) || ENHANCED_VOICE_RE.test(voice.voiceURI)) {
    score += 3;
  }
  if (/premium/i.test(voice.name) || /premium/i.test(voice.voiceURI)) {
    score += 2;
  }
  return score;
}

function localePreferenceScore(lang: string): number {
  switch (lang.toLowerCase()) {
    case 'en-us':
      return 5;
    case 'en-gb':
      return 4;
    case 'en-au':
      return 3;
    case 'en-ie':
      return 2;
    case 'en-in':
    case 'en-za':
      return 1;
    default:
      return 0;
  }
}

function djb2Hash(input: string): number {
  let hash = 5381;
  for (let i = 0; i < input.length; i += 1) {
    hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function compareVoices(a: SpeechVoiceDescriptor, b: SpeechVoiceDescriptor): number {
  const qDiff = voiceQualityScore(b) - voiceQualityScore(a);
  if (qDiff !== 0) return qDiff;

  const lDiff = localePreferenceScore(b.lang) - localePreferenceScore(a.lang);
  if (lDiff !== 0) return lDiff;

  const nameDiff = a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  if (nameDiff !== 0) return nameDiff;

  return a.voiceURI.localeCompare(b.voiceURI);
}

/**
 * Deterministically assigns distinct `SpeechSynthesisVoice` entries across a set
 * of companion profiles without collision (whenever enough voices exist),
 * preferring local and enhanced/premium voices.
 */
export function assignCompanionVoices(
  profiles: readonly string[],
  availableVoices: readonly SpeechVoiceDescriptor[],
  preferredLang = 'en',
): Record<string, SpeechVoiceDescriptor> {
  if (profiles.length === 0 || availableVoices.length === 0) {
    return {};
  }

  const nonNovelty = availableVoices.filter((v) => !NOVELTY_VOICE_RE.test(v.name));
  const basePool = nonNovelty.length > 0 ? nonNovelty : [...availableVoices];

  const langPrefix = preferredLang.trim().toLowerCase().split('-')[0] || 'en';
  const userLangPool = basePool.filter((v) => v.lang.toLowerCase().startsWith(langPrefix));
  const englishPool = basePool.filter((v) => v.lang.toLowerCase().startsWith('en'));

  let selectedPool: readonly SpeechVoiceDescriptor[];
  if (userLangPool.length >= Math.min(4, profiles.length)) {
    selectedPool = userLangPool;
  } else if (englishPool.length >= userLangPool.length && englishPool.length > 0) {
    selectedPool = englishPool;
  } else if (userLangPool.length > 0) {
    selectedPool = userLangPool;
  } else {
    selectedPool = basePool;
  }

  const ranked = selectedPool.toSorted(compareVoices);
  const allRanked = basePool.toSorted(compareVoices);

  // Deduplicate requested profiles while preserving caller order and original keys.
  const entries: { readonly key: string; readonly canonical: string }[] = [];
  const seenKeys = new Set<string>();
  for (const raw of profiles) {
    const key = raw.trim().toLowerCase();
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    entries.push({ key, canonical: normalizeProfileSlug(key) });
  }

  const assigned: Record<string, SpeechVoiceDescriptor> = {};
  const usedIds = new Set<string>();
  const usedNames = new Set<string>();

  // Pass 1: Match curated per-companion voice preference lists without collision.
  for (const { key, canonical } of entries) {
    const prefs = PREFERRED_VOICE_NAMES_BY_PROFILE[canonical];
    if (!prefs) continue;

    for (const wanted of prefs) {
      const match =
        ranked.find(
          (v) =>
            !usedIds.has(v.voiceURI) &&
            !usedNames.has(normalizeVoiceName(v.name)) &&
            voiceNameMatchesPreference(v.name, wanted),
        ) ??
        allRanked.find(
          (v) =>
            !usedIds.has(v.voiceURI) &&
            !usedNames.has(normalizeVoiceName(v.name)) &&
            voiceNameMatchesPreference(v.name, wanted),
        );

      if (match) {
        assigned[key] = match;
        usedIds.add(match.voiceURI);
        usedNames.add(normalizeVoiceName(match.name));
        break;
      }
    }
  }

  // Pass 2: Collision-free fallback across remaining ranked voices for known cohort profiles.
  for (let idx = 0; idx < entries.length; idx += 1) {
    const entry = entries[idx];
    if (!entry || assigned[entry.key]) continue;
    if (!(entry.canonical in PREFERRED_VOICE_NAMES_BY_PROFILE)) continue;

    const distinctNameAndId = ranked.find(
      (v) => !usedIds.has(v.voiceURI) && !usedNames.has(normalizeVoiceName(v.name)),
    );
    const distinctId = ranked.find((v) => !usedIds.has(v.voiceURI));
    const chosen = distinctNameAndId ?? distinctId ?? ranked[idx % ranked.length];
    if (chosen) {
      assigned[entry.key] = chosen;
      usedIds.add(chosen.voiceURI);
      usedNames.add(normalizeVoiceName(chosen.name));
    }
  }

  // Pass 3: Deterministic DJB2 hash fallback for custom companion profile names.
  for (const { key, canonical } of entries) {
    if (assigned[key]) continue;
    const unused = ranked.filter((v) => !usedIds.has(v.voiceURI));
    const pool = unused.length > 0 ? unused : ranked;
    const chosen = pool[djb2Hash(canonical) % pool.length];
    if (chosen) {
      assigned[key] = chosen;
      usedIds.add(chosen.voiceURI);
      usedNames.add(normalizeVoiceName(chosen.name));
    }
  }

  return assigned;
}

// --- SpeechPlaybackController ---

interface SpeechQueueItem {
  readonly messageId: string;
  readonly text: string;
  readonly profile?: string;
  readonly onEnd?: () => void;
}

function getDefaultSpeechSynthesis(): SpeechSynthesisLike | null {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis) {
    return window.speechSynthesis as unknown as SpeechSynthesisLike;
  }
  return null;
}

function defaultCreateUtterance(text: string): UtteranceLike {
  return new SpeechSynthesisUtterance(text) as unknown as UtteranceLike;
}

function defaultCreateAudio(src: string): AudioElementLike {
  const audio = new Audio(src);
  return audio as unknown as AudioElementLike;
}

export class SpeechPlaybackController {
  private readRepliesAloudEnabled: boolean;
  private useServerVoiceEnabled: boolean;
  private currentSpeechRate: SpeechRate;
  private voiceOverridesMap: Record<string, string>;
  private serverAudioFetcher?: ServerAudioFetcher;
  private readonly onServerVoiceFallback?: (reason: string) => void;
  private readonly preferredLang: string;
  private readonly synthesis: SpeechSynthesisLike | null;
  private readonly createUtterance: (text: string) => UtteranceLike;
  private readonly createAudio: (src: string) => AudioElementLike;

  private currentSpeakingMessageId: string | null = null;
  private queue: SpeechQueueItem[] = [];
  private isProcessing = false;
  private playbackGeneration = 0;
  private activeAudio: AudioElementLike | null = null;
  private streamBuffers = new Map<string, string>();
  private listeners = new Set<(state: SpeechPlaybackState) => void>();

  constructor(options: SpeechPlaybackControllerOptions = {}) {
    this.readRepliesAloudEnabled = options.readRepliesAloud ?? false;
    this.useServerVoiceEnabled = options.useServerVoice ?? false;
    this.currentSpeechRate = options.speechRate ?? 1.0;
    this.voiceOverridesMap = { ...options.voiceOverrides };
    this.serverAudioFetcher = options.fetchServerAudio;
    this.onServerVoiceFallback = options.onServerVoiceFallback;
    this.preferredLang =
      options.preferredLang ??
      (typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US');
    this.synthesis =
      options.speechSynthesis !== undefined ? options.speechSynthesis : getDefaultSpeechSynthesis();
    this.createUtterance = options.createUtterance ?? defaultCreateUtterance;
    this.createAudio = options.createAudio ?? defaultCreateAudio;
  }

  get isSpeaking(): boolean {
    return this.currentSpeakingMessageId !== null;
  }

  get speakingMessageId(): string | null {
    return this.currentSpeakingMessageId;
  }

  get readRepliesAloud(): boolean {
    return this.readRepliesAloudEnabled;
  }

  set readRepliesAloud(value: boolean) {
    if (this.readRepliesAloudEnabled === value) return;
    this.readRepliesAloudEnabled = value;
    if (!value) {
      this.stop();
    } else {
      this.emitState();
    }
  }

  get useServerVoice(): boolean {
    return this.useServerVoiceEnabled;
  }

  set useServerVoice(value: boolean) {
    if (this.useServerVoiceEnabled === value) return;
    this.useServerVoiceEnabled = value;
    this.emitState();
  }

  get speechRate(): SpeechRate {
    return this.currentSpeechRate;
  }

  set speechRate(rate: SpeechRate) {
    if (this.currentSpeechRate === rate) return;
    this.currentSpeechRate = rate;
    if (this.activeAudio) {
      this.activeAudio.playbackRate = rate;
    }
    this.emitState();
  }

  setFetchServerAudio(fetcher: ServerAudioFetcher | undefined): void {
    this.serverAudioFetcher = fetcher;
  }

  setVoiceOverride(profile: string, voiceURI: string | null): void {
    const key = normalizeProfileSlug(profile);
    if (!voiceURI) {
      delete this.voiceOverridesMap[key];
    } else {
      this.voiceOverridesMap[key] = voiceURI;
    }
  }

  getState(): SpeechPlaybackState {
    return {
      isSpeaking: this.isSpeaking,
      speakingMessageId: this.currentSpeakingMessageId,
      readRepliesAloud: this.readRepliesAloudEnabled,
      useServerVoice: this.useServerVoiceEnabled,
      speechRate: this.currentSpeechRate,
      queueLength: this.queue.length,
    };
  }

  subscribe(listener: (state: SpeechPlaybackState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitState(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  resolveVoiceForProfile(profile?: string): SpeechVoiceDescriptor | undefined {
    const voices = this.synthesis?.getVoices() ?? [];
    if (voices.length === 0) return undefined;

    const normalizedKey = profile ? normalizeProfileSlug(profile) : 'default';
    const overrideUri = this.voiceOverridesMap[normalizedKey];
    if (overrideUri) {
      const override = voices.find((v) => v.voiceURI === overrideUri);
      if (override) return override;
    }

    const eidolonCohort = EIDOLON_VOICE_COHORTS.find((cohort) => cohort.includes(normalizedKey));
    const cohortProfiles = eidolonCohort
      ? [...eidolonCohort]
      : CANONICAL_COMPANION_PROFILES.includes(normalizedKey)
        ? [...CANONICAL_COMPANION_PROFILES]
        : [...CANONICAL_COMPANION_PROFILES, normalizedKey];

    const assignments = assignCompanionVoices(cohortProfiles, voices, this.preferredLang);
    return assignments[normalizedKey];
  }

  /**
   * Immediately stops any current speech and speaks the provided markdown.
   */
  speak(messageId: string, markdown: string, options: SpeakOptions = {}): void {
    const plain = sanitizeMarkdownForSpeech(markdown);
    if (!plain) {
      options.onEnd?.();
      return;
    }

    this.stopInternal(false);
    this.currentSpeakingMessageId = messageId;
    this.queue.push({
      messageId,
      text: plain,
      profile: options.profile,
      onEnd: options.onEnd,
    });
    this.emitState();
    void this.drainQueue();
  }

  /**
   * Toggles playback for a specific message: stops if already speaking that
   * message, otherwise starts speaking it.
   */
  toggleSpeak(messageId: string, markdown: string, options: SpeakOptions = {}): void {
    if (this.currentSpeakingMessageId === messageId) {
      this.stop();
    } else {
      this.speak(messageId, markdown, options);
    }
  }

  /**
   * Appends a speakable sentence to the active playback queue for `messageId`
   * without interrupting in-flight speech for the same message.
   */
  enqueueSentence(messageId: string, sentence: string, options: SpeakOptions = {}): void {
    const plain = sanitizeMarkdownForSpeech(sentence);
    if (!plain) {
      options.onEnd?.();
      return;
    }

    if (this.currentSpeakingMessageId !== null && this.currentSpeakingMessageId !== messageId) {
      this.stopInternal(false);
    }

    this.currentSpeakingMessageId = messageId;
    this.queue.push({
      messageId,
      text: plain,
      profile: options.profile,
      onEnd: options.onEnd,
    });
    this.emitState();

    if (!this.isProcessing) {
      void this.drainQueue();
    }
  }

  /**
   * Feeds a streaming `message.delta` chunk, automatically extracting and
   * enqueuing complete sentences when `readRepliesAloud` is enabled.
   */
  feedDelta(messageId: string, delta: string, options: { readonly profile?: string } = {}): void {
    if (!this.readRepliesAloudEnabled || !delta) return;
    const prev = this.streamBuffers.get(messageId) ?? '';
    const { sentences, remainder } = extractCompleteSentences(prev + delta);
    this.streamBuffers.set(messageId, remainder);
    for (const sentence of sentences) {
      this.enqueueSentence(messageId, sentence, { profile: options.profile });
    }
  }

  /**
   * Flushes any trailing buffered text for `messageId` once streaming finishes.
   */
  flushStream(messageId: string, options: SpeakOptions = {}): void {
    const remaining = this.streamBuffers.get(messageId) ?? '';
    this.streamBuffers.delete(messageId);
    if (!this.readRepliesAloudEnabled) {
      options.onEnd?.();
      return;
    }
    const trimmed = remaining.trim();
    if (trimmed.length > 0) {
      this.enqueueSentence(messageId, trimmed, options);
    } else if (options.onEnd) {
      if (this.isSpeaking && this.currentSpeakingMessageId === messageId) {
        // Attach callback to a no-op completion marker on the queue tail
        const last = this.queue[this.queue.length - 1];
        if (last) {
          const prevOnEnd = last.onEnd;
          this.queue[this.queue.length - 1] = {
            ...last,
            onEnd: () => {
              prevOnEnd?.();
              options.onEnd?.();
            },
          };
        } else {
          options.onEnd();
        }
      } else {
        options.onEnd();
      }
    }
  }

  stop(): void {
    this.stopInternal(true);
  }

  private stopInternal(shouldEmit: boolean): void {
    const wasSpeaking = this.currentSpeakingMessageId !== null || this.queue.length > 0;
    this.playbackGeneration += 1;
    this.queue = [];
    this.streamBuffers.clear();
    this.isProcessing = false;
    this.currentSpeakingMessageId = null;

    if (this.activeAudio) {
      const audio = this.activeAudio;
      this.activeAudio = null;
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
        audio.src = '';
      } catch {
        // ignore audio teardown errors
      }
    }

    if (this.synthesis) {
      try {
        this.synthesis.cancel();
      } catch {
        // ignore synthesis cancel errors
      }
    }

    if (shouldEmit && wasSpeaking) {
      this.emitState();
    }
  }

  private async drainQueue(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;
    const gen = this.playbackGeneration;

    try {
      while (this.queue.length > 0 && this.playbackGeneration === gen) {
        const next = this.queue.shift();
        if (!next) break;

        this.currentSpeakingMessageId = next.messageId;
        this.emitState();

        await this.playQueueItem(next, gen);

        if (this.playbackGeneration !== gen) {
          return;
        }
        next.onEnd?.();
      }
    } finally {
      if (this.playbackGeneration === gen) {
        this.isProcessing = false;
        this.currentSpeakingMessageId = null;
        this.emitState();
      }
    }
  }

  private async playQueueItem(item: SpeechQueueItem, gen: number): Promise<void> {
    if (this.useServerVoiceEnabled && this.serverAudioFetcher) {
      const playedServerAudio = await this.tryPlayServerAudio(item, gen);
      if (playedServerAudio || this.playbackGeneration !== gen) {
        return;
      }
    }

    if (this.playbackGeneration !== gen) return;
    await this.playOnDeviceSynthesis(item, gen);
  }

  private async tryPlayServerAudio(item: SpeechQueueItem, gen: number): Promise<boolean> {
    if (!this.serverAudioFetcher) return false;
    try {
      const response = await this.serverAudioFetcher(item.text, item.profile);
      if (this.playbackGeneration !== gen) return true;
      const dataUrl = response?.data_url?.trim();
      if (!dataUrl) return false;

      return await new Promise<boolean>((resolve) => {
        const audio = this.createAudio(dataUrl);
        audio.playbackRate = this.currentSpeechRate;
        this.activeAudio = audio;

        let settled = false;
        const finish = (ok: boolean, failReason?: string): void => {
          if (settled) return;
          settled = true;
          if (this.activeAudio === audio) {
            this.activeAudio = null;
          }
          audio.onended = null;
          audio.onerror = null;
          if (!ok && failReason) {
            this.onServerVoiceFallback?.(failReason);
          }
          resolve(ok);
        };

        audio.onended = () => finish(true);
        audio.onerror = () => finish(false, 'audio playback failed');

        const playResult = audio.play();
        if (playResult && typeof playResult.then === 'function') {
          playResult.catch((err: unknown) => {
            const msg = err instanceof Error && err.message.trim() ? err.message : 'audio playback was blocked';
            finish(false, msg);
          });
        }
      });
    } catch (err: unknown) {
      const reason =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'the server could not synthesize speech';
      this.onServerVoiceFallback?.(reason);
      return false;
    }
  }

  private async playOnDeviceSynthesis(item: SpeechQueueItem, gen: number): Promise<void> {
    if (!this.synthesis) return;

    await new Promise<void>((resolve) => {
      if (this.playbackGeneration !== gen) {
        resolve();
        return;
      }

      const utterance = this.createUtterance(item.text);
      utterance.rate = this.currentSpeechRate;
      const voice = this.resolveVoiceForProfile(item.profile);
      if (voice) {
        utterance.voice = voice as unknown as SpeechSynthesisVoice;
        utterance.lang = voice.lang;
      } else {
        utterance.lang = this.preferredLang;
      }

      let settled = false;
      const done = (): void => {
        if (settled) return;
        settled = true;
        utterance.onend = null;
        utterance.onerror = null;
        resolve();
      };

      utterance.onend = done;
      utterance.onerror = done;

      try {
        this.synthesis?.speak(utterance);
      } catch {
        done();
      }
    });
  }
}
