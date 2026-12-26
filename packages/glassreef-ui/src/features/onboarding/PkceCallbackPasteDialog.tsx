import { ExternalLink, KeyRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@glassreef/ui/components/ui';
import { completeFromCallbackUrl, type PkceCallbackResult } from '@glassreef/core/lib/network/pkce-auth';

export interface PkceCallbackPasteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  authorizeUrl: string;
  expectedState: string;
  onComplete: (result: PkceCallbackResult) => Promise<void> | void;
}

export function PkceCallbackPasteDialog({
  open,
  onOpenChange,
  authorizeUrl,
  expectedState,
  onComplete,
}: PkceCallbackPasteDialogProps) {
  const [callbackInput, setCallbackInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleOpenAuthorize = () => {
    window.open(authorizeUrl, '_blank', 'noopener,noreferrer');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const parsed = completeFromCallbackUrl(callbackInput, expectedState);
      setSubmitting(true);
      await onComplete(parsed);
      setCallbackInput('');
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete sign-in.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-[var(--brand-violet-500)]" aria-hidden="true" />
            Complete Browser Sign-In
          </DialogTitle>
          <DialogDescription>
            Static PWA mode uses manual PKCE callback verification. Follow the two steps below to
            finish signing in.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <ol className="space-y-2.5 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4 text-xs leading-relaxed text-[var(--muse-text-secondary)]">
            <li>
              <strong className="text-[var(--muse-text-primary)]">1. Sign in on your server:</strong>{' '}
              Complete authentication in the opened tab. When it redirects to{' '}
              <code className="font-mono text-[var(--muse-text-primary)]">
                http://127.0.0.1:49120/auth/callback?...
              </code>
              , the browser will show a connection error — that&apos;s expected.
            </li>
            <li>
              <strong className="text-[var(--muse-text-primary)]">2. Copy &amp; paste the URL:</strong>{' '}
              Copy the full URL from that tab&apos;s address bar and paste it below.
            </li>
          </ol>

          <Button
            type="button"
            variant="secondary"
            className="w-full"
            onClick={handleOpenAuthorize}
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            Re-open Sign-In Page
          </Button>

          <div className="space-y-1.5">
            <label
              htmlFor="pkce-callback-url"
              className="block text-xs font-semibold text-[var(--muse-text-secondary)]"
            >
              Callback URL
            </label>
            <input
              id="pkce-callback-url"
              type="url"
              value={callbackInput}
              onChange={(e) => {
                setCallbackInput(e.target.value);
                setError(null);
              }}
              placeholder="http://127.0.0.1:49120/auth/callback?code=...&state=..."
              className="min-h-11 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3.5 font-mono text-xs text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              autoFocus
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-[var(--muse-radius-md)] border border-[var(--status-red-500)]/40 bg-[var(--status-red-500)]/10 px-3 py-2 text-xs text-[var(--status-red-500)]"
            >
              {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={submitting || !callbackInput.trim()}>
              {submitting ? 'Verifying...' : 'Finish Sign-In'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
