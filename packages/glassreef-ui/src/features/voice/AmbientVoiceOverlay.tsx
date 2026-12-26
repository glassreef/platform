import { useStore } from '@nanostores/react';
import {
  AlertCircle,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button, Switch } from '@glassreef/ui/components/ui';
import {
  $activeConversationKey,
  $ambientState,
  $ambientVoiceOpen,
  $companions,
  $handsFreeLoop,
  $liveTranscript,
  $preferences,
  $rmsLevel,
  $streamingPhaseByConversation,
  $voiceError,
  closeAmbientVoice,
  conversationMapKey,
  handsFreeEngine,
  isSpeechRecognitionSupported,
  sendMessage,
  toggleHandsFreeLoop,
  triggerBargeIn,
} from '@glassreef/core/store';

export interface AmbientVoiceOverlayProps {
  profileName?: string;
  onSendTranscript?: (transcript: string) => void;
}

type OrbVisualState = 'listening' | 'thinking' | 'speaking' | 'error' | 'idle';

const ORB_COLOR_STYLES: Record<OrbVisualState, { ring: string; core: string; label: string }> = {
  listening: {
    ring: 'bg-[var(--brand-violet-500)]/25 border-[var(--brand-violet-500)]',
    core: 'from-[#8b5cf6] via-[#7c3aed] to-[#4c1d95]',
    label: 'Listening...',
  },
  thinking: {
    ring: 'bg-[var(--accent-amber-500)]/25 border-[var(--accent-amber-500)]',
    core: 'from-[#fbbf24] via-[#f59e0b] to-[#b45309]',
    label: 'Thinking... (Tap to interrupt)',
  },
  speaking: {
    ring: 'bg-[var(--status-green-500)]/25 border-[var(--status-green-500)]',
    core: 'from-[#34d399] via-[#10b981] to-[#065f46]',
    label: 'Speaking... (Tap to barge in)',
  },
  error: {
    ring: 'bg-[var(--status-red-500)]/25 border-[var(--status-red-500)]',
    core: 'from-[#f87171] via-[#ef4444] to-[#991b1b]',
    label: 'Voice unavailable',
  },
  idle: {
    ring: 'bg-[var(--stone-500)]/20 border-[var(--stone-500)]',
    core: 'from-[#a8a29e] via-[#78716c] to-[#44403c]',
    label: 'Muted — tap to speak',
  },
};

