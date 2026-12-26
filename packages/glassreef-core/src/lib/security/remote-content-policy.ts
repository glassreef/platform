/**
 * Remote content security policy for untrusted model/server message content.
 *
 * Message text is untrusted: rendering it must never automatically fetch
 * external resources or open unsafe URL schemes.
 */

export const MAX_REMOTE_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MiB

const OPENABLE_LINK_SCHEMES = new Set<string>(['http:', 'https:', 'mailto:']);
const FETCHABLE_IMAGE_SCHEMES = new Set<string>(['http:', 'https:']);

export interface LinkSafetyCheck {
  readonly allowed: boolean;
  readonly normalizedUrl?: string;
  readonly destinationLabel?: string;
  readonly isSpoofedLabel: boolean;
  readonly reason?: string;
}

export interface RemoteImageFetchResult {
  readonly blob: Blob;
  readonly mimeType: string;
  readonly bytes: number;
}

function effectivePort(url: URL): string {
  if (url.port) return url.port;
  return url.protocol === 'https:' ? '443' : '80';
}

/**
 * Checks whether a URL is strictly allowed to open from message content
 * (`http:`, `https:`, `mailto:` only).
 */
export function mayOpenLink(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return OPENABLE_LINK_SCHEMES.has(parsed.protocol.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Returns the real destination label to show in a confirmation dialog before
 * opening a link (e.g. hostname for http/https, full address for mailto).
 */
export function getLinkDestinationLabel(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol.toLowerCase() === 'mailto:') {
      return parsed.href;
    }
    return parsed.hostname || parsed.href;
  } catch {
    return rawUrl;
  }
}

/**
 * Evaluates a markdown link `[visibleLabel](rawUrl)` for scheme safety and
 * hostname spoofing (e.g. `[github.com/login](https://evil.example)`).
 */
export function inspectUntrustedLink(rawUrl: string, visibleLabel?: string): LinkSafetyCheck {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      allowed: false,
      isSpoofedLabel: false,
      reason: 'Invalid URL',
    };
  }

  const protocol = parsed.protocol.toLowerCase();
  if (!OPENABLE_LINK_SCHEMES.has(protocol)) {
    return {
      allowed: false,
      isSpoofedLabel: false,
      reason: `Blocked unsafe scheme: ${protocol}`,
    };
  }

  const destinationLabel = getLinkDestinationLabel(parsed.href);
  let isSpoofedLabel = false;

  if (visibleLabel && (protocol === 'http:' || protocol === 'https:')) {
    const labelTrimmed = visibleLabel.trim();
    // Detect if the visible text looks like a domain/URL pointing to a different host.
    const looksLikeUrl =
      /^https?:\/\//i.test(labelTrimmed) ||
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z]{2,})(?:\/|$)/i.test(labelTrimmed);
    if (looksLikeUrl) {
      try {
        const candidate = /^https?:\/\//i.test(labelTrimmed)
          ? new URL(labelTrimmed)
          : new URL(`https://${labelTrimmed}`);
        if (candidate.hostname.toLowerCase() !== parsed.hostname.toLowerCase()) {
          isSpoofedLabel = true;
        }
      } catch {
        // Ignore unparseable visible label.
      }
    }
  }

  return {
    allowed: true,
    normalizedUrl: parsed.href,
    destinationLabel,
    isSpoofedLabel,
  };
}

/**
 * Checks whether an image URL is on the same origin (scheme, host, effective
 * port) as the active Hermes server. Same-origin images may auto-load;
 * off-origin images MUST wait for an explicit user tap.
 */
export function isSameOriginAsServer(rawUrl: string, serverBaseUrl?: string | null): boolean {
  if (!serverBaseUrl) return false;
  try {
    const target = new URL(rawUrl);
    const server = new URL(serverBaseUrl);
    return (
      target.protocol.toLowerCase() === server.protocol.toLowerCase() &&
      target.hostname.toLowerCase() === server.hostname.toLowerCase() &&
      effectivePort(target) === effectivePort(server)
    );
  } catch {
    return false;
  }
}

export function shouldAutoLoadImage(rawUrl: string, serverBaseUrl?: string | null): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (!FETCHABLE_IMAGE_SCHEMES.has(parsed.protocol.toLowerCase())) {
      return false;
    }
    return isSameOriginAsServer(parsed.href, serverBaseUrl);
  } catch {
    return false;
  }
}

/**
 * Fetches an off-origin remote image only after explicit user tap:
 * - Strict `http:` / `https:` allowlist
 * - `credentials: 'omit'`
 * - `referrerPolicy: 'no-referrer'`
 * - `cache: 'no-store'`
 * - Enforces 25 MiB hard cap (both `Content-Length` header and streamed bytes)
 */
export async function fetchOffOriginImage(
  rawUrl: string,
  options: {
    readonly fetchImpl?: typeof fetch;
    readonly maxBytes?: number;
    readonly signal?: AbortSignal;
  } = {},
): Promise<RemoteImageFetchResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const maxBytes = options.maxBytes ?? MAX_REMOTE_IMAGE_BYTES;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid image URL');
  }

  if (!FETCHABLE_IMAGE_SCHEMES.has(parsed.protocol.toLowerCase())) {
    throw new Error(`Blocked unsafe image scheme: ${parsed.protocol}`);
  }

  const response = await fetchFn(parsed.href, {
    method: 'GET',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    redirect: 'follow',
    signal: options.signal,
  });

  if (!response.ok) {
    throw new Error(`Image request failed with HTTP ${response.status}`);
  }

  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new Error(`Image exceeds maximum allowed size of ${maxBytes} bytes`);
    }
  }

  const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel();
            throw new Error(`Image exceeds maximum allowed size of ${maxBytes} bytes`);
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }

    const blobParts = chunks.map((chunk) => {
      const copy = new Uint8Array(chunk.byteLength);
      copy.set(chunk);
      return copy.buffer;
    });
    const blob = new Blob(blobParts, { type: mimeType });
    return { blob, mimeType, bytes: totalBytes };
  }

  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) {
    throw new Error(`Image exceeds maximum allowed size of ${maxBytes} bytes`);
  }
  return {
    blob: new Blob([buffer], { type: mimeType }),
    mimeType,
    bytes: buffer.byteLength,
  };
}

export const RemoteContentPolicy = {
  MAX_IMAGE_BYTES: MAX_REMOTE_IMAGE_BYTES,
  mayOpenLink,
  getLinkDestinationLabel,
  inspectUntrustedLink,
  isSameOriginAsServer,
  shouldAutoLoadImage,
  fetchOffOriginImage,
} as const;
