/**
 * Reactive Voice/TTS & Ambient Hands-Free store wrapping
 * `SpeechPlaybackController` and `HandsFreeVoiceEngine`, wired to
 * `POST /api/audio/speak` for optional Server-Voice Read-Aloud.
 */

import { atom } from 'nanostores';
import { showToast } from './toast-store';
import { hermesRestClient } from '../lib/network/rest-client';
import {
  HandsFreeVoiceEngine,
  type HandsFreeState,
} from '../lib/voice/hands-free-engine';
import { SpeechPlaybackController } from '../lib/voice/speech-controller';
import { $preferences } from './preferences-store';
import { $activeServer, $appLocked, registerTenantLifecycle } from './servers-store';

export const $isSpeaking = atom<boolean>(false);
export const $speakingMessageId = atom<string | null>(null);
export const $ambientVoiceOpen = atom<boolean>(false);
export const $ambientState = atom<HandsFreeState>('idle');
export const $rmsLevel = atom<number>(0);
export const $liveTranscript = atom<string>('');
export const $handsFreeLoop = atom<boolean>(true);
export const $voiceError = atom<string | null>(null);

const initialPrefs = $preferences.get();

export const speechController = new SpeechPlaybackController({
  readRepliesAloud: initialPrefs.readRepliesAloud,
  useServerVoice: initialPrefs.useServerVoice,
  speechRate: initialPrefs.speechRate,
  voiceOverrides: initialPrefs.voiceByProfile,
  fetchServerAudio: async (text, profile) => {
    const server = $activeServer.get();
    if (!server || server.isDemo) return null;
    return await hermesRestClient.speakText(server, text, profile);
  },
  onServerVoiceFallback: (reason) => {
    showToast({
      title: 'Using browser voice',
      description: `Server voice unavailable (${reason}).`,
      variant: 'warning',
    });
  },
});

speechController.subscribe((state) => {
  $isSpeaking.set(state.isSpeaking);
  $speakingMessageId.set(state.speakingMessageId);
});

// Keep speechController synced with preferences
$preferences.subscribe((prefs) => {
  speechController.readRepliesAloud = prefs.readRepliesAloud;
  speechController.useServerVoice = prefs.useServerVoice;
  speechController.speechRate = prefs.speechRate;
  for (const [profile, uri] of Object.entries(prefs.voiceByProfile)) {
    speechController.setVoiceOverride(profile, uri);
  }
});

let commitHandler: ((transcript: string) => void) | null = null;
let interruptHandler: (() => void) | null = null;

export const handsFreeEngine = new HandsFreeVoiceEngine({
  speechController,
  onCommitTranscript: (transcript) => {
    $liveTranscript.set('');
    commitHandler?.(transcript);
  },
  onInterrupt: () => {
    interruptHandler?.();
  },
  onAudioLevel: (level) => {
    $rmsLevel.set(level);
  },
  onTranscriptChange: (interim, final) => {
    $liveTranscript.set(`${final} ${interim}`.trim());
  },
  onStateChange: (snapshot) => {
    $ambientState.set(snapshot.state);
    $handsFreeLoop.set(snapshot.handsFreeEnabled);
    $voiceError.set(snapshot.error);
  },
});

// Pause voice recognition & TTS immediately when App Lock Privacy Veil activates
$appLocked.subscribe((locked) => {
  if (locked) {
    speechController.stop();
    handsFreeEngine.stopListening();
  }
});

export function setVoiceHandlers(handlers: {
  readonly onCommitTranscript?: (transcript: string) => void;
  readonly onInterrupt?: () => void;
}): void {
  commitHandler = handlers.onCommitTranscript ?? null;
  interruptHandler = handlers.onInterrupt ?? null;
}

export function speakMessage(messageId: string, markdown: string, profile?: string): void {
  speechController.toggleSpeak(messageId, markdown, { profile });
}

export function stopSpeaking(): void {
  speechController.stop();
}

export async function openAmbientVoice(): Promise<void> {
  $ambientVoiceOpen.set(true);
  $voiceError.set(null);
  if (handsFreeEngine.isRecognitionSupported()) {
    await handsFreeEngine.startListening();
  } else {
    $voiceError.set('Speech recognition is unavailable in this browser; read-aloud TTS remains active.');
  }
}

export function closeAmbientVoice(): void {
  handsFreeEngine.stopListening();
  speechController.stop();
  $ambientVoiceOpen.set(false);
  $liveTranscript.set('');
  $rmsLevel.set(0);
}

export function toggleHandsFreeLoop(enabled: boolean): void {
  handsFreeEngine.setHandsFreeEnabled(enabled);
  $handsFreeLoop.set(enabled);
}

export function triggerBargeIn(): void {
  handsFreeEngine.bargeIn();
}

export function isSpeechRecognitionSupported(): boolean {
  return handsFreeEngine.isRecognitionSupported();
}

registerTenantLifecycle({
  hydrate: () => undefined,
  reset: () => {
    closeAmbientVoice();
  },
});
