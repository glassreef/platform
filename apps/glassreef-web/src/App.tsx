import { useStore } from '@nanostores/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';

import { Toaster } from '@glassreef/ui/components/ui';
import { OnboardingScreen } from '@glassreef/ui/features/onboarding';
import { TofuIdentityConflictModal } from '@glassreef/ui/shell/TofuIdentityConflictModal';
import { appQueryClient } from '@glassreef/core/lib/query-client';
import { resolveLocalSuggestedServer } from '@glassreef/core/lib/protocol/connect-link';
import {
  $activeServer,
  $bootstrapped,
  $workspaceGeneration,
  bootstrapApp,
  syncPreferencesToDom,
} from '@glassreef/core/store';

import { FactoryShellLayout } from './FactoryShellLayout';

function GlassReefAppShellRoot() {
  const bootstrapped = useStore($bootstrapped);
  const activeServer = useStore($activeServer);
  const workspaceGeneration = useStore($workspaceGeneration);

  useEffect(() => {
    syncPreferencesToDom();
    void bootstrapApp();
  }, []);

  if (!bootstrapped) {
    return (
      <div className="reef-canvas flex h-dvh w-full flex-col items-center justify-center gap-5 text-[var(--muse-text-primary)]">
        <div className="relative flex h-20 w-20 items-center justify-center rounded-3xl border border-[var(--glassreef-glass-border-strong)] bg-[var(--glassreef-glass-bg)] p-2.5 shadow-[0_0_40px_rgba(45,212,191,0.22)] backdrop-blur-xl">
          <img
            src="/icons/glassreef-mark-192.png"
            alt="GlassReef"
            className="h-full w-full rounded-2xl object-contain"
          />
        </div>
        <div className="flex flex-col items-center gap-1.5">
          <p className="text-sm font-semibold tracking-tight text-[var(--muse-text-primary)]">
            GlassReef
          </p>
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--muse-text-muted)]">
            Initializing Reef Workspace…
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      {activeServer ? (
        <FactoryShellLayout key={`${activeServer.id}:${workspaceGeneration}`} />
      ) : (
        <div className="reef-canvas flex min-h-dvh flex-col">
          <div className="flex-1">
            <OnboardingScreen
              mode="initial"
              appTitle="GlassReef"
              appSubtitle="Sign in to your GlassReef Control Plane or connect a self-hosted GlassReef server."
              logoUrl="/icons/glassreef-mark-192.png"
              suggestedServer={resolveLocalSuggestedServer(import.meta.env)}
              showDemoButton={false}
            />
          </div>
        </div>
      )}
      <TofuIdentityConflictModal />
      <Toaster />
    </>
  );
}

export function App() {
  return (
    <QueryClientProvider client={appQueryClient}>
      <GlassReefAppShellRoot />
    </QueryClientProvider>
  );
}

export default App;
