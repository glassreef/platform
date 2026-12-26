import { useStore } from '@nanostores/react';
import { Fingerprint, Lock } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';

import { Button } from '@glassreef/ui/components/ui';
import { appLockService, type AppLockState } from '@glassreef/core/lib/security/app-lock';
import { $appLocked } from '@glassreef/core/store';

export function AppLockOverlay() {
  const locked = useStore($appLocked);
  const [lockState, setLockState] = useState<AppLockState>(() => appLockService.getState());
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    return appLockService.subscribe((next) => {
      setLockState(next);
      if (!next.locked) {
        setPin('');
        setError(null);
      }
    });
  }, []);

  if (!locked) {
    return null;
  }

  const canUsePasskey = lockState.hasPasskey && appLockService.isPasskeySupported();

  async function handlePasskeyUnlock(): Promise<void> {
    setError(null);
    setSubmitting(true);
    try {
      const ok = await appLockService.unlockWithPasskey();
      if (!ok) {
        setError('Passkey verification was cancelled or failed.');
      }
    } catch {
      setError('Passkey verification failed. Try again or use your PIN.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePinSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pin.length !== 6) {
      setError('Enter your 6-digit PIN.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const valid = await appLockService.verifyPin(pin);
      if (!valid) {
        setError('Incorrect PIN. Please try again.');
        setPin('');
      }
    } catch {
      setError('Unable to verify PIN.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="App Lock"
      className="muse-privacy-veil fixed inset-0 z-[90] flex items-center justify-center bg-[var(--muse-bg)]/80 p-6"
    >
      <div className="w-full max-w-sm rounded-[var(--muse-radius-xl)] border border-[var(--muse-border)] bg-[var(--muse-surface)] p-6 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-[var(--muse-border)] bg-[var(--muse-card)] shadow-lg">
          <img
            src="/icons/hermes-icon.png"
            alt="GlassReef Workspace"
            className="h-11 w-11 rounded-xl object-cover"
          />
        </div>
        <div className="mb-1 flex items-center justify-center gap-2 text-[var(--muse-text-primary)]">
          <Lock className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
          <h2 className="text-lg font-semibold">Hermes is Locked</h2>
        </div>
        <p className="mb-6 text-sm text-[var(--muse-text-secondary)]">
          Authenticate to resume your workspace.
        </p>

        {canUsePasskey ? (
          <Button
            variant="primary"
            size="lg"
            disabled={submitting}
            onClick={() => void handlePasskeyUnlock()}
            className="mb-4 w-full"
          >
            <Fingerprint className="h-5 w-5" aria-hidden="true" />
            Unlock with Passkey
          </Button>
        ) : null}

        {lockState.hasPin ? (
          <form onSubmit={(event) => void handlePinSubmit(event)} className="flex flex-col gap-3">
            <label htmlFor="hermes-app-lock-pin" className="sr-only">
              6-digit PIN
            </label>
            <input
              id="hermes-app-lock-pin"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              autoComplete="one-time-code"
              placeholder="Enter 6-digit PIN"
              value={pin}
              onChange={(event) => {
                const digitsOnly = event.target.value.replace(/\D/g, '').slice(0, 6);
                setPin(digitsOnly);
                if (error) setError(null);
              }}
              className="min-h-12 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-4 text-center text-lg tracking-[0.4em] text-[var(--muse-text-primary)] placeholder:tracking-normal placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
            />
            <Button
              type="submit"
              variant={canUsePasskey ? 'secondary' : 'primary'}
              size="md"
              disabled={submitting || pin.length !== 6}
              className="w-full"
            >
              Unlock with PIN
            </Button>
          </form>
        ) : null}

        {error ? (
          <p role="alert" className="mt-3 text-xs font-medium text-[var(--status-red-500)]">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