export function AmbientVoiceOverlay({
  profileName,
  onSendTranscript,
}: AmbientVoiceOverlayProps) {
  const isOpen = useStore($ambientVoiceOpen);
  const ambientState = useStore($ambientState);
  const rmsLevel = useStore($rmsLevel);
  const liveTranscript = useStore($liveTranscript);
  const handsFreeLoop = useStore($handsFreeLoop);
  const voiceError = useStore($voiceError);
  const prefs = useStore($preferences);
  const companions = useStore($companions);
  const activeConv = useStore($activeConversationKey);
  const streamingPhases = useStore($streamingPhaseByConversation);

  const [muted, setMuted] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  if (!isOpen) return null;

  const targetProfile = profileName ?? activeConv?.profileName ?? 'default';
  const companion = companions.find((c) => c.profileName === targetProfile);
  const activeMapKey = activeConv
    ? conversationMapKey(activeConv.profileName, activeConv.sessionKey)
    : null;
  const isThinking = Boolean(activeMapKey && streamingPhases[activeMapKey]);
  const recognitionSupported = isSpeechRecognitionSupported();

  const orbState: OrbVisualState =
    ambientState === 'error'
      ? 'error'
      : ambientState === 'speaking'
        ? 'speaking'
        : isThinking
          ? 'thinking'
          : !muted && ambientState === 'listening'
            ? 'listening'
            : 'idle';

  const orbTheme = ORB_COLOR_STYLES[orbState];
  const animatePresence = prefs.animateCompanionPresence && !prefersReducedMotion;
  // Scale orb smoothly between 180px and 204px (1.0 .. 1.133) with RMS level
  const orbScale = animatePresence ? 1 + Math.min(1, Math.max(0, rmsLevel)) * 0.133 : 1;

  const handleToggleMute = async () => {
    if (muted) {
      setMuted(false);
      if (recognitionSupported) {
        await handsFreeEngine.startListening();
      }
    } else {
      setMuted(true);
      handsFreeEngine.stopListening();
    }
  };

  const handleOrbPress = () => {
    if (orbState === 'speaking' || orbState === 'thinking') {
      setMuted(false);
      triggerBargeIn();
      return;
    }
    if (muted || orbState === 'idle') {
      void handleToggleMute();
    }
  };

  const handleSendNow = () => {
    const trimmed = liveTranscript.trim();
    if (!trimmed) return;
    $liveTranscript.set('');
    if (onSendTranscript) {
      onSendTranscript(trimmed);
    } else if (activeConv) {
      void sendMessage(activeConv.profileName, activeConv.sessionKey, trimmed);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ambient Voice Chat"
      className="fixed inset-0 z-50 flex flex-col justify-between bg-[var(--muse-bg)]/96 p-5 text-[var(--muse-text-primary)] backdrop-blur-xl sm:p-8"
    >
      {/* Top Bar */}
      <header className="mx-auto flex w-full max-w-2xl flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 rounded-full border border-[var(--muse-border)] bg-[var(--muse-surface)] pl-4 pr-2 py-1">
          <span className="text-xs font-semibold text-[var(--muse-text-primary)]">Hands-Free</span>
          <Switch
            label="Toggle Hands-Free loop"
            checked={handsFreeLoop}
            onCheckedChange={toggleHandsFreeLoop}
          />
        </div>

        <div className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--muse-border)] bg-[var(--muse-surface)] px-3.5 text-xs font-medium text-[var(--muse-text-secondary)]">
          <Volume2 className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
          <span>{companion?.displayName ?? targetProfile}</span>
          <span className="text-[var(--muse-text-muted)]">·</span>
          <span>{prefs.useServerVoice ? 'Server Voice' : 'On-Device Voice'}</span>
        </div>

        <Button
          variant="ghost"
          size="icon"
          aria-label="Close voice overlay"
          onClick={closeAmbientVoice}
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </Button>
      </header>

      {/* Center Reactive Orb & Live Subtitles */}
      <main className="mx-auto flex w-full max-w-xl flex-col items-center justify-center gap-6 text-center">
        <button
          type="button"
          onClick={handleOrbPress}
          aria-label={orbTheme.label}
          className="relative flex h-[220px] w-[220px] items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--brand-violet-500)] cursor-pointer"
        >
          <div
            aria-hidden="true"
            style={{ transform: `scale(${orbScale.toFixed(3)})` }}
            className={`flex h-[180px] w-[180px] items-center justify-center rounded-full border-2 transition-transform duration-100 ${orbTheme.ring}`}
          >
            <div
              className={`flex h-[156px] w-[156px] items-center justify-center rounded-full bg-gradient-to-br shadow-2xl ${orbTheme.core}`}
            >
              <Sparkles className="h-10 w-10 text-white/90" aria-hidden="true" />
            </div>
          </div>
        </button>

        <div className="space-y-2">
          <p className="text-sm font-semibold text-[var(--muse-text-primary)]">{orbTheme.label}</p>

          {/* Live Subtitles */}
          <div
            aria-live="polite"
            className="min-h-14 max-w-lg rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)]/70 bg-[var(--muse-surface)]/80 px-4 py-3 text-sm leading-relaxed text-[var(--muse-text-primary)]"
          >
            {liveTranscript ? (
              liveTranscript
            ) : (
              <span className="text-[var(--muse-text-muted)]">
                {recognitionSupported
                  ? 'Speak naturally — your words will appear here live.'
                  : 'Browser speech recognition is unavailable.'}
              </span>
            )}
          </div>
        </div>

        {/* Graceful Capability Notice */}
        {(!recognitionSupported || voiceError) && (
          <div
            role="status"
            className="flex max-w-md items-start gap-2.5 rounded-[var(--muse-radius-md)] border border-[var(--status-amber-500)]/40 bg-[var(--status-amber-500)]/10 p-3 text-left text-xs text-[var(--status-amber-500)]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {voiceError ??
                'This browser does not support Web Speech Recognition. You can still use Read Replies Aloud (TTS) in Chrome, Edge, Safari, or Firefox.'}
            </span>
          </div>
        )}
      </main>

      {/* Bottom Controls */}
      <footer className="mx-auto flex w-full max-w-md flex-wrap items-center justify-center gap-3">
        <Button
          variant={muted ? 'secondary' : 'pill'}
          size="lg"
          disabled={!recognitionSupported}
          onClick={() => void handleToggleMute()}
        >
          {muted ? (
            <>
              <MicOff className="h-5 w-5 text-[var(--status-red-500)]" aria-hidden="true" />
              Unmute
            </>
          ) : (
            <>
              <Mic className="h-5 w-5 text-[var(--brand-violet-500)]" aria-hidden="true" />
              Mute
            </>
          )}
        </Button>

        <Button
          variant="primary"
          size="lg"
          disabled={!liveTranscript.trim()}
          onClick={handleSendNow}
        >
          <Send className="h-5 w-5" aria-hidden="true" />
          Send Now
        </Button>

        <Button variant="danger" size="lg" onClick={closeAmbientVoice}>
          <PhoneOff className="h-5 w-5" aria-hidden="true" />
          End Voice Chat
        </Button>
      </footer>
    </div>
  );
}
