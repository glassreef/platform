import { useStore } from '@nanostores/react';
import { useState } from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  showToast,
} from '@glassreef/ui/components/ui';
import { KanbanWorkflow } from '@glassreef/core/lib/protocol/dtos';
import { $companions, $selectedBoardSlug, createKanbanTask } from '@glassreef/core/store';

export interface NewKanbanCardModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  columns: readonly string[];
  boardSlug?: string;
}

export function NewKanbanCardModal({
  open,
  onOpenChange,
  columns,
  boardSlug,
}: NewKanbanCardModalProps) {
  const companions = useStore($companions);
  const selectedBoardSlug = useStore($selectedBoardSlug);
  const creatableColumns = KanbanWorkflow.creatable(
    columns.length > 0 ? columns : KanbanWorkflow.fallbackColumns,
  );

  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [status, setStatus] = useState(creatableColumns[0] ?? 'ready');
  const [assignee, setAssignee] = useState(companions[0]?.profileName ?? 'default');
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setTitle('');
    setBody('');
    setStatus(creatableColumns[0] ?? 'ready');
    setAssignee(companions[0]?.profileName ?? 'default');
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) resetForm();
    onOpenChange(nextOpen);
  };

  const handleCreate = async () => {
    if (!title.trim()) return;
    setSaving(true);
    try {
      await createKanbanTask({
        title: title.trim(),
        body: body.trim() || undefined,
        status,
        assignee,
        boardSlug: boardSlug ?? selectedBoardSlug,
      });
      showToast({ title: 'Card added to board', variant: 'success' });
      resetForm();
      onOpenChange(false);
    } catch (err: unknown) {
      showToast({
        title: 'Could not create card',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="md" className="space-y-4">
        <DialogHeader>
          <DialogTitle>New Kanban Card</DialogTitle>
          <DialogDescription>
            Create a task in an allowed entry column ({creatableColumns.join(', ')}).
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muse-text-secondary)]">
            <span>Title</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Audit Tailscale ACL rules"
              className="min-h-11 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 text-sm text-[var(--muse-text-primary)]"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muse-text-secondary)]">
            <span>Details (optional)</span>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={3}
              placeholder="Context, acceptance criteria, or rollback steps…"
              className="w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3 text-sm text-[var(--muse-text-primary)]"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muse-text-secondary)]">
              <span>Column</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="min-h-11 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-sm capitalize text-[var(--muse-text-primary)]"
              >
                {creatableColumns.map((col) => (
                  <option key={col} value={col}>
                    {col}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muse-text-secondary)]">
              <span>Assignee</span>
              <select
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
                className="min-h-11 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-sm text-[var(--muse-text-primary)]"
              >
                {companions.map((c) => (
                  <option key={c.profileName} value={c.profileName}>
                    {c.displayName} (@{c.profileName})
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void handleCreate()}
            disabled={saving || !title.trim()}
          >
            {saving ? 'Creating…' : 'Create Card'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
