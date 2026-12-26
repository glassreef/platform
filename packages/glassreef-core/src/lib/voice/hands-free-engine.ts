/**
 * Hands-Free Voice Engine for Eidolon for Hermes.
 *
 * Wraps the browser Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`)
 * and Web Audio API (`AnalyserNode`) with:
 * - 1,600ms silence auto-commit timer
 * - Real-time normalized RMS audio-level callback (`0..1`) for the reactive voice orb
 * - Hands-Free auto-loop (resumes listening 280ms after final TTS utterance ends)
 * - Instant `bargeIn()` (stops TTS + invokes `onInterrupt` + opens microphone)
 * - Graceful browser capability detection (`isRecognitionSupported()`)
 */

import type { SpeechPlaybackController, SpeechPlaybackState } from './speech-controller';

export type HandsFreeState = 'idle' | 'listening' | 'speaking' | 'error';

export interface HandsFreeSnapshot {
  readonly state: HandsFreeState;
  readonly handsFreeEnabled: boolean;
  readonly interimTranscript: string;
  readonly finalTranscript: string;
  readonly audioLevel: number;
  readonly error: string | null;
  readonly recognitionSupported: boolean;
}

export interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
}

export interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

export interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: {
    readonly length: number;
    readonly [index: number]: SpeechRecognitionResultLike | undefined;
  };
}

export interface SpeechRecognitionErrorEventLike {
  readonly error: string;
  readonly message?: string;
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export interface HandsFreeVoiceEngineOptions {
  readonly speechController: SpeechPlaybackController;
  readonly silenceCommitMs?: number;
  readonly autoResumeDelayMs?: number;
  readonly lang?: string;
  readonly onCommitTranscript: (transcript: string) => void;
  readonly onInterrupt?: () => void;
  readonly onAudioLevel?: (level: number) => void;
  readonly onTranscriptChange?: (interim: string, final: string) => void;
  readonly onStateChange?: (snapshot: HandsFreeSnapshot) => void;
  readonly recognitionCtor?: SpeechRecognitionCtor | null;
  readonly mediaDevices?: Pick<MediaDevices, 'getUserMedia'> | null;
  readonly audioContextCtor?: (new () => AudioContext) | null;
}

export const DEFAULT_SILENCE_COMMIT_MS = 1_600;
export const DEFAULT_AUTO_RESUME_DELAY_MS = 280;

interface WindowWithWebkitSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
  AudioContext?: new () => AudioContext;
  webkitAudioContext?: new () => AudioContext;
}

function resolveBrowserRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as WindowWithWebkitSpeech;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function resolveBrowserAudioContextCtor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as WindowWithWebkitSpeech;
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * Computes normalized RMS audio level (`0..1`) from a time-domain `Uint8Array`
 * buffer produced by `AnalyserNode.getByteTimeDomainData`.
 */
export function computeNormalizedRms(samples: Uint8Array): number {
  if (samples.length === 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = ((samples[i] ?? 128) - 128) / 128;
    sumSquares += sample * sample;
  }
  const rms = Math.sqrt(sumSquares / samples.length);
  // Scale gently so normal conversational speech fills ~0.25..0.85 without clipping
  return Math.min(1, Math.max(0, rms * 2.5));
}

export class HandsFreeVoiceEngine {
  private readonly speechController: SpeechPlaybackController;
  private readonly silenceCommitMs: number;
  private readonly autoResumeDelayMs: number;
  private readonly lang: string;
  private readonly onCommitTranscript: (transcript: string) => void;
  private readonly onInterrupt?: () => void;
  private readonly onAudioLevel?: (level: number) => void;
  private readonly onTranscriptChange?: (interim: string, final: string) => void;
  private readonly onStateChange?: (snapshot: HandsFreeSnapshot) => void;
  private readonly recognitionCtor: SpeechRecognitionCtor | null;
  private readonly mediaDevices: Pick<MediaDevices, 'getUserMedia'> | null;
  private readonly audioContextCtor: (new () => AudioContext) | null;

  private currentState: HandsFreeState = 'idle';
  private handsFreeActive = false;
  private interimText = '';
  private finalText = '';
  private currentAudioLevel = 0;
  private lastError: string | null = null;

  private recognition: SpeechRecognitionLike | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private autoResumeTimer: ReturnType<typeof setTimeout> | null = null;

  private mediaStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserBuffer: Uint8Array<ArrayBuffer> | null = null;
  private meterRafId: number | null = null;

  private wasSpeaking = false;
  private disposed = false;
  private readonly unsubscribeSpeech: () => void;

