import { useStore } from '@nanostores/react';
import {
  ArrowLeft,
  Cpu,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  Sparkles,
  User,
  Volume2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import {
  Button,
  CompanionArtwork,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  showToast,
} from '@glassreef/ui/components/ui';
import type { CompanionRow } from '@glassreef/core/lib/db/schema';
import {
  $companions,
  $conversations,
  $messagesByConversation,
  $pendingConnections,
  $pendingDecisions,
  $preferences,
  $streamingPhaseByConversation,
  $streamingTextByConversation,
  conversationMapKey,
  createSideChat,
  openCompanionMainChat,
  openConversation,
  sendMessage,
  updatePreferences,
} from '@glassreef/core/store';

import { ChatComposer } from './ChatComposer';
import { SideChatsPeekPanel } from './SideChatsPeekPanel';
import { TranscriptMessageList } from './TranscriptMessageList';

export interface DirectChatViewProps {
  profileName: string;
  sessionKey: string;
  /** Optional Blueprint display name override when live profile metadata only exposes raw slugs. */
  displayNameOverride?: string;
  onBack?: () => void;
  onOpenCompanionProfile?: (profileName: string) => void;
  onOpenModelPicker?: (profileName: string) => void;
  onOpenVoice?: (profileName: string) => void;
  onSelectChat?: (profileName: string, sessionKey: string) => void;
}

const EXTERNAL_PLATFORM_LABELS: Readonly<Record<string, string>> = {
  telegram: 'Telegram',
  discord: 'Discord',
  slack: 'Slack',
  whatsapp: 'WhatsApp',
  signal: 'Signal',
};

interface StarterPrompt {
  readonly title: string;
  readonly prompt: string;
}

function buildStarterPrompts(companion?: CompanionRow): readonly StarterPrompt[] {
  const role = `${companion?.displayName ?? ''} ${companion?.description ?? ''}`.toLowerCase();

  if (role.includes('infra') || role.includes('homelab') || role.includes('atlas')) {
    return [
      { title: 'Health Check', prompt: 'Check current homelab disk health, ZFS pools, and pending updates.' },
      { title: 'Backup Plan', prompt: 'Draft a safe snapshot and rollback checklist before tonight’s maintenance.' },
      { title: 'Network Audit', prompt: 'Review open local services and summarize anything unusual.' },
      { title: 'Automate Task', prompt: 'Help me turn a recurring maintenance check into a scheduled routine.' },
    ];
  }
  if (role.includes('research') || role.includes('science') || role.includes('writing') || role.includes('lyra')) {
    return [
      { title: 'Synthesize Notes', prompt: 'Help me synthesize my recent notes into a clear one-page brief.' },
      { title: 'Sharp Outline', prompt: 'Outline an editorial piece with three strong angles and counterarguments.' },
      { title: 'Deep Research', prompt: 'Compare the leading approaches to this topic and highlight trade-offs.' },
      { title: 'Edit Draft', prompt: 'Tighten a draft for clarity, rhythm, and signal without losing my voice.' },
    ];
  }
  if (role.includes('travel') || role.includes('trip') || role.includes('itinerary')) {
    return [
      { title: 'Plan Itinerary', prompt: 'Build a relaxed neighborhood-by-neighborhood day plan with food stops.' },
      { title: 'Packing List', prompt: 'Create a minimalist packing and prep checklist tailored to the weather.' },
      { title: 'Local Gems', prompt: 'Recommend three low-key spots locals actually love.' },
      { title: 'Travel Logistics', prompt: 'Check transit timing, reservations, and buffer windows.' },
    ];
  }
  if (role.includes('creative') || role.includes('design')) {
    return [
      { title: 'Creative Spark', prompt: 'Brainstorm five unexpected visual or editorial directions for this project.' },
      { title: 'Moodboard', prompt: 'Describe a cohesive aesthetic palette, typography, and sensory mood.' },
      { title: 'Critique Draft', prompt: 'Review my latest concept and suggest three sharp refinements.' },
      { title: 'Production Plan', prompt: 'Break this creative brief into concrete milestones and owners.' },
    ];
  }
  if (role.includes('studio') || role.includes('director') || role.includes('ops') || role.includes('factory')) {
    return [
      { title: 'Triage Board', prompt: 'Can you triage our board priorities and highlight any blockers?' },
      { title: 'Pending Approvals', prompt: 'Summarize anything waiting on my approval or sign-off.' },
      { title: 'Routine Digest', prompt: 'Give me the latest digest from our scheduled routines.' },
      { title: 'Next Action', prompt: 'What is the highest-leverage task we should advance right now?' },
    ];
  }
  return [
    { title: 'Daily Briefing', prompt: 'What are the top three things that actually need my attention today?' },
    { title: 'Plan a Project', prompt: 'Break down my next project into concrete milestones and risks.' },
    { title: 'Think Through a Decision', prompt: 'Help me weigh the pros, cons, and blind spots of a decision.' },
    { title: 'Draft a Message', prompt: 'Draft a clear, concise message I can send without overthinking it.' },
  ];
}

export function DirectChatView({
  profileName,
  sessionKey,
  displayNameOverride,
  onBack,
  onOpenCompanionProfile,
  onOpenModelPicker,
  onOpenVoice,
  onSelectChat,
}: DirectChatViewProps) {
  const companions = useStore($companions);
  const conversations = useStore($conversations);
  const messagesByConv = useStore($messagesByConversation);
  const streamingTextByConv = useStore($streamingTextByConversation);
  const streamingPhaseByConv = useStore($streamingPhaseByConversation);
  const allDecisions = useStore($pendingDecisions);
  const allConnections = useStore($pendingConnections);
  const prefs = useStore($preferences);

  const [peekOpen, setPeekOpen] = useState(false);

  const companion = useMemo(
    () => companions.find((c) => c.profileName === profileName),
    [companions, profileName],
  );

  const conversation = useMemo(
    () =>
      conversations.find(
        (c) => c.profileName === profileName && c.sessionKey === sessionKey,
      ),
    [conversations, profileName, sessionKey],
  );

  useEffect(() => {
    void openConversation(profileName, sessionKey);
  }, [profileName, sessionKey]);

  const agentSessionCount = useMemo(
    () =>
      conversations.filter((c) => !c.isRoom && !c.archived && c.profileName === profileName).length,
    [conversations, profileName],
  );

  const mapKey = conversationMapKey(profileName, sessionKey);
  const messages = messagesByConv[mapKey] ?? [];
  const streamingText = streamingTextByConv[mapKey];
  const streamingPhase = streamingPhaseByConv[mapKey];
  const isStreaming = Boolean(streamingText || streamingPhase);

  const sessionDecisions = useMemo(
    () =>
      allDecisions.filter(
        (d) =>
          (!d.session_id || d.session_id === sessionKey) &&
          (!d.profile || d.profile === profileName),
      ),
    [allDecisions, sessionKey, profileName],
  );

  const sessionConnections = useMemo(
    () => allConnections.filter((c) => !c.settled && c.session_id === sessionKey),
    [allConnections, sessionKey],
  );

  const externalPlatform = conversation?.source
    ? EXTERNAL_PLATFORM_LABELS[conversation.source.toLowerCase()]
    : undefined;

  const starterPrompts = useMemo(() => buildStarterPrompts(companion), [companion]);

  const handleNewChat = async () => {
    try {
      const createdKey = await createSideChat(profileName, 'New Chat');
      onSelectChat?.(profileName, createdKey);
    } catch (err: unknown) {
      showToast({
        title: 'Could not start new chat',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    }
  };

  const handleMainChat = async () => {
    const mainKey = await openCompanionMainChat(profileName);
    if (mainKey) {
      onSelectChat?.(profileName, mainKey);
    }
  };

  const handleSlashCommand = (cmd: string): boolean => {
    const root = cmd.split(/\s+/)[0]?.toLowerCase();
    if (root === '/new') {
      void handleNewChat();
      return true;
    }
    if (root === '/model' && onOpenModelPicker) {
      onOpenModelPicker(profileName);
      return true;
    }
    return false;
  };

  const baseCompanion: CompanionRow = companion ?? {
    serverId: '',
    profileName,
    displayName: profileName.charAt(0).toUpperCase() + profileName.slice(1),
    active: true,
    hasAvatar: false,
    skillCount: 0,
    updatedAt: 0,
  };
  const fallbackCompanion: CompanionRow = displayNameOverride
    ? { ...baseCompanion, displayName: displayNameOverride }
    : baseCompanion;

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--muse-bg)] text-[var(--muse-text-primary)]">
      {/* Top Bar */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--muse-border)] bg-[var(--muse-surface)] px-3 py-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          {onBack && (
            <Button
              variant="ghost"
              size="icon"
              onClick={onBack}
              aria-label="Back to chats"
              className="md:hidden"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Button>
          )}

          {/* Tappable Companion Identity Pill */}
          <button
            type="button"
            onClick={() => onOpenCompanionProfile?.(profileName)}
            className="flex min-h-11 min-w-0 items-center gap-2.5 rounded-full px-2 py-1 text-left transition-colors hover:bg-[var(--muse-card)] cursor-pointer"
          >
            <CompanionArtwork
              name={fallbackCompanion.displayName}
              seed={profileName}
              src={fallbackCompanion.avatarDataUrl}
              size="sm"
              isWorking={isStreaming}
            />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-[var(--muse-text-primary)]">
                {fallbackCompanion.displayName}
              </div>
              <div className="truncate text-[11px] text-[var(--muse-text-secondary)]">
                {isStreaming
                  ? streamingPhase ?? 'Working...'
                  : conversation?.title && conversation.title !== 'Bot Chat'
                    ? conversation.title
                    : fallbackCompanion.model ?? 'Main Chat'}
              </div>
            </div>
          </button>
        </div>

        {/* Right Controls */}
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Agent chat sessions (${agentSessionCount})`}
            onClick={() => setPeekOpen(true)}
            className="h-9 gap-1 px-2"
          >
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
            {agentSessionCount > 1 ? (
              <span className="rounded-full bg-[var(--muse-pill-solid)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--muse-text-secondary)]">
                {agentSessionCount}
              </span>
            ) : null}
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Chat options">
                <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {onOpenModelPicker && (
                <DropdownMenuItem onSelect={() => onOpenModelPicker(profileName)}>
                  <Cpu className="h-4 w-4" aria-hidden="true" />
                  Model
                </DropdownMenuItem>
              )}
              <DropdownMenuCheckboxItem
                checked={prefs.readRepliesAloud}
                onCheckedChange={(checked) =>
                  updatePreferences({ readRepliesAloud: checked === true })
                }
              >
                <Volume2 className="h-4 w-4" aria-hidden="true" />
                Read Replies Aloud
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void handleNewChat()}>
                <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
                New Chat
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void handleMainChat()}>
                <MessageSquare className="h-4 w-4" aria-hidden="true" />
                Main Chat
              </DropdownMenuItem>
              {onOpenCompanionProfile && (
                <DropdownMenuItem onSelect={() => onOpenCompanionProfile(profileName)}>
                  <User className="h-4 w-4" aria-hidden="true" />
                  Profile &amp; Mind
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* External Messaging Platform Banner */}
      {externalPlatform && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--muse-border)] bg-[var(--muse-card)] px-4 py-2 text-xs text-[var(--muse-text-secondary)]">
          <span>
            Synced from <strong className="text-[var(--muse-text-primary)]">{externalPlatform}</strong>.
            Replies here also appear in that channel.
          </span>
          <Button variant="secondary" size="sm" onClick={() => void handleNewChat()}>
            New Private Chat
          </Button>
        </div>
      )}

      {/* Transcript or Empty Starter Prompt Catalog */}
      {messages.length === 0 && !isStreaming && sessionDecisions.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-8">
          <div className="w-full max-w-xl space-y-6 text-center">
            <div className="flex flex-col items-center gap-3">
              <CompanionArtwork
                name={fallbackCompanion.displayName}
                seed={profileName}
                src={fallbackCompanion.avatarDataUrl}
                size="xl"
              />
              <div className="space-y-1">
                <h2 className="text-xl font-semibold text-[var(--muse-text-primary)]">
                  {fallbackCompanion.displayName}
                </h2>
                {fallbackCompanion.description ? (
                  <p className="text-sm text-[var(--muse-text-secondary)]">
                    {fallbackCompanion.description}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {starterPrompts.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => void sendMessage(profileName, sessionKey, item.prompt)}
                  className="flex min-h-[76px] flex-col justify-between gap-1 rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-surface)] p-3.5 text-left transition-colors hover:border-[var(--brand-violet-500)] hover:bg-[var(--muse-card)] cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-violet-200)]">
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    {item.title}
                  </span>
                  <span className="line-clamp-2 text-xs leading-relaxed text-[var(--muse-text-secondary)]">
                    {item.prompt}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <TranscriptMessageList
          profileName={profileName}
          sessionKey={sessionKey}
          companion={fallbackCompanion}
          messages={messages}
          streamingText={streamingText}
          streamingPhase={streamingPhase}
          pendingDecisions={sessionDecisions}
          pendingConnections={sessionConnections}
        />
      )}

      {/* Composer */}
      <ChatComposer
        profileName={profileName}
        sessionKey={sessionKey}
        isStreaming={isStreaming}
        placeholder={`Message ${fallbackCompanion.displayName}...`}
        onOpenVoice={onOpenVoice ? () => onOpenVoice(profileName) : undefined}
        onSlashCommand={handleSlashCommand}
      />

      {/* Side Chats Peek Panel */}
      <SideChatsPeekPanel
        open={peekOpen}
        onOpenChange={setPeekOpen}
        companion={fallbackCompanion}
        activeSessionKey={sessionKey}
        onSelectChat={(p, s) => {
          void openConversation(p, s);
          onSelectChat?.(p, s);
        }}
      />
    </div>
  );
}
