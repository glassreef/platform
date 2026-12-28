import { useStore } from '@nanostores/react';
import {
  ArrowDown,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  RefreshCw,
  Square,
  Volume2,
  Wrench,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Button, CompanionArtwork } from '@glassreef/ui/components/ui';
import type { CompanionRow, MessageRow } from '@glassreef/core/lib/db/schema';
import type { PendingConnectionDto, PendingDecisionDto } from '@glassreef/core/lib/protocol/dtos';
import {
  $activeServer,
  $preferences,
  $speakingMessageId,
  regenerateLastReply,
  speakMessage,
  stopSpeaking,
} from '@glassreef/core/store';

import { ConnectionRequestCard, DecisionCard } from './DecisionCard';
import { EditorialMarkdown } from './EditorialMarkdown';

const PAGE_SIZE = 150;

export interface TranscriptMessageListProps {
  profileName: string;
  sessionKey: string;
  companion?: CompanionRow | null;
  messages: readonly MessageRow[];
  streamingText?: string;
  streamingPhase?: string;
  pendingDecisions: readonly PendingDecisionDto[];
  pendingConnections: readonly PendingConnectionDto[];
}

type TranscriptEntry =
  | { readonly kind: 'message'; readonly message: MessageRow }
  | { readonly kind: 'tool_group'; readonly id: string; readonly tools: readonly MessageRow[] };

/**
 * Strips automated cron/system context preambles from user prompts and extracts
 * `@file:<path>` references as clean chips.
 */
function parseUserMessage(raw: string): { text: string; files: string[] } {
  let cleaned = raw
    .replace(/^\[cron:[^\]]*\]\s*/i, '')
    .replace(/^<context>[\s\S]*?<\/context>\s*/i, '')
    .replace(/^System Context:[\s\S]*?\n\n/i, '');

  const files: string[] = [];
  cleaned = cleaned.replace(/@file:([^\s]+)/g, (_match, filePath: string) => {
    files.push(filePath);
    return '';
  });

  return {
    text: cleaned.trim(),
    files,
  };
}

function isMemoryOrSkillTool(msg: MessageRow): boolean {
  const name = (msg.toolName ?? '').toLowerCase();
  return (
    name.includes('memory') ||
    name.includes('skill') ||
    name.includes('curator') ||
    name === 'save_memory' ||
    name === 'skill_manage'
  );
}

