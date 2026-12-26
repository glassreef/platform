import { useStore } from '@nanostores/react';
import {
  Calendar,
  CalendarDays,
  Clock,
  MessageSquarePlus,
  Minus,
  Plus,
  Repeat,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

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
import type { CronJobRow } from '@glassreef/core/lib/db/schema';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $companions,
  createCronJob,
  createSideChat,
  sendMessage,
  updateCronJob,
} from '@glassreef/core/store';

export interface RoutineBuilderModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingJob?: CronJobRow | null;
  defaultProfileName?: string;
  onDraftInChat?: (profileName: string, sessionKey: string) => void;
}

type CadenceKind = 'daily' | 'weekly' | 'monthly' | 'repeat' | 'once' | 'custom';

interface CadenceTile {
  readonly kind: CadenceKind;
  readonly label: string;
  readonly subtitle: string;
}

const CADENCE_TILES: readonly CadenceTile[] = [
  { kind: 'daily', label: 'Daily', subtitle: 'Every day' },
  { kind: 'weekly', label: 'Weekly', subtitle: 'Pick weekdays' },
  { kind: 'monthly', label: 'Monthly', subtitle: 'Day of month' },
  { kind: 'repeat', label: 'Repeat', subtitle: 'Every N hours' },
  { kind: 'once', label: 'Once', subtitle: 'One-time run' },
  { kind: 'custom', label: 'Custom', subtitle: 'Cron expression' },
];

const WEEKDAYS = [
  { id: 0, short: 'Sun' },
  { id: 1, short: 'Mon' },
  { id: 2, short: 'Tue' },
  { id: 3, short: 'Wed' },
  { id: 4, short: 'Thu' },
  { id: 5, short: 'Fri' },
  { id: 6, short: 'Sat' },
] as const;

