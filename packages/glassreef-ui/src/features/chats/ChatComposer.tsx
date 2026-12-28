import { useStore } from '@nanostores/react';
import {
  ArrowUp,
  Check,
  Command,
  CornerDownRight,
  Edit3,
  FileText,
  Mic,
  Paperclip,
  PauseCircle,
  Play,
  Send,
  Square,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@glassreef/ui/components/ui';
import { hermesRestClient } from '@glassreef/core/lib/network/rest-client';
import type { QueuedPrompt } from '@glassreef/core/lib/protocol/dtos';
import {
  $activeServer,
  $draftsByConversation,
  $isSpeaking,
  $queueHeldByConversation,
  $queuedPromptsByConversation,
  cancelQueuedPrompt,
  conversationMapKey,
  editQueuedPrompt,
  openAmbientVoice,
  queuePrompt,
  redirectActiveTurn,
  resumeQueue,
  saveDraft,
  sendMessage,
  steerActiveTurn,
  steerQueuedPrompt,
  stopActiveTurn,
  stopSpeaking,
  type StagedAttachment,
} from '@glassreef/core/store';

interface SlashCommandItem {
  readonly command: string;
  readonly description: string;
  readonly category: 'Session' | 'Model' | 'Memory' | 'System';
}

const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  { command: '/new', description: 'Start a fresh conversation thread', category: 'Session' },
  { command: '/compact', description: 'Compress conversation context to save tokens', category: 'Session' },
  { command: '/reset', description: 'Clear current conversation context', category: 'Session' },
  { command: '/model', description: 'Inspect or switch the active model', category: 'Model' },
  { command: '/reasoning', description: 'Adjust thinking effort level', category: 'Model' },
  { command: '/memory', description: 'Review or update companion memories', category: 'Memory' },
  { command: '/skills', description: 'List or inspect companion skills', category: 'Memory' },
  { command: '/status', description: 'Show session and server status', category: 'System' },
  { command: '/help', description: 'List available slash commands', category: 'System' },
];

export interface ChatComposerProps {
  profileName: string;
  sessionKey: string;
  isStreaming: boolean;
  placeholder?: string;
  onOpenVoice?: () => void;
  onSlashCommand?: (command: string) => boolean;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener(
      'load',
      () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('Failed to read file'));
        }
      },
      { once: true },
    );
    reader.addEventListener('error', () => reject(new Error('Failed to read file')), { once: true });
    reader.readAsDataURL(file);
  });
}

