import { useStore } from '@nanostores/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { Cpu } from 'lucide-react';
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
      <div className="flex h-dvh w-full flex-col items-center justify-center gap-4 bg-[var(--muse-bg)] text-[var(--muse-text-primary)]">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--brand-violet-600)]/20 text-[var(--brand-violet-200)] ring-1 ring-[var(--brand-violet-500)]/40">
          <Cpu className="h-8 w-8" aria-hidden="true" />
        </div>
        <p className="font-mono text-xs uppercase tracking-wider text-[var(--muse-text-secondary)]">
          Initializing GlassReef Command Center…
        </p>
      </div>
    );
  }

  return (
    <>
      {activeServer ? (
        <FactoryShellLayout key={`${activeServer.id}:${workspaceGeneration}`} />
      ) : (
        <div className="flex min-h-dvh flex-col bg-[var(--muse-bg)]">
          <div className="flex-1">
            <OnboardingScreen
              mode="initial"
              appTitle="GlassReef"
              appSubtitle="Sign in to your GlassReef Control Plane or connect a self-hosted GlassReef server."
              logoUrl="/icons/glassreef-icon-192.png"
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
