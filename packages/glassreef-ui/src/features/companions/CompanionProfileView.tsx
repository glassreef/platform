import { useStore } from '@nanostores/react';
import {
  BarChart3,
  Brain,
  BrainCircuit,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  FileText,
  ImagePlus,
  MessageCircle,
  Mic,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plug,
  ShieldAlert,
  Trash2,
  Volume2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';

import {
  Button,
  CompanionArtwork,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  StatusIndicator,
  showToast,
} from '@glassreef/ui/components/ui';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $companions,
  $connectionState,
  $conversations,
  $cronJobs,
  $learningGraph,
  $pendingDecisions,
  $preferences,
  loadCompanionMind,
  openAmbientVoice,
  openCompanionMainChat,
  openConversation,
  removeCompanionAvatar,
  respondToDecision,
  saveCompanionDescription,
  speakMessage,
  toggleCronJobPaused,
  triggerCronJob,
  uploadCompanionAvatar,
} from '@glassreef/core/store';
import { CompanionMindModal } from './CompanionMindModal';
import { CompanionUsageModal } from './CompanionUsageModal';
import { ConnectorsModal } from './ConnectorsModal';
import { ModelPickerModal } from './ModelPickerModal';
import { SoulEditorModal } from './SoulEditorModal';

export interface CompanionProfileViewProps {
  profileName: string;
  onOpenChat?: (profileName: string, sessionKey?: string) => void;
  onOpenVoice?: (profileName: string) => void;
  onOpenSettingsVoice?: () => void;
}

function shortModelLabel(model?: string): string {
  if (!model) return 'Server Default';
  const parts = model.split('/');
  return parts[parts.length - 1] ?? model;
}

