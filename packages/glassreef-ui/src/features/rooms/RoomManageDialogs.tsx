import { useStore } from '@nanostores/react';
import { Check, Loader2 } from 'lucide-react';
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
import type { RoomDto } from '@glassreef/core/lib/protocol/dtos';
import { $companions, disbandRoom, renameRoom, updateRoomMembers } from '@glassreef/core/store';

export interface RenameRoomDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  room: RoomDto;
}

export function RenameRoomDialog({ open, onOpenChange, room }: RenameRoomDialogProps) {
  const [name, setName] = useState(room.name);
  const [saving, setSaving] = useState(false);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setName(room.name);
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await renameRoom(room.room_id, name.trim());
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Rename Room</DialogTitle>
          <DialogDescription>Update the display name for this group room.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Room name"
            className="min-h-11 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3.5 text-sm text-[var(--muse-text-primary)] focus:border-[var(--brand-violet-500)] focus:outline-none"
            autoFocus
          />
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving || !name.trim()}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Save Name
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface EditRoomMembersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  room: RoomDto;
}

export function EditRoomMembersDialog({
  open,
  onOpenChange,
  room,
}: EditRoomMembersDialogProps) {
  const companions = useStore($companions);
  const [selected, setSelected] = useState<string[]>(() =>
    room.members.map((m) => m.profile ?? m.handle ?? '').filter(Boolean),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setSelected(room.members.map((m) => m.profile ?? m.handle ?? '').filter(Boolean));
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
      if (prev.length >= 6) return prev;
      return [...prev, profileName];
    });
  };

  const handleSave = async () => {
    if (selected.length < 2 || selected.length > 6) {
      setError('A room must have between 2 and 6 companions.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await updateRoomMembers(room.room_id, selected);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update room members.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Edit Room Members</DialogTitle>
          <DialogDescription>
            Choose 2 to 6 companions ({selected.length} of 6 selected).
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
          {companions.map((comp) => {
            const isSelected = selected.includes(comp.profileName);
            const disabled = !isSelected && selected.length >= 6;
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

        {error && (
          <p
            role="alert"
            className="mt-3 rounded-[var(--muse-radius-md)] border border-[var(--status-red-500)]/40 bg-[var(--status-red-500)]/10 px-3 py-2 text-xs text-[var(--status-red-500)]"
          >
            {error}
          </p>
        )}

        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={saving || selected.length < 2 || selected.length > 6}
            onClick={() => void handleSave()}
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            Save Members
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface DisbandRoomDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  room: RoomDto;
  onDisbanded?: () => void;
}

export function DisbandRoomDialog({
  open,
  onOpenChange,
  room,
  onDisbanded,
}: DisbandRoomDialogProps) {
  const [busy, setBusy] = useState(false);

  const handleDisband = async () => {
    setBusy(true);
    try {
      await disbandRoom(room.room_id);
      onOpenChange(false);
      onDisbanded?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Delete Room?</DialogTitle>
          <DialogDescription>
            Disbanding &ldquo;{room.name}&rdquo; permanently removes this group room and its
            transcript. Individual companions&apos; memories are not deleted.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => void handleDisband()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            Delete Room
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
