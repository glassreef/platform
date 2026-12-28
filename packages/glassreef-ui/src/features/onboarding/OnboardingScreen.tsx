import { useStore } from '@nanostores/react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  QrCode,
  Server,
  Shield,
  Sparkles,
  Unlock,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import type { ServerAuthType } from '@glassreef/core/lib/db/schema';
import { createLocalServerId } from '@glassreef/core/lib/db/tenant-guard';
import { listVisibleDemoPresets } from '@glassreef/core/lib/demo/demo-catalog';
import {
  buildNativeAuthorizeUrl,
  computeBearerExpiresAtMs,
  createPkceSession,
  exchangePkceToken,
  pollRelayPkceFlow,
  startRelayPkceFlow,
  type PkceCallbackResult,
  type PkceSession,
} from '@glassreef/core/lib/network/pkce-auth';
import { edgeSession } from '@glassreef/core/lib/network/edge-session';
import { fetchStatusAnonymously, hermesRestClient } from '@glassreef/core/lib/network/rest-client';
import { isCleartextWarningUrl, normalizeServerUrl } from '@glassreef/core/lib/protocol/address-parser';
import type { GlassReefSuggestedServer } from '@glassreef/core/lib/protocol/connect-link';
import type { ServerStatusResponse } from '@glassreef/core/lib/protocol/dtos';
import type { ServerTlsCredentials } from '@glassreef/core/lib/security/credential-vault';
import {
  $edgeSignInError,
  $relayCapabilities,
  addLiveServer,
  completeEdgeSignInIfPending,
  ensureRelayCapabilitiesDetected,
  launchDemoWorld,
  startEdgeSignIn,
} from '@glassreef/core/store';

import { ConnectMobileModal } from './ConnectMobileModal';
import { DemoServerPickerModal } from './DemoServerPickerModal';
import { PkceCallbackPasteDialog } from './PkceCallbackPasteDialog';
import { ServerSecurityModal } from './ServerSecurityModal';

/**
 * `cloud` is sign-in through the authenticating edge. It has no tab: it shows as a single
 * "Sign in" card, and only when the relay this app is served from reports that the edge is on.
 */
export type OnboardingAuthMode = 'sso' | 'password' | 'token' | 'none' | 'cloud';

const DEFAULT_ALLOWED_MODES: ReadonlyArray<OnboardingAuthMode> = [
  'sso',
  'password',
  'token',
  'none',
  'cloud',
];

const MODE_TO_AUTH_TYPE: Readonly<Record<OnboardingAuthMode, ServerAuthType>> = {
  sso: 'pkce',
  password: 'password',
  token: 'session_token',
  none: 'none',
  cloud: 'cloud',
};

const AUTH_TAB_DEFINITIONS: ReadonlyArray<{
  readonly mode: OnboardingAuthMode;
  readonly id: ServerAuthType;
  readonly label: string;
}> = [
  { mode: 'sso', id: 'pkce', label: 'Browser SSO' },
  { mode: 'password', id: 'password', label: 'Password' },
  { mode: 'token', id: 'session_token', label: 'Token' },
  { mode: 'none', id: 'none', label: 'No Auth' },
];

export interface OnboardingScreenProps {
  mode?: 'initial' | 'add';
  onComplete?: () => void;
  onCancel?: () => void;
  appTitle?: string;
  appSubtitle?: string;
  logoUrl?: string;
  setupGuideUrl?: string | null;
  allowedModes?: ReadonlyArray<OnboardingAuthMode>;
  showDemoButton?: boolean;
  /**
   * Optional pre-configured endpoint hint (e.g. from `resolveLocalSuggestedServer(import.meta.env)`
   * for a local Docker Compose stack or a parsed `glassreef://connect?...` link).
   * Probed anonymously on mount and surfaced as a 1-click connect / copy / QR card.
   */
  suggestedServer?: GlassReefSuggestedServer | null;
  /** Deep-link scheme for the Connect Mobile QR modal (`glassreef` by default). */
  connectLinkScheme?: 'glassreef' | 'hermes';
  /**
   * Show local-relay mTLS (.p12 / PEM) & Custom Root CA controls in Web onboarding.
   * Defaults to `false` (Web uses OS/browser cert stores or Proxy Headers; native mTLS remains enabled on iOS/Android).
   */
  showMtlsControls?: boolean;
  showProxyHeaders?: boolean;
}

type PkceSignInPhase = 'idle' | 'waiting_callback' | 'exchanging_token' | 'connecting';

interface ProbedServer {
  readonly normalizedUrl: string;
  readonly status: ServerStatusResponse | null;
  readonly reachable: boolean;
}

