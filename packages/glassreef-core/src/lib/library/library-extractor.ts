/**
 * Client-side Media Library extractor for Eidolon for Hermes.
 *
 * Scans `assistant` and `tool` transcript messages (ignoring `user` and `system`
 * messages), caps at 400 items per chat, deduplicates by normalized target, and
 * extracts:
 *   1. `MEDIA:<path-or-url>` directives
 *   2. Markdown images `![alt](target)`
 *   3. Markdown links `[label](target)` (`#media:`, `http(s)://`, creation-cued local paths)
 *   4. Raw `http(s)://` URLs (stripping unbalanced/trailing punctuation)
 *   5. File paths from producer tools (`create|download|export|generate|render|save|speech|tts|write|bfl_flux3_*`),
 *      `browser_vision` `"Screenshot path:"`, and `terminal` JSON `output`/`stdout`/`path`,
 *      filtering out pip caches, wheels, and source-code line references (`foo.py:42`).
 */

import { extractWireTextContent, isJsonObject, parseTimestampMs } from '../protocol/dtos';

export type LibraryItemKind = 'image' | 'file' | 'link';

export interface LibraryItem {
  readonly id: string;
  readonly kind: LibraryItemKind;
  readonly title: string;
  readonly urlOrPath: string;
  readonly mimeType?: string;
  readonly profileName: string;
  readonly sessionKey: string;
  readonly sessionTitle: string;
  readonly createdAt: number;
  readonly isExternal: boolean;
  readonly isSandboxPath: boolean;
}

export interface LibraryExtractionMeta {
  readonly profileName: string;
  readonly sessionKey: string;
  readonly sessionTitle: string;
  readonly defaultCreatedAt?: number;
}

/**
 * Accepts both wire `SessionMessageDto` and Dexie `MessageRow` records.
 */
export interface LibraryMessageInput {
  readonly role?: string;
  readonly content?: unknown;
  readonly text?: unknown;
  readonly context?: string;
  readonly tool_name?: string;
  readonly toolName?: string;
  readonly name?: string;
  readonly created_at?: number | string;
  readonly createdAt?: number | string;
  readonly timestamp?: number | string;
}

export const MAX_LIBRARY_ITEMS_PER_CHAT = 400;

const CREATION_CUE_WINDOW_CHARS = 64;

const IMAGE_EXTENSIONS = new Set<string>([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'bmp',
  'tiff',
  'tif',
  'avif',
  'ico',
]);

const FILE_EXTENSIONS = new Set<string>([
  ...IMAGE_EXTENSIONS,
  'pdf',
  'txt',
  'json',
  'md',
  'markdown',
  'csv',
  'tsv',
  'xls',
  'xlsx',
  'ods',
  'doc',
  'docx',
  'odt',
  'rtf',
  'ppt',
  'pptx',
  'odp',
  'key',
  'html',
  'htm',
  'xml',
  'yaml',
  'yml',
  'epub',
  'kmz',
  'kml',
  'geojson',
  'gpx',
  'zip',
  'tar',
  'gz',
  'tgz',
  'bz2',
  'xz',
  '7z',
  'rar',
  'apk',
  'ipa',
  'avi',
  'flac',
  'm4a',
  'm2a',
  'mkv',
  'mp3',
  'ogg',
  'opus',
  'wav',
  'webm',
  'mp4',
  'mov',
  '3gp',
]);

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
  tif: 'image/tiff',
  avif: 'image/avif',
  ico: 'image/x-icon',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  json: 'application/json',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  html: 'text/html',
  htm: 'text/html',
  xml: 'application/xml',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  zip: 'application/zip',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  tgz: 'application/gzip',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

const MEDIA_DELIVERY_EXTS_PATTERN = Array.from(FILE_EXTENSIONS)
  .toSorted((a, b) => b.length - a.length)
  .join('|');

