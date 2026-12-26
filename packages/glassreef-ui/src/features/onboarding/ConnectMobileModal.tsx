import { AlertTriangle, Check, Copy, QrCode, Smartphone, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import {
  buildGlassReefConnectUrl,
  isLoopbackOrContainerUrl,
} from '@glassreef/core/lib/protocol/connect-link';

import { generateQrMatrix } from './qr-matrix';

export interface ConnectMobileModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The Hermes server URL to share with iOS / Android apps. */
  serverUrl: string;
  serverName?: string;
  username?: string;
  /** Deep-link scheme (`glassreef` for Factory/vertical apps, `hermes` for Companion). */
  scheme?: 'glassreef' | 'hermes';
}

export function ConnectMobileModal({
  open,
  onOpenChange,
  serverUrl,
  serverName,
  username,
  scheme = 'glassreef',
}: ConnectMobileModalProps) {
  const [urlOverride, setUrlOverride] = useState<{ base: string; value: string } | null>(null);
  const [copiedField, setCopiedField] = useState<'url' | 'link' | null>(null);

  const editableUrl = urlOverride?.base === serverUrl ? urlOverride.value : serverUrl;
  const setEditableUrl = (value: string) => setUrlOverride({ base: serverUrl, value });

  const isLocalOnly = useMemo(() => isLoopbackOrContainerUrl(editableUrl), [editableUrl]);

  const connectDeepLink = useMemo(
    () =>
      buildGlassReefConnectUrl({
        url: editableUrl,
        name: serverName,
        username,
        scheme,
      }),
    [editableUrl, serverName, username, scheme],
  );

  const qrMatrix = useMemo(() => {
    if (!connectDeepLink) return null;
    try {
      return generateQrMatrix(connectDeepLink);
    } catch {
      return null;
    }
  }, [connectDeepLink]);

  if (!open) return null;

  const handleCopy = async (value: string, field: 'url' | 'link') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-mobile-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onOpenChange(false);
      }}
    >
      <div className="w-full max-w-md rounded-[var(--muse-radius-xl)] border border-[var(--muse-border)] bg-[var(--muse-surface)] p-5 text-[var(--muse-text-primary)] shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--muse-radius-md)] bg-[var(--glassreef-accent-soft,rgba(124,58,237,0.14))] text-[var(--glassreef-accent-text,var(--brand-violet-500))]">
              <Smartphone className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="connect-mobile-title" className="text-base font-semibold">
                Connect Mobile App
              </h2>
              <p className="text-xs text-[var(--muse-text-secondary)]">
                Scan with iPhone or Android camera to pre-fill this server.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-[var(--muse-radius-md)] text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Editable phone-reachable URL */}
        <div className="space-y-1.5">
          <label
            htmlFor="mobile-connect-url"
            className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--muse-text-secondary)]"
          >
            Server URL for Phone
          </label>
          <div className="flex gap-2">
            <input
              id="mobile-connect-url"
              type="text"
              value={editableUrl}
              onChange={(e) => setEditableUrl(e.target.value)}
              placeholder="https://my-app.glassreef.cloud or http://192.168.1.50:9120"
              className="min-h-10 flex-1 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 font-mono text-xs text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleCopy(editableUrl.trim(), 'url')}
              disabled={!editableUrl.trim()}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-xs font-medium text-[var(--muse-text-primary)] hover:border-[var(--brand-violet-500)]/50 disabled:opacity-50 cursor-pointer"
            >
              {copiedField === 'url' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy
                </>
              )}
            </button>
          </div>
        </div>

        {isLocalOnly && (
          <div
            role="note"
            className="flex items-start gap-2.5 rounded-[var(--muse-radius-md)] border border-[var(--status-amber-500)]/40 bg-[var(--status-amber-500)]/10 p-3 text-xs text-[var(--status-amber-500)]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>localhost</strong> and container hostnames aren&apos;t reachable from a physical
              phone. Replace with your Mac/PC&apos;s LAN IP (e.g.{' '}
              <code className="font-mono">http://192.168.x.x:9120</code>) or Tailscale{' '}
              <code className="font-mono">*.ts.net</code> URL.
            </span>
          </div>
        )}

        {/* QR Code Stage (always high-contrast white quiet zone for instant camera scan) */}
        <div className="flex flex-col items-center gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
          {qrMatrix && connectDeepLink ? (
            <div className="rounded-xl bg-white p-3 shadow-sm">
              <svg
                role="img"
                aria-label={`QR code to connect mobile app to ${editableUrl}`}
                viewBox={`-4 -4 ${qrMatrix.size + 8} ${qrMatrix.size + 8}`}
                width={200}
                height={200}
                shapeRendering="crispEdges"
              >
                <rect
                  x={-4}
                  y={-4}
                  width={qrMatrix.size + 8}
                  height={qrMatrix.size + 8}
                  fill="#ffffff"
                />
                {qrMatrix.modules.map((row, r) =>
                  row.map((dark, c) =>
                    dark ? (
                      <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#09090b" />
                    ) : null,
                  ),
                )}
              </svg>
            </div>
          ) : (
            <div className="flex h-[200px] w-[200px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--muse-border)] text-center text-xs text-[var(--muse-text-secondary)]">
              <QrCode className="h-8 w-8 opacity-40" aria-hidden="true" />
              <span>Enter a valid http:// or https:// URL</span>
            </div>
          )}

          {connectDeepLink && (
            <div className="flex w-full items-center justify-between gap-2 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-surface)] px-2.5 py-1.5">
              <code className="truncate font-mono text-[11px] text-[var(--muse-text-secondary)]">
                {connectDeepLink}
              </code>
              <button
                type="button"
                onClick={() => void handleCopy(connectDeepLink, 'link')}
                className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-[var(--glassreef-accent-text,var(--brand-violet-500))] hover:bg-[var(--muse-card)] cursor-pointer"
              >
                {copiedField === 'link' ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-500" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    Copy Link
                  </>
                )}
              </button>
            </div>
          )}

          <p className="text-center text-[11px] text-[var(--muse-text-muted)]">
            No passwords or tokens are included in the QR code. You&apos;ll sign in securely on your
            phone.
          </p>
        </div>
      </div>
    </div>
  );
}