export function ChatComposer({
  profileName,
  sessionKey,
  isStreaming,
  placeholder = 'Message agent...',
  onOpenVoice,
  onSlashCommand,
}: ChatComposerProps) {
  const activeServer = useStore($activeServer);
  const isSpeaking = useStore($isSpeaking);
  const drafts = useStore($draftsByConversation);
  const queuedByConv = useStore($queuedPromptsByConversation);
  const heldByConv = useStore($queueHeldByConversation);

  const mapKey = conversationMapKey(profileName, sessionKey);
  const savedDraft = drafts[mapKey] ?? '';
  const queuedPrompts = queuedByConv[mapKey] ?? [];
  const isQueueHeld = heldByConv[mapKey] === true;

  const [localInput, setLocalInput] = useState<{ key: string; value: string }>(() => ({
    key: mapKey,
    value: savedDraft,
  }));
  const text = localInput.key === mapKey ? localInput.value : savedDraft;
  const setText = (next: string) => setLocalInput({ key: mapKey, value: next });

  const [attachments, setAttachments] = useState<StagedAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [slashModalOpen, setSlashModalOpen] = useState(false);
  const [editingPromptId, setEditingPromptId] = useState<string | null>(null);
  const [editingPromptText, setEditingPromptText] = useState('');

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const resizeTextarea = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  };

  const slashMatches = useMemo(() => {
    const trimmed = text.trimStart();
    if (!trimmed.startsWith('/')) return [];
    const token = trimmed.split(/\s+/)[0]?.toLowerCase() ?? '/';
    return SLASH_COMMANDS.filter((c) => c.command.startsWith(token));
  }, [text]);

  const handleTextChange = (next: string) => {
    setText(next);
    void saveDraft(profileName, sessionKey, next);
    resizeTextarea(textareaRef.current);
  };

  const stageFiles = async (fileList: FileList | readonly File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setUploading(true);
    try {
      const staged: StagedAttachment[] = [];
      for (const file of files) {
        const dataUrl = await readFileAsDataUrl(file);
        if (activeServer && !activeServer.isDemo) {
          const uploaded = await hermesRestClient.uploadChatFile(
            activeServer,
            dataUrl,
            file.name,
            profileName,
          );
          if (uploaded.path) {
            staged.push({
              path: uploaded.path,
              name: uploaded.name ?? file.name,
              mime: uploaded.mime_type ?? file.type,
            });
          }
        } else {
          staged.push({
            path: `/attachments/${file.name}`,
            name: file.name,
            mime: file.type || 'application/octet-stream',
          });
        }
      }
      setAttachments((prev) => [...prev, ...staged]);
    } finally {
      setUploading(false);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (e.clipboardData.files.length > 0) {
      e.preventDefault();
      void stageFiles(e.clipboardData.files);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files.length > 0) {
      void stageFiles(e.dataTransfer.files);
    }
  };

  const handleSend = async () => {
    const trimmed = text.trim();
    if (!trimmed && attachments.length === 0) return;

    if (trimmed.startsWith('/') && onSlashCommand?.(trimmed)) {
      setText('');
      void saveDraft(profileName, sessionKey, '');
      return;
    }

    const toSendAttachments = attachments;
    setText('');
    setAttachments([]);
    void saveDraft(profileName, sessionKey, '');

    if (isStreaming) {
      await queuePrompt(profileName, sessionKey, trimmed);
    } else {
      await sendMessage(profileName, sessionKey, trimmed, toSendAttachments);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleLiveTurnAction = async (mode: 'steer' | 'redirect' | 'queue') => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setText('');
    void saveDraft(profileName, sessionKey, '');

    if (mode === 'steer') {
      await steerActiveTurn(profileName, sessionKey, trimmed);
    } else if (mode === 'redirect') {
      await redirectActiveTurn(profileName, sessionKey, trimmed);
    } else {
      await queuePrompt(profileName, sessionKey, trimmed);
    }
  };

  const startEditingQueued = (prompt: QueuedPrompt) => {
    setEditingPromptId(prompt.admission_id);
    setEditingPromptText(prompt.text);
  };

  const commitEditingQueued = async (prompt: QueuedPrompt) => {
    if (editingPromptText.trim()) {
      await editQueuedPrompt(profileName, sessionKey, prompt, editingPromptText.trim());
    }
    setEditingPromptId(null);
    setEditingPromptText('');
  };

  const insertSlashCommand = (cmd: string) => {
    handleTextChange(`${cmd} `);
    setSlashModalOpen(false);
    textareaRef.current?.focus();
  };

  const hasTextOrFiles = text.trim().length > 0 || attachments.length > 0;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
      className="border-t border-[var(--muse-border)] bg-[var(--muse-surface)] px-3 py-3 sm:px-5"
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-2.5">
        {/* Floating TTS Speaking Pill */}
        {isSpeaking && (
          <div className="flex items-center justify-between rounded-full border border-[var(--brand-violet-500)]/40 bg-[var(--brand-violet-600)]/15 px-3.5 py-1.5 text-xs text-[var(--brand-violet-200)]">
            <span className="flex items-center gap-2 font-medium">
              <Volume2 className="h-4 w-4 animate-pulse" aria-hidden="true" />
              Reading reply aloud...
            </span>
            <Button variant="ghost" size="sm" onClick={stopSpeaking} className="min-h-11 px-3">
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
              Stop
            </Button>
          </div>
        )}

        {/* Queue Held Banner */}
        {isQueueHeld && (
          <div className="flex items-center justify-between gap-2 rounded-[var(--muse-radius-md)] border border-[var(--status-amber-500)]/40 bg-[var(--status-amber-500)]/10 px-3.5 py-2 text-xs text-[var(--status-amber-500)]">
            <span className="flex items-center gap-2 font-medium">
              <PauseCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Prompt queue is held after an interrupted turn.
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void resumeQueue(profileName, sessionKey)}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              Resume
            </Button>
          </div>
        )}

        {/* Queued Prompts Strip */}
        {queuedPrompts.length > 0 && (
          <div className="space-y-1.5 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
              Queued ({queuedPrompts.length})
            </div>
            {queuedPrompts.map((prompt) => {
              const isEditing = editingPromptId === prompt.admission_id;
              return (
                <div
                  key={prompt.admission_id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--muse-radius-sm)] bg-[var(--muse-surface)] px-2.5 py-1.5"
                >
                  {isEditing ? (
                    <div className="flex flex-1 items-center gap-2">
                      <input
                        type="text"
                        value={editingPromptText}
                        onChange={(e) => setEditingPromptText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void commitEditingQueued(prompt);
                          }
                        }}
                        aria-label="Edit queued prompt"
                        className="min-h-11 flex-1 rounded-[var(--muse-radius-sm)] border border-[var(--brand-violet-500)] bg-[var(--muse-card)] px-2.5 text-xs text-[var(--muse-text-primary)] focus:outline-none"
                        autoFocus
                      />
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void commitEditingQueued(prompt)}
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Save
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Cancel edit"
                        onClick={() => setEditingPromptId(null)}
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 truncate text-xs text-[var(--muse-text-primary)]">
                        {prompt.text}
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => startEditingQueued(prompt)}
                        >
                          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                          Edit
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void steerQueuedPrompt(profileName, sessionKey, prompt)}
                        >
                          <Zap className="h-3.5 w-3.5 text-[var(--brand-violet-500)]" aria-hidden="true" />
                          Send Now
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Cancel queued prompt"
                          onClick={() => void cancelQueuedPrompt(profileName, sessionKey, prompt)}
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Live-Turn Steer / Redirect / Queue Pills */}
        {isStreaming && text.trim().length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="pill"
              onClick={() => void handleLiveTurnAction('steer')}
            >
              <Zap className="h-3.5 w-3.5" aria-hidden="true" />
              Steer
            </Button>
            <Button
              variant="secondary"
              size="pill"
              onClick={() => void handleLiveTurnAction('redirect')}
            >
              <CornerDownRight className="h-3.5 w-3.5" aria-hidden="true" />
              Interrupt after tool
            </Button>
            <Button
              variant="pill"
              size="pill"
              onClick={() => void handleLiveTurnAction('queue')}
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              Queue
            </Button>
          </div>
        )}

        {/* Slash Autocomplete Strip */}
        {slashMatches.length > 0 && (
          <div
            role="listbox"
            aria-label="Slash command suggestions"
            className="flex gap-1.5 overflow-x-auto pb-1"
          >
            {slashMatches.map((item) => (
              <button
                key={item.command}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => insertSlashCommand(item.command)}
                className="flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-xs hover:border-[var(--brand-violet-500)] cursor-pointer"
              >
                <span className="font-mono font-semibold text-[var(--brand-violet-200)]">
                  {item.command}
                </span>
                <span className="text-[var(--muse-text-secondary)]">{item.description}</span>
              </button>
            ))}
          </div>
        )}

        {/* Staged Attachments Strip */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {attachments.map((att, attIdx) => (
              <span
                key={`${att.path}:${attIdx}`}
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] pl-3 pr-1 text-xs text-[var(--muse-text-primary)]"
              >
                <FileText className="h-3.5 w-3.5 text-[var(--brand-violet-500)]" aria-hidden="true" />
                <span className="max-w-44 truncate">{att.name ?? att.path}</span>
                <button
                  type="button"
                  aria-label={`Remove ${att.name ?? att.path}`}
                  onClick={() =>
                    setAttachments((prev) => prev.filter((item) => item.path !== att.path))
                  }
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--muse-text-secondary)] hover:bg-[var(--muse-pill-solid)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Main Input Box — Floating Reef Glass Dock */}
        <div
          className={`flex items-end gap-2 rounded-2xl border bg-[var(--muse-card)]/85 p-2 shadow-[var(--glassreef-shadow-float)] backdrop-blur-xl transition-all ${
            dragActive
              ? 'border-[var(--brand-violet-500)] ring-2 ring-[var(--brand-violet-500)]/30'
              : 'border-[var(--glassreef-glass-border,var(--muse-border))] focus-within:border-[var(--brand-violet-500)]/70 focus-within:shadow-[0_0_24px_rgba(45,212,191,0.16)]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) {
                void stageFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />

          <Button
            variant="ghost"
            size="icon"
            aria-label="Attach file"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <Paperclip className="h-5 w-5" aria-hidden="true" />
          </Button>

          <Button
            variant="ghost"
            size="icon"
            aria-label="Slash commands"
            onClick={() => setSlashModalOpen(true)}
          >
            <Command className="h-5 w-5" aria-hidden="true" />
          </Button>

          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            onChange={(e) => handleTextChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={dragActive ? 'Drop files to attach...' : placeholder}
            aria-label="Message input"
            className="max-h-44 min-h-11 flex-1 resize-none bg-transparent py-2.5 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:outline-none"
          />

          {isStreaming && !hasTextOrFiles ? (
            <Button
              variant="danger"
              size="icon"
              aria-label="Stop response"
              onClick={() => void stopActiveTurn(profileName, sessionKey)}
            >
              <Square className="h-4 w-4 fill-current" aria-hidden="true" />
            </Button>
          ) : !hasTextOrFiles ? (
            <Button
              variant="secondary"
              size="icon"
              aria-label="Start ambient voice chat"
              onClick={() => (onOpenVoice ? onOpenVoice() : void openAmbientVoice())}
            >
              <Mic className="h-5 w-5 text-[var(--brand-violet-500)]" aria-hidden="true" />
            </Button>
          ) : (
            <Button
              variant="primary"
              size="icon"
              aria-label={isStreaming ? 'Queue message' : 'Send message'}
              onClick={() => void handleSend()}
            >
              <ArrowUp className="h-5 w-5" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {/* SlashCommandPickerModal */}
      <Dialog open={slashModalOpen} onOpenChange={setSlashModalOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Command className="h-5 w-5 text-[var(--brand-violet-500)]" aria-hidden="true" />
              Slash Commands
            </DialogTitle>
            <DialogDescription>
              Pick a command to insert into the composer.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            {SLASH_COMMANDS.map((item) => (
              <button
                key={item.command}
                type="button"
                onClick={() => insertSlashCommand(item.command)}
                className="flex min-h-11 w-full items-center justify-between gap-3 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3.5 py-2 text-left transition-colors hover:border-[var(--brand-violet-500)] cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="font-mono text-sm font-semibold text-[var(--brand-violet-200)]">
                    {item.command}
                  </div>
                  <div className="text-xs text-[var(--muse-text-secondary)]">{item.description}</div>
                </div>
                <span className="shrink-0 rounded-full bg-[var(--muse-pill-solid)] px-2.5 py-0.5 text-[11px] text-[var(--muse-text-muted)]">
                  {item.category}
                </span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
