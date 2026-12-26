import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  SpeechPlaybackController,
  assignCompanionVoices,
  extractCompleteSentences,
  sanitizeMarkdownForSpeech,
  type AudioElementLike,
  type SpeechSynthesisLike,
  type SpeechVoiceDescriptor,
  type UtteranceLike,
} from '@glassreef/core/lib/voice/speech-controller';
import {
  DEFAULT_AUTO_RESUME_DELAY_MS,
  DEFAULT_SILENCE_COMMIT_MS,
  HandsFreeVoiceEngine,
  computeNormalizedRms,
  type SpeechRecognitionLike,
} from '@glassreef/core/lib/voice/hands-free-engine';

function makeVoice(
  name: string,
  lang = 'en-US',
  localService = true,
  uriPrefix = 'voice://',
): SpeechVoiceDescriptor {
  return {
    voiceURI: `${uriPrefix}${name.toLowerCase().replace(/\s+/g, '-')}-${lang}`,
    name,
    lang,
    localService,
  };
}

class FakeSpeechSynthesis implements SpeechSynthesisLike {
  speaking = false;
  paused = false;
  spoken: UtteranceLike[] = [];
  cancelCount = 0;
  private voices: readonly SpeechVoiceDescriptor[];
  private autoFinish: boolean;

  constructor(voices: readonly SpeechVoiceDescriptor[] = [], autoFinish = true) {
    this.voices = voices;
    this.autoFinish = autoFinish;
  }

  getVoices(): readonly SpeechVoiceDescriptor[] {
    return this.voices;
  }

  speak(utterance: UtteranceLike): void {
    this.speaking = true;
    this.spoken.push(utterance);
    if (this.autoFinish) {
      queueMicrotask(() => {
        if (this.speaking) {
          this.speaking = false;
          utterance.onend?.();
        }
      });
    }
  }

  finishLast(): void {
    const last = this.spoken[this.spoken.length - 1];
    this.speaking = false;
    last?.onend?.();
  }

  cancel(): void {
    this.cancelCount += 1;
    this.speaking = false;
  }
}

function makeFakeUtterance(text: string): UtteranceLike {
  return {
    text,
    lang: 'en-US',
    rate: 1.0,
    voice: null,
    onend: null,
    onerror: null,
  };
}

class FakeSpeechRecognition implements SpeechRecognitionLike {
  static lastInstance: FakeSpeechRecognition | null = null;
  continuous = false;
  interimResults = false;
  lang = 'en-US';
  onresult: SpeechRecognitionLike['onresult'] = null;
  onerror: SpeechRecognitionLike['onerror'] = null;
  onend: SpeechRecognitionLike['onend'] = null;
  started = false;
  aborted = false;

  constructor() {
    FakeSpeechRecognition.lastInstance = this;
  }

  start(): void {
    this.started = true;
  }

  stop(): void {
    this.started = false;
    this.onend?.();
  }

  abort(): void {
    this.aborted = true;
    this.started = false;
  }

  emitResult(transcript: string, isFinal: boolean): void {
    this.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: {
          isFinal,
          length: 1,
          0: { transcript },
        },
      },
    });
  }
}

afterEach(() => {
  vi.useRealTimers();
  FakeSpeechRecognition.lastInstance = null;
});

