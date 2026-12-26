import { describe, expect, it } from 'vitest';

import {
  MAX_LIBRARY_ITEMS_PER_CHAT,
  extractLibraryItemsFromMessages,
  normalizeLibraryTargetIdentity,
  stripBalancedTrailingPunctuation,
  type LibraryExtractionMeta,
  type LibraryMessageInput,
} from '@glassreef/core/lib/library/library-extractor';

const BASE_META: LibraryExtractionMeta = {
  profileName: 'default',
  sessionKey: 'sess-1',
  sessionTitle: 'Homelab Upgrade',
  defaultCreatedAt: 1_730_000_000_000,
};

describe('library-extractor', () => {
  it('ignores user and system messages and scans assistant and tool messages only', () => {
    const messages: LibraryMessageInput[] = [
      {
        role: 'user',
        content: 'Check https://user-only.example.com and MEDIA:/tmp/user_pic.png',
      },
      {
        role: 'system',
        content: 'System prompt with https://system-only.example.com',
      },
      {
        role: 'assistant',
        content: 'Here is the link: https://assistant.example.com/guide',
      },
    ];

    const items = extractLibraryItemsFromMessages(messages, BASE_META);
    expect(items).toHaveLength(1);
    expect(items[0]?.urlOrPath).toBe('https://assistant.example.com/guide');
    expect(items[0]?.kind).toBe('link');
    expect(items[0]?.isExternal).toBe(true);
    expect(items[0]?.isSandboxPath).toBe(false);
  });

  it('extracts MEDIA: directives as image for image extensions/data:image and file otherwise', () => {
    const messages: LibraryMessageInput[] = [
      {
        role: 'assistant',
        content: [
          'MEDIA:/workspace/charts/render.png',
          'MEDIA:data:image/webp;base64,UklGRh4AAABXRUJQVlA4',
          'MEDIA:/workspace/exports/summary.pdf',
          'MEDIA:https://files.example.com/bundle.zip',
        ].join('\n'),
        created_at: 1_730_000_100,
      },
    ];

    const items = extractLibraryItemsFromMessages(messages, BASE_META);
    expect(items).toHaveLength(4);

    expect(items[0]).toMatchObject({
      kind: 'image',
      urlOrPath: '/workspace/charts/render.png',
      title: 'render.png',
      mimeType: 'image/png',
      isExternal: false,
      isSandboxPath: true,
      createdAt: 1_730_000_100_000,
    });

    expect(items[1]).toMatchObject({
      kind: 'image',
      title: 'Inline image',
      mimeType: 'image/webp',
      isExternal: false,
      isSandboxPath: false,
    });

    expect(items[2]).toMatchObject({
      kind: 'file',
      urlOrPath: '/workspace/exports/summary.pdf',
      mimeType: 'application/pdf',
      isSandboxPath: true,
    });

    expect(items[3]).toMatchObject({
      kind: 'file',
      urlOrPath: 'https://files.example.com/bundle.zip',
      mimeType: 'application/zip',
      isExternal: true,
      isSandboxPath: false,
    });
  });

  it('extracts markdown images and markdown links (#media:, http(s), and creation-cued paths)', () => {
    const longSpacer = 'a'.repeat(80);
    const messages: LibraryMessageInput[] = [
      {
        role: 'assistant',
        content: [
          '![Kyoto Shrine](https://cdn.example.com/kyoto.jpg)',
          'Open [Architecture Notes](#media:%2Fworkspace%2Fdocs%2Farch.md)',
          'See [Photo Link](https://cdn.example.com/diagram.png)',
          'Read [Docs](https://docs.example.com/start)',
          'I saved the report to [Q4 Report](/workspace/q4.pdf).',
          `I saved something earlier ${longSpacer} and also looked at [Old File](/workspace/far.pdf).`,
          'I inspected [Read Only](/workspace/config.json) without creating it.',
          'Downloaded bundle to [Backup](~/Downloads/backup.zip).',
        ].join('\n'),
      },
    ];

    const items = extractLibraryItemsFromMessages(messages, BASE_META);
    const byTarget = new Map(items.map((item) => [item.urlOrPath, item]));

    expect(byTarget.get('https://cdn.example.com/kyoto.jpg')).toMatchObject({
      kind: 'image',
      title: 'Kyoto Shrine',
    });
    expect(byTarget.get('/workspace/docs/arch.md')).toMatchObject({
      kind: 'file',
      title: 'Architecture Notes',
      mimeType: 'text/markdown',
    });
    expect(byTarget.get('https://cdn.example.com/diagram.png')).toMatchObject({
      kind: 'image',
      title: 'Photo Link',
    });
    expect(byTarget.get('https://docs.example.com/start')).toMatchObject({
      kind: 'link',
      title: 'Docs',
    });
    expect(byTarget.get('/workspace/q4.pdf')).toMatchObject({
      kind: 'file',
      title: 'Q4 Report',
    });
    expect(byTarget.get('~/Downloads/backup.zip')).toMatchObject({
      kind: 'file',
      title: 'Backup',
    });

    // Non-cued or cue > 64 chars away must not be extracted
    expect(byTarget.has('/workspace/far.pdf')).toBe(false);
    expect(byTarget.has('/workspace/config.json')).toBe(false);
  });

  it('strips trailing punctuation from raw URLs while preserving balanced parentheses', () => {
    expect(stripBalancedTrailingPunctuation('https://example.com/a.)')).toBe(
      'https://example.com/a',
    );
    expect(
      stripBalancedTrailingPunctuation('https://en.wikipedia.org/wiki/Hermes_(mythology)).'),
    ).toBe('https://en.wikipedia.org/wiki/Hermes_(mythology)');

    const messages: LibraryMessageInput[] = [
      {
        role: 'assistant',
        content:
          'Check (https://example.com/docs/intro.html!), and also https://en.wikipedia.org/wiki/Hermes_(mythology); done.',
      },
    ];

    const items = extractLibraryItemsFromMessages(messages, BASE_META);
    expect(items.map((i) => i.urlOrPath)).toEqual([
      'https://example.com/docs/intro.html',
      'https://en.wikipedia.org/wiki/Hermes_(mythology)',
    ]);
  });

  it('extracts producer tool, browser_vision, and terminal JSON outputs while filtering pip/wheel/source-line noise', () => {
    const messages: LibraryMessageInput[] = [
      {
        role: 'tool',
        tool_name: 'bfl_flux3_generate',
        content: JSON.stringify({
          image_path: '/workspace/generated/hero.png',
        }),
      },
      {
        role: 'tool',
        tool_name: 'browser_vision',
        content: 'Page loaded cleanly.\nScreenshot path: /tmp/hermes/shot_01.png\nDone.',
      },
      {
        role: 'tool',
        tool_name: 'terminal',
        content: JSON.stringify({
          stdout: [
            'Saved build artifact to /workspace/out/report.csv',
            'Saved wheel /root/.cache/pip/http/pkg.whl',
            'Saved wheel /tmp/wheels/demo-1.0.whl',
            'Saved error at /workspace/src/main.py:42',
          ].join('\n'),
          path: '/workspace/out/export.json',
        }),
      },
    ];

    const items = extractLibraryItemsFromMessages(messages, BASE_META);
    const paths = items.map((item) => item.urlOrPath);

    expect(paths).toContain('/workspace/generated/hero.png');
    expect(paths).toContain('/tmp/hermes/shot_01.png');
    expect(paths).toContain('/workspace/out/report.csv');
    expect(paths).toContain('/workspace/out/export.json');

    expect(paths.some((p) => p.includes('.cache/pip'))).toBe(false);
    expect(paths.some((p) => p.includes('/wheels/'))).toBe(false);
    expect(paths.some((p) => p.endsWith('.whl'))).toBe(false);
    expect(paths.some((p) => p.includes('main.py:42'))).toBe(false);
  });

  it('deduplicates equivalent normalized targets and caps at 400 items per chat', () => {
    expect(normalizeLibraryTargetIdentity('/a/b/../c.png')).toBe('/a/c.png');
    expect(normalizeLibraryTargetIdentity('file:///a/c.png')).toBe('/a/c.png');

    const dedupeMessages: LibraryMessageInput[] = [
      {
        role: 'assistant',
        content: [
          'MEDIA:/workspace/dir/../photo.png',
          'MEDIA:file:///workspace/photo.png',
          'Visit https://Example.COM/page/ and https://example.com/page',
        ].join('\n'),
      },
    ];

    const deduped = extractLibraryItemsFromMessages(dedupeMessages, BASE_META);
    expect(deduped).toHaveLength(2);

    const manyUrls = Array.from(
      { length: MAX_LIBRARY_ITEMS_PER_CHAT + 50 },
      (_, idx) => `https://example.com/item/${idx}`,
    ).join('\n');

    const capped = extractLibraryItemsFromMessages(
      [{ role: 'assistant', content: manyUrls }],
      BASE_META,
    );
    expect(capped).toHaveLength(MAX_LIBRARY_ITEMS_PER_CHAT);
  });
});
