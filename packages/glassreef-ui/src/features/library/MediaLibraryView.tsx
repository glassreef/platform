import { useStore } from '@nanostores/react';
import {
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  FolderLock,
  Image as ImageIcon,
  Link2,
  Loader2,
  MessageCircle,
  Search,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { Button, showToast } from '@glassreef/ui/components/ui';
import type { MessageRow } from '@glassreef/core/lib/db/schema';
import { tenantGuard } from '@glassreef/core/lib/db/tenant-guard';
import { getDemoPreset } from '@glassreef/core/lib/demo/demo-catalog';
import {
  extractLibraryItemsFromMessages,
  type LibraryItem,
  type LibraryItemKind,
} from '@glassreef/core/lib/library/library-extractor';
import {
  extractGatewayMediaPath,
  getCachedGatewayMedia,
  loadOrFetchGatewayFileText,
  loadOrFetchGatewayMediaDataUrl,
} from '@glassreef/core/lib/security/media-cache';
import { RemoteContentPolicy } from '@glassreef/core/lib/security/remote-content-policy';
import { cn } from '@glassreef/core/lib/utils/cn';
import { $activeServer, $companions, $conversations, openConversation } from '@glassreef/core/store';
import { DocumentViewerModal } from './DocumentViewerModal';
import { ImageLightboxModal } from './ImageLightboxModal';

export interface MediaLibraryViewProps {
  onGoToChat?: (profileName: string, sessionKey: string) => void;
}

type CategoryFilter = 'all' | LibraryItemKind;

interface LoadedExternalImage {
  readonly objectUrl: string;
  readonly bytes: number;
}

export function MediaLibraryView({ onGoToChat }: MediaLibraryViewProps) {
  const activeServer = useStore($activeServer);
  const companions = useStore($companions);
  const conversations = useStore($conversations);

  const [query, setQuery] = useState('');
  const [companionFilter, setCompanionFilter] = useState<string>('all');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [loading, setLoading] = useState(false);

  // Explicit tap-to-load map for off-origin external images
  const [loadedExternalImages, setLoadedExternalImages] = useState<
    Record<string, LoadedExternalImage>
  >({});
  // Cached/fetched data URLs for live-server gateway images
  const [loadedGatewayImages, setLoadedGatewayImages] = useState<Record<string, string>>({});
  const [loadingImageId, setLoadingImageId] = useState<string | null>(null);

  // Viewers
  const [lightbox, setLightbox] = useState<{
    src: string;
    title: string;
    sizeBytes?: number;
    filePath?: string;
    profileName?: string;
  } | null>(null);
  const [docViewer, setDocViewer] = useState<{
    title: string;
    pathOrUrl: string;
    content: string;
    profileName?: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const ctx = tenantGuard.getCurrentContext();
    void Promise.resolve()
      .then(() => {
        if (cancelled) return null;
        if (!activeServer || !ctx) {
          setItems([]);
          setLoading(false);
          return null;
        }
        setLoading(true);
        return tenantGuard.listRows<'messages', MessageRow>(ctx, 'messages');
      })
      .then((allMessages) => {
        if (cancelled || !allMessages) return;
        const recentSessions = conversations
          .filter((c) => !c.archived)
          .toSorted((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 50);

        const sessionMeta = new Map(
          recentSessions.map((c) => [`${c.profileName}::${c.sessionKey}`, c]),
        );

        const messagesBySession = new Map<string, MessageRow[]>();
        for (const msg of allMessages) {
          const key = `${msg.profileName}::${msg.conversationKey}`;
          if (!sessionMeta.has(key)) continue;
          const list = messagesBySession.get(key);
          if (list) {
            list.push(msg);
          } else {
            messagesBySession.set(key, [msg]);
          }
        }

        const extracted: LibraryItem[] = [];
        for (const [key, msgs] of messagesBySession.entries()) {
          const conv = sessionMeta.get(key);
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
        extracted.sort((a, b) => b.createdAt - a.createdAt);
        setItems(extracted);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeServer, conversations]);

  useEffect(() => {
    if (!activeServer || activeServer.isDemo) return;
    const ctx = tenantGuard.getCurrentContext();
    if (!ctx || ctx.serverId !== activeServer.id) return;

    const gatewayImages = items.filter(
      (item) =>
        item.kind === 'image' &&
        extractGatewayMediaPath(item.urlOrPath, activeServer.baseUrl) !== null,
    );
    if (gatewayImages.length === 0) return;

    let cancelled = false;
    void Promise.allSettled(
      gatewayImages.map(async (item) => {
        const target = extractGatewayMediaPath(item.urlOrPath, activeServer.baseUrl);
        if (!target) return null;
        const cached = await getCachedGatewayMedia(
          ctx,
          target.profile ?? item.profileName,
          target.path,
        );
        return cached ? { id: item.id, dataUrl: cached.dataUrlOrText } : null;
      }),
    ).then((results) => {
      if (cancelled || tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
      const updates: Record<string, string> = {};
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) {
          updates[r.value.id] = r.value.dataUrl;
        }
      }
      if (Object.keys(updates).length > 0) {
        setLoadedGatewayImages((prev) => ({ ...prev, ...updates }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [activeServer, items]);

  useEffect(() => {
    return () => {
      for (const entry of Object.values(loadedExternalImages)) {
        URL.revokeObjectURL(entry.objectUrl);
      }
    };
  }, [loadedExternalImages]);

  const baseFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (companionFilter !== 'all' && item.profileName !== companionFilter) {
        return false;
      }
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.urlOrPath.toLowerCase().includes(q) &&
        !item.sessionTitle.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, companionFilter, query]);

  const images = useMemo(() => baseFiltered.filter((i) => i.kind === 'image'), [baseFiltered]);
  const files = useMemo(() => baseFiltered.filter((i) => i.kind === 'file'), [baseFiltered]);
  const links = useMemo(() => baseFiltered.filter((i) => i.kind === 'link'), [baseFiltered]);

  const canAutoLoadImage = (item: LibraryItem): boolean => {
    if (item.urlOrPath.startsWith('/demo/')) return true;
    if (!item.isExternal) return !item.isSandboxPath;
    return RemoteContentPolicy.shouldAutoLoadImage(item.urlOrPath, activeServer?.baseUrl);
  };

  const handleTapToLoadExternal = async (item: LibraryItem) => {
    setLoadingImageId(item.id);
    try {
      const result = await RemoteContentPolicy.fetchOffOriginImage(item.urlOrPath);
      const objectUrl = URL.createObjectURL(result.blob);
      if (activeServer) {
        tenantGuard.registerObjectUrl(activeServer.id, objectUrl);
      }
      setLoadedExternalImages((prev) => ({
        ...prev,
        [item.id]: { objectUrl, bytes: result.bytes },
      }));
    } catch (err: unknown) {
      showToast({
        title: 'Could not load external image',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setLoadingImageId(null);
    }
  };

  const handleLoadGatewayImage = async (item: LibraryItem) => {
    if (!activeServer || activeServer.isDemo) return;
    const ctx = tenantGuard.getCurrentContext();
    if (!ctx || ctx.serverId !== activeServer.id) return;
    const target = extractGatewayMediaPath(item.urlOrPath, activeServer.baseUrl);
    if (!target) return;

    setLoadingImageId(item.id);
    try {
      const cached = await loadOrFetchGatewayMediaDataUrl(
        activeServer,
        ctx,
        target.profile ?? item.profileName,
        target.path,
      );
      if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
      setLoadedGatewayImages((prev) => ({
        ...prev,
        [item.id]: cached.dataUrlOrText,
      }));
    } catch (err: unknown) {
      showToast({
        title: 'Could not load server image',
        description: err instanceof Error ? err.message : undefined,
        variant: 'danger',
      });
    } finally {
      setLoadingImageId(null);
    }
  };

  const handleOpenFile = (item: LibraryItem) => {
    if (activeServer?.isDemo) {
      const preset = getDemoPreset(activeServer.id);
      const demoDoc = preset.documents[item.urlOrPath];
      if (demoDoc) {
        setDocViewer({
          title: item.title,
          pathOrUrl: item.urlOrPath,
          content: demoDoc,
          profileName: item.profileName,
        });
        return;
      }
    }
    if (activeServer && !activeServer.isDemo && item.isSandboxPath) {
      const ctx = tenantGuard.getCurrentContext();
      if (ctx && ctx.serverId === activeServer.id) {
        setDocViewer({
          title: item.title,
          pathOrUrl: item.urlOrPath,
          content: '',
          profileName: item.profileName,
        });
        void loadOrFetchGatewayFileText(
          activeServer,
          ctx,
          item.profileName,
          item.urlOrPath,
          item.mimeType ?? 'text/plain',
        )
          .then((loaded) => {
            if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
            setDocViewer((prev) =>
              prev && prev.pathOrUrl === item.urlOrPath
                ? { ...prev, content: loaded.dataUrlOrText }
                : prev,
            );
          })
          .catch(() => {
            if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
            setDocViewer((prev) =>
              prev && prev.pathOrUrl === item.urlOrPath && !prev.content
                ? {
                    ...prev,
                    content: `# ${item.title}\n\nSaved in sandbox at \`${item.urlOrPath}\`.\n\nOpen the source chat to inspect or download this file directly from your Hermes server.`,
                  }
                : prev,
            );
          });
        return;
      }
    }
    if (item.isSandboxPath) {
      setDocViewer({
        title: item.title,
        pathOrUrl: item.urlOrPath,
        content: `# ${item.title}\n\nSaved in sandbox at \`${item.urlOrPath}\`.\n\nOpen the source chat to inspect or download this file directly from your Hermes server.`,
        profileName: item.profileName,
      });
      return;
    }
    setDocViewer({
      title: item.title,
      pathOrUrl: item.urlOrPath,
      content: `Resource: ${item.urlOrPath}`,
      profileName: item.profileName,
    });
  };

  const handleOpenExternalLink = (item: LibraryItem) => {
    const check = RemoteContentPolicy.inspectUntrustedLink(item.urlOrPath, item.title);
    if (!check.allowed || !check.normalizedUrl) {
      showToast({
        title: 'Blocked unsafe link',
        description: check.reason,
        variant: 'danger',
      });
      return;
    }
    window.open(check.normalizedUrl, '_blank', 'noopener,noreferrer');
  };

  const handleGoToChat = (item: LibraryItem) => {
    void openConversation(item.profileName, item.sessionKey);
    onGoToChat?.(item.profileName, item.sessionKey);
  };

  const renderImageCard = (item: LibraryItem) => {
    const loaded = loadedExternalImages[item.id];
    const gatewayCached = loadedGatewayImages[item.id];
    const gatewayTarget =
      activeServer && !activeServer.isDemo
        ? extractGatewayMediaPath(item.urlOrPath, activeServer.baseUrl)
        : null;
    const autoLoad = !gatewayTarget && canAutoLoadImage(item);
    const resolvedSrc = gatewayCached ?? loaded?.objectUrl ?? (autoLoad ? item.urlOrPath : null);
    const isLoading = loadingImageId === item.id;

    return (
      <div
        key={item.id}
        className="flex flex-col overflow-hidden rounded-[var(--muse-radius-card)] border border-[var(--muse-border)] bg-[var(--muse-card)]"
      >
        <div className="relative aspect-[4/3] w-full bg-[var(--muse-surface)]">
          {resolvedSrc ? (
            <button
              type="button"
              onClick={() =>
                setLightbox({
                  src: resolvedSrc,
                  title: item.title,
                  sizeBytes: loaded?.bytes,
                  filePath: gatewayTarget?.path,
                  profileName: gatewayTarget?.profile ?? item.profileName,
                })
              }
              className="h-full w-full cursor-pointer"
            >
              <img
                src={resolvedSrc}
                alt={item.title}
                loading="lazy"
                className="h-full w-full object-cover"
              />
            </button>
          ) : gatewayTarget ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
              <FolderLock className="h-6 w-6 text-[var(--muse-text-muted)]" aria-hidden="true" />
              <span className="max-w-full truncate font-mono text-[10px] text-[var(--muse-text-muted)]">
                {item.urlOrPath}
              </span>
              <Button
                variant="pill"
                size="sm"
                disabled={isLoading}
                onClick={() => void handleLoadGatewayImage(item)}
              >
                {isLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Load image</span>
              </Button>
            </div>
          ) : item.isExternal ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
              <ImageIcon className="h-6 w-6 text-[var(--muse-text-muted)]" aria-hidden="true" />
              <span className="text-xs text-[var(--muse-text-secondary)]">External image</span>
              <Button
                variant="pill"
                size="sm"
                disabled={isLoading}
                onClick={() => void handleTapToLoadExternal(item)}
              >
                {isLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Tap to load</span>
              </Button>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-1.5 p-4 text-center">
              <FolderLock className="h-6 w-6 text-[var(--muse-text-muted)]" aria-hidden="true" />
              <span className="text-xs font-medium text-[var(--muse-text-secondary)]">
                Saved in sandbox
              </span>
              <span className="max-w-full truncate font-mono text-[10px] text-[var(--muse-text-muted)]">
                {item.urlOrPath}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 p-3">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-[var(--muse-text-primary)]">
              {item.title}
            </div>
            <div className="truncate text-[11px] text-[var(--muse-text-muted)]">
              {item.sessionTitle}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Go to chat ${item.sessionTitle}`}
            onClick={() => handleGoToChat(item)}
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    );
  };

  const renderFileCard = (item: LibraryItem) => (
    <div
      key={item.id}
      className="flex items-center justify-between gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3.5"
    >
      <button
        type="button"
        onClick={() => handleOpenFile(item)}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
      >
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-violet-600)]/15 text-[var(--brand-violet-500)]">
          <FileText className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-[var(--muse-text-primary)]">
            {item.title}
          </div>
          <div className="truncate text-xs text-[var(--muse-text-secondary)]">
            {item.isSandboxPath && !item.urlOrPath.startsWith('/demo/')
              ? 'Saved in sandbox · '
              : ''}
            {item.sessionTitle}
          </div>
        </div>
      </button>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => handleGoToChat(item)}
      >
        <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">Go to Chat</span>
      </Button>
    </div>
  );

  const renderLinkCard = (item: LibraryItem) => (
    <div
      key={item.id}
      className="flex items-center justify-between gap-3 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3.5"
    >
      <button
        type="button"
        onClick={() => handleOpenExternalLink(item)}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
      >
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--muse-pill-solid)] text-[var(--muse-text-secondary)]">
          <Link2 className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--muse-text-primary)]">
            <span className="truncate">{item.title}</span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--muse-text-muted)]" />
          </div>
          <div className="truncate text-xs text-[var(--muse-text-muted)]">
            {RemoteContentPolicy.getLinkDestinationLabel(item.urlOrPath)} · {item.sessionTitle}
          </div>
        </div>
      </button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Go to chat ${item.sessionTitle}`}
        onClick={() => handleGoToChat(item)}
      >
        <MessageCircle className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );

  const categoryPills: readonly { id: CategoryFilter; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: baseFiltered.length },
    { id: 'image', label: 'Images', count: images.length },
    { id: 'file', label: 'Files', count: files.length },
    { id: 'link', label: 'Links', count: links.length },
  ];

  return (
    <div className="flex h-full flex-col bg-[var(--muse-bg)] text-[var(--muse-text-primary)]">
      <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-bold tracking-tight">Library</h1>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muse-text-muted)]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search media, files, links…"
                aria-label="Search library"
                className="min-h-11 w-56 rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] pl-10 pr-4 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] sm:w-64"
              />
            </div>

            <select
              aria-label="Filter library by companion"
              value={companionFilter}
              onChange={(e) => setCompanionFilter(e.target.value)}
              className="min-h-11 rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] px-4 text-sm text-[var(--muse-text-primary)]"
            >
              <option value="all">All Companions</option>
              {companions.map((c) => (
                <option key={c.profileName} value={c.profileName}>
                  {c.displayName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Category Pills with Live Counts */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {categoryPills.map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setCategory(pill.id)}
              className={cn(
                'min-h-11 shrink-0 rounded-full border px-4 text-sm font-medium tabular-nums transition-colors cursor-pointer',
                category === pill.id
                  ? 'border-[var(--brand-violet-500)] bg-[var(--brand-violet-600)] text-white'
                  : 'border-[var(--muse-border)] bg-[var(--muse-card)] text-[var(--muse-text-secondary)]',
              )}
            >
              {pill.label} ({pill.count})
            </button>
          ))}
        </div>

        {loading ? (
          <div className="flex min-h-[240px] items-center justify-center gap-2 text-sm text-[var(--muse-text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Indexing recent media & files…</span>
          </div>
        ) : baseFiltered.length === 0 ? (
          <div className="rounded-[var(--muse-radius-xl)] border border-dashed border-[var(--muse-border)] p-12 text-center text-sm text-[var(--muse-text-secondary)]">
            No media, files, or links found in recent conversations.
          </div>
        ) : category === 'all' ? (
          <div className="space-y-7">
            {/* Images Overview (up to 4) */}
            {images.length > 0 ? (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-[var(--muse-text-primary)]">
                    Images ({images.length})
                  </h2>
                  {images.length > 4 ? (
                    <Button variant="ghost" size="sm" onClick={() => setCategory('image')}>
                      <span>View all</span>
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {images.slice(0, 4).map(renderImageCard)}
                </div>
              </section>
            ) : null}

            {/* Files Overview (up to 6) */}
            {files.length > 0 ? (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-[var(--muse-text-primary)]">
                    Files ({files.length})
                  </h2>
                  {files.length > 6 ? (
                    <Button variant="ghost" size="sm" onClick={() => setCategory('file')}>
                      <span>View all</span>
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
                <div className="grid gap-2.5 md:grid-cols-2">
                  {files.slice(0, 6).map(renderFileCard)}
                </div>
              </section>
            ) : null}

            {/* Links Overview (up to 6) */}
            {links.length > 0 ? (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-[var(--muse-text-primary)]">
                    Links ({links.length})
                  </h2>
                  {links.length > 6 ? (
                    <Button variant="ghost" size="sm" onClick={() => setCategory('link')}>
                      <span>View all</span>
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
                <div className="grid gap-2.5 md:grid-cols-2">
                  {links.slice(0, 6).map(renderLinkCard)}
                </div>
              </section>
            ) : null}
          </div>
        ) : category === 'image' ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {images.map(renderImageCard)}
          </div>
        ) : category === 'file' ? (
          <div className="grid gap-2.5 md:grid-cols-2">{files.map(renderFileCard)}</div>
        ) : (
          <div className="grid gap-2.5 md:grid-cols-2">{links.map(renderLinkCard)}</div>
        )}
      </div>

      <ImageLightboxModal
        open={Boolean(lightbox)}
        onOpenChange={(open) => !open && setLightbox(null)}
        src={lightbox?.src ?? null}
        title={lightbox?.title}
        sizeBytes={lightbox?.sizeBytes}
        filePath={lightbox?.filePath}
        profileName={lightbox?.profileName}
      />

      <DocumentViewerModal
        open={Boolean(docViewer)}
        onOpenChange={(open) => !open && setDocViewer(null)}
        title={docViewer?.title ?? ''}
        pathOrUrl={docViewer?.pathOrUrl ?? ''}
        content={docViewer?.content ?? ''}
        profileName={docViewer?.profileName}
      />
    </div>
  );
}