  constructor(options: HandsFreeVoiceEngineOptions) {
    this.speechController = options.speechController;
    this.silenceCommitMs = options.silenceCommitMs ?? DEFAULT_SILENCE_COMMIT_MS;
    this.autoResumeDelayMs = options.autoResumeDelayMs ?? DEFAULT_AUTO_RESUME_DELAY_MS;
    this.lang =
      options.lang ??
      (typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US');
    this.onCommitTranscript = options.onCommitTranscript;
    this.onInterrupt = options.onInterrupt;
    this.onAudioLevel = options.onAudioLevel;
    this.onTranscriptChange = options.onTranscriptChange;
    this.onStateChange = options.onStateChange;

    this.recognitionCtor =
      options.recognitionCtor !== undefined
        ? options.recognitionCtor
        : resolveBrowserRecognitionCtor();
    this.mediaDevices =
      options.mediaDevices !== undefined
        ? options.mediaDevices
        : typeof navigator !== 'undefined' && navigator.mediaDevices
          ? navigator.mediaDevices
          : null;
    this.audioContextCtor =
      options.audioContextCtor !== undefined
        ? options.audioContextCtor
        : resolveBrowserAudioContextCtor();

    this.wasSpeaking = this.speechController.isSpeaking;
    this.unsubscribeSpeech = this.speechController.subscribe((speechState) => {
      this.handleSpeechStateChange(speechState);
    });
  }

  static isRecognitionSupported(): boolean {
    return resolveBrowserRecognitionCtor() !== null;
  }

  isRecognitionSupported(): boolean {
    return this.recognitionCtor !== null;
  }

  get state(): HandsFreeState {
    return this.currentState;
  }

  get handsFreeEnabled(): boolean {
    return this.handsFreeActive;
  }

  setHandsFreeEnabled(enabled: boolean): void {
    if (this.handsFreeActive === enabled) return;
    this.handsFreeActive = enabled;
    if (!enabled) {
      this.clearAutoResumeTimer();
    }
    this.emitSnapshot();
  }

  getSnapshot(): HandsFreeSnapshot {
    return {
      state: this.currentState,
      handsFreeEnabled: this.handsFreeActive,
      interimTranscript: this.interimText,
      finalTranscript: this.finalText,
      audioLevel: this.currentAudioLevel,
      error: this.lastError,
      recognitionSupported: this.isRecognitionSupported(),
    };
  }

  /**
   * Opens the microphone, starts browser `SpeechRecognition`, and attaches the
   * Web Audio `AnalyserNode` for reactive orb metering.
   */
  async startListening(): Promise<void> {
    if (this.disposed) return;

    this.clearAutoResumeTimer();

    if (!this.recognitionCtor) {
      this.currentState = 'error';
      this.lastError =
        'Voice input is not supported in this browser. Read-aloud replies remain available.';
      this.emitSnapshot();
      return;
    }

    // Stop any previous listening session cleanly before starting a fresh one.
    this.teardownRecognition(false);

    this.interimText = '';
    this.finalText = '';
    this.lastError = null;
    this.currentState = 'listening';
    this.emitSnapshot();

    const recognition = new this.recognitionCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = this.lang;

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      if (this.recognition !== recognition) return;
      let finalChunk = this.finalText;
      let interimChunk = '';

      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result?.[0]?.transcript ?? '';
        if (!text) continue;
        if (result?.isFinal) {
          finalChunk = finalChunk ? `${finalChunk} ${text.trim()}` : text.trim();
        } else {
          interimChunk += text;
        }
      }

      this.finalText = finalChunk.trim();
      this.interimText = interimChunk.trim();
      this.onTranscriptChange?.(this.interimText, this.finalText);
      this.emitSnapshot();
      this.resetSilenceTimer();
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (this.recognition !== recognition) return;
      // Ignore benign `aborted` / `no-speech` events when we intentionally stopped
      if (event.error === 'aborted') return;
      this.lastError = event.message ?? event.error;
      this.currentState = 'error';
      this.teardownRecognition(false);
      this.emitSnapshot();
    };

    recognition.onend = () => {
      if (this.recognition !== recognition) return;
      const combined = this.combinedTranscript();
      this.teardownRecognition(false);
      if (combined.length > 0) {
        this.commitCombinedTranscript(combined);
      } else if (this.currentState === 'listening') {
        this.currentState = this.speechController.isSpeaking ? 'speaking' : 'idle';
        this.emitSnapshot();
      }
    };

    this.recognition = recognition;

    try {
      recognition.start();
    } catch (err) {
      this.recognition = null;
      this.currentState = 'error';
      this.lastError = err instanceof Error ? err.message : 'Unable to start voice recognition.';
      this.emitSnapshot();
      return;
    }