async function resizeImageToJpegDataUrl(file: File, maxDim = 512): Promise<string> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode selected image'));
      el.src = bitmapUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.86);
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export function CompanionProfileView({
  profileName,
  onOpenChat,
  onOpenVoice,
  onOpenSettingsVoice,
}: CompanionProfileViewProps) {
  const companions = useStore($companions);
  const connectionState = useStore($connectionState);
  const conversations = useStore($conversations);
  const cronJobs = useStore($cronJobs);
  const pendingDecisions = useStore($pendingDecisions);
  const learningGraph = useStore($learningGraph);
  const prefs = useStore($preferences);

  const companion =
    companions.find((c) => c.profileName === profileName) ?? companions[0] ?? null;
  const resolvedProfile = companion?.profileName ?? profileName;
  const displayName = companion?.displayName ?? profileName;

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [soulOpen, setSoulOpen] = useState(false);
  const [mindOpen, setMindOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const [editDescOpen, setEditDescOpen] = useState(false);
  const [descDraft, setDescDraft] = useState('');
  const [savingDesc, setSavingDesc] = useState(false);
  const [aboutExpanded, setAboutExpanded] = useState(true);

  useEffect(() => {
    void loadCompanionMind(resolvedProfile).catch(() => undefined);
  }, [resolvedProfile]);

  const companionDecisions = useMemo(
    () => pendingDecisions.filter((d) => (d.profile ?? 'default') === resolvedProfile),
    [pendingDecisions, resolvedProfile],
  );

  const recentChats = useMemo(
    () =>
      conversations
        .filter((c) => !c.archived && !c.isRoom && c.profileName === resolvedProfile)
        .toSorted((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 5),
    [conversations, resolvedProfile],
  );

  const companionRoutines = useMemo(
    () => cronJobs.filter((j) => j.profileName === resolvedProfile),
    [cronJobs, resolvedProfile],
  );

  const memoryCount = learningGraph?.memory.length ?? learningGraph?.stats.memory_nodes ?? 0;
  const skillCount = companion?.skillCount ?? learningGraph?.stats.learned_skills ?? 0;

  const handleAvatarFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await resizeImageToJpegDataUrl(file);
      await uploadCompanionAvatar(resolvedProfile, dataUrl);
      showToast({ title: 'Companion photo updated', variant: 'success' });
    } catch (err: unknown) {
      showToast({
        title: 'Photo upload failed',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const handleRemoveAvatar = async () => {
    try {
      await removeCompanionAvatar(resolvedProfile);
      showToast({ title: 'Companion photo removed', variant: 'default' });
    } catch (err: unknown) {
      showToast({
        title: 'Could not remove photo',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const handleOpenEditDesc = () => {
    setDescDraft(companion?.description ?? '');
    setEditDescOpen(true);
  };

  const handleSaveDescription = async () => {
    setSavingDesc(true);
    try {
      await saveCompanionDescription(resolvedProfile, descDraft);
      showToast({ title: 'Companion vibe updated', variant: 'success' });
      setEditDescOpen(false);
    } catch (err: unknown) {
      showToast({
        title: 'Failed to save description',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setSavingDesc(false);
    }
  };

  const handleStartChat = async () => {
    const sessionKey = await openCompanionMainChat(resolvedProfile);
    onOpenChat?.(resolvedProfile, sessionKey ?? undefined);
  };

  const handleStartVoice = async () => {
    await openAmbientVoice();
    onOpenVoice?.(resolvedProfile);
  };

  const statusKind =
    connectionState === 'connected'
      ? 'connected'
      : connectionState === 'reconnecting' || connectionState === 'connecting'
        ? 'connecting'
        : 'failed';

  const statusLabel =
    connectionState === 'connected'
      ? 'Connected'
      : connectionState === 'reconnecting'
        ? 'Reconnecting'
        : connectionState === 'connecting'
          ? 'Connecting'
          : 'Offline';

  return (
    <div className="relative flex h-full flex-col bg-[var(--muse-bg)] text-[var(--muse-text-primary)]">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        aria-label="Upload companion photo"
        onChange={(e) => void handleAvatarFileChange(e)}
      />

      <div className="flex-1 overflow-y-auto pb-28">
        {/* 340px Hero Artwork Header */}
        <header className="relative h-[340px] w-full overflow-hidden bg-[var(--muse-surface)]">
          <CompanionArtwork
            name={displayName}
            seed={resolvedProfile}
            src={companion?.avatarDataUrl}
            size="portrait"
            className="h-full w-full rounded-none border-0"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[var(--muse-bg)] via-[var(--muse-bg)]/45 to-black/25"
          />

          {/* Top-right overflow menu */}
          <div className="absolute right-4 top-4 z-10">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="pill"
                  size="icon"
                  aria-label="Companion options"
                  className="bg-black/45 text-white backdrop-blur-md hover:bg-black/65"
                >
                  <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={handleOpenEditDesc}>
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                  <span>Edit Description</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => fileInputRef.current?.click()}>
                  <ImagePlus className="h-4 w-4" aria-hidden="true" />
                  <span>Change Photo</span>
                </DropdownMenuItem>
                {companion?.hasAvatar ? (
                  <DropdownMenuItem destructive onSelect={() => void handleRemoveAvatar()}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>Remove Photo</span>
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setUsageOpen(true)}>
                  <BarChart3 className="h-4 w-4" aria-hidden="true" />
                  <span>Usage & Cost</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* Hero Bottom Metadata */}
          <div className="absolute inset-x-0 bottom-0 p-5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-[var(--muse-text-primary)]">
                {displayName}
              </h1>
              <span className="inline-flex items-center rounded-full border border-[var(--muse-border)] bg-[var(--muse-pill)] px-2.5 py-1 backdrop-blur-md">
                <StatusIndicator kind={statusKind} label={statusLabel} showLabel />
              </span>
            </div>
            <p className="mt-1 text-sm text-[var(--muse-text-secondary)]">
              @{resolvedProfile} · {shortModelLabel(companion?.model)}
            </p>
          </div>
        </header>

        <div className="mx-auto max-w-3xl space-y-5 px-4 py-5 sm:px-6">
          {/* Side-by-side Signature Gradient Tiles: SOUL & MEMORY */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setSoulOpen(true)}
              className="group flex min-h-[112px] flex-col justify-between rounded-[var(--muse-radius-card)] p-4 text-left text-white shadow-md transition-transform hover:scale-[1.01] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-violet-500)] cursor-pointer muse-soul-gradient"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-widest text-white/90">
                  SOUL
                </span>
                <FileText className="h-4 w-4 text-white/85" aria-hidden="true" />
              </div>
              <div>
                <div className="text-base font-semibold">SOUL.md</div>
                <div className="text-xs text-white/80">Persona & principles</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setMindOpen(true)}
              className="group flex min-h-[112px] flex-col justify-between rounded-[var(--muse-radius-card)] p-4 text-left text-white shadow-md transition-transform hover:scale-[1.01] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-violet-500)] cursor-pointer muse-memory-gradient"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-widest text-white/90">
                  MEMORY
                </span>
                <Brain className="h-4 w-4 text-white/85" aria-hidden="true" />
              </div>
              <div>
                <div className="text-base font-semibold tabular-nums">
                  {memoryCount} memories · {skillCount} skills
                </div>
                <div className="text-xs text-white/80">Mind, skills & curator</div>
              </div>
            </button>
          </div>

          {/* Inline Pending Decisions for this Companion */}
          {companionDecisions.length > 0 ? (
            <section
              aria-label="Pending decisions"
              className="space-y-2.5 rounded-[var(--muse-radius-card)] border border-[var(--accent-amber-500)]/45 bg-[var(--accent-amber-500)]/10 p-4"
            >
              <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent-amber-500)]">
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                <span>Needs Your Decision ({companionDecisions.length})</span>
              </h2>
              {companionDecisions.map((decision) => (
                <div
                  key={decision.request_id}
                  className="rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3.5"
                >
                  <div className="text-sm font-semibold text-[var(--muse-text-primary)]">
                    {decision.title ?? 'Approval Required'}
                  </div>
                  {decision.summary ? (
                    <p className="mt-1 text-xs text-[var(--muse-text-secondary)]">
                      {decision.summary}
                    </p>
                  ) : null}
                  {decision.command ? (
                    <code className="mt-2 block overflow-x-auto rounded bg-[var(--muse-bg)] px-2.5 py-1.5 font-mono text-xs text-[var(--muse-text-primary)]">
                      {decision.command}
                    </code>
                  ) : null}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void respondToDecision(decision, 'allow_once')}
                    >
                      Allow Once
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void respondToDecision(decision, 'allow_always')}
                    >
                      Always Allow
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => void respondToDecision(decision, 'deny')}
                    >
                      Deny
                    </Button>
                  </div>
                </div>
              ))}
            </section>
          ) : null}

          {/* Settings Card */}
          <section
            aria-label="Companion settings"
            className="divide-y divide-[var(--muse-border)] overflow-hidden rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-card)]"
          >
            <button
              type="button"
              onClick={() => setModelOpen(true)}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--muse-pill-solid)] cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <BrainCircuit
                  className="h-4 w-4 text-[var(--brand-violet-500)]"
                  aria-hidden="true"
                />
                <div>
                  <div className="text-sm font-medium">Model & Reasoning</div>
                  <div className="text-xs text-[var(--muse-text-secondary)]">
                    {shortModelLabel(companion?.model)} · {companion?.reasoningEffort ?? 'Auto'}
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-[var(--muse-text-muted)]" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (onOpenSettingsVoice) {
                  onOpenSettingsVoice();
                } else {
                  speakMessage(
                    `preview-${resolvedProfile}`,
                    `Hello, this is ${displayName}.`,
                    resolvedProfile,
                  );
                }
              }}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--muse-pill-solid)] cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <Volume2 className="h-4 w-4 text-[var(--status-green-500)]" aria-hidden="true" />
                <div>
                  <div className="text-sm font-medium">Voice</div>
                  <div className="text-xs text-[var(--muse-text-secondary)]">
                    {prefs.useServerVoice ? 'Server Voice' : 'On-Device Voice'} · {prefs.speechRate}×
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-[var(--muse-text-muted)]" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setConnectorsOpen(true)}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--muse-pill-solid)] cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <Plug className="h-4 w-4 text-[var(--accent-amber-500)]" aria-hidden="true" />
                <div>
                  <div className="text-sm font-medium">Connectors (MCP)</div>
                  <div className="text-xs text-[var(--muse-text-secondary)]">
                    Connected Apps & MCP tool servers
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-[var(--muse-text-muted)]" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setUsageOpen(true)}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--muse-pill-solid)] cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <BarChart3 className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
                <div>
                  <div className="text-sm font-medium">Usage & Cost</div>
                  <div className="text-xs text-[var(--muse-text-secondary)]">
                    Tokens, cache hit rate & spend budgets
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-[var(--muse-text-muted)]" aria-hidden="true" />
            </button>
          </section>

          {/* Collapsible About (with Edit Vibe) */}
          <section className="rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setAboutExpanded((prev) => !prev)}
                className="flex min-h-11 flex-1 items-center gap-2 text-left text-sm font-semibold cursor-pointer"
              >
                {aboutExpanded ? (
                  <ChevronDown className="h-4 w-4 text-[var(--muse-text-muted)]" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-[var(--muse-text-muted)]" />
                )}
                <span>About</span>
              </button>
              <Button variant="ghost" size="sm" onClick={handleOpenEditDesc}>
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Edit Vibe</span>
              </Button>
            </div>
            {aboutExpanded ? (
              <p className="mt-2 text-sm leading-relaxed text-[var(--muse-text-secondary)]">
                {companion?.description?.trim() ||
                  'No description set yet. Tap Edit Vibe to describe this companion’s role and tone.'}
              </p>
            ) : null}
          </section>

          {/* Recent Chats */}
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              Recent Chats
            </h2>
            {recentChats.length === 0 ? (
              <div className="rounded-[var(--muse-radius-lg)] border border-dashed border-[var(--muse-border)] p-4 text-center text-xs text-[var(--muse-text-muted)]">
                No recent chats with {displayName}.
              </div>
            ) : (
              <div className="divide-y divide-[var(--muse-border)] overflow-hidden rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-card)]">
                {recentChats.map((chat) => (
                  <button
                    key={chat.sessionKey}
                    type="button"
                    onClick={() => {
                      void openConversation(chat.profileName, chat.sessionKey);
                      onOpenChat?.(chat.profileName, chat.sessionKey);
                    }}
                    className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--muse-pill-solid)] cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-[var(--muse-text-primary)]">
                        {chat.title}
                      </div>
                      {chat.preview ? (
                        <div className="mt-0.5 truncate text-xs text-[var(--muse-text-secondary)]">
                          {chat.preview}
                        </div>
                      ) : null}
                    </div>
                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-[var(--muse-text-muted)]"
                      aria-hidden="true"
                    />
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Scheduled Routines */}
          <section className="space-y-2.5">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Scheduled Routines ({companionRoutines.length})</span>
            </h2>
            {companionRoutines.length === 0 ? (
              <div className="rounded-[var(--muse-radius-lg)] border border-dashed border-[var(--muse-border)] p-4 text-center text-xs text-[var(--muse-text-muted)]">
                No scheduled routines assigned to {displayName}.
              </div>
            ) : (
              <div className="space-y-2.5">
                {companionRoutines.map((job) => (
                  <div
                    key={job.jobId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-[var(--muse-text-primary)]">
                          {job.name}
                        </span>
                        <StatusIndicator
                          kind={job.paused ? 'paused' : 'active'}
                          label={job.paused ? 'Paused' : 'Active'}
                          showLabel
                        />
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--muse-text-secondary)]">
                        {job.scheduleDisplay ?? 'Scheduled'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          void triggerCronJob(job.jobId, job.profileName).then(() => {
                            showToast({ title: `Triggered ${job.name}`, variant: 'success' });
                          });
                        }}
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Run Now</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          void toggleCronJobPaused(job.jobId, !job.paused, job.profileName)
                        }
                      >
                        <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{job.paused ? 'Resume' : 'Pause'}</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Pinned Bottom [Chat] + [Voice] CTA Bar */}
      <div
        className={cn(
          'sticky bottom-0 z-20 border-t border-[var(--muse-border)] bg-[var(--muse-surface)]/95 px-4 py-3 backdrop-blur-md',
        )}
      >
        <div className="mx-auto flex max-w-3xl items-center gap-3">
          <Button
            variant="primary"
            size="lg"
            onClick={() => void handleStartChat()}
            className="flex-1"
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
            <span>Chat</span>
          </Button>
          <Button
            variant="secondary"
            size="lg"
            onClick={() => void handleStartVoice()}
            className="flex-1"
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
            <span>Voice</span>
          </Button>
        </div>
      </div>

      {/* Sub-Modals */}
      <SoulEditorModal
        open={soulOpen}
        onOpenChange={setSoulOpen}
        profileName={resolvedProfile}
        displayName={displayName}
      />
      <CompanionMindModal
        open={mindOpen}
        onOpenChange={setMindOpen}
        profileName={resolvedProfile}
        displayName={displayName}
      />
      <CompanionUsageModal
        open={usageOpen}
        onOpenChange={setUsageOpen}
        initialProfileName={resolvedProfile}
      />
      <ModelPickerModal
        open={modelOpen}
        onOpenChange={setModelOpen}
        profileName={resolvedProfile}
      />
      <ConnectorsModal
        open={connectorsOpen}
        onOpenChange={setConnectorsOpen}
        profileName={resolvedProfile}
      />

      {/* Edit Description Dialog */}
      <Dialog open={editDescOpen} onOpenChange={setEditDescOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Edit Companion Vibe</DialogTitle>
            <DialogDescription>
              Short tagline shown on {displayName}’s profile and companion cards.
            </DialogDescription>
          </DialogHeader>
          <textarea
            value={descDraft}
            onChange={(e) => setDescDraft(e.target.value)}
            rows={3}
            aria-label="Companion description"
            placeholder="Personal Chief of Staff & Home Ops"
            className="w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3 text-sm text-[var(--muse-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)]"
          />
          <DialogFooter>
            <Button variant="secondary" onClick={() => setEditDescOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={savingDesc}
              onClick={() => void handleSaveDescription()}
            >
              {savingDesc ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