export function RoutineBuilderModal({
  open,
  onOpenChange,
  editingJob = null,
  defaultProfileName,
  onDraftInChat,
}: RoutineBuilderModalProps) {
  const companions = useStore($companions);

  const [cadence, setCadence] = useState<CadenceKind>('daily');
  const [profileName, setProfileName] = useState(
    defaultProfileName ?? companions[0]?.profileName ?? 'default',
  );
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [timeStr, setTimeStr] = useState('08:00');
  const [selectedWeekdays, setSelectedWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [monthDay, setMonthDay] = useState(1);
  const [repeatHours, setRepeatHours] = useState(4);
  const [onceDate, setOnceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [customExpr, setCustomExpr] = useState('0 9 * * 1-5');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      if (editingJob) {
        setProfileName(editingJob.profileName);
        setName(editingJob.name);
        setPrompt(editingJob.prompt);
        setCadence('custom');
        try {
          const parsed = editingJob.scheduleJson
            ? (JSON.parse(editingJob.scheduleJson) as { expr?: string })
            : null;
          setCustomExpr(parsed?.expr ?? '0 8 * * *');
        } catch {
          setCustomExpr('0 8 * * *');
        }
      } else {
        setProfileName(defaultProfileName ?? companions[0]?.profileName ?? 'default');
        setName('');
        setPrompt('');
        setCadence('daily');
        setTimeStr('08:00');
        setSelectedWeekdays([1, 2, 3, 4, 5]);
        setMonthDay(1);
        setRepeatHours(4);
        setCustomExpr('0 9 * * 1-5');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, editingJob, defaultProfileName, companions]);

  const scheduleSummary = useMemo(() => {
    const [rawHour, rawMinute] = timeStr.split(':');
    const hour = Number(rawHour ?? '8') || 0;
    const minute = Number(rawMinute ?? '0') || 0;
    const formattedTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

    switch (cadence) {
      case 'daily':
        return {
          expr: `${minute} ${hour} * * *`,
          display: `Daily at ${formattedTime}`,
        };
      case 'weekly': {
        const sorted = [...selectedWeekdays].toSorted((a, b) => a - b);
        const daysExpr = sorted.length > 0 ? sorted.join(',') : '1';
        const labels = sorted.map((d) => WEEKDAYS.find((w) => w.id === d)?.short ?? String(d));
        return {
          expr: `${minute} ${hour} * * ${daysExpr}`,
          display: `${labels.join(', ') || 'Mon'} at ${formattedTime}`,
        };
      }
      case 'monthly':
        return {
          expr: `${minute} ${hour} ${monthDay} * *`,
          display: `Monthly on day ${monthDay} at ${formattedTime}`,
        };
      case 'repeat':
        return {
          expr: `0 */${repeatHours} * * *`,
          display: `Every ${repeatHours} hour${repeatHours === 1 ? '' : 's'}`,
        };
      case 'once': {
        const parts = onceDate.split('-');
        const m = Number(parts[1] ?? '1') || 1;
        const d = Number(parts[2] ?? '1') || 1;
        return {
          expr: `${minute} ${hour} ${d} ${m} *`,
          display: `Once on ${onceDate} at ${formattedTime}`,
        };
      }
      case 'custom':
        return {
          expr: customExpr.trim() || '0 8 * * *',
          display: `Cron: ${customExpr.trim() || '0 8 * * *'}`,
        };
    }
  }, [cadence, timeStr, selectedWeekdays, monthDay, repeatHours, onceDate, customExpr]);

  const toggleWeekday = (dayId: number) => {
    setSelectedWeekdays((prev) =>
      prev.includes(dayId)
        ? prev.length > 1
          ? prev.filter((d) => d !== dayId)
          : prev
        : [...prev, dayId],
    );
  };

  const handleSave = async () => {
    if (!prompt.trim()) return;
    setSaving(true);
    const resolvedName = name.trim() || prompt.trim().slice(0, 44);
    try {
      if (editingJob) {
        await updateCronJob(editingJob.jobId, editingJob.profileName, {
          name: resolvedName,
          prompt: prompt.trim(),
          scheduleDisplay: scheduleSummary.display,
          scheduleJson: JSON.stringify({
            kind: 'cron',
            expr: scheduleSummary.expr,
            display: scheduleSummary.display,
          }),
        });
        showToast({ title: 'Routine updated', variant: 'success' });
      } else {
        await createCronJob({
          profileName,
          name: resolvedName,
          prompt: prompt.trim(),
          scheduleDisplay: scheduleSummary.display,
          scheduleExpr: scheduleSummary.expr,
        });
        showToast({ title: 'Routine created', variant: 'success' });
      }
      onOpenChange(false);
    } catch (err: unknown) {
      showToast({
        title: 'Could not save routine',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDraftInChat = async () => {
    setSaving(true);
    try {
      const title = name.trim() ? `Draft Routine: ${name.trim()}` : 'Draft New Routine';
      const sessionKey = await createSideChat(profileName, title);
      const draftPrompt = `Help me design a scheduled routine (${scheduleSummary.display}).\n\nDraft instructions: ${prompt.trim() || 'Ask me what I want automated and propose a crisp schedule.'}`;
      void sendMessage(profileName, sessionKey, draftPrompt);
      onOpenChange(false);
      onDraftInChat?.(profileName, sessionKey);
    } catch (err: unknown) {
      showToast({
        title: 'Could not start draft chat',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const cadenceIcon = (kind: CadenceKind) => {
    switch (kind) {
      case 'daily':
        return <Clock className="h-4 w-4" aria-hidden="true" />;
      case 'weekly':
        return <CalendarDays className="h-4 w-4" aria-hidden="true" />;
      case 'monthly':
        return <Calendar className="h-4 w-4" aria-hidden="true" />;
      case 'repeat':
        return <Repeat className="h-4 w-4" aria-hidden="true" />;
      case 'once':
        return <Sparkles className="h-4 w-4" aria-hidden="true" />;
      case 'custom':
        return <Sliders className="h-4 w-4" aria-hidden="true" />;
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="space-y-4">
        <DialogHeader>
          <DialogTitle>{editingJob ? 'Edit Routine' : 'New Scheduled Routine'}</DialogTitle>
          <DialogDescription>
            Schedule recurring or one-shot companion runs with automatic inbox deliveries.
          </DialogDescription>
        </DialogHeader>

        {/* Companion Picker */}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muse-text-secondary)]">
            <span>Companion</span>
            <select
              value={profileName}
              disabled={Boolean(editingJob)}
              onChange={(e) => setProfileName(e.target.value)}
              className="min-h-11 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-sm text-[var(--muse-text-primary)]"
            >
              {companions.map((c) => (
                <option key={c.profileName} value={c.profileName}>
                  {c.displayName} (@{c.profileName})
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muse-text-secondary)]">
            <span>Routine Name (optional)</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Morning Ops Briefing"
              className="min-h-11 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)]"
            />
          </label>
        </div>

        {/* 3x2 Cadence Grid */}
        <div className="space-y-2">
          <span className="text-xs font-medium text-[var(--muse-text-secondary)]">Cadence</span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {CADENCE_TILES.map((tile) => {
              const active = cadence === tile.kind;
              return (
                <button
                  key={tile.kind}
                  type="button"
                  onClick={() => setCadence(tile.kind)}
                  className={cn(
                    'flex min-h-14 flex-col items-start justify-center gap-0.5 rounded-[var(--muse-radius-md)] border px-3 py-2.5 text-left transition-colors cursor-pointer',
                    active
                      ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)]/15 text-[var(--muse-text-primary)]'
                      : 'border-[var(--muse-border)] bg-[var(--muse-card)] text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]',
                  )}
                >
                  <div className="flex items-center gap-1.5 text-sm font-semibold">
                    {cadenceIcon(tile.kind)}
                    <span>{tile.label}</span>
                  </div>
                  <span className="text-[11px] text-[var(--muse-text-muted)]">{tile.subtitle}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Cadence-specific Controls */}
        <div className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4 space-y-3">
          {cadence === 'weekly' ? (
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS.map((day) => {
                const selected = selectedWeekdays.includes(day.id);
                return (
                  <button
                    key={day.id}
                    type="button"
                    onClick={() => toggleWeekday(day.id)}
                    className={cn(
                      'min-h-11 min-w-11 rounded-full border px-3 text-xs font-semibold transition-colors cursor-pointer',
                      selected
                        ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)] text-white'
                        : 'border-[var(--muse-border)] bg-[var(--muse-surface)] text-[var(--muse-text-secondary)]',
                    )}
                  >
                    {day.short}
                  </button>
                );
              })}
            </div>
          ) : null}

          {cadence === 'monthly' ? (
            <div className="flex items-center justify-between">
              <span className="text-sm text-[var(--muse-text-primary)]">Day of month</span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label="Decrease day of month"
                  onClick={() => setMonthDay((d) => Math.max(1, d - 1))}
                >
                  <Minus className="h-4 w-4" aria-hidden="true" />
                </Button>
                <span className="w-8 text-center text-sm font-semibold tabular-nums">
                  {monthDay}
                </span>
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label="Increase day of month"
                  onClick={() => setMonthDay((d) => Math.min(28, d + 1))}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          ) : null}

          {cadence === 'repeat' ? (
            <div className="flex items-center justify-between">
              <span className="text-sm text-[var(--muse-text-primary)]">Repeat every (hours)</span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label="Decrease repeat hours"
                  onClick={() => setRepeatHours((h) => Math.max(1, h - 1))}
                >
                  <Minus className="h-4 w-4" aria-hidden="true" />
                </Button>
                <span className="w-10 text-center text-sm font-semibold tabular-nums">
                  {repeatHours}h
                </span>
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label="Increase repeat hours"
                  onClick={() => setRepeatHours((h) => Math.min(24, h + 1))}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          ) : null}

          {cadence === 'once' ? (
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>Date</span>
              <input
                type="date"
                value={onceDate}
                onChange={(e) => setOnceDate(e.target.value)}
                className="min-h-11 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-surface)] px-3 text-sm text-[var(--muse-text-primary)]"
              />
            </label>
          ) : null}

          {cadence === 'custom' ? (
            <label className="flex flex-col gap-1 text-xs text-[var(--muse-text-secondary)]">
              <span>Cron Expression (5 fields)</span>
              <input
                type="text"
                value={customExpr}
                onChange={(e) => setCustomExpr(e.target.value)}
                placeholder="0 8 * * *"
                className="min-h-11 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 font-mono text-sm text-[var(--muse-text-primary)]"
              />
            </label>
          ) : null}

          {cadence !== 'repeat' && cadence !== 'custom' ? (
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>Run Time</span>
              <input
                type="time"
                value={timeStr}
                onChange={(e) => setTimeStr(e.target.value)}
                className="min-h-11 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-surface)] px-3 text-sm tabular-nums text-[var(--muse-text-primary)]"
              />
            </label>
          ) : null}

          {/* Live Schedule Summary */}
          <div className="flex items-center justify-between border-t border-[var(--muse-border)] pt-2.5 text-xs">
            <span className="font-semibold text-[var(--brand-violet-500)]">
              {scheduleSummary.display}
            </span>
            <code className="font-mono text-[var(--muse-text-muted)]">{scheduleSummary.expr}</code>
          </div>
        </div>

        {/* Instructions Textarea */}
        <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muse-text-secondary)]">
          <span>Instructions</span>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={4}
            placeholder="Summarize overnight homelab health, solar reserve, and top 3 priorities in under 180 words…"
            className="w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)]"
          />
        </label>

        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <Button
            variant="ghost"
            onClick={() => void handleDraftInChat()}
            disabled={saving}
          >
            <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
            <span>Draft in Chat Instead</span>
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void handleSave()}
              disabled={saving || !prompt.trim()}
            >
              {saving ? 'Saving…' : editingJob ? 'Save' : 'Create'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