const MEDIA_TAG_RE = new RegExp(
  `[\`"']?MEDIA:\\s*(\`[^\`\\n]+\`|"[^"\\n]+"|'[^'\\n]+'|(~\\/|\\/|[A-Za-z]:[/\\\\])\\S+?(?:[^\\S\\n]+\\S+?)*?\\.(?:${MEDIA_DELIVERY_EXTS_PATTERN})(?=[\\s\`"'*_,;:)\\]}]|MEDIA:|$)|[^\\s\`"]+)[\`"']?`,
  'g',
);

const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g;
const RAW_URL_RE = /https?:\/\/[^\s<>"'`]+/g;
const LOCAL_PATH_RE =
  /(^|[\s("'`])((?:\/|~[\\/]|\.\.?[\\/]|\\\\)[^\s"'`<>]+(?:\.[a-z0-9]{1,8})?(?::\d+(?::\d+)?)?)/gi;
const WINDOWS_PATH_RE =
  /(^|[\s("'`])([A-Za-z]:[\\/][^\s"'`<>]+(?:\.[a-z0-9]{1,8})?(?::\d+(?::\d+)?)?)/gi;

const CREATION_CUE_RE =
  /\b(?:sav(?:e|ed|es|ing)|wr(?:ite|ites|iting|ote|itten)|creat(?:e|ed|es|ing)|generat(?:e|ed|es|ing)|export(?:ed|s|ing)?|render(?:ed|s|ing)?|download(?:ed|s|ing)?|produc(?:e|ed|es|ing))\b/i;

const PRODUCER_TOOL_RE =
  /(?:^|_)(?:creat(?:e|ion)|download|export|generat(?:e|ion)|render|save|speech|tts|write)(?:_|$)/i;

const STRONG_KEY_RE =
  /^(?:artifact_(?:file|image|path|url)|files?_(?:created|modified|written)|generated_(?:file|image|path|url)|media_tag|output_(?:file|path|url)|result_(?:file|path|url)|saved_to|screenshot_path)$/i;

const PRODUCER_KEY_RE =
  /^(?:artifact(?:s|_(?:file|image|path|url))?|attachment(?:s|_(?:file|image|path|url))?|download(?:s|_(?:file|path|url))?|(?:audio|image|video)(?:_(?:file|path|url))?|file_path|local_path|media(?:_(?:file|path|url))?|path)$/i;

const SHELL_OUTPUT_KEY_RE = /^(?:output|stdout|path)$/i;
const SCREENSHOT_PATH_RE = /Screenshot path:\s*([^\r\n<>]+)/gi;

const PIP_CACHE_RE = /\/(?:\.cache\/pip|library\/caches\/pip|appdata\/local\/pip\/cache)\//i;
const WHEELS_DIR_RE = /(?:^|\/)wheels\//i;
const WHEEL_FILE_RE = /\.whl(?:\.metadata)?$/i;
const PACKAGE_INDEX_RE = /\/packages\/.+\.(?:tar\.gz|tar\.bz2|zip|egg)(?:\.metadata)?$/i;
const SOURCE_LINE_REF_RE = /\.[a-z0-9]{1,8}:\d+(?::\d+)?$/i;

const ARTIFACT_FILE_PATH_RE = /^(?:file:|\/|[~.][\\/]|\.\.[\\/]|[a-z]:[\\/]|\\\\)/i;
const WINDOWS_ROOT_RE = /^[A-Za-z]:[\\/]/;
const UNTRUSTED_OPEN_RE = /^<untrusted_tool_result\b[^>]*>\s*/i;
const NUMERIC_SEGMENT_RE = /^\d+$/;

const WRAP_QUOTES = new Set(['"', "'", '`']);
const TRAILING_SIMPLE_PUNCT = new Set(['.', ',', ';', ':', '!', '?']);
const CLOSING_TO_OPENING: Readonly<Record<string, string>> = {
  ')': '(',
  ']': '[',
  '}': '{',
};

interface CandidatePushOptions {
  readonly explicit?: boolean;
  readonly preferredTitle?: string;
  readonly forceKind?: LibraryItemKind;
}

type PushCandidate = (rawValue: string, options?: CandidatePushOptions) => void;

function isHttpUrl(value: string): boolean {
  const lower = value.toLowerCase();
  return lower.startsWith('http://') || lower.startsWith('https://');
}

function isDataImageUrl(value: string): boolean {
  return value.toLowerCase().startsWith('data:image/');
}

export function isSandboxFilePath(value: string): boolean {
  return ARTIFACT_FILE_PATH_RE.test(value);
}

function isWindowsPath(value: string): boolean {
  return WINDOWS_ROOT_RE.test(value) || value.startsWith('\\\\');
}

function extractExtension(value: string): string | undefined {
  let target = value;
  if (isHttpUrl(target) || target.toLowerCase().startsWith('file://')) {
    try {
      target = new URL(target).pathname;
    } catch {
      target = target.split(/[?#]/, 1)[0] ?? target;
    }
  } else {
    target = target.split(/[?#]/, 1)[0] ?? target;
  }

  const lastSlash = Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\'));
  const basename = lastSlash >= 0 ? target.slice(lastSlash + 1) : target;
  const dot = basename.lastIndexOf('.');
  if (dot <= 0 || dot === basename.length - 1) return undefined;
  return basename.slice(dot + 1).toLowerCase();
}

function hasImageExtension(value: string): boolean {
  const ext = extractExtension(value);
  return ext !== undefined && IMAGE_EXTENSIONS.has(ext);
}

function hasKnownFileExtension(value: string): boolean {
  const ext = extractExtension(value);
  return ext !== undefined && FILE_EXTENSIONS.has(ext);
}

export function inferMimeType(value: string): string | undefined {
  if (value.toLowerCase().startsWith('data:')) {
    const match = /^data:([^;,]+)/i.exec(value);
    return match?.[1]?.toLowerCase();
  }
  const ext = extractExtension(value);
  return ext ? MIME_BY_EXTENSION[ext] : undefined;
}

function decodeMediaHref(value: string): string {
  if (!value.startsWith('#media:')) return value;
  const encoded = value.slice('#media:'.length);
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}

/**
 * Strips trailing punctuation `.,;:!?` and unbalanced closing brackets `)]}`
 * while preserving balanced bracket pairs inside URLs (e.g., Wikipedia links).
 */
export function stripBalancedTrailingPunctuation(raw: string): string {
  let result = raw.trim();
  while (result.length > 0) {
    const last = result[result.length - 1];
    if (!last) break;

    if (TRAILING_SIMPLE_PUNCT.has(last)) {
      result = result.slice(0, -1);
      continue;
    }

    const opener = CLOSING_TO_OPENING[last];
    if (opener) {
      let openCount = 0;
      let closeCount = 0;
      for (const ch of result) {
        if (ch === opener) openCount += 1;
        else if (ch === last) closeCount += 1;
      }
      if (closeCount > openCount) {
        result = result.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return result;
}

function normalizeCandidateValue(raw: string): string {
  let trimmed = raw.trim();
  for (let i = 0; i < 3; i += 1) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if (trimmed.length >= 2 && first && first === last && WRAP_QUOTES.has(first)) {
      trimmed = trimmed.slice(1, -1).trim();
    } else {
      break;
    }
  }
  while (trimmed.endsWith('`') || trimmed.endsWith('*')) {
    trimmed = trimmed.slice(0, -1);
  }
  trimmed = stripBalancedTrailingPunctuation(trimmed);
  return trimmed;
}

function isPlausibleMediaPath(value: string): boolean {
  if (value.includes('/') || value.includes('\\')) return true;
  if (isHttpUrl(value) || isDataImageUrl(value)) return true;
  for (let i = 0; i < value.length - 1; i += 1) {
    if (value[i] === '.' && value[i + 1] !== '.') {
      return true;
    }
  }
  return false;
}

function pathForFiltering(value: string): string {
  const lower = value.toLowerCase();
  if (lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('file://')) {
    try {
      return new URL(value).pathname.toLowerCase();
    } catch {
      return lower;
    }
  }
  return value.replaceAll('\\', '/').toLowerCase();
}

function isExcludedNoisePath(value: string): boolean {
  if (SOURCE_LINE_REF_RE.test(value)) return true;
  const normalizedPath = pathForFiltering(value);
  if (PIP_CACHE_RE.test(normalizedPath)) return true;
  if (WHEELS_DIR_RE.test(normalizedPath)) return true;
  if (WHEEL_FILE_RE.test(normalizedPath)) return true;
  if (isHttpUrl(value) && PACKAGE_INDEX_RE.test(normalizedPath)) return true;
  return false;
}

function looksLikeArtifact(value: string, explicit: boolean): boolean {
  if (!value) return false;
  if (!explicit && isExcludedNoisePath(value)) return false;
  if (isHttpUrl(value) || isDataImageUrl(value)) return true;
  if (!isSandboxFilePath(value)) return false;
  if (explicit) return true;
  return hasKnownFileExtension(value);
}

function classifyKind(value: string, explicitMedia: boolean, forceKind?: LibraryItemKind): LibraryItemKind {
  if (forceKind) return forceKind;
  if (isDataImageUrl(value) || hasImageExtension(value)) return 'image';
  if (explicitMedia) return 'file';
  if (isSandboxFilePath(value)) return 'file';
  return 'link';
}

function deriveTitle(value: string, preferredTitle?: string): string {
  const cleanPreferred = preferredTitle?.trim();
  if (cleanPreferred && cleanPreferred.length > 0 && cleanPreferred !== value) {
    return cleanPreferred;
  }
  if (value.toLowerCase().startsWith('data:')) {
    return 'Inline image';
  }
  if (isHttpUrl(value) || value.toLowerCase().startsWith('file://')) {
    try {
      const parsed = new URL(value);
      const segments = parsed.pathname.split('/').filter((seg) => seg.length > 0);
      const last = segments[segments.length - 1];
      if (last) {
        try {
          return decodeURIComponent(last);
        } catch {
          return last;
        }
      }
      return parsed.hostname || value;
    } catch {
      return value;
    }
  }
  const parts = value.split(/[\\/]/).filter((seg) => seg.length > 0);
  return parts[parts.length - 1] ?? value;
}

/**
 * Produces a canonical deduplication identity for a path or URL so identical
 * resources referenced via different spellings (e.g., `/a/b/../c.png` and
 * `file:///a/c.png`, or trailing slashes on URLs) collapse to one entry.
 */
export function normalizeLibraryTargetIdentity(value: string): string {
  let target = value;
  if (target.toLowerCase().startsWith('file://')) {
    try {
      const parsed = new URL(target);
      target = decodeURIComponent(parsed.pathname);
    } catch {
      // keep raw
    }
  }

  if (isHttpUrl(target)) {
    try {
      const parsed = new URL(target);
      const cleanPath =
        parsed.pathname.length > 1 && parsed.pathname.endsWith('/')
          ? parsed.pathname.slice(0, -1)
          : parsed.pathname;
      return `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}${cleanPath}${parsed.search}`;
    } catch {
      return target.replace(/\/+$/, '');
    }
  }

  const windows = isWindowsPath(target);
  if (!windows && !target.startsWith('/')) {
    return target;
  }

  const unified = windows ? target.replaceAll('\\', '/') : target;
  const segments = unified.split('/');
  const root = segments[0] ?? '';
  const parts: string[] = [];
  for (const part of segments.slice(1)) {
    if (part === '..') {
      if (parts.length > 0) parts.pop();
    } else if (part.length > 0 && part !== '.') {
      parts.push(part);
    }
  }
  const prefix = target.startsWith('\\\\') ? '/' : '';
  const resolved = `${prefix}${root}/${parts.join('/')}`;
  return windows ? resolved.toLowerCase() : resolved;
}

function hasCreationCueBefore(text: string, index: number): boolean {
  if (index <= 0) return false;
  const windowStart = Math.max(0, index - CREATION_CUE_WINDOW_CHARS);
  const slice = text.slice(windowStart, index);
  const lastNewline = slice.lastIndexOf('\n');
  const linePrefix = lastNewline >= 0 ? slice.slice(lastNewline + 1) : slice;
  return CREATION_CUE_RE.test(linePrefix);
}

function unquoteMediaValue(value: string): string {
  let trimmed = value.trim();
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  if (trimmed.length >= 2 && first && first === last && WRAP_QUOTES.has(first)) {
    return trimmed.slice(1, -1);
  }
  let stripped = 0;
  while (stripped < 3 && trimmed.length > 0) {
    const ch = trimmed[trimmed.length - 1];
    if (ch && (ch === '`' || ch === '"' || ch === "'" || ch === '*' || ch === '_')) {
      trimmed = trimmed.slice(0, -1);
      stripped += 1;
    } else {
      break;
    }
  }
  return trimmed;
}

function extractMediaTagValues(text: string): string[] {
  const values: string[] = [];
  MEDIA_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MEDIA_TAG_RE.exec(text)) !== null) {
    const raw = match[1];
    if (!raw) continue;
    let unquoted = unquoteMediaValue(raw);
    while (unquoted.length > 1) {
      const last = unquoted[unquoted.length - 1];
      if (last && TRAILING_SIMPLE_PUNCT.has(last) && isPlausibleMediaPath(unquoted.slice(0, -1))) {
        unquoted = unquoted.slice(0, -1);
      } else {
        break;
      }
    }
    if (!isPlausibleMediaPath(unquoted)) continue;
    values.push(unquoted);
  }
  return values;
}

function collectMediaDirectives(text: string, push: PushCandidate): void {
  for (const val of extractMediaTagValues(text)) {
    push(val, { explicit: true });
  }
}

function collectFromText(text: string, push: PushCandidate, produced = false): void {
  // 1. MEDIA:<path-or-url> directives
  collectMediaDirectives(text, push);

  // 2. Markdown images ![alt](target)
  MARKDOWN_IMAGE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MARKDOWN_IMAGE_RE.exec(text)) !== null) {
    const alt = match[1]?.trim();
    const target = match[2];
    if (!target) continue;
    const decoded = decodeMediaHref(target);
    push(decoded, {
      explicit: target.startsWith('#media:'),
      preferredTitle: alt && alt.length > 0 ? alt : undefined,
      forceKind: 'image',
    });
  }

  // 3. Markdown links [label](target)
  MARKDOWN_LINK_RE.lastIndex = 0;
  while ((match = MARKDOWN_LINK_RE.exec(text)) !== null) {
    const start = match.index;
    if (start > 0 && text[start - 1] === '!') continue; // handled as markdown image
    const label = match[1]?.trim();
    const href = match[2];
    if (!href) continue;

    const isMediaHref = href.startsWith('#media:');
    const decoded = decodeMediaHref(href);
    const isWeb = isHttpUrl(decoded);

    if (isMediaHref) {
      push(decoded, {
        explicit: true,
        preferredTitle: label,
      });
    } else if (isWeb) {
      push(decoded, {
        preferredTitle: label,
      });
    } else if (isSandboxFilePath(decoded) && (produced || hasCreationCueBefore(text, start))) {
      push(decoded, {
        preferredTitle: label,
      });
    }
  }

  // 4. Raw http(s):// URLs
  RAW_URL_RE.lastIndex = 0;
  while ((match = RAW_URL_RE.exec(text)) !== null) {
    const rawUrl = match[0];
    if (!rawUrl) continue;
    const cleaned = stripBalancedTrailingPunctuation(rawUrl);
    if (cleaned.length > 0) {
      push(cleaned);
    }
  }

  // 5. Local file paths (producer output or creation-cued within 64 chars)
  for (const re of [LOCAL_PATH_RE, WINDOWS_PATH_RE]) {
    re.lastIndex = 0;
    while ((match = re.exec(text)) !== null) {
      const prefix = match[1] ?? '';
      const pathToken = match[2];
      if (!pathToken) continue;
      const pathStart = match.index + prefix.length;
      if (produced || hasCreationCueBefore(text, pathStart)) {
        push(pathToken);
      }
    }
  }
}

function unwrapUntrustedToolPayload(text: string): string | undefined {
  const trimmed = text.trim();
  const openMatch = UNTRUSTED_OPEN_RE.exec(trimmed);
  if (!openMatch) return undefined;
  const closeIdx = trimmed.lastIndexOf('</untrusted_tool_result>');
  if (closeIdx <= openMatch[0].length) return undefined;
  const inner = trimmed.slice(openMatch[0].length, closeIdx).trim();
  const splitIdx = inner.indexOf('\n\n');
  return splitIdx >= 0 ? inner.slice(splitIdx + 2).trim() : inner;
}

function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed === null ? undefined : parsed;
  } catch {
    return undefined;
  }
}

function walkJsonStrings(
  value: unknown,
  keyPath: string,
  visit: (str: string, path: string) => void,
): void {
  if (typeof value === 'string') {
    visit(value, keyPath);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      walkJsonStrings(value[i], `${keyPath}.${i}`, visit);
    }
    return;
  }
  if (isJsonObject(value)) {
    const keys = Object.keys(value).toSorted();
    for (const key of keys) {
      const nextPath = keyPath ? `${keyPath}.${key}` : key;
      walkJsonStrings(value[key], nextPath, visit);
    }
  }
}

function extractMessageText(message: LibraryMessageInput): string {
  const candidates: unknown[] = [message.content, message.text, message.context];
  for (const candidate of candidates) {
    const extracted = extractWireTextContent(candidate);
    if (extracted && extracted.trim().length > 0) {
      return extracted;
    }
  }
  return '';
}

function extractStructuredPayload(message: LibraryMessageInput): unknown {
  const { content } = message;
  if (content === null || content === undefined || typeof content === 'string') {
    return undefined;
  }
  if (isJsonObject(content) && content['_multimodal'] === true) {
    return content['meta'];
  }
  if (Array.isArray(content) || isJsonObject(content)) {
    return content;
  }
  return undefined;
}

function resolveMessageTimestamp(message: LibraryMessageInput, fallback: number): number {
  return (
    parseTimestampMs(message.created_at) ??
    parseTimestampMs(message.createdAt) ??
    parseTimestampMs(message.timestamp) ??
    fallback
  );
}

function collectFromToolMessage(message: LibraryMessageInput, text: string, push: PushCandidate): void {
  const rawName = (message.tool_name ?? message.toolName ?? message.name ?? '').trim().toLowerCase();
  const isProducerTool = PRODUCER_TOOL_RE.test(rawName) || rawName.startsWith('bfl_flux3_');
  const isTerminalTool = rawName === 'terminal';

  const payloads: unknown[] = [];
  const rawParsed = tryParseJson(text);
  if (rawParsed !== undefined) payloads.push(rawParsed);

  const unwrapped = unwrapUntrustedToolPayload(text);
  if (unwrapped) {
    const unwrappedParsed = tryParseJson(unwrapped);
    if (unwrappedParsed !== undefined) payloads.push(unwrappedParsed);
  }

  // For producer tools or non-JSON terminal text, scan free text directly.
  if (text.length > 0 && (isProducerTool || (isTerminalTool && payloads.length === 0))) {
    collectFromText(text, push, isProducerTool);
  }

  // `browser_vision` emits `"Screenshot path: /path/to/shot.png"`
  if (rawName === 'browser_vision' && text.length > 0) {
    SCREENSHOT_PATH_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = SCREENSHOT_PATH_RE.exec(text)) !== null) {
      const shotPath = match[1]?.trim();
      if (shotPath) {
        push(shotPath, { explicit: true });
      }
    }
  }

  const structured = extractStructuredPayload(message);
  if (structured !== undefined) {
    payloads.push(structured);
  }

  for (const payload of payloads) {
    walkJsonStrings(payload, 'tool_result', (str, keyPath) => {
      const segments = keyPath
        .split('.')
        .filter((seg) => seg.length > 0 && !NUMERIC_SEGMENT_RE.test(seg));

      const isShellOutput = isTerminalTool && segments.some((seg) => SHELL_OUTPUT_KEY_RE.test(seg));
      const isExplicitKey = segments.some(
        (seg) => STRONG_KEY_RE.test(seg) || (isProducerTool && PRODUCER_KEY_RE.test(seg)),
      );

      if (!isShellOutput && !isExplicitKey) return;

      if (isShellOutput) {
        const lastSeg = segments[segments.length - 1]?.toLowerCase();
        const single = normalizeCandidateValue(str);
        if (lastSeg === 'path' && isSandboxFilePath(single)) {
          push(single);
        } else if (str.length > 0) {
          collectFromText(str, push);
        }
        return;
      }

      collectMediaDirectives(str, push);
      const normalized = normalizeCandidateValue(decodeMediaHref(str));
      if (normalized.length > 0 && looksLikeArtifact(normalized, false)) {
        push(normalized);
      }
    });
  }
}

/**
 * Extracts deduplicated media, files, and links from a chat's transcript messages.
 *
 * - Scans `assistant` and `tool` messages only (`user` and `system` messages are skipped).
 * - Caps output at `MAX_LIBRARY_ITEMS_PER_CHAT` (400) items per chat.
 * - Deduplicates by normalized target identity within the session.
 */
export function extractLibraryItemsFromMessages(
  messages: readonly LibraryMessageInput[],
  meta: LibraryExtractionMeta,
): LibraryItem[] {
  const items: LibraryItem[] = [];
  const seenKeys = new Set<string>();
  const fallbackTimestamp = meta.defaultCreatedAt ?? Date.now();

  for (const message of messages) {
    if (items.length >= MAX_LIBRARY_ITEMS_PER_CHAT) break;

    const role = (message.role ?? '').trim().toLowerCase();
    if (role !== 'assistant' && role !== 'tool') continue;

    const createdAt = resolveMessageTimestamp(message, fallbackTimestamp);
    const text = extractMessageText(message);

    const push: PushCandidate = (rawValue, options = {}) => {
      if (items.length >= MAX_LIBRARY_ITEMS_PER_CHAT) return;

      const explicit = options.explicit === true;
      const decoded = decodeMediaHref(rawValue);
      const cleaned = normalizeCandidateValue(decoded);
      if (!looksLikeArtifact(cleaned, explicit)) return;

      const identity = normalizeLibraryTargetIdentity(cleaned);
      const dedupeKey = `${meta.profileName}:${meta.sessionKey}:${identity}`;
      if (seenKeys.has(dedupeKey)) return;

      seenKeys.add(dedupeKey);
      const kind = classifyKind(cleaned, explicit, options.forceKind);
      const external = isHttpUrl(cleaned);
      const sandboxPath = isSandboxFilePath(cleaned);

      items.push({
        id: dedupeKey,
        kind,
        title: deriveTitle(cleaned, options.preferredTitle),
        urlOrPath: cleaned,
        mimeType: inferMimeType(cleaned),
        profileName: meta.profileName,
        sessionKey: meta.sessionKey,
        sessionTitle: meta.sessionTitle,
        createdAt,
        isExternal: external,
        isSandboxPath: sandboxPath,
      });
    };

    if (role === 'assistant') {
      if (text.length > 0) {
        collectFromText(text, push, false);
      }
    } else {
      collectFromToolMessage(message, text, push);
    }
  }

  return items;
}