describe('sanitizeMarkdownForSpeech', () => {
  it('strips MEDIA tags, replaces code blocks, unwraps links, and removes markdown syntax', () => {
    const input = [
      '# Welcome Back',
      'MEDIA:/workspace/snapshot.png',
      'Check [the **runbook**](https://example.com/runbook) for details.',
      '```ts',
      'const x = 42;',
      '```',
      '> *Note*: use `hermes status` ~~old~~ _now_.',
    ].join('\n');

    const cleaned = sanitizeMarkdownForSpeech(input);
    expect(cleaned).not.toContain('MEDIA:');
    expect(cleaned).not.toContain('https://example.com');
    expect(cleaned).not.toContain('const x = 42');
    expect(cleaned).toContain('Code snippet.');
    expect(cleaned).toContain('Welcome Back');
    expect(cleaned).toContain('the runbook');
    expect(cleaned).toContain('Note: use hermes status old now.');
    expect(cleaned).not.toMatch(/[#*_~>`]/);
  });
});

describe('extractCompleteSentences', () => {
  it('splits complete sentences and returns partial remainder while preserving abbreviations and decimals', () => {
    const res = extractCompleteSentences(
      'Dr. Smith measured 3.14 volts! Is it stable? Yes, almost done',
    );
    expect(res.sentences).toEqual(['Dr. Smith measured 3.14 volts!', 'Is it stable?']);
    expect(res.remainder).toBe('Yes, almost done');
  });

  it('holds back unclosed fenced code blocks until closed', () => {
    const open = extractCompleteSentences('Here is code. ```ts\nconst a = 1. ');
    expect(open.sentences).toEqual(['Here is code.']);
    expect(open.remainder).toBe('```ts\nconst a = 1. ');

    const closed = extractCompleteSentences(`${open.remainder}\n\`\`\`\nAll set! Next`);
    expect(closed.sentences).toEqual(['```ts\nconst a = 1. \n```\nAll set!']);
    expect(closed.remainder).toBe('Next');
  });
});

describe('assignCompanionVoices', () => {
  const voicePool: SpeechVoiceDescriptor[] = [
    makeVoice('Daniel (Enhanced)', 'en-GB', true),
    makeVoice('Nathan', 'en-US', true),
    makeVoice('Ava (Premium)', 'en-US', true),
    makeVoice('Karen', 'en-AU', true),
    makeVoice('Paulina', 'es-MX', true),
    makeVoice('Samantha (Enhanced)', 'en-US', true),
    makeVoice('Serena', 'en-GB', true),
    makeVoice('Allison', 'en-US', true),
    makeVoice('Zoe (Enhanced)', 'en-US', true),
    makeVoice('Moira', 'en-IE', true),
    makeVoice('Tessa', 'en-ZA', true),
    makeVoice('Fiona', 'en-GB', true),
    makeVoice('Daniel', 'en-GB', false, 'remote://'),
    makeVoice('Zarvox', 'en-US', true),
  ];

  it('assigns deterministic collision-free voices across companion cohorts preferring local/enhanced', () => {
    const homeOps = assignCompanionVoices(['hermes', 'atlas', 'lyra', 'helios'], voicePool);
    const uris = Object.values(homeOps).map((v) => v.voiceURI);
    expect(new Set(uris).size).toBe(4);
    expect(homeOps['hermes']?.localService).toBe(true);
    expect(homeOps['hermes']?.name).toBe('Daniel (Enhanced)');
    expect(homeOps['atlas']?.name).toBe('Nathan');
    expect(homeOps['lyra']?.name).toBe('Ava (Premium)');
    expect(homeOps['helios']?.name).toBe('Karen');

    // Deterministic across repeated calls
    const repeat = assignCompanionVoices(['hermes', 'atlas', 'lyra', 'helios'], voicePool);
    expect(repeat).toEqual(homeOps);
  });

  it('assigns distinct voices for all Eidolon cohorts without picking novelty voices', () => {
    const cohorts = [
      ['sophia', 'elena', 'samantha', 'rachel'],
      ['dotty', 'becky', 'debby', 'ivy'],
      ['iris', 'nova', 'alice', 'samantha'],
    ];

    for (const cohort of cohorts) {
      const assigned = assignCompanionVoices(cohort, voicePool);
      const uris = Object.values(assigned).map((v) => v.voiceURI);
      expect(new Set(uris).size).toBe(cohort.length);
      expect(Object.values(assigned).some((v) => v.name === 'Zarvox')).toBe(false);
    }
  });
});

describe('SpeechPlaybackController', () => {
  it('plays server audio when useServerVoice is enabled and falls back to speechSynthesis on failure', async () => {
    const synth = new FakeSpeechSynthesis([makeVoice('Daniel (Enhanced)', 'en-GB', true)]);
    const playedSrcs: string[] = [];
    const playedRates: number[] = [];

    const controller = new SpeechPlaybackController({
      useServerVoice: true,
      speechRate: 1.15,
      speechSynthesis: synth,
      createUtterance: makeFakeUtterance,
      fetchServerAudio: vi
        .fn()
        .mockResolvedValueOnce({ ok: true, data_url: 'data:audio/mpeg;base64,AAA' })
        .mockRejectedValueOnce(new Error('offline')),
      createAudio: (src): AudioElementLike => {
        const audio: AudioElementLike = {
          src,
          playbackRate: 1.0,
          onended: null,
          onerror: null,
          play: () => {
            playedSrcs.push(src);
            playedRates.push(audio.playbackRate);
            queueMicrotask(() => audio.onended?.());
            return Promise.resolve();
          },
          pause: () => undefined,
        };
        return audio;
      },
    });

    const states: boolean[] = [];
    controller.subscribe((s) => states.push(s.isSpeaking));

    await new Promise<void>((resolve) => {
      controller.speak('msg-1', 'Hello from server voice!', {
        profile: 'default',
        onEnd: resolve,
      });
    });

    expect(playedSrcs).toEqual(['data:audio/mpeg;base64,AAA']);
    expect(playedRates).toEqual([1.15]);
    expect(synth.spoken).toHaveLength(0);
    expect(controller.isSpeaking).toBe(false);
    expect(states).toContain(true);

    // Second call fails server fetch -> transparent fallback to on-device synthesis
    await new Promise<void>((resolve) => {
      controller.speak('msg-2', 'Fallback to local voice.', {
        profile: 'default',
        onEnd: resolve,
      });
    });

    expect(synth.spoken).toHaveLength(1);
    expect(synth.spoken[0]?.text).toBe('Fallback to local voice.');
    expect(synth.spoken[0]?.rate).toBe(1.15);
  });

  it('queues streaming deltas sentence-by-sentence and cancels cleanly on stop()', async () => {
    const synth = new FakeSpeechSynthesis([], false);
    const controller = new SpeechPlaybackController({
      readRepliesAloud: true,
      speechSynthesis: synth,
      createUtterance: makeFakeUtterance,
    });

    controller.feedDelta('stream-1', 'First sentence. Sec');
    await Promise.resolve();
    expect(synth.spoken).toHaveLength(1);
    expect(synth.spoken[0]?.text).toBe('First sentence.');
    expect(controller.speakingMessageId).toBe('stream-1');

    controller.feedDelta('stream-1', 'ond sentence! Trailing');
    controller.flushStream('stream-1');

    controller.stop();
    expect(controller.isSpeaking).toBe(false);
    expect(controller.speakingMessageId).toBeNull();
    expect(synth.cancelCount).toBeGreaterThanOrEqual(1);
  });
});

describe('HandsFreeVoiceEngine', () => {
  it('commits transcript after 1,600ms silence, auto-resumes 280ms after TTS ends, and supports bargeIn()', async () => {
    vi.useFakeTimers();

    const synth = new FakeSpeechSynthesis([], false);
    const speech = new SpeechPlaybackController({
      speechSynthesis: synth,
      createUtterance: makeFakeUtterance,
    });

    const committed: string[] = [];
    const interrupts = vi.fn();

    const engine = new HandsFreeVoiceEngine({
      speechController: speech,
      onCommitTranscript: (text) => committed.push(text),
      onInterrupt: interrupts,
      recognitionCtor: FakeSpeechRecognition,
      mediaDevices: null,
      audioContextCtor: null,
    });

    expect(engine.isRecognitionSupported()).toBe(true);
    engine.setHandsFreeEnabled(true);

    await engine.startListening();
    expect(engine.state).toBe('listening');

    FakeSpeechRecognition.lastInstance?.emitResult('Check the ZFS pool status', true);
    vi.advanceTimersByTime(DEFAULT_SILENCE_COMMIT_MS - 100);
    expect(committed).toHaveLength(0);

    vi.advanceTimersByTime(100);
    expect(committed).toEqual(['Check the ZFS pool status']);

    // Simulate assistant speaking and finishing -> auto-resume listening after 280ms
    speech.speak('reply-1', 'Pool is healthy.');
    await Promise.resolve();
    expect(engine.state).toBe('speaking');

    synth.finishLast();
    await vi.advanceTimersByTimeAsync(DEFAULT_AUTO_RESUME_DELAY_MS - 10);
    expect(engine.state).toBe('idle');

    await vi.advanceTimersByTimeAsync(20);
    expect(engine.state).toBe('listening');

    // Simulate barge-in while speaking
    speech.speak('reply-2', 'Long explanation coming up.');
    await Promise.resolve();
    expect(speech.isSpeaking).toBe(true);

    engine.bargeIn();
    await Promise.resolve();
    expect(speech.isSpeaking).toBe(false);
    expect(interrupts).toHaveBeenCalledTimes(1);
    expect(engine.state).toBe('listening');

    engine.dispose();
  });

  it('reports unsupported recognition gracefully and computes normalized RMS audio levels', async () => {
    const speech = new SpeechPlaybackController({ speechSynthesis: null });
    const engine = new HandsFreeVoiceEngine({
      speechController: speech,
      onCommitTranscript: () => undefined,
      recognitionCtor: null,
      mediaDevices: null,
      audioContextCtor: null,
    });

    expect(engine.isRecognitionSupported()).toBe(false);
    await engine.startListening();
    expect(engine.state).toBe('error');
    expect(engine.getSnapshot().error).toMatch(/not supported/i);
    engine.dispose();

    const silence = new Uint8Array(64).fill(128);
    expect(computeNormalizedRms(silence)).toBe(0);

    const loud = new Uint8Array(64).fill(255);
    expect(computeNormalizedRms(loud)).toBe(1);
  });
});
