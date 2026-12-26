import { useStore } from '@nanostores/react';
import { useState } from 'react';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@glassreef/ui/components/ui';
import { $inboxItems } from '@glassreef/core/store';
import { KanbanBoardView } from './KanbanBoardView';
import { RoutineInboxView } from './RoutineInboxView';
import { SchedulesView } from './SchedulesView';

export interface WorkHubViewProps {
  initialTab?: 'board' | 'inbox' | 'schedules';
  onOpenChat?: (profileName: string, sessionKey: string) => void;
}

export function WorkHubView({ initialTab = 'board', onOpenChat }: WorkHubViewProps) {
  const inboxItems = useStore($inboxItems);
  const [tab, setTab] = useState<'board' | 'inbox' | 'schedules'>(initialTab);
  const unreadCount = inboxItems.filter((i) => i.unread).length;

  return (
    <div className="flex h-full flex-col bg-[var(--muse-bg)] text-[var(--muse-text-primary)]">
      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 py-5 sm:px-6">
        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as 'board' | 'inbox' | 'schedules')}
          className="flex flex-1 flex-col"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-xl font-bold tracking-tight">Work</h1>
            <TabsList>
              <TabsTrigger value="board">Board</TabsTrigger>
              <TabsTrigger value="inbox">
                <span>Inbox</span>
                {unreadCount > 0 ? (
                  <span className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-[var(--brand-violet-500)] px-1.5 text-[11px] font-bold tabular-nums text-white">
                    {unreadCount}
                  </span>
                ) : null}
              </TabsTrigger>
              <TabsTrigger value="schedules">Schedules</TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="board" className="mt-0 flex-1">
            <KanbanBoardView onOpenChat={onOpenChat} />
          </TabsContent>

          <TabsContent value="inbox" className="mt-0 flex-1">
            <RoutineInboxView onOpenSession={onOpenChat} />
          </TabsContent>

          <TabsContent value="schedules" className="mt-0 flex-1">
            <SchedulesView onOpenChat={onOpenChat} />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