function ToolCallGroup({
  tools,
  defaultExpanded,
  showMemoryUpdates,
}: {
  tools: readonly MessageRow[];
  defaultExpanded: boolean;
  showMemoryUpdates: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const hasMemoryUpdate = tools.some(isMemoryOrSkillTool);

  return (
    <div className="my-1.5 space-y-1.5">
      {showMemoryUpdates && hasMemoryUpdate && (
        <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--brand-violet-500)]/30 bg-[var(--brand-violet-600)]/10 px-3 py-1 text-xs font-medium text-[var(--brand-violet-200)]">
          <Brain className="h-3.5 w-3.5" aria-hidden="true" />
          <span>🧠 updated memory &amp; skills</span>
        </div>
      )}

      <div className="rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)]/70">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-xs font-medium text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)] cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Wrench className="h-3.5 w-3.5 text-[var(--muse-text-muted)]" aria-hidden="true" />
            <span>
              {tools.length === 1
                ? `Used ${tools[0]?.toolName ?? 'tool'}`
                : `Used ${tools.length} tools`}
            </span>
          </span>
          {expanded ? (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          )}
        </button>

        {expanded && (
          <div className="space-y-2 border-t border-[var(--muse-border)] p-3">
            {tools.map((tool) => (
              <div key={tool.rowId} className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--muse-text-primary)]">
                  <span className="font-mono">{tool.toolName ?? 'tool'}</span>
                  {tool.context ? (
                    <span className="truncate text-[var(--muse-text-muted)]">{tool.context}</span>
                  ) : null}
                </div>
                {tool.content ? (
                  <pre className="max-h-48 overflow-auto rounded-[var(--muse-radius-sm)] bg-[var(--muse-bg)] p-2.5 font-mono text-[11px] text-[var(--muse-text-secondary)]">
                    {tool.content}
                  </pre>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function TranscriptMessageList({
  profileName,
  sessionKey,
  companion,
  messages,
  streamingText,
  streamingPhase,
  pendingDecisions,
  pendingConnections,
}: TranscriptMessageListProps) {
  const prefs = useStore($preferences);
  const activeServer = useStore($activeServer);
  const speakingMessageId = useStore($speakingMessageId);

  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showJumpBottom, setShowJumpBottom] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const visibleMessages = useMemo(() => {
    const nonHidden = messages.filter((m) => !m.hidden);
    if (nonHidden.length <= visibleLimit) return nonHidden;
    return nonHidden.slice(nonHidden.length - visibleLimit);
  }, [messages, visibleLimit]);

  const hiddenCount = Math.max(
    0,
    messages.filter((m) => !m.hidden).length - visibleMessages.length,
  );

  // Group consecutive tool messages together
  const entries = useMemo<TranscriptEntry[]>(() => {
    const result: TranscriptEntry[] = [];
    let toolBuffer: MessageRow[] = [];

    const flushTools = () => {
      if (toolBuffer.length > 0) {
        result.push({
          kind: 'tool_group',
          id: toolBuffer[0]?.rowId ?? `tools-${result.length}`,
          tools: toolBuffer,
        });
        toolBuffer = [];
      }
    };

    for (const msg of visibleMessages) {
      if (msg.role === 'tool') {
        toolBuffer.push(msg);
      } else if (msg.role === 'assistant' && !msg.content.trim()) {
        // Suppress empty pre-tool assistant turns so Copy | Speak headers never float above tool pills
        continue;
      } else {
        flushTools();
        result.push({ kind: 'message', message: msg });
      }
    }
    flushTools();
    return result;
  }, [visibleMessages]);

  const lastAssistantId = useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i -= 1) {
      const candidate = visibleMessages[i];
      if (candidate?.role === 'assistant' && candidate.content.trim()) {
        return candidate.rowId;
      }
    }
    return null;
  }, [visibleMessages]);

  // Auto-scroll to bottom when new messages or streaming text arrive (if already near bottom)
  useEffect(() => {
    if (!showJumpBottom) {
      bottomRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
    }
  }, [visibleMessages.length, streamingText, pendingDecisions.length, showJumpBottom]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowJumpBottom(distanceFromBottom > 160);
  };

  const scrollToBottom = () => {
    bottomRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
    setShowJumpBottom(false);
  };

  const handleCopyMessage = async (rowId: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(rowId);
      setTimeout(() => setCopiedId((prev) => (prev === rowId ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const isBubbles = prefs.chatStyle === 'bubbles';

  return (
    <div className="relative flex-1 overflow-hidden">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="h-full overflow-y-auto px-4 py-4 sm:px-6"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
          {hiddenCount > 0 && (
            <div className="flex justify-center">
              <Button
                variant="secondary"
                size="pill"
                onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
              >
                Show Earlier Messages ({hiddenCount} more)
              </Button>
            </div>
          )}

          {entries.map((entry) => {
            if (entry.kind === 'tool_group') {
              return (
                <ToolCallGroup
                  key={entry.id}
                  tools={entry.tools}
                  defaultExpanded={prefs.showToolCallsDefault}
                  showMemoryUpdates={prefs.showMemoryUpdates}
                />
              );
            }

            const msg = entry.message;

            if (msg.role === 'user') {
              const parsed = parseUserMessage(msg.content);
              return (
                <div key={msg.rowId} className="flex justify-end">
                  <div
                    className={`max-w-[82%] space-y-2 rounded-2xl rounded-tr-sm px-4 py-3 text-sm leading-relaxed backdrop-blur-md ${
                      isBubbles
                        ? 'bg-gradient-to-br from-[var(--brand-violet-600)] to-[var(--reef-cyan,#0284c7)] text-[var(--glassreef-accent-fg,#031318)] font-medium shadow-[0_6px_22px_rgba(20,184,166,0.22)]'
                        : 'border border-[var(--glassreef-glass-border-strong,var(--muse-border))] bg-[var(--glassreef-accent-soft,var(--muse-card))] text-[var(--muse-text-primary)]'
                    }`}
                  >
                    {parsed.files.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {parsed.files.map((filePath, fileIdx) => (
                          <span
                            key={`${msg.rowId}:${filePath}:${fileIdx}`}
                            className="inline-flex items-center gap-1 rounded-full bg-black/20 px-2.5 py-0.5 font-mono text-[11px]"
                          >
                            <FileText className="h-3 w-3" aria-hidden="true" />
                            {filePath.split('/').pop() ?? filePath}
                          </span>
                        ))}
                      </div>
                    )}
                    {parsed.text ? (
                      <div className="whitespace-pre-wrap break-words">{parsed.text}</div>
                    ) : null}
                  </div>
                </div>
              );
            }

            if (msg.role === 'system') {
              return (
                <div key={msg.rowId} className="flex justify-center">
                  <span className="rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 py-1 text-xs text-[var(--muse-text-muted)]">
                    {msg.content}
                  </span>
                </div>
              );
            }

            // Assistant message
            const isSpeakingThis = speakingMessageId === msg.rowId;
            const isLastAssistant = msg.rowId === lastAssistantId;

            return (
              <article key={msg.rowId} className="group flex items-start gap-3">
                <CompanionArtwork
                  name={companion?.displayName ?? profileName}
                  seed={profileName}
                  src={companion?.avatarDataUrl}
                  size="sm"
                  className="mt-1"
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold tracking-tight text-[var(--muse-text-primary)]">
                      {companion?.displayName ?? profileName}
                    </span>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--muse-text-muted)]">
                      agent
                    </span>
                  </div>

                  <div
                    className={
                      isBubbles
                        ? 'rounded-2xl rounded-tl-sm border border-[var(--glassreef-glass-border,var(--muse-border))] border-l-2 border-l-[var(--brand-violet-500)] bg-[var(--muse-card)]/75 px-4 py-3.5 shadow-[var(--glassreef-shadow-card)] backdrop-blur-md'
                        : 'rounded-2xl border border-[var(--glassreef-glass-border,var(--muse-border))] border-l-2 border-l-[var(--brand-violet-500)]/70 bg-[var(--muse-card)]/55 px-4 py-3.5 backdrop-blur-sm'
                    }
                  >
                    <EditorialMarkdown
                      content={msg.content}
                      serverBaseUrl={activeServer?.baseUrl}
                      profileName={profileName}
                    />
                  </div>

                  {/* Message Actions */}
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyMessage(msg.rowId, msg.content)}
                      aria-label="Copy message"
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-2.5 text-xs text-[var(--muse-text-muted)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)] cursor-pointer"
                    >
                      {copiedId === msg.rowId ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[var(--status-green-500)]" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          Copy
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        isSpeakingThis
                          ? stopSpeaking()
                          : speakMessage(msg.rowId, msg.content, profileName)
                      }
                      aria-label={isSpeakingThis ? 'Stop reading aloud' : 'Read reply aloud'}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-2.5 text-xs text-[var(--muse-text-muted)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)] cursor-pointer"
                    >
                      {isSpeakingThis ? (
                        <>
                          <Square className="h-3.5 w-3.5 text-[var(--brand-violet-500)]" aria-hidden="true" />
                          Stop
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Speak
                        </>
                      )}
                    </button>

                    {isLastAssistant && !streamingPhase && (
                      <button
                        type="button"
                        onClick={() => void regenerateLastReply(profileName, sessionKey)}
                        aria-label="Regenerate reply"
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-2.5 text-xs text-[var(--muse-text-muted)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)] cursor-pointer"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        Regenerate
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}

          {/* Live Streaming Assistant Response */}
          {(streamingText || streamingPhase) && (
            <article className="flex items-start gap-3">
              <CompanionArtwork
                name={companion?.displayName ?? profileName}
                seed={profileName}
                src={companion?.avatarDataUrl}
                size="sm"
                isWorking
                className="mt-0.5"
              />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[var(--muse-text-secondary)]">
                    {companion?.displayName ?? profileName}
                  </span>
                  {streamingPhase && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-violet-600)]/15 px-2.5 py-0.5 text-[11px] font-medium text-[var(--brand-violet-200)]">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--brand-violet-500)]" />
                      {streamingPhase}
                    </span>
                  )}
                </div>
                {streamingText ? (
                  <div
                    className={
                      isBubbles
                        ? 'rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-surface)] px-4 py-3'
                        : ''
                    }
                  >
                    <EditorialMarkdown
                      content={streamingText}
                      serverBaseUrl={activeServer?.baseUrl}
                      profileName={profileName}
                    />
                  </div>
                ) : null}
              </div>
            </article>
          )}

          {/* Inline Pending Decisions */}
          {pendingDecisions.map((decision) => (
            <DecisionCard key={decision.request_id} decision={decision} />
          ))}

          {/* Inline Connection Requests */}
          {pendingConnections.map((conn) => (
            <ConnectionRequestCard key={conn.op_id} connection={conn} />
          ))}

          <div ref={bottomRef} className="h-2" />
        </div>
      </div>

      {/* Jump to Bottom Button */}
      {showJumpBottom && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <Button
            type="button"
            variant="pill"
            size="pill"
            onClick={scrollToBottom}
            className="pointer-events-auto shadow-lg"
          >
            <ArrowDown className="h-4 w-4" aria-hidden="true" />
            Jump to bottom
          </Button>
        </div>
      )}
    </div>
  );
}
