import { useStore } from '@nanostores/react';
import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@glassreef/ui/components/ui';
import { $tofuConflict, resolveTofuConflict } from '@glassreef/core/store';

export function TofuIdentityConflictModal() {
  const conflict = useStore($tofuConflict);
  const [busy, setBusy] = useState(false);

  if (!conflict) {
    return null;
  }

  async function handleResolve(trustNewIdentity: boolean): Promise<void> {
    setBusy(true);
    try {
      await resolveTofuConflict(trustNewIdentity);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={() => {}}>
      <DialogContent
        hideCloseButton
        size="md"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--status-red-500)]/15 text-[var(--status-red-500)]">
            <ShieldAlert className="h-6 w-6" aria-hidden="true" />
          </div>
          <DialogTitle>Server Identity Changed</DialogTitle>
          <DialogDescription>
            <strong>{conflict.serverName}</strong> ({conflict.baseUrl}) presented a different
            installation ID than the one pinned when you first signed in. This can happen after a
            server reinstall, or if another host is answering at this address.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4 text-xs">
          <div>
            <div className="mb-1 font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              Expected install_id
            </div>
            <code className="block break-all rounded bg-[var(--muse-bg)] px-2.5 py-1.5 text-[var(--muse-text-primary)]">
              {conflict.expectedInstallId}
            </code>
          </div>
          <div>
            <div className="mb-1 font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              Received install_id
            </div>
            <code className="block break-all rounded bg-[var(--muse-bg)] px-2.5 py-1.5 text-[var(--status-amber-500)]">
              {conflict.actualInstallId}
            </code>
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void handleResolve(false)}
          >
            Keep Blocked
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => void handleResolve(true)}
          >
            Trust &amp; Reconnect
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
