import { useStore } from '@nanostores/react';
import { AlertTriangle, Globe, KeyRound, Loader2, Lock } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import type { ServerAuthType } from '@glassreef/core/lib/db/schema';
import { createLocalServerId } from '@glassreef/core/lib/db/tenant-guard';
import {
  buildNativeAuthorizeUrl,
  computeBearerExpiresAtMs,
  createPkceSession,
  exchangePkceToken,
  pollRelayPkceFlow,
  startRelayPkceFlow,
} from '@glassreef/core/lib/network/pkce-auth';
import { hermesRestClient } from '@glassreef/core/lib/network/rest-client';
import { credentialVault } from '@glassreef/core/lib/security/credential-vault';
import {
  $activeServer,
  $connectionState,
  ensureRelayCapabilitiesDetected,
  reauthenticateActiveServer,
  startEdgeSignIn,
} from '@glassreef/core/store';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@glassreef/ui/components/ui';

export interface SessionExpiredBannerProps {
  /** Optional override if the host shell wants to handle re-auth externally. */
  onReauthenticateClick?: () => void;
}

/**
 * Non-dismissible Layer-2 alert banner + 1-click inline re-authentication modal.
 * Automatically renders whenever `$connectionState === 'session_expired'` on a live server
 * (e.g., when an upstream session cookie or token expires across a relay restart), pausing
 * background `socket-ticket` 401 loops and restoring credentials in-place without losing
 * local server IDs, Blueprint board mappings, or cached history.
 */
function resolvePreferredAuthTab(
  authType?: ServerAuthType,
): Exclude<ServerAuthType, 'none'> {
  return authType === 'pkce' || authType === 'password' || authType === 'session_token'
    ? authType
    : 'password';
}

