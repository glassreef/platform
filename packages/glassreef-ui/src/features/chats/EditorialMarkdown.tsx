import { useStore } from '@nanostores/react';
import DOMPurify from 'dompurify';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  ZoomIn,
} from 'lucide-react';
import {
  type ComponentPropsWithoutRef,
  type ReactNode,
  useEffect,
  useMemo,
  useState,
} from 'react';
import Markdown, { type Components } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@glassreef/ui/components/ui';
import { tenantGuard } from '@glassreef/core/lib/db/tenant-guard';
import {
  extractGatewayMediaPath,
  loadOrFetchGatewayMediaDataUrl,
} from '@glassreef/core/lib/security/media-cache';
import {
  fetchOffOriginImage,
  inspectUntrustedLink,
  shouldAutoLoadImage,
  type LinkSafetyCheck,
} from '@glassreef/core/lib/security/remote-content-policy';
import { cn } from '@glassreef/core/lib/utils/cn';
import { $activeServer } from '@glassreef/core/store';

import { DocumentViewerModal } from '../library/DocumentViewerModal';
import { ImageLightboxModal } from '../library/ImageLightboxModal';

const AUDIO_EXT_RE = /\.(?:mp3|wav|ogg|m4a|aac|flac)(?:[?#].*)?$/i;
const VIDEO_EXT_RE = /\.(?:mp4|mov|webm|m4v)(?:[?#].*)?$/i;
const DOC_EXT_RE = /\.(?:md|markdown|txt|json|yaml|yml|csv|log)(?:[?#].*)?$/i;

export interface EditorialMarkdownProps {
  content: string;
  serverBaseUrl?: string | null;
  profileName?: string;
  className?: string;
}

function extractFencedCodeBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  const regex = /```[^\n]*\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null = regex.exec(markdown);
  while (match !== null) {
    const body = match[1];
    if (body !== undefined) {
      blocks.push(body.replace(/\n$/, ''));
    }
    match = regex.exec(markdown);
  }
  return blocks;
}

function extractTextFromChildren(children: ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') {
    return String(children);
  }
  if (Array.isArray(children)) {
    return children.map(extractTextFromChildren).join('');
  }
  if (
    children &&
    typeof children === 'object' &&
    'props' in children &&
    children.props &&
    typeof children.props === 'object' &&
    'children' in children.props
  ) {
    return extractTextFromChildren((children.props as { children?: ReactNode }).children);
  }
  return '';
}

interface TapToLoadImageProps {
  src: string;
  alt: string;
  serverBaseUrl?: string | null;
  profileName?: string;
  onZoom?: (resolvedSrc: string, title?: string) => void;
}

function SafeMarkdownImage({ src, alt, serverBaseUrl, profileName, onZoom }: TapToLoadImageProps) {
  const activeServer = useStore($activeServer);
  const isLocalDemoAsset = src.startsWith('/demo/') || src.startsWith('/icons/');
  const gatewayTarget = useMemo(
    () =>
      activeServer && !activeServer.isDemo
        ? extractGatewayMediaPath(src, serverBaseUrl ?? activeServer.baseUrl)
        : null,
    [activeServer, serverBaseUrl, src],
  );
  const autoLoad =
    isLocalDemoAsset || (!gatewayTarget && shouldAutoLoadImage(src, serverBaseUrl));

  const [gatewayState, setGatewayState] = useState<{
    readonly key: string;
    readonly url?: string;
    readonly error?: string;
  } | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const gatewayRequestKey =
    gatewayTarget && activeServer && !activeServer.isDemo
      ? `${activeServer.id}:${gatewayTarget.profile ?? profileName ?? 'default'}:${gatewayTarget.path}`
      : null;

  useEffect(() => {
    if (!gatewayTarget || !activeServer || activeServer.isDemo || !gatewayRequestKey) {
      return;
    }
    const ctx = tenantGuard.getCurrentContext();
    if (!ctx || ctx.serverId !== activeServer.id) return;

    let cancelled = false;
    const targetProfile = gatewayTarget.profile ?? profileName ?? 'default';

    void loadOrFetchGatewayMediaDataUrl(activeServer, ctx, targetProfile, gatewayTarget.path)
      .then((cached) => {
        if (cancelled) return;
        if (tenantGuard.getCurrentContext()?.generation !== ctx.generation) return;
        setGatewayState({ key: gatewayRequestKey, url: cached.dataUrlOrText });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setGatewayState({
          key: gatewayRequestKey,
          error: err instanceof Error ? err.message : 'Unable to load server image.',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [activeServer, gatewayRequestKey, gatewayTarget, profileName]);

  useEffect(() => {
    return () => {
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
      }
    };
  }, [blobUrl]);

  if (gatewayTarget && gatewayRequestKey) {
    const matched = gatewayState?.key === gatewayRequestKey ? gatewayState : null;
    if (matched?.url) {
      return (
        <button
          type="button"
          onClick={() => onZoom?.(matched.url!, alt || gatewayTarget.path)}
          aria-label={`Zoom image: ${alt || gatewayTarget.path}`}
          className="group relative my-2 block max-w-full cursor-zoom-in rounded-[var(--muse-radius-md)] text-left focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)]"
        >
          <img
            src={matched.url}
            alt={alt}
            loading="lazy"
            className="max-h-96 max-w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] object-contain transition-opacity group-hover:opacity-95"
          />
          <span className="pointer-events-none absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100">
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </button>
      );
    }
    const gatewayLoading = matched === null;
    return (
      <span className="my-2 inline-flex items-center gap-2 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 py-2 text-xs text-[var(--muse-text-secondary)]">
        {gatewayLoading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin text-[var(--brand-violet-500)]" aria-hidden="true" />
            <span>Loading server image…</span>
          </>
        ) : (
          <>
            <ImageIcon className="h-4 w-4 text-[var(--muse-text-muted)]" aria-hidden="true" />
            <span>{matched.error ?? (alt || gatewayTarget.path)}</span>
          </>
        )}
      </span>
    );
  }

  if (autoLoad) {
    return (
      <button
        type="button"
        onClick={() => onZoom?.(src, alt || 'Image')}
        aria-label={`Zoom image: ${alt || 'Image'}`}
        className="group relative my-2 block max-w-full cursor-zoom-in rounded-[var(--muse-radius-md)] text-left focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)]"
      >
        <img
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="max-h-96 max-w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] object-contain transition-opacity group-hover:opacity-95"
        />
        <span className="pointer-events-none absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100">
          <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      </button>
    );
  }

  if (blobUrl) {
    return (
      <button
        type="button"
        onClick={() => onZoom?.(blobUrl, alt || 'Image')}
        aria-label={`Zoom image: ${alt || 'Image'}`}
        className="group relative my-2 block max-w-full cursor-zoom-in rounded-[var(--muse-radius-md)] text-left focus-visible:outline-2 focus-visible:outline-[var(--brand-violet-500)]"
      >
        <img
          src={blobUrl}
          alt={alt}
          className="max-h-96 max-w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] object-contain transition-opacity group-hover:opacity-95"
        />
        <span className="pointer-events-none absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100">
          <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      </button>
    );
  }

  const handleLoad = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchOffOriginImage(src);
      const nextUrl = URL.createObjectURL(result.blob);
      if (activeServer) {
        tenantGuard.registerObjectUrl(activeServer.id, nextUrl);
      }
      setBlobUrl(nextUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load external image.');
    } finally {
      setLoading(false);
    }
  };

  let hostLabel = src;
  try {
    hostLabel = new URL(src).hostname;
  } catch {
    // Keep raw label
  }

  return (
    <span className="my-2 inline-flex flex-col gap-1.5 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3">
      <button
        type="button"
        onClick={() => void handleLoad()}
        disabled={loading}
        className="inline-flex min-h-11 items-center gap-2 rounded-[var(--muse-radius-sm)] px-3 text-xs font-medium text-[var(--muse-text-primary)] hover:bg-[var(--muse-pill-solid)] cursor-pointer"
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin text-[var(--brand-violet-500)]" aria-hidden="true" />
        ) : (
          <ImageIcon className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
        )}
        <span>
          Tap to load external image from <strong className="font-mono">{hostLabel}</strong>
        </span>
      </button>
      {alt ? <span className="px-3 text-[11px] text-[var(--muse-text-muted)]">{alt}</span> : null}
      {error ? (
        <span className="px-3 text-[11px] text-[var(--status-red-500)]">{error}</span>
      ) : null}
    </span>
  );
}

interface CodeBlockProps {
  children: ReactNode;
}

function CopyableCodeBlock({ children }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const rawCode = extractTextFromChildren(children).replace(/\n$/, '');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  return (
    <div className="group relative my-3 overflow-hidden rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)]">
      <div className="flex items-center justify-end border-b border-[var(--muse-border)] bg-[var(--muse-surface)] px-2 py-1">
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-[var(--muse-radius-sm)] px-2.5 text-xs font-medium text-[var(--muse-text-secondary)] hover:bg-[var(--muse-card)] hover:text-[var(--muse-text-primary)] cursor-pointer"
        >
          {copied ? (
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
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-[var(--muse-text-primary)]">
        {children}
      </pre>
    </div>
  );
}

export function EditorialMarkdown({
  content,
  serverBaseUrl,
  profileName,
  className,
}: EditorialMarkdownProps) {
  const [pendingLink, setPendingLink] = useState<LinkSafetyCheck | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; title?: string } | null>(null);
  const [docPreview, setDocPreview] = useState<{ title: string; pathOrUrl: string } | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);

  // Strip any dangerous inline HTML fragments before markdown parsing
  const sanitizedMarkdown = useMemo(() => {
    const cleaned = DOMPurify.sanitize(content, {
      ALLOWED_TAGS: [],
      ALLOWED_ATTR: [],
      KEEP_CONTENT: true,
    });
    // Preserve markdown code blocks & syntax cleanly if DOMPurify stripped nothing harmful
    return content.includes('<script') || content.includes('<iframe') || content.includes('onerror=')
      ? cleaned
      : content;
  }, [content]);

  const codeBlocks = useMemo(
    () => extractFencedCodeBlocks(sanitizedMarkdown),
    [sanitizedMarkdown],
  );

  const handleCopyAllCode = async () => {
    try {
      await navigator.clipboard.writeText(codeBlocks.join('\n\n'));
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const components: Components = useMemo(
    () => ({
      a({ href, children }: ComponentPropsWithoutRef<'a'>) {
        const rawHref = href ?? '';
        const visibleLabel = extractTextFromChildren(children);
        const check = inspectUntrustedLink(rawHref, visibleLabel);

        if (!check.allowed) {
          return (
            <span
              title={check.reason ?? 'Blocked unsafe link'}
              className="underline decoration-dotted text-[var(--muse-text-muted)]"
            >
              {children}
            </span>
          );
        }

        const isLocalOrSameOrigin =
          rawHref.startsWith('/demo/') ||
          rawHref.startsWith('/api/') ||
          (rawHref.length > 0 && shouldAutoLoadImage(rawHref, serverBaseUrl));

        if (isLocalOrSameOrigin && AUDIO_EXT_RE.test(rawHref)) {
          return (
            <span className="my-2 block max-w-md rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-2.5">
              <span className="mb-1 block truncate text-xs font-medium text-[var(--muse-text-secondary)]">
                {visibleLabel || rawHref}
              </span>
              <audio controls preload="metadata" src={check.normalizedUrl} className="w-full" />
            </span>
          );
        }

        if (isLocalOrSameOrigin && VIDEO_EXT_RE.test(rawHref)) {
          return (
            <span className="my-2 block max-w-lg overflow-hidden rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)]">
              <video
                controls
                preload="metadata"
                playsInline
                src={check.normalizedUrl}
                className="max-h-80 w-full"
              />
            </span>
          );
        }

        if (isLocalOrSameOrigin && DOC_EXT_RE.test(rawHref)) {
          return (
            <button
              type="button"
              onClick={() =>
                setDocPreview({
                  title: visibleLabel || rawHref.split('/').pop() || 'Document',
                  pathOrUrl: check.normalizedUrl ?? rawHref,
                })
              }
              className="inline-flex items-center gap-1 rounded-md border border-[var(--muse-border)] bg-[var(--muse-card)] px-2 py-0.5 text-xs font-medium text-[var(--muse-text-primary)] hover:border-[var(--brand-violet-500)] cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5 text-[var(--brand-violet-500)]" aria-hidden="true" />
              <span>{children}</span>
            </button>
          );
        }

        return (
          <a
            href={check.normalizedUrl}
            onClick={(e) => {
              e.preventDefault();
              setPendingLink(check);
            }}
            className="font-medium text-[var(--brand-violet-200)] underline decoration-[var(--brand-violet-500)]/60 underline-offset-2 hover:text-[var(--brand-violet-500)]"
          >
            {children}
          </a>
        );
      },
      img({ src, alt }: ComponentPropsWithoutRef<'img'>) {
        if (!src) return null;
        return (
          <SafeMarkdownImage
            src={src}
            alt={alt ?? ''}
            serverBaseUrl={serverBaseUrl}
            profileName={profileName}
            onZoom={(resolvedSrc, title) => setLightboxImage({ src: resolvedSrc, title })}
          />
        );
      },
      pre({ children }: ComponentPropsWithoutRef<'pre'>) {
        return <CopyableCodeBlock>{children}</CopyableCodeBlock>;
      },
      code({ className: codeClass, children, ...props }: ComponentPropsWithoutRef<'code'>) {
        const isBlock = Boolean(codeClass && /language-/.test(codeClass));
        if (isBlock) {
          return (
            <code className={cn('font-mono text-xs', codeClass)} {...props}>
              {children}
            </code>
          );
        }
        return (
          <code
            className="rounded bg-[var(--muse-pill-solid)] px-1.5 py-0.5 font-mono text-[0.85em] text-[var(--muse-text-primary)]"
            {...props}
          >
            {children}
          </code>
        );
      },
      table({ children }: ComponentPropsWithoutRef<'table'>) {
        return (
          <div className="my-3 overflow-x-auto rounded-[var(--muse-radius-md)] border border-[var(--muse-border)]">
            <table className="w-full border-collapse text-left text-xs">{children}</table>
          </div>
        );
      },
      th({ children }: ComponentPropsWithoutRef<'th'>) {
        return (
          <th className="border-b border-[var(--muse-border)] bg-[var(--muse-card)] px-3 py-2 font-semibold text-[var(--muse-text-primary)]">
            {children}
          </th>
        );
      },
      td({ children }: ComponentPropsWithoutRef<'td'>) {
        return (
          <td className="border-b border-[var(--muse-border)]/60 px-3 py-2 text-[var(--muse-text-secondary)]">
            {children}
          </td>
        );
      },
      blockquote({ children }: ComponentPropsWithoutRef<'blockquote'>) {
        return (
          <blockquote className="my-2.5 border-l-2 border-[var(--brand-violet-500)] pl-3.5 text-[var(--muse-text-secondary)] italic">
            {children}
          </blockquote>
        );
      },
      ul({ children }: ComponentPropsWithoutRef<'ul'>) {
        return <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>;
      },
      ol({ children }: ComponentPropsWithoutRef<'ol'>) {
        return <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>;
      },
      h1({ children }: ComponentPropsWithoutRef<'h1'>) {
        return <h1 className="mt-4 mb-2 text-lg font-semibold text-[var(--muse-text-primary)]">{children}</h1>;
      },
      h2({ children }: ComponentPropsWithoutRef<'h2'>) {
        return <h2 className="mt-3.5 mb-1.5 text-base font-semibold text-[var(--muse-text-primary)]">{children}</h2>;
      },
      h3({ children }: ComponentPropsWithoutRef<'h3'>) {
        return <h3 className="mt-3 mb-1 text-sm font-semibold text-[var(--muse-text-primary)]">{children}</h3>;
      },
      p({ children }: ComponentPropsWithoutRef<'p'>) {
        return <p className="my-2 leading-relaxed first:mt-0 last:mb-0">{children}</p>;
      },
    }),
    [profileName, serverBaseUrl],
  );

  return (
    <div className={cn('text-sm text-[var(--muse-text-primary)] break-words', className)}>
      <Markdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]}
        rehypePlugins={[rehypeKatex]}
        components={components}
      >
        {sanitizedMarkdown}
      </Markdown>

      {codeBlocks.length >= 2 && (
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            onClick={() => void handleCopyAllCode()}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-xs font-medium text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)] cursor-pointer"
          >
            {copiedAll ? (
              <>
                <Check className="h-3.5 w-3.5 text-[var(--status-green-500)]" aria-hidden="true" />
                Copied all {codeBlocks.length} code blocks
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy all code blocks ({codeBlocks.length})
              </>
            )}
          </button>
        </div>
      )}

      {/* Anti-spoofing Link Confirmation Dialog */}
      <Dialog open={pendingLink !== null} onOpenChange={(open) => !open && setPendingLink(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {pendingLink?.isSpoofedLabel ? (
                <AlertTriangle className="h-5 w-5 text-[var(--status-amber-500)]" aria-hidden="true" />
              ) : (
                <ExternalLink className="h-5 w-5 text-[var(--brand-violet-500)]" aria-hidden="true" />
              )}
              {pendingLink?.isSpoofedLabel ? 'Link Destination Mismatch' : 'Open External Link?'}
            </DialogTitle>
            <DialogDescription>
              {pendingLink?.isSpoofedLabel
                ? 'The visible link text points to a different domain than the actual destination. Verify carefully before opening.'
                : 'Message links are untrusted. Confirm the destination before opening in a new tab.'}
            </DialogDescription>
          </DialogHeader>

          {pendingLink && (
            <div className="space-y-2 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-3">
              <div className="text-xs font-semibold text-[var(--muse-text-secondary)]">
                Destination Host
              </div>
              <div className="font-mono text-sm font-semibold text-[var(--muse-text-primary)]">
                {pendingLink.destinationLabel}
              </div>
              <div className="break-all font-mono text-[11px] text-[var(--muse-text-muted)]">
                {pendingLink.normalizedUrl}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="secondary" onClick={() => setPendingLink(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (pendingLink?.normalizedUrl) {
                  window.open(pendingLink.normalizedUrl, '_blank', 'noopener,noreferrer');
                }
                setPendingLink(null);
              }}
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Open Link
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ImageLightboxModal
        open={lightboxImage !== null}
        onOpenChange={(open) => {
          if (!open) setLightboxImage(null);
        }}
        src={lightboxImage?.src ?? null}
        title={lightboxImage?.title}
        profileName={profileName}
      />

      {docPreview ? (
        <DocumentViewerModal
          open
          onOpenChange={(open) => {
            if (!open) setDocPreview(null);
          }}
          title={docPreview.title}
          pathOrUrl={docPreview.pathOrUrl}
          content=""
          profileName={profileName}
        />
      ) : null}
    </div>
  );
}
