/**
 * Computed Activity & Attention store covering all 5 live sections:
 * 1. `pendingDecisions` (Needs Your Decision)
 * 2. `workingNow` (live streaming / active tool phases)
 * 3. `boardReview` (Kanban cards in `review` column)
 * 4. `unreadInbox` (unread routine inbox deliveries)
 * 5. `finishedUnread` (finished conversations with unread replies)
 */

import { computed } from 'nanostores';
import type { ConversationRow, InboxItemRow, KanbanTaskRow } from '../lib/db/schema';
import { tenantGuard } from '../lib/db/tenant-guard';
import type { PendingDecisionDto } from '../lib/protocol/dtos';
import { $pendingDecisions } from './decisions-store';
import {
  $conversations,
  $streamingPhaseByConversation,
  conversationMapKey,
  loadConversations,
} from './sessions-store';
import { $inboxItems, $kanbanTasks, markAllInboxRead } from './work-store';

export interface WorkingNowItem {
  readonly profileName: string;
  readonly sessionKey: string;
  readonly title: string;
  readonly phase: string;
}

export interface AttentionSummary {
  readonly pendingDecisions: readonly PendingDecisionDto[];
  readonly workingNow: readonly WorkingNowItem[];
  readonly boardReview: readonly KanbanTaskRow[];
  readonly unreadInbox: readonly InboxItemRow[];
  readonly finishedUnread: readonly ConversationRow[];
}

export const $attentionSummary = computed(
  [$pendingDecisions, $conversations, $streamingPhaseByConversation, $kanbanTasks, $inboxItems],
  (
    pendingDecisions,
    conversations,
    streamingPhases,
    kanbanTasks,
    inboxItems,
  ): AttentionSummary => {
    const workingNow: WorkingNowItem[] = [];
    for (const conv of conversations) {
      const key = conversationMapKey(conv.profileName, conv.sessionKey);
      const phase = streamingPhases[key];
      if (phase || conv.running) {
        workingNow.push({
          profileName: conv.profileName,
          sessionKey: conv.sessionKey,
          title: conv.title,
          phase: phase ?? 'Working...',
        });
      }
    }

    const boardReview = kanbanTasks.filter((t) => t.status.toLowerCase() === 'review');
    const unreadInbox = inboxItems.filter((i) => i.unread);
    const finishedUnread = conversations.filter((c) => !c.archived && c.unread && !c.running);

    return {
      pendingDecisions,
      workingNow,
      boardReview,
      unreadInbox,
      finishedUnread,
    };
  },
);

export const $attentionBadgeCount = computed($attentionSummary, (summary): number => {
  return (
    summary.pendingDecisions.length +
    summary.boardReview.length +
    summary.unreadInbox.length +
    summary.finishedUnread.length
  );
});

export async function markAllAttentionRead(): Promise<void> {
  const ctx = tenantGuard.getCurrentContext();
  if (!ctx) return;

  await markAllInboxRead();

  const unreadConvs = $conversations.get().filter((c) => c.unread);
  if (unreadConvs.length > 0) {
    await tenantGuard.bulkPutRows(
      ctx,
      'conversations',
      unreadConvs.map((c) => ({ ...c, unread: false })),
    );
    await loadConversations();
  }
}