export function SessionExpiredBanner({ onReauthenticateClick }: SessionExpiredBannerProps) {
  const activeServer = useStore($activeServer);
  const connectionState = useStore($connectionState);

  const [modalOpen, setModalOpen] = useState(false);
  const [authTab, setAuthTab] = useState<Exclude<ServerAuthType, 'none'>>(() =>
    resolvePreferredAuthTab(activeServer?.authType),
  );
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [sessionToken, setSessionToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pkceAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const onOpenEvent = (): void => {
      // Cloud workspaces have one way back in: the identity provider.
      if ($activeServer.get()?.authType === 'cloud') {
        void startEdgeSignIn().catch(() => undefined);
        return;
      }
      setAuthTab(resolvePreferredAuthTab($activeServer.get()?.authType));
      setError(null);
      setModalOpen(true);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('glassreef:open-reauth-modal', onOpenEvent);
      return () => window.removeEventListener('glassreef:open-reauth-modal', onOpenEvent);
    }
    return undefined;
  }, []);

  if (!activeServer || activeServer.isDemo || connectionState !== 'session_expired') {
    return null;
  }

  const handleOpen = () => {
    if (onReauthenticateClick) {
      onReauthenticateClick();
      return;
    }
    if (activeServer.authType === 'cloud') {
      void startEdgeSignIn().catch(() => undefined);
      return;
    }
    setAuthTab(resolvePreferredAuthTab(activeServer.authType));
    setError(null);
    setModalOpen(true);
  };

  const handlePasswordReauth = async (e: FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setError('Enter your password.');
      return;
    }
    setSubmitting(true);
    setError(null);
    let tempRelayId: string | null = null;
    try {
      const caps = await ensureRelayCapabilitiesDetected();
      const existingCreds = await credentialVault.loadCredentials(activeServer.id);
      if (activeServer.useRelay && caps.relay) {
        tempRelayId = `reauth-${createLocalServerId()}`;
        await hermesRestClient.registerRelayTarget(
          tempRelayId,
          activeServer.baseUrl,
          existingCreds?.customHeaders ?? {},
          undefined,
          existingCreds?.tls,
        );
      }
      const loginResp = await hermesRestClient.passwordLogin(
        {
          id: tempRelayId ?? activeServer.id,
          baseUrl: activeServer.baseUrl,
          useRelay: Boolean(activeServer.useRelay && caps.relay),
        },
        username.trim() || 'admin',
        password,
      );
      await reauthenticateActiveServer({
        authType: 'password',
        credentials: {
          username: username.trim() || 'admin',
          password,
          accessToken: loginResp.access_token,
          refreshToken: loginResp.refresh_token,
          sessionToken: loginResp.session_token,
          expiresAtMs: computeBearerExpiresAtMs(loginResp),
        },
        relayCookieSourceId: tempRelayId ?? undefined,
      });
      setPassword('');
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password sign-in failed.');
    } finally {
      if (tempRelayId) {
        void hermesRestClient.unregisterRelayTarget(tempRelayId).catch(() => undefined);
      }
      setSubmitting(false);
    }
  };

  const handleTokenReauth = async (e: FormEvent) => {
    e.preventDefault();
    if (!sessionToken.trim()) {
      setError('Paste your X-Hermes-Session-Token.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await reauthenticateActiveServer({
        authType: 'session_token',
        credentials: {
          sessionToken: sessionToken.trim(),
        },
      });
      setSessionToken('');
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Token authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePkceReauth = async () => {
    setSubmitting(true);
    setError(null);
    let tempRelayId: string | null = null;
    try {
      const caps = await ensureRelayCapabilitiesDetected();
      const existingCreds = await credentialVault.loadCredentials(activeServer.id);
      const session = await createPkceSession();

      if (!caps.pkceLoopback) {
        const authorizeUrl = buildNativeAuthorizeUrl(activeServer.baseUrl, session);
        window.open(authorizeUrl, '_blank', 'noopener,noreferrer');
        setError('Static PWA mode detected — use Connect Server to paste the callback URL.');
        return;
      }

      const started = await startRelayPkceFlow(activeServer.baseUrl, session);
      window.open(started.authorizeUrl, '_blank', 'noopener,noreferrer');

      pkceAbortRef.current?.abort();
      const controller = new AbortController();
      pkceAbortRef.current = controller;

      const callback = await pollRelayPkceFlow(started.flowId, session.state, {
        signal: controller.signal,
      });

      let tokenEndpoint = `${activeServer.baseUrl.replace(/\/+$/, '')}/auth/native/token`;
      if (activeServer.useRelay && caps.relay) {
        tempRelayId = `reauth-pkce-${createLocalServerId()}`;
        await hermesRestClient.registerRelayTarget(
          tempRelayId,
          activeServer.baseUrl,
          existingCreds?.customHeaders ?? {},
          undefined,
          existingCreds?.tls,
        );
        tokenEndpoint = `/api/relay/${encodeURIComponent(tempRelayId)}/auth/native/token`;
      }

      const bearer = await exchangePkceToken(tokenEndpoint, callback.code, session.codeVerifier, {
        customHeaders: activeServer.useRelay && caps.relay ? undefined : existingCreds?.customHeaders,
      });

      await reauthenticateActiveServer({
        authType: 'pkce',
        credentials: {
          accessToken: bearer.access_token,
          refreshToken: bearer.refresh_token,
          provider: bearer.provider,
          userId: bearer.user_id,
          expiresAtMs: computeBearerExpiresAtMs(bearer),
        },
        relayCookieSourceId: tempRelayId ?? undefined,
      });
      setModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Browser SSO failed.';
      if (msg !== 'PKCE sign-in cancelled.') {
        setError(msg);
      }
    } finally {
      if (tempRelayId) {
        void hermesRestClient.unregisterRelayTarget(tempRelayId).catch(() => undefined);
      }
      setSubmitting(false);
    }
  };

  return (
    <>
      <div
        role="alert"
        data-testid="session-expired-banner"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--status-red-500)]/40 bg-[var(--status-red-500)]/12 px-3 py-1.5 text-xs text-[var(--muse-text-primary)] sm:px-4"
      >
        <div className="flex min-w-0 items-center gap-2">
          <AlertTriangle
            className="h-4 w-4 shrink-0 text-[var(--status-red-500)]"
            aria-hidden="true"
          />
          <span className="truncate">
            <strong>Session expired</strong> on {activeServer.name} — showing cached data until you
            sign in again.
          </span>
        </div>
        <Button
          variant="danger"
          size="sm"
          onClick={handleOpen}
          className="h-8 min-h-9 px-3 text-xs"
        >
          Re-authenticate
        </Button>
      </div>

      <Dialog
        open={modalOpen}
        onOpenChange={(next) => {
          if (!next) {
            pkceAbortRef.current?.abort();
          }
          setModalOpen(next);
        }}
      >
        <DialogContent size="sm" className="space-y-4">
          <DialogHeader>
            <DialogTitle>Sign in to {activeServer.name}</DialogTitle>
            <DialogDescription>
              Restore your live session for <span className="font-mono">{activeServer.baseUrl}</span>.
              Board mappings and local history will be preserved.
            </DialogDescription>
          </DialogHeader>

          <div
            role="tablist"
            aria-label="Re-authentication method"
            className="grid grid-cols-3 gap-1 rounded-[var(--muse-radius-md)] bg-[var(--muse-card)] p-1"
          >
            {(
              [
                { id: 'password', label: 'Password' },
                { id: 'pkce', label: 'Browser SSO' },
                { id: 'session_token', label: 'Token' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={authTab === item.id}
                onClick={() => {
                  setAuthTab(item.id);
                  setError(null);
                }}
                className={`min-h-9 rounded-[var(--muse-radius-sm)] px-2 text-xs font-medium transition-colors cursor-pointer ${
                  authTab === item.id
                    ? 'bg-[var(--brand-violet-600)] text-[var(--glassreef-accent-fg,#ffffff)]'
                    : 'text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {authTab === 'password' ? (
            <form onSubmit={(e) => void handlePasswordReauth(e)} className="space-y-3">
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Username (default: admin)"
                aria-label="Username"
                className="min-h-10 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-sm text-[var(--muse-text-primary)]"
              />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                aria-label="Password"
                autoFocus
                className="min-h-10 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-sm text-[var(--muse-text-primary)]"
              />
              <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Lock className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Sign In</span>
              </Button>
            </form>
          ) : null}

          {authTab === 'pkce' ? (
            <div className="space-y-2.5">
              <Button
                type="button"
                variant="primary"
                className="w-full"
                disabled={submitting}
                onClick={() => void handlePkceReauth()}
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Globe className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{submitting ? 'Waiting for browser sign-in…' : 'Sign in with Browser (SSO)'}</span>
              </Button>
              {submitting ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full"
                  onClick={() => pkceAbortRef.current?.abort()}
                >
                  Cancel
                </Button>
              ) : null}
            </div>
          ) : null}

          {authTab === 'session_token' ? (
            <form onSubmit={(e) => void handleTokenReauth(e)} className="space-y-3">
              <input
                type="password"
                value={sessionToken}
                onChange={(e) => setSessionToken(e.target.value)}
                placeholder="X-Hermes-Session-Token"
                aria-label="Session token"
                className="min-h-10 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 font-mono text-sm text-[var(--muse-text-primary)]"
              />
              <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Save Token &amp; Reconnect</span>
              </Button>
            </form>
          ) : null}

          {error ? (
            <p
              role="alert"
              className="rounded-[var(--muse-radius-md)] border border-[var(--status-red-500)]/40 bg-[var(--status-red-500)]/10 px-3 py-2 text-xs text-[var(--status-red-500)]"
            >
              {error}
            </p>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
