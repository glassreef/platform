import { useStore } from '@nanostores/react';
import { Check, Loader2, Users } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import {
  Button,
  CompanionArtwork,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@glassreef/ui/components/ui';
import { $companions, createRoom } from '@glassreef/core/store';

export interface CreateRoomModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (roomId: string) => void;
}

const MIN_MEMBERS = 2;
const MAX_MEMBERS = 6;

export function CreateRoomModal({ open, onOpenChange, onCreated }: CreateRoomModalProps) {
  const companions = useStore($companions);
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setName('');
      setSelected(companions.slice(0, Math.min(2, companions.length)).map((c) => c.profileName));
      setError(null);
    }
    onOpenChange(nextOpen);
  };

  const toggleMember = (profileName: string) => {
    setError(null);
    setSelected((prev) => {
      if (prev.includes(profileName)) {
        return prev.filter((p) => p !== profileName);
      }
      if (prev.length >= MAX_MEMBERS) {
        return prev;
      }
      return [...prev, profileName];
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Enter a name for the group room.');
      return;
    }
    if (selected.length < MIN_MEMBERS || selected.length > MAX_MEMBERS) {
      setError(`Select between ${MIN_MEMBERS} and ${MAX_MEMBERS} companions.`);
      return;
    }

    setCreating(true);
    setError(null);
    try {
      const room = await createRoom(trimmedName, selected);
      onOpenChange(false);
      onCreated?.(room.room_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create group room.');
    } finally {
      setCreating(false);
    }
  };

  const canSubmit =
    !creating &&
    name.trim().length > 0 &&
    selected.length >= MIN_MEMBERS &&
    selected.length <= MAX_MEMBERS;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-[var(--brand-violet-500)]" aria-hidden="true" />
            New Group Chat
          </DialogTitle>
          <DialogDescription>
            Bring 2 to 6 companions together in one shared room. Mention everyone with{' '}
            <code className="font-mono">@all</code> or address a specific companion by handle.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="create-room-name"
              className="block text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-secondary)]"
            >
              Room Name
            </label>
            <input
              id="create-room-name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              placeholder="Weekend Planning, Strategy Salon..."
              className="min-h-11 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3.5 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-secondary)]">
                Companions
              </span>
              <span className="text-xs font-medium text-[var(--muse-text-muted)] tabular-nums">
                {selected.length} of {MAX_MEMBERS}
              </span>
            </div>

            <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
              {companions.map((comp) => {
                const isSelected = selected.includes(comp.profileName);
                const disabled = !isSelected && selected.length >= MAX_MEMBERS;
                return (
                  <button
                    key={comp.profileName}
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleMember(comp.profileName)}
                    className={`flex min-h-14 w-full items-center justify-between gap-3 rounded-[var(--muse-radius-md)] border px-3 py-2 text-left transition-colors cursor-pointer disabled:opacity-45 ${
                      isSelected
                        ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)]/15'
                        : 'border-[var(--muse-border)] bg-[var(--muse-card)] hover:bg-[var(--muse-pill-solid)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <CompanionArtwork
                        name={comp.displayName}
                        seed={comp.profileName}
                        src={comp.avatarDataUrl}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-[var(--muse-text-primary)]">
                          {comp.displayName}
                        </div>
                        {comp.description ? (
                          <div className="truncate text-xs text-[var(--muse-text-secondary)]">
                            {comp.description}
                          </div>
                        ) : null}
                      </div>
                    </div>
                    <span
                      aria-hidden="true"
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                        isSelected
                          ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)] text-white'
                          : 'border-[var(--muse-border)]'
                      }`}
                    >
                      {isSelected ? <Check className="h-3.5 w-3.5" /> : null}
                    </span>
                  </button>
                );
              })}
            </div>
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
            <Button type="submit" variant="primary" disabled={!canSubmit}>
              {creating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Create Room
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
