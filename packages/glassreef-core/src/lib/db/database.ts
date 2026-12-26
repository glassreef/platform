/**
 * Dexie IndexedDB database instance for `glassreef_workspace_v1`.
 */

import Dexie, { type Table } from 'dexie';
import {
  HERMES_DB_NAME,
  HERMES_DB_STORES,
  HERMES_DB_VERSION,
  type CompanionBlobRow,
  type CompanionRow,
  type CompanionSkillRow,
  type ConversationRow,
  type CronJobRow,
  type DraftRow,
  type InboxItemRow,
  type KanbanTaskRow,
  type LearningNodeRow,
  type MessageRow,
  type PendingDecisionRow,
  type SavedServerRow,
} from './schema';

export class HermesDatabase extends Dexie {
  servers!: Table<SavedServerRow, string>;
  companions!: Table<CompanionRow, [string, string]>;
  conversations!: Table<ConversationRow, [string, string, string]>;
  messages!: Table<MessageRow, [string, string, string, string]>;
  pendingDecisions!: Table<PendingDecisionRow, [string, string]>;
  drafts!: Table<DraftRow, [string, string, string]>;
  learningNodes!: Table<LearningNodeRow, [string, string, string]>;
  companionSkills!: Table<CompanionSkillRow, [string, string, string]>;
  cronJobs!: Table<CronJobRow, [string, string, string]>;
  inboxItems!: Table<InboxItemRow, [string, string, string]>;
  kanbanTasks!: Table<KanbanTaskRow, [string, string, string]>;
  companionBlobs!: Table<CompanionBlobRow, [string, string, string]>;

  constructor(name: string = HERMES_DB_NAME) {
    super(name);
    this.version(HERMES_DB_VERSION).stores({ ...HERMES_DB_STORES });
  }
}

export const hermesDb = new HermesDatabase();