export function OnboardingScreen({
  mode = 'initial',
  onComplete,
  onCancel,
  appTitle = 'Eidolon for Hermes',
  appSubtitle = 'Connect to your self-hosted Hermes Agent server or explore an offline demo world.',
  logoUrl,
  setupGuideUrl,
  allowedModes = DEFAULT_ALLOWED_MODES,
  showDemoButton = true,
  suggestedServer = null,
  connectLinkScheme = 'glassreef',
  showMtlsControls = false,
  showProxyHeaders = false,
}: OnboardingScreenProps) {
  const relayCaps = useStore($relayCapabilities);

  useEffect(() => {
    void ensureRelayCapabilitiesDetected();
  }, []);

  const effectiveLogoUrl =
    logoUrl !== undefined
      ? logoUrl
      : appTitle === 'Eidolon for Hermes'
        ? '/icons/hermes-icon.png'
        : '';
  const effectiveSetupGuideUrl =
    setupGuideUrl !== undefined
      ? setupGuideUrl
      : appTitle === 'Eidolon for Hermes'
        ? 'https://hermes.eidolonlabs.ai/setup'
        : null;

  const effectiveAllowedModes =
    allowedModes.length > 0 ? allowedModes : DEFAULT_ALLOWED_MODES;
  const allowedAuthTypes = new Set<ServerAuthType>(
    effectiveAllowedModes.map((m) => MODE_TO_AUTH_TYPE[m]),
  );
  const baseVisibleTabs = AUTH_TAB_DEFINITIONS.filter((tab) => allowedAuthTypes.has(tab.id));
  const fallbackAuthTab: ServerAuthType = baseVisibleTabs[0]?.id ?? 'pkce';

  const coerceAllowedTab = (candidate: ServerAuthType): ServerAuthType =>
    allowedAuthTypes.has(candidate) ? candidate : fallbackAuthTab;

  // Cloud sign-in (authenticating edge). 'checking' until the relay says whether the edge is on.
  const cloudAllowed = effectiveAllowedModes.includes('cloud');
  const [cloudPhase, setCloudPhase] = useState<
    'checking' | 'unavailable' | 'ready' | 'redirecting' | 'completing'
  >(cloudAllowed ? 'checking' : 'unavailable');
  const [cloudLocalError, setCloudError] = useState<string | null>(null);
  const cloudStoreError = useStore($edgeSignInError);
  const cloudError = cloudLocalError ?? cloudStoreError;
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);
  const cloudStartedRef = useRef(false);

  useEffect(() => {
    if (!cloudAllowed) return;
    // The redirect back from the identity provider carries a single-use code: handle it once,
    // even when React runs this effect twice in development.
    if (cloudStartedRef.current) return;
    cloudStartedRef.current = true;
    void (async () => {
      // App start normally finishes the redirect before this screen shows; this covers shells
      // that render onboarding without it.
      const isCallback =
        typeof window !== 'undefined' && edgeSession.isSignInCallback(window.location.href);
      if (isCallback) {
        setCloudPhase('completing');
        try {
          const outcome = await completeEdgeSignInIfPending();
          if (outcome === 'signed_in') {
            onCompleteRef.current?.();
            return;
          }
        } catch (err) {
          setCloudError(err instanceof Error ? err.message : 'Sign-in could not be completed.');
        }
      }
      const status = await edgeSession.fetchStatus();
      setCloudPhase(status ? 'ready' : 'unavailable');
    })();
  }, [cloudAllowed]);

  const handleCloudSignIn = async () => {
    setCloudError(null);
    setCloudPhase('redirecting');
    try {
      await startEdgeSignIn();
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Sign-in could not be started.');
      setCloudPhase('ready');
    }
  };

  const [rawUrl, setRawUrl] = useState('');
  const [nickname, setNickname] = useState('');
  const [customHeaders, setCustomHeaders] = useState<Record<string, string>>({});
  const [tlsConfig, setTlsConfig] = useState<ServerTlsCredentials | undefined>(undefined);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [probed, setProbed] = useState<ProbedServer | null>(null);

  const [authTab, setAuthTab] = useState<ServerAuthType>(() => coerceAllowedTab('pkce'));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [sessionToken, setSessionToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [pkcePhase, setPkcePhase] = useState<PkceSignInPhase>('idle');
  const [authError, setAuthError] = useState<string | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);
  const [launchingDirectDemo, setLaunchingDirectDemo] = useState(false);

  const [securityOpen, setSecurityOpen] = useState(false);
  const [demoPickerOpen, setDemoPickerOpen] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [copiedSuggested, setCopiedSuggested] = useState(false);
  const [suggestedProbeResult, setSuggestedProbeResult] = useState<{
    url: string;
    state: 'reachable' | 'unreachable';
    status: ServerStatusResponse | null;
  } | null>(null);
  const [pkcePasteOpen, setPkcePasteOpen] = useState(false);
  const [pendingPkce, setPendingPkce] = useState<{
    session: PkceSession;
    authorizeUrl: string;
    normalizedUrl: string;
  } | null>(null);

  const pkceAbortRef = useRef<AbortController | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  const suggestedUrl = suggestedServer?.url ?? '';
  const suggestedParsed = suggestedUrl ? normalizeServerUrl(suggestedUrl) : null;
  const suggestedProbeState: 'idle' | 'checking' | 'reachable' | 'unreachable' = !suggestedUrl
    ? 'idle'
    : !suggestedParsed?.ok
      ? 'unreachable'
      : suggestedProbeResult?.url === suggestedUrl
        ? suggestedProbeResult.state
        : 'checking';
  const suggestedStatus =
    suggestedProbeResult?.url === suggestedUrl ? suggestedProbeResult.status : null;

  // Silent, strictly anonymous /api/status probe for a configured local/suggested endpoint
  useEffect(() => {
    if (!suggestedUrl) return;
    const parsed = normalizeServerUrl(suggestedUrl);
    if (!parsed.ok) return;

    let cancelled = false;
    void (async () => {
      try {
        const caps = await ensureRelayCapabilitiesDetected();
        if (cancelled) return;
        const status = await fetchStatusAnonymously(parsed.url, {
          useRelay: caps.relay,
        });
        if (cancelled) return;
        setSuggestedProbeResult({ url: suggestedUrl, state: 'reachable', status });
      } catch {
        if (cancelled) return;
        setSuggestedProbeResult({ url: suggestedUrl, state: 'unreachable', status: null });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [suggestedUrl]);

  const handleApplySuggestedServer = () => {
    if (!suggestedServer) return;
    const parsed = normalizeServerUrl(suggestedServer.url);
    const targetUrl = parsed.ok ? parsed.url : suggestedServer.url;
    setRawUrl(targetUrl);
    setNickname(suggestedServer.name);
    if (suggestedServer.username) {
      setUsername(suggestedServer.username);
    }
    setProbeError(null);
    setAuthError(null);

    if (suggestedServer.authMode) {
      setAuthTab(coerceAllowedTab(MODE_TO_AUTH_TYPE[suggestedServer.authMode]));
    } else if (suggestedStatus) {
      if (suggestedStatus.auth_required === false) {
        setAuthTab(coerceAllowedTab('none'));
      } else if (
        suggestedStatus.auth_providers?.includes('basic') ||
        suggestedStatus.auth_flows?.includes('password')
      ) {
        setAuthTab(coerceAllowedTab('password'));
      } else if (suggestedStatus.auth_flows?.includes('native_pkce')) {
        setAuthTab(coerceAllowedTab('pkce'));
      }
    }

    setProbed({
      normalizedUrl: targetUrl,
      status: suggestedStatus,
      reachable: suggestedProbeState === 'reachable',
    });

    window.setTimeout(() => {
      passwordInputRef.current?.focus();
    }, 50);
  };

  const handleCopySuggestedUrl = async () => {
    if (!suggestedServer?.url) return;
    try {
      await navigator.clipboard.writeText(suggestedServer.url);
      setCopiedSuggested(true);
      window.setTimeout(() => setCopiedSuggested(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const probedProviders = probed?.status?.auth_providers ?? [];
  const probedSupportsPassword =
    probedProviders.includes('basic') || (probed?.status?.auth_flows?.includes('password') ?? false);
  const probedHasExternalSso = probedProviders.some((p) => p !== 'basic');
  const hideRemoteBasicPkce =
    !relayCaps.pkceLoopback && probedSupportsPassword && !probedHasExternalSso;
  const visibleTabs = hideRemoteBasicPkce
    ? baseVisibleTabs.filter((tab) => tab.id !== 'pkce')
    : baseVisibleTabs;
  const visibleTabIds = new Set<ServerAuthType>(visibleTabs.map((tab) => tab.id));
  const coercedTab = coerceAllowedTab(authTab);
  const activeAuthTab = visibleTabIds.has(coercedTab)
    ? coercedTab
    : (visibleTabs[0]?.id ?? coercedTab);

  const parsedPreview = rawUrl.trim() ? normalizeServerUrl(rawUrl) : null;
  const cleartextWarning =
    parsedPreview?.ok === true && isCleartextWarningUrl(parsedPreview.url);

  const handleProbe = async (e?: FormEvent) => {
    e?.preventDefault();
    setProbeError(null);
    setAuthError(null);

    const parsed = normalizeServerUrl(rawUrl);
    if (!parsed.ok) {
      setProbeError(parsed.error.message);
      return;
    }

    setProbing(true);
    try {
      // Phase 1: strictly anonymous /api/status probe (credentials: 'omit', zero auth headers)
      const status = await fetchStatusAnonymously(parsed.url, {
        customHeaders,
        tls: tlsConfig,
        useRelay: relayCaps.relay,
      });
      setProbed({
        normalizedUrl: parsed.url,
        status,
        reachable: true,
      });

      if (!nickname.trim()) {
        try {
          setNickname(new URL(parsed.url).hostname);
        } catch {
          // Keep empty nickname
        }
      }

      const supportsPassword =
        status.auth_providers?.includes('basic') || status.auth_flows?.includes('password');
      const hasExternalSsoProvider = (status.auth_providers ?? []).some((p) => p !== 'basic');

      if (status.auth_required === false) {
        setAuthTab(coerceAllowedTab('none'));
      } else if (!relayCaps.pkceLoopback && supportsPassword && !hasExternalSsoProvider) {
        setAuthTab(coerceAllowedTab('password'));
      } else if (status.auth_flows?.includes('native_pkce')) {
        setAuthTab(coerceAllowedTab('pkce'));
      } else if (supportsPassword) {
        setAuthTab(coerceAllowedTab('password'));
      } else {
        setAuthTab(coerceAllowedTab('pkce'));
      }
    } catch (err) {
      setProbed({
        normalizedUrl: parsed.url,
        status: null,
        reachable: false,
      });
      setProbeError(
        err instanceof Error
          ? `${err.message}. You can still choose an authentication method or check TLS/CORS settings.`
          : 'Unable to reach /api/status anonymously.',
      );
    } finally {
      setProbing(false);
    }
  };

  const finishPkceExchange = async (
    normalizedUrl: string,
    session: PkceSession,
    callback: PkceCallbackResult,
  ) => {
    let tempRelayId: string | null = null;
    try {
      setPkcePhase('exchanging_token');
      let tokenEndpoint = `${normalizedUrl.replace(/\/+$/, '')}/auth/native/token`;
      if (relayCaps.relay) {
        tempRelayId = `pkce-${createLocalServerId()}`;
        await hermesRestClient.registerRelayTarget(
          tempRelayId,
          normalizedUrl,
          customHeaders,
          undefined,
          tlsConfig,
        );
        tokenEndpoint = `/api/relay/${encodeURIComponent(tempRelayId)}/auth/native/token`;
      }
      const bearer = await exchangePkceToken(tokenEndpoint, callback.code, session.codeVerifier, {
        customHeaders: relayCaps.relay ? undefined : customHeaders,
      });
      const expiresAt = computeBearerExpiresAtMs(bearer);

      setPkcePhase('connecting');
      await addLiveServer({
        name: nickname.trim() || undefined,
        rawUrl: normalizedUrl,
        authType: 'pkce',
        credentials: {
          accessToken: bearer.access_token,
          refreshToken: bearer.refresh_token,
          provider: bearer.provider,
          userId: bearer.user_id,
          expiresAtMs: expiresAt,
        },
        customHeaders,
        tls: tlsConfig,
        useRelay: relayCaps.relay,
        relayCookieSourceId: tempRelayId ?? undefined,
      });
      onComplete?.();
    } finally {
      setPkcePhase('idle');
      if (tempRelayId) {
        void hermesRestClient.unregisterRelayTarget(tempRelayId).catch(() => undefined);
      }
    }
  };

  const handleCancelPkce = () => {
    pkceAbortRef.current?.abort();
    pkceAbortRef.current = null;
    setPkcePhase('idle');
    setSubmitting(false);
  };

  const handleSwitchPkceToManualPaste = () => {
    pkceAbortRef.current?.abort();
    pkceAbortRef.current = null;
    setPkcePhase('idle');
    setSubmitting(false);
    setAuthError(null);
    setPkcePasteOpen(true);
  };

  const handlePkceSignIn = async () => {
    setAuthError(null);
    const parsed = normalizeServerUrl(probed?.normalizedUrl ?? rawUrl);
    if (!parsed.ok) {
      setAuthError(parsed.error.message);
      return;
    }

    setSubmitting(true);
    try {
      const caps = await ensureRelayCapabilitiesDetected();
      const session = await createPkceSession();

      if (caps.pkceLoopback) {
        const started = await startRelayPkceFlow(parsed.url, session);
        setPendingPkce({
          session,
          authorizeUrl: started.authorizeUrl,
          normalizedUrl: parsed.url,
        });
        window.open(started.authorizeUrl, '_blank', 'noopener,noreferrer');

        pkceAbortRef.current?.abort();
        const controller = new AbortController();
        pkceAbortRef.current = controller;
        setPkcePhase('waiting_callback');

        const callback = await pollRelayPkceFlow(started.flowId, session.state, {
          signal: controller.signal,
        });
        await finishPkceExchange(parsed.url, session, callback);
      } else {
        const authorizeUrl = buildNativeAuthorizeUrl(parsed.url, session);
        setPendingPkce({
          session,
          authorizeUrl,
          normalizedUrl: parsed.url,
        });
        window.open(authorizeUrl, '_blank', 'noopener,noreferrer');
        setPkcePasteOpen(true);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Browser sign-in failed.';
      if (msg !== 'PKCE sign-in cancelled.') {
        setAuthError(msg);
      }
    } finally {
      setPkcePhase('idle');
      setSubmitting(false);
    }
  };

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const parsed = normalizeServerUrl(probed?.normalizedUrl ?? rawUrl);
    if (!parsed.ok) {
      setAuthError(parsed.error.message);
      return;
    }
    if (!password.trim()) {
      setAuthError('Enter your password.');
      return;
    }

    setSubmitting(true);
    let tempRelayId: string | null = null;
    try {
      if (relayCaps.relay) {
        tempRelayId = `login-${createLocalServerId()}`;
        await hermesRestClient.registerRelayTarget(
          tempRelayId,
          parsed.url,
          customHeaders,
          undefined,
          tlsConfig,
        );
      }
      const tempTarget = {
        id: tempRelayId ?? 'onboarding-temp',
        baseUrl: parsed.url,
        useRelay: relayCaps.relay,
      };
      const loginResp = await hermesRestClient.passwordLogin(
        tempTarget,
        username.trim() || 'admin',
        password,
      );
      const expiresAt = computeBearerExpiresAtMs(loginResp);

      await addLiveServer({
        name: nickname.trim() || undefined,
        rawUrl: parsed.url,
        authType: 'password',
        credentials: {
          username: username.trim() || 'admin',
          password,
          accessToken: loginResp.access_token,
          refreshToken: loginResp.refresh_token,
          sessionToken: loginResp.session_token,
          expiresAtMs: expiresAt,
        },
        customHeaders,
        tls: tlsConfig,
        useRelay: relayCaps.relay,
        relayCookieSourceId: tempRelayId ?? undefined,
      });
      onComplete?.();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Password sign-in failed.');
    } finally {
      if (tempRelayId) {
        void hermesRestClient.unregisterRelayTarget(tempRelayId).catch(() => undefined);
      }
      setSubmitting(false);
    }
  };

  const handleSessionTokenSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const parsed = normalizeServerUrl(probed?.normalizedUrl ?? rawUrl);
    if (!parsed.ok) {
      setAuthError(parsed.error.message);
      return;
    }
    if (!sessionToken.trim()) {
      setAuthError('Paste your X-Hermes-Session-Token value.');
      return;
    }

    setSubmitting(true);
    try {
      await addLiveServer({
        name: nickname.trim() || undefined,
        rawUrl: parsed.url,
        authType: 'session_token',
        credentials: {
          sessionToken: sessionToken.trim(),
        },
        customHeaders,
        tls: tlsConfig,
        useRelay: relayCaps.relay,
      });
      onComplete?.();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Session token connection failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleNoAuthConnect = async () => {
    setAuthError(null);
    const parsed = normalizeServerUrl(probed?.normalizedUrl ?? rawUrl);
    if (!parsed.ok) {
      setAuthError(parsed.error.message);
      return;
    }

    setSubmitting(true);
    try {
      await addLiveServer({
        name: nickname.trim() || undefined,
        rawUrl: parsed.url,
        authType: 'none',
        customHeaders,
        tls: tlsConfig,
        useRelay: relayCaps.relay,
      });
      onComplete?.();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Connection failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const headerCount = Object.keys(customHeaders).length;
  const hasClientCert = Boolean(tlsConfig?.pfxBase64 || tlsConfig?.certPem);
  const hasCustomCa = Boolean(tlsConfig?.caPem);
  const securityBadges: string[] = [];
  if (hasClientCert) securityBadges.push('mTLS');
  if (hasCustomCa) securityBadges.push('CA');
  if (headerCount > 0) securityBadges.push(`${headerCount} hdr`);

  const headingText = mode === 'add' ? 'Add Server' : appTitle;
  const pkceButtonLabel =
    pkcePhase === 'waiting_callback'
      ? 'Waiting for browser sign-in…'
      : pkcePhase === 'exchanging_token'
        ? 'Exchanging authorization code…'
        : pkcePhase === 'connecting'
          ? 'Connecting workspace…'
          : 'Sign in with Browser (SSO)';

  const handleTryDemoClick = async () => {
    const presets = listVisibleDemoPresets();
    if (presets.length === 1 && presets[0]) {
      setLaunchingDirectDemo(true);
      try {
        await launchDemoWorld(presets[0].id);
        onComplete?.();
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Failed to launch Demo Mode.');
      } finally {
        setLaunchingDirectDemo(false);
      }
      return;
    }
    setDemoPickerOpen(true);
  };

  return (
    <div className="reef-canvas flex min-h-screen w-full flex-col items-center justify-center px-4 py-10 text-[var(--muse-text-primary)] sm:px-6 lg:px-10">
      <div className="grid w-full max-w-5xl items-center gap-8 lg:grid-cols-12 lg:gap-12">
        {/* Left Architectural Showcase Column */}
        <header className="flex flex-col items-center gap-5 text-center lg:col-span-5 lg:items-start lg:text-left">
          <div className="relative">
            <div
              aria-hidden="true"
              className="absolute -inset-4 rounded-3xl bg-gradient-to-tr from-[var(--brand-violet-500)]/30 via-[var(--reef-cyan,#38bdf8)]/20 to-[var(--reef-coral,#fb7185)]/15 blur-2xl"
            />
            {effectiveLogoUrl && !logoFailed ? (
              <img
                src={effectiveLogoUrl}
                alt={appTitle}
                width={84}
                height={84}
                onError={() => setLogoFailed(true)}
                className="relative h-[84px] w-[84px] rounded-3xl border border-[var(--glassreef-glass-border-strong,var(--brand-violet-500))]/50 bg-[var(--muse-card)]/70 object-cover p-1.5 shadow-[0_12px_36px_rgba(1,6,14,0.45)]"
              />
            ) : (
              <div
                aria-hidden="true"
                className="relative flex h-[84px] w-[84px] items-center justify-center rounded-3xl border border-[var(--glassreef-glass-border-strong,var(--brand-violet-500))]/50 bg-[var(--muse-surface)] text-3xl font-bold text-[var(--brand-violet-500)] shadow-lg"
              >
                {appTitle.trim().charAt(0).toUpperCase() || 'G'}
              </div>
            )}
          </div>

          <div className="space-y-2.5">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-accent-soft)] px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--glassreef-accent-text)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--brand-violet-500)]" />
              Sovereign Reef Control Plane
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-[var(--muse-text-primary)] sm:text-4xl">
              {headingText}
            </h1>
            <p className="max-w-md text-sm leading-relaxed text-[var(--muse-text-secondary)]">
              {appSubtitle}
            </p>
          </div>

          <div className="hidden w-full max-w-sm flex-col gap-2.5 pt-2 lg:flex">
            <div className="reef-glass-card flex items-center gap-3 px-3.5 py-2.5">
              <Shield className="h-4 w-4 shrink-0 text-[var(--brand-violet-500)]" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--muse-text-primary)]">Human-in-the-Loop Gates</p>
                <p className="text-[11px] text-[var(--muse-text-muted)]">Explicit sign-off before external actions &amp; deploys</p>
              </div>
            </div>
            <div className="reef-glass-card flex items-center gap-3 px-3.5 py-2.5">
              <Globe className="h-4 w-4 shrink-0 text-[var(--reef-cyan,#38bdf8)]" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--muse-text-primary)]">Two-Tier Reef Federation</p>
                <p className="text-[11px] text-[var(--muse-text-muted)]">DMZ Commons default + invite-only direct peering</p>
              </div>
            </div>
          </div>

          {effectiveSetupGuideUrl ? (
            <a
              href={effectiveSetupGuideUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--brand-violet-200)] hover:underline"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              Setup Guide
            </a>
          ) : null}
        </header>

        {/* Right Frosted Glass Connection Card */}
        <div className="mx-auto w-full max-w-lg space-y-5 lg:col-span-7">
        <div className="reef-glass-pane rounded-3xl p-6 shadow-[var(--glassreef-shadow-float)] space-y-5">
          {/* Cloud sign-in (authenticating edge) */}
          {cloudAllowed && cloudPhase !== 'unavailable' && cloudPhase !== 'checking' && (
            <div
              data-testid="cloud-sign-in-card"
              className="rounded-[var(--muse-radius-lg)] border border-[var(--brand-violet-500)]/35 bg-[var(--muse-card)] p-3.5 space-y-2.5"
            >
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--muse-radius-md)] bg-[var(--glassreef-accent-soft,rgba(124,58,237,0.14))] text-[var(--glassreef-accent-text,var(--brand-violet-500))]">
                  <Shield className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--muse-text-primary)]">
                    Sign in to your workspace
                  </p>
                  <p className="text-xs text-[var(--muse-text-secondary)]">
                    Use your organisation account. Your workspaces appear after you sign in.
                  </p>
                </div>
              </div>
              <Button
                type="button"
                className="w-full"
                disabled={cloudPhase !== 'ready'}
                onClick={() => void handleCloudSignIn()}
              >
                {cloudPhase === 'ready' ? (
                  'Sign in'
                ) : (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                    {cloudPhase === 'completing' ? 'Finishing sign-in…' : 'Opening sign-in…'}
                  </>
                )}
              </Button>
              {cloudError ? (
                <p role="alert" className="flex items-start gap-1.5 text-xs text-[var(--muse-danger,#f87171)]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{cloudError}</span>
                </p>
              ) : null}
            </div>
          )}

          {/* Detected Local / Suggested Hermes Stack Card */}
          {suggestedServer && (
            <div className="rounded-[var(--muse-radius-lg)] border border-[var(--brand-violet-500)]/35 bg-[var(--muse-card)] p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--muse-radius-md)] bg-[var(--glassreef-accent-soft,rgba(124,58,237,0.14))] text-[var(--glassreef-accent-text,var(--brand-violet-500))]">
                    <Server className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-semibold text-[var(--muse-text-primary)]">
                        {suggestedServer.name}
                      </span>
                      {suggestedProbeState === 'checking' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--muse-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--muse-text-secondary)]">
                          <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                          Checking
                        </span>
                      )}
                      {suggestedProbeState === 'reachable' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-500">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          Reachable
                        </span>
                      )}
                      {suggestedProbeState === 'unreachable' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-amber-500)]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--status-amber-500)]">
                          Not running yet
                        </span>
                      )}
                    </div>
                    <p className="truncate font-mono text-[11px] text-[var(--muse-text-secondary)]">
                      {suggestedServer.url}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void handleCopySuggestedUrl()}
                    title="Copy endpoint URL"
                    aria-label="Copy endpoint URL"
                    className="flex h-8 w-8 items-center justify-center rounded-[var(--muse-radius-sm)] border border-[var(--muse-border)] bg-[var(--muse-surface)] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)] cursor-pointer"
                  >
                    {copiedSuggested ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setQrModalOpen(true)}
                    title="Pair phone via QR code"
                    aria-label="Pair phone via QR code"
                    className="flex h-8 w-8 items-center justify-center rounded-[var(--muse-radius-sm)] border border-[var(--muse-border)] bg-[var(--muse-surface)] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)] cursor-pointer"
                  >
                    <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--muse-text-muted)]">
                  {suggestedServer.note ?? 'Pre-configured local endpoint'}
                </span>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handleApplySuggestedServer}
                >
                  Use this server
                </Button>
              </div>
            </div>
          )}

          {/* Server Address Probe Form */}
          <form onSubmit={(e) => void handleProbe(e)} className="space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="server-address"
                className="block text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-secondary)]"
              >
                Server Address
              </label>
              <div className="flex gap-2">
                <input
                  id="server-address"
                  type="text"
                  value={rawUrl}
                  onChange={(e) => {
                    setRawUrl(e.target.value);
                    setProbeError(null);
                  }}
                  placeholder="https://reef.example.com or 127.0.0.1:9120"
                  autoComplete="url"
                  className="min-h-11 flex-1 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3.5 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                />
                <Button type="submit" variant="primary" disabled={probing || !rawUrl.trim()}>
                  {probing ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span className="sr-only sm:not-sr-only">Check</span>
                </Button>
              </div>
            </div>

            {cleartextWarning && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-[var(--muse-radius-md)] border border-[var(--status-amber-500)]/40 bg-[var(--status-amber-500)]/10 p-3 text-xs text-[var(--status-amber-500)]"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  This address uses unencrypted <strong>http://</strong> over a public host. Prefer{' '}
                  <strong>https://</strong> or a Tailscale address to protect credentials in transit.
                </span>
              </div>
            )}

            {(showMtlsControls || showProxyHeaders) && (
              <button
                type="button"
                onClick={() => setSecurityOpen(true)}
                className="flex min-h-11 w-full items-center justify-between rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3.5 text-xs font-medium text-[var(--muse-text-secondary)] transition-colors hover:border-[var(--brand-violet-500)]/50 hover:text-[var(--muse-text-primary)] cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Shield className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
                  {showMtlsControls
                    ? 'TLS, mTLS & Proxy Headers (Optional)'
                    : 'Proxy Headers (Optional)'}
                </span>
                {securityBadges.length > 0 ? (
                  <span className="rounded-full bg-[var(--brand-violet-600)]/20 px-2 py-0.5 text-[11px] font-semibold text-[var(--brand-violet-200)]">
                    {securityBadges.join(' · ')}
                  </span>
                ) : null}
              </button>
            )}

            {probeError && (
              <p
                role="alert"
                className="rounded-[var(--muse-radius-md)] border border-[var(--status-amber-500)]/40 bg-[var(--status-amber-500)]/10 px-3 py-2 text-xs text-[var(--status-amber-500)]"
              >
                {probeError}
              </p>
            )}

            {probed?.reachable && (
              <div className="flex items-center gap-2 rounded-[var(--muse-radius-md)] border border-[var(--status-green-500)]/40 bg-[var(--status-green-500)]/10 px-3 py-2 text-xs text-[var(--status-green-500)]">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Connected to <strong className="font-mono">{probed.normalizedUrl}</strong>
                  {probed.status?.version ? ` · v${probed.status.version}` : ''}
                </span>
              </div>
            )}
          </form>

          {/* Server Nickname & Auth Section (shown once probed or URL is entered) */}
          {probed && (
            <div className="space-y-4 border-t border-[var(--muse-border)] pt-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="server-nickname"
                  className="block text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-secondary)]"
                >
                  Server Nickname
                </label>
                <input
                  id="server-nickname"
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="Home Lab, Mac Studio, etc."
                  className="min-h-11 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3.5 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                />
              </div>

              {/* Auth Method Selector */}
              {visibleTabs.length > 1 && (
                <div
                  role="tablist"
                  aria-label="Authentication method"
                  className="grid grid-cols-2 gap-1.5 rounded-[var(--muse-radius-md)] bg-[var(--muse-card)] p-1 sm:grid-cols-4"
                >
                  {visibleTabs.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={activeAuthTab === item.id}
                      onClick={() => {
                        setAuthTab(item.id);
                        setAuthError(null);
                      }}
                      className={`min-h-11 rounded-[var(--muse-radius-sm)] px-2 text-xs font-medium transition-colors cursor-pointer ${
                        activeAuthTab === item.id
                          ? 'bg-[var(--brand-violet-600)] text-white shadow-sm'
                          : 'text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}

              {/* PKCE Browser SSO */}
              {activeAuthTab === 'pkce' && (
                <div className="space-y-3">
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => void handlePkceSignIn()}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Globe className="h-4 w-4" aria-hidden="true" />
                    )}
                    {pkceButtonLabel}
                  </Button>
                  {submitting && pkcePhase === 'waiting_callback' ? (
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={handleCancelPkce}
                      >
                        Cancel
                      </Button>
                      {pendingPkce ? (
                        <Button
                          type="button"
                          variant="pill"
                          size="sm"
                          onClick={handleSwitchPkceToManualPaste}
                        >
                          Paste callback URL manually
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                  <p className="text-center text-xs text-[var(--muse-text-muted)]">
                    {relayCaps.pkceLoopback
                      ? 'Local relay loopback detected — 1-click automatic callback.'
                      : 'Static PWA mode — opens sign-in in a new tab with guided callback paste.'}
                  </p>
                </div>
              )}

              {/* Password Form */}
              {activeAuthTab === 'password' && (
                <form onSubmit={(e) => void handlePasswordSubmit(e)} className="space-y-3">
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Username (default: admin)"
                    autoComplete="username"
                    aria-label="Username"
                    className="min-h-11 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3.5 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                  />
                  <input
                    ref={passwordInputRef}
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    autoComplete="current-password"
                    aria-label="Password"
                    className="min-h-11 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3.5 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    className="w-full"
                    disabled={submitting}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Lock className="h-4 w-4" aria-hidden="true" />
                    )}
                    Sign In with Password
                  </Button>
                </form>
              )}

              {/* Session Token Form */}
              {activeAuthTab === 'session_token' && (
                <form onSubmit={(e) => void handleSessionTokenSubmit(e)} className="space-y-3">
                  <input
                    type="password"
                    value={sessionToken}
                    onChange={(e) => setSessionToken(e.target.value)}
                    placeholder="X-Hermes-Session-Token"
                    aria-label="Session token"
                    className="min-h-11 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3.5 font-mono text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    className="w-full"
                    disabled={submitting}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <KeyRound className="h-4 w-4" aria-hidden="true" />
                    )}
                    Connect with Session Token
                  </Button>
                </form>
              )}

              {/* No-Auth Host Option */}
              {activeAuthTab === 'none' && (
                <div className="space-y-3">
                  <p className="text-xs leading-relaxed text-[var(--muse-text-secondary)]">
                    Connect without credentials to a local or trusted development host where
                    authentication is disabled.
                  </p>
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => void handleNoAuthConnect()}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Unlock className="h-4 w-4" aria-hidden="true" />
                    )}
                    Connect Without Auth
                  </Button>
                </div>
              )}

              {authError && (
                <p
                  role="alert"
                  className="rounded-[var(--muse-radius-md)] border border-[var(--status-red-500)]/40 bg-[var(--status-red-500)]/10 px-3 py-2 text-xs text-[var(--status-red-500)]"
                >
                  {authError}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Try Demo Mode Footer */}
        {(showDemoButton || (mode === 'add' && onCancel)) && (
          <div className="flex flex-col items-center gap-3 text-center">
            {showDemoButton && (
              <div className="flex items-center gap-3 text-xs text-[var(--muse-text-muted)]">
                <span>No server yet?</span>
                <Button
                  type="button"
                  variant="pill"
                  size="pill"
                  disabled={launchingDirectDemo}
                  onClick={() => void handleTryDemoClick()}
                >
                  {launchingDirectDemo ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--brand-violet-500)]" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
                  )}
                  Try Demo Mode
                </Button>
              </div>
            )}

            {mode === 'add' && onCancel && (
              <Button type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            )}
          </div>
        )}
        </div>
      </div>

      {/* Modals */}
      <ServerSecurityModal
        open={securityOpen}
        onOpenChange={setSecurityOpen}
        initialHeaders={customHeaders}
        initialTls={tlsConfig}
        relayActive={relayCaps.relay}
        showMtlsControls={showMtlsControls}
        onSave={(headers, nextTls) => {
          setCustomHeaders(headers);
          setTlsConfig(nextTls);
        }}
      />

      {showDemoButton && (
        <DemoServerPickerModal
          open={demoPickerOpen}
          onOpenChange={setDemoPickerOpen}
          onLaunched={() => onComplete?.()}
        />
      )}

      {pendingPkce && (
        <PkceCallbackPasteDialog
          open={pkcePasteOpen}
          onOpenChange={setPkcePasteOpen}
          authorizeUrl={pendingPkce.authorizeUrl}
          expectedState={pendingPkce.session.state}
          onComplete={async (callback) => {
            await finishPkceExchange(pendingPkce.normalizedUrl, pendingPkce.session, callback);
          }}
        />
      )}

      <ConnectMobileModal
        open={qrModalOpen}
        onOpenChange={setQrModalOpen}
        serverUrl={probed?.normalizedUrl ?? suggestedServer?.url ?? rawUrl}
        serverName={nickname.trim() || suggestedServer?.name || appTitle}
        username={username.trim() || suggestedServer?.username}
        scheme={connectLinkScheme}
      />
    </div>
  );
}