    await this.startAudioLevelMeter();
  }

  /**
   * Stops active microphone capture and speech recognition without committing
   * any partial transcript.
   */
  stopListening(): void {
    this.clearAutoResumeTimer();
    this.teardownRecognition(true);
    this.interimText = '';
    this.finalText = '';
    if (this.currentState === 'listening') {
      this.currentState = this.speechController.isSpeaking ? 'speaking' : 'idle';
    }
    this.emitSnapshot();
  }

  /**
   * Instant Tap-to-Barge-In: stops active TTS playback, notifies the caller to
   * interrupt any running agent turn, and immediately opens the microphone.
   */
  bargeIn(): void {
    if (this.disposed) return;
    this.clearAutoResumeTimer();
    this.speechController.stop();
    this.onInterrupt?.();
    void this.startListening();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearSilenceTimer();
    this.clearAutoResumeTimer();
    this.teardownRecognition(true);
    this.unsubscribeSpeech();
  }

  private combinedTranscript(): string {
    return [this.finalText, this.interimText]
      .filter((part) => part.length > 0)
      .join(' ')
      .trim();
  }

  private resetSilenceTimer(): void {
    this.clearSilenceTimer();
    this.silenceTimer = setTimeout(() => {
      this.silenceTimer = null;
      const combined = this.combinedTranscript();
      if (!combined) return;
      this.teardownRecognition(true);
      this.commitCombinedTranscript(combined);
    }, this.silenceCommitMs);
  }

  private commitCombinedTranscript(transcript: string): void {
    this.interimText = '';
    this.finalText = '';
    this.currentState = this.speechController.isSpeaking ? 'speaking' : 'idle';
    this.onTranscriptChange?.('', '');
    this.emitSnapshot();
    this.onCommitTranscript(transcript);
  }

  private handleSpeechStateChange(speechState: SpeechPlaybackState): void {
    if (this.disposed) return;
    const nowSpeaking = speechState.isSpeaking;

    if (nowSpeaking) {
      this.clearAutoResumeTimer();
      if (this.currentState !== 'listening') {
        this.currentState = 'speaking';
        this.emitSnapshot();
      }
    } else if (this.wasSpeaking && !nowSpeaking) {
      if (this.currentState === 'speaking') {
        this.currentState = 'idle';
        this.emitSnapshot();
      }
      if (this.handsFreeActive && this.isRecognitionSupported()) {
        this.clearAutoResumeTimer();
        this.autoResumeTimer = setTimeout(() => {
          this.autoResumeTimer = null;
          if (!this.disposed && this.handsFreeActive && !this.speechController.isSpeaking) {
            void this.startListening();
          }
        }, this.autoResumeDelayMs);
      }
    }

    this.wasSpeaking = nowSpeaking;
  }

  private teardownRecognition(abortActive: boolean): void {
    this.clearSilenceTimer();
    this.stopAudioLevelMeter();

    if (this.recognition) {
      const rec = this.recognition;
      this.recognition = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      if (abortActive) {
        try {
          rec.abort();
        } catch {
          try {
            rec.stop();
          } catch {
            // ignore teardown error
          }
        }
      }
    }
  }

  private async startAudioLevelMeter(): Promise<void> {
    if (!this.mediaDevices || !this.audioContextCtor) return;
    try {
      const stream = await this.mediaDevices.getUserMedia({ audio: true });
      if (this.disposed || this.currentState !== 'listening') {
        for (const track of stream.getTracks()) track.stop();
        return;
      }

      const ctx = new this.audioContextCtor();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      this.mediaStream = stream;
      this.audioContext = ctx;
      this.analyser = analyser;
      this.analyserBuffer = new Uint8Array(new ArrayBuffer(analyser.fftSize));

      const sampleFrame = (): void => {
        if (this.disposed || !this.analyser || !this.analyserBuffer) return;
        this.analyser.getByteTimeDomainData(this.analyserBuffer);
        const level = computeNormalizedRms(this.analyserBuffer);
        this.currentAudioLevel = level;
        this.onAudioLevel?.(level);
        if (typeof requestAnimationFrame === 'function') {
          this.meterRafId = requestAnimationFrame(sampleFrame);
        }
      };

      if (typeof requestAnimationFrame === 'function') {
        this.meterRafId = requestAnimationFrame(sampleFrame);
      } else {
        sampleFrame();
      }
    } catch {
      // Microphone analyser is best-effort; SpeechRecognition can still operate
    }
  }

  private stopAudioLevelMeter(): void {
    if (this.meterRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.meterRafId);
      this.meterRafId = null;
    }
    this.analyser = null;
    this.analyserBuffer = null;

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.mediaStream = null;
    }

    if (this.audioContext) {
      const ctx = this.audioContext;
      this.audioContext = null;
      void ctx.close().catch(() => undefined);
    }

    if (this.currentAudioLevel !== 0) {
      this.currentAudioLevel = 0;
      this.onAudioLevel?.(0);
    }
  }

  private clearSilenceTimer(): void {
    if (this.silenceTimer !== null) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
  }

  private clearAutoResumeTimer(): void {
    if (this.autoResumeTimer !== null) {
      clearTimeout(this.autoResumeTimer);
      this.autoResumeTimer = null;
    }
  }

  private emitSnapshot(): void {
    this.onStateChange?.(this.getSnapshot());
  }
}
