import { useStore } from '@nanostores/react';
import {
  Archive,
  Clock,
  FileText,
  History,
  Image as ImageIcon,
  Link2,
  Loader2,
  MessageCircle,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { Button, CompanionArtwork } from '@glassreef/ui/components/ui';
import type { MessageRow } from '@glassreef/core/lib/db/schema';
import { tenantGuard } from '@glassreef/core/lib/db/tenant-guard';
import {
  extractLibraryItemsFromMessages,
  type LibraryItem,
} from '@glassreef/core/lib/library/library-extractor';
import type { SessionSearchHitDto } from '@glassreef/core/lib/protocol/dtos';
import { cn } from '@glassreef/core/lib/utils/cn';
import {
  $activeServer,
  $companions,
  $conversations,
  $recentFeed,
  createSideChat,
  openCompanionMainChat,
  openConversation,
  searchConversations,
  sendMessage,
} from '@glassreef/core/store';

export interface GlobalSearchViewProps {
  onOpenChat?: (profileName: string, sessionKey: string) => void;
  onOpenCompanion?: (profileName: string) => void;
  onOpenLibrary?: () => void;
}

type SearchScope = 'all' | 'messages' | 'library';

const MAX_RECENT_SEARCHES = 5;

function recentSearchKey(serverId: string): string {
  return `glassreef.search.recent.${serverId}`;
}

function loadRecentSearches(serverId?: string): string[] {
  if (!serverId || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(recentSearchKey(serverId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT_SEARCHES)
      : [];
  } catch {
    return [];
  }
}

function saveRecentSearches(serverId: string, list: readonly string[]): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(recentSearchKey(serverId), JSON.stringify(list.slice(0, MAX_RECENT_SEARCHES)));
}

function highlightMatch(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lowerText = text.toLowerCase();
  const lowerQuery = q.toLowerCase();
  const idx = lowerText.indexOf(lowerQuery);
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-[var(--brand-violet-600)]/30 px-0.5 text-[var(--muse-text-primary)]">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
}

export function GlobalSearchView({
  onOpenChat,
  onOpenCompanion,
  onOpenLibrary,
}: GlobalSearchViewProps) {
  const activeServer = useStore($activeServer);
  const companions = useStore($companions);
  const conversations = useStore($conversations);
  const recentFeed = useStore($recentFeed);

  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const [includeRoutines, setIncludeRoutines] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [messageHits, setMessageHits] = useState<SessionSearchHitDto[]>([]);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [searching, setSearching] = useState(false);

  // Load per-server recent searches
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        setRecentSearches(loadRecentSearches(activeServer?.id));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeServer?.id]);

  // Debounce 280ms
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 280);
    return () => clearTimeout(timer);
  }, [query]);

  // Index library items for local search
  useEffect(() => {
    let cancelled = false;
    const ctx = tenantGuard.getCurrentContext();
    void Promise.resolve()
      .then(() => {
        if (cancelled) return null;
        if (!activeServer || !ctx) {
          setLibraryItems([]);
          return null;
        }
        return tenantGuard.listRows<'messages', MessageRow>(ctx, 'messages');
      })
      .then((allMessages) => {
        if (cancelled || !allMessages) return;
        const convMap = new Map(conversations.map((c) => [`${c.profileName}::${c.sessionKey}`, c]));
        const bySession = new Map<string, MessageRow[]>();
        for (const m of allMessages) {
          const key = `${m.profileName}::${m.conversationKey}`;
          const list = bySession.get(key);
          if (list) list.push(m);
          else bySession.set(key, [m]);
        }
        const extracted: LibraryItem[] = [];
        for (const [key, msgs] of bySession.entries()) {
          const conv = convMap.get(key);
          if (!conv) continue;
          extracted.push(
            ...extractLibraryItemsFromMessages(msgs, {
              profileName: conv.profileName,
              sessionKey: conv.sessionKey,
              sessionTitle: conv.title,
              defaultCreatedAt: conv.updatedAt,
            }),
          );
        }
        setLibraryItems(extracted);
      });
    return () => {
      cancelled = true;
    };
  }, [activeServer, conversations]);

  // Run conversation search on debounced query
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve()
      .then(() => {
        if (cancelled) return null;
        if (!debouncedQuery) {
          setMessageHits([]);
          setSearching(false);
          return null;
        }
        setSearching(true);
        if (activeServer) {
          const next = [
            debouncedQuery,
            ...loadRecentSearches(activeServer.id).filter(
              (item) => item.toLowerCase() !== debouncedQuery.toLowerCase(),
            ),
          ].slice(0, MAX_RECENT_SEARCHES);
          saveRecentSearches(activeServer.id, next);
          setRecentSearches(next);
        }
        return searchConversations(debouncedQuery, includeRoutines);
      })
      .then((hits) => {
        if (!cancelled && hits) setMessageHits(hits);
      })
      .finally(() => {
        if (!cancelled) setSearching(false);
      });

    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, includeRoutines, activeServer]);

  const matchingCompanions = useMemo(() => {
    if (!debouncedQuery || scope === 'library') return [];
    const q = debouncedQuery.toLowerCase();
    return companions.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        c.profileName.toLowerCase().includes(q) ||
        (c.description ?? '').toLowerCase().includes(q),
    );
  }, [companions, debouncedQuery, scope]);

  const matchingLibrary = useMemo(() => {
    if (!debouncedQuery || scope === 'messages') return [];
    const q = debouncedQuery.toLowerCase();
    return libraryItems
      .filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.urlOrPath.toLowerCase().includes(q) ||
          item.sessionTitle.toLowerCase().includes(q),
      )
      .slice(0, 12);
  }, [libraryItems, debouncedQuery, scope]);

  const primaryCompanion = companions.find((c) => c.active) ?? companions[0];

  const handleClearRecent = () => {
    if (!activeServer) return;
    localStorage.removeItem(recentSearchKey(activeServer.id));
    setRecentSearches([]);
  };

  const handleAskCompanion = async () => {
    if (!debouncedQuery) return;
    const profile = primaryCompanion?.profileName ?? 'default';
    const sessionKey = await createSideChat(profile, `Ask: ${debouncedQuery.slice(0, 36)}`);
    void sendMessage(profile, sessionKey, debouncedQuery);
    onOpenChat?.(profile, sessionKey);
  };

  const handleOpenHit = (hit: SessionSearchHitDto) => {
    const profile = hit.profile ?? 'default';
    const sessionKey = hit.session_id ?? hit.id;
    if (!sessionKey) return;
    void openConversation(profile, sessionKey);
    onOpenChat?.(profile, sessionKey);
  };

  return (
    <div className="flex h-full flex-col bg-[var(--muse-bg)] text-[var(--muse-text-primary)]">
      <div className="mx-auto w-full max-w-4xl space-y-5 px-4 py-5 sm:px-6">
        <h1 className="text-xl font-bold tracking-tight">Search</h1>

        {/* Search Input */}
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--muse-text-muted)]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search companions, conversations, files, and links…"
            aria-label="Global search"
            className="min-h-12 w-full rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] pl-12 pr-12 text-base text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)] [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 inline-flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-full text-[var(--muse-text-muted)] hover:text-[var(--muse-text-primary)] cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {/* Scope Chips + Routines Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {(['all', 'messages', 'library'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScope(s)}
                className={cn(
                  'min-h-11 rounded-full border px-4 text-sm font-medium capitalize transition-colors cursor-pointer',
                  scope === s
                    ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)] text-[var(--glassreef-accent-fg,#ffffff)]'
                    : 'border-[var(--muse-border)] bg-[var(--muse-card)] text-[var(--muse-text-secondary)]',
                )}
              >
                {s}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setIncludeRoutines((prev) => !prev)}
            className={cn(
              'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-xs font-medium transition-colors cursor-pointer',
              includeRoutines
                ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)]/15 text-[var(--brand-violet-500)]'
                : 'border-[var(--muse-border)] bg-[var(--muse-card)] text-[var(--muse-text-secondary)]',
            )}
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Routines</span>
          </button>
        </div>

        {/* Empty State: Recent Searches + Recent Chats */}
        {!debouncedQuery ? (
          <div className="space-y-6">
            {recentSearches.length > 0 ? (
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                    <History className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Recent Searches</span>
                  </h2>
                  <Button variant="ghost" size="sm" onClick={handleClearRecent}>
                    Clear
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {recentSearches.map((term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => setQuery(term)}
                      className="min-h-11 rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] px-4 text-sm text-[var(--muse-text-primary)] hover:bg-[var(--muse-pill-solid)] cursor-pointer"
                    >
                      {term}
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            <section className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                Recent Chats
              </h2>
              <div className="divide-y divide-[var(--muse-border)] overflow-hidden rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-card)]">
                {recentFeed.slice(0, 6).map((conv) => {
                  const comp = companions.find((c) => c.profileName === conv.profileName);
                  return (
                    <button
                      key={`${conv.profileName}:${conv.sessionKey}`}
                      type="button"
                      onClick={() => {
                        void openConversation(conv.profileName, conv.sessionKey);
                        onOpenChat?.(conv.profileName, conv.sessionKey);
                      }}
                      className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--muse-pill-solid)] cursor-pointer"
                    >
                      <CompanionArtwork
                        name={comp?.displayName ?? conv.profileName}
                        seed={conv.profileName}
                        src={comp?.avatarDataUrl}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{conv.title}</div>
                        {conv.preview ? (
                          <div className="truncate text-xs text-[var(--muse-text-secondary)]">
                            {conv.preview}
                          </div>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
                {recentFeed.length === 0 ? (
                  <p className="p-6 text-center text-sm text-[var(--muse-text-muted)]">
                    No recent conversations yet.
                  </p>
                ) : null}
              </div>
            </section>
          </div>
        ) : (
          /* Active Search Results */
          <div className="space-y-6">
            {searching ? (
              <div className="flex items-center gap-2 text-xs text-[var(--muse-text-secondary)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Searching conversations…</span>
              </div>
            ) : null}

            {/* Matching Companions */}
            {matchingCompanions.length > 0 ? (
              <section className="space-y-2.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  Companions ({matchingCompanions.length})
                </h2>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {matchingCompanions.map((comp) => (
                    <button
                      key={comp.profileName}
                      type="button"
                      onClick={() => {
                        if (onOpenCompanion) {
                          onOpenCompanion(comp.profileName);
                        } else {
                          void openCompanionMainChat(comp.profileName);
                        }
                      }}
                      className="flex min-h-14 items-center gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3 text-left transition-colors hover:bg-[var(--muse-pill-solid)] cursor-pointer"
                    >
                      <CompanionArtwork
                        name={comp.displayName}
                        seed={comp.profileName}
                        src={comp.avatarDataUrl}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold">
                          {highlightMatch(comp.displayName, debouncedQuery)}
                        </div>
                        <div className="truncate text-xs text-[var(--muse-text-secondary)]">
                          @{comp.profileName}
                          {comp.description ? ` · ${comp.description}` : ''}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Matching Conversations */}
            {scope !== 'library' ? (
              <section className="space-y-2.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  Conversations ({messageHits.length})
                </h2>
                {messageHits.length > 0 ? (
                  <div className="space-y-2">
                    {messageHits.map((hit, idx) => (
                      <button
                        key={`${hit.session_id ?? hit.id ?? idx}-${idx}`}
                        type="button"
                        onClick={() => handleOpenHit(hit)}
                        className="flex min-h-14 w-full flex-col gap-1 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3.5 text-left transition-colors hover:bg-[var(--muse-pill-solid)] cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 text-sm font-semibold">
                            <MessageCircle
                              className="h-4 w-4 text-[var(--brand-violet-500)]"
                              aria-hidden="true"
                            />
                            <span className="truncate">
                              {highlightMatch(hit.title ?? 'Conversation', debouncedQuery)}
                            </span>
                          </span>
                          <div className="flex items-center gap-1.5">
                            {hit.archived ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--muse-pill-solid)] px-2 py-0.5 text-[10px] font-medium text-[var(--muse-text-secondary)]">
                                <Archive className="h-3 w-3" aria-hidden="true" />
                                Archived
                              </span>
                            ) : null}
                            {hit.profile ? (
                              <span className="text-xs text-[var(--muse-text-muted)]">
                                @{hit.profile}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        {hit.snippet ? (
                          <p className="line-clamp-2 text-xs text-[var(--muse-text-secondary)]">
                            {highlightMatch(hit.snippet, debouncedQuery)}
                          </p>
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : !searching ? (
                  <p className="text-xs text-[var(--muse-text-muted)]">
                    No matching conversation messages.
                  </p>
                ) : null}
              </section>
            ) : null}

            {/* Matching Library Items */}
            {scope !== 'messages' && matchingLibrary.length > 0 ? (
              <section className="space-y-2.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-muted)]">
                  Library ({matchingLibrary.length})
                </h2>
                <div className="space-y-2">
                  {matchingLibrary.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (onOpenLibrary) {
                          onOpenLibrary();
                        } else {
                          void openConversation(item.profileName, item.sessionKey);
                          onOpenChat?.(item.profileName, item.sessionKey);
                        }
                      }}
                      className="flex min-h-12 w-full items-center gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3 text-left transition-colors hover:bg-[var(--muse-pill-solid)] cursor-pointer"
                    >
                      {item.kind === 'image' ? (
                        <ImageIcon className="h-4 w-4 text-[var(--brand-violet-500)]" />
                      ) : item.kind === 'file' ? (
                        <FileText className="h-4 w-4 text-[var(--accent-amber-500)]" />
                      ) : (
                        <Link2 className="h-4 w-4 text-[var(--muse-text-secondary)]" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">
                          {highlightMatch(item.title, debouncedQuery)}
                        </div>
                        <div className="truncate text-xs text-[var(--muse-text-muted)]">
                          {item.sessionTitle}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Semantic Fallback CTA */}
            <div className="rounded-[var(--muse-radius-card)] border border-[var(--brand-violet-500)]/40 bg-[var(--brand-violet-600)]/10 p-4">
              <Button
                variant="primary"
                onClick={() => void handleAskCompanion()}
                className="w-full justify-start"
              >
                <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  Ask {primaryCompanion?.displayName ?? 'Hermes'} about “{debouncedQuery}”
                </span>
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
