import { useStore } from '@nanostores/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';

import { Toaster } from '@glassreef/ui/components/ui';
import { OnboardingScreen } from '@glassreef/ui/features/onboarding';
import { appQueryClient } from '@glassreef/core/lib/query-client';
import { appLockService } from '@glassreef/core/lib/security/app-lock';
import {
  $activeServer,
  $bootstrapped,
  $workspaceGeneration,
  bootstrapApp,
  syncPreferencesToDom,
} from '@glassreef/core/store';

import { AppLockOverlay } from '@glassreef/ui/shell/AppLockOverlay';
import { MuseShellLayout } from './MuseShellLayout';
import { TofuIdentityConflictModal } from '@glassreef/ui/shell/TofuIdentityConflictModal';

function AppShellRoot() {
  const bootstrapped = useStore($bootstrapped);
  const activeServer = useStore($activeServer);
  const workspaceGeneration = useStore($workspaceGeneration);

  useEffect(() => {
    syncPreferencesToDom();
    void bootstrapApp();

    const handleActivity = () => {
      appLockService.recordActivity();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        appLockService.handleVisibilityHidden();
      } else {
        appLockService.recordActivity();
      }
    };

    window.addEventListener('pointerdown', handleActivity, { passive: true });
    window.addEventListener('keydown', handleActivity, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('pointerdown', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  if (!bootstrapped) {
    return (
      <div className="flex h-dvh w-full flex-col items-center justify-center gap-4 bg-[var(--muse-bg)] text-[var(--muse-text-primary)]">
        <img
          src="/icons/hermes-icon.png"
          alt="Eidolon for Hermes"
          className="h-16 w-16 rounded-2xl object-cover shadow-lg ring-1 ring-[var(--brand-violet-500)]/40"
        />
        <p className="text-sm text-[var(--muse-text-secondary)]">Loading Eidolon for Hermes…</p>
      </div>
    );
  }

  return (
    <>
      {activeServer ? (
        <MuseShellLayout key={`${activeServer.id}:${workspaceGeneration}`} />
      ) : (
        <OnboardingScreen mode="initial" />
      )}
      <AppLockOverlay />
      <TofuIdentityConflictModal />
      <Toaster />
    </>
  );
}

export function App() {
  return (
    <QueryClientProvider client={appQueryClient}>
      <AppShellRoot />
    </QueryClientProvider>
  );
}

export default App;
