import { useEffect, useState } from 'react';
import { FileText, Loader2, Save } from 'lucide-react';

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
import { loadCompanionSoul, saveCompanionSoul } from '@glassreef/core/store';

export interface SoulEditorModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profileName: string;
  displayName?: string;
}

export function SoulEditorModal({
  open,
  onOpenChange,
  profileName,
  displayName,
}: SoulEditorModalProps) {
  const [content, setContent] = useState('');
  const [initialContent, setInitialContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.resolve()
      .then(() => {
        if (cancelled) return;
        setLoading(true);
        setError(null);
        return loadCompanionSoul(profileName);
      })
      .then((md) => {
        if (cancelled || md === undefined) return;
        setContent(md);
        setInitialContent(md);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load SOUL.md');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, profileName]);

  const isDirty = content !== initialContent;

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await saveCompanionSoul(profileName, content);
      setInitialContent(content);
      showToast({
        title: 'SOUL.md saved',
        description: `Updated persona instructions for ${displayName ?? profileName}.`,
        variant: 'success',
      });
      onOpenChange(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save SOUL.md');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white muse-soul-gradient"
              aria-hidden="true"
            >
              <FileText className="h-4 w-4" />
            </span>
            <span>SOUL.md — {displayName ?? profileName}</span>
          </DialogTitle>
          <DialogDescription>
            Core identity, tone, and principles for this companion. Changes take effect on the next
            session to preserve active prompt caches.
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <div
            role="alert"
            className="mb-3 rounded-[var(--muse-radius-md)] border border-[var(--status-red-500)]/40 bg-[var(--status-red-500)]/10 px-3.5 py-2.5 text-sm text-[var(--status-red-500)]"
          >
            {error}
          </div>
        ) : null}

        {loading ? (
          <div className="flex min-h-[280px] items-center justify-center gap-2 text-sm text-[var(--muse-text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Loading SOUL.md…</span>
          </div>
        ) : (
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            spellCheck={false}
            aria-label="SOUL.md editor"
            placeholder="# Companion Name&#10;&#10;Describe this companion's voice, principles, and boundaries..."
            className="min-h-[320px] w-full resize-y rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-4 font-mono text-sm leading-relaxed text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)]"
          />
        )}

        <DialogFooter className="items-center justify-between">
          <span className="text-xs text-[var(--muse-text-muted)] tabular-nums">
            {content.length.toLocaleString()} chars · {content.split(/\r?\n/).length} lines
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void handleSave()}
              disabled={loading || saving || !isDirty}
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{saving ? 'Saving…' : 'Save'}</span>
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
