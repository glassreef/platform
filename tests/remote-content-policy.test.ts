import { describe, expect, it, vi } from 'vitest';
import {
  MAX_REMOTE_IMAGE_BYTES,
  RemoteContentPolicy,
  fetchOffOriginImage,
  inspectUntrustedLink,
  mayOpenLink,
  shouldAutoLoadImage,
} from '@glassreef/core/lib/security/remote-content-policy';

describe('RemoteContentPolicy', () => {
  it('blocks javascript:, data:, file:, tel: and allows http:, https:, mailto:', () => {
    expect(mayOpenLink('https://example.com/docs')).toBe(true);
    expect(mayOpenLink('http://127.0.0.1:9120')).toBe(true);
    expect(mayOpenLink('mailto:team@eidolonlabs.ai')).toBe(true);

    expect(mayOpenLink('javascript:alert(1)')).toBe(false);
    expect(mayOpenLink('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(mayOpenLink('file:///etc/passwd')).toBe(false);
    expect(mayOpenLink('tel:+15551234567')).toBe(false);
  });

  it('detects spoofed visible hostnames in markdown links', () => {
    const spoofed = inspectUntrustedLink('https://evil.example/phish', 'github.com/login');
    expect(spoofed.allowed).toBe(true);
    expect(spoofed.destinationLabel).toBe('evil.example');
    expect(spoofed.isSpoofedLabel).toBe(true);

    const legit = inspectUntrustedLink('https://github.com/nousresearch/hermes-agent', 'github.com/nousresearch');
    expect(legit.allowed).toBe(true);
    expect(legit.destinationLabel).toBe('github.com');
    expect(legit.isSpoofedLabel).toBe(false);

    const blocked = inspectUntrustedLink('javascript:void(0)', 'Click here');
    expect(blocked.allowed).toBe(false);
  });

  it('only auto-loads same-origin server images; gates off-origin images', () => {
    expect(
      shouldAutoLoadImage('https://hermes.example.com/api/fs/download?path=a.png', 'https://hermes.example.com'),
    ).toBe(true);
    expect(
      shouldAutoLoadImage('https://cdn.thirdparty.com/tracker.png', 'https://hermes.example.com'),
    ).toBe(false);
    expect(
      shouldAutoLoadImage('http://hermes.example.com/a.png', 'https://hermes.example.com'),
    ).toBe(false);
  });

  it('fetches off-origin images with credentials: omit, referrerPolicy: no-referrer, cache: no-store and enforces 25 MiB cap', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'image/png', 'content-length': '4' },
      }),
    );

    const result = await fetchOffOriginImage('https://images.example.com/photo.png', {
      fetchImpl: mockFetch,
    });

    expect(result.bytes).toBe(4);
    expect(result.mimeType).toBe('image/png');
    expect(mockFetch).toHaveBeenCalledWith(
      'https://images.example.com/photo.png',
      expect.objectContaining({
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      }),
    );

    // Oversized Content-Length must be rejected before reading body
    const oversizedFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(new Uint8Array([1]), {
        status: 200,
        headers: {
          'content-type': 'image/png',
          'content-length': String(MAX_REMOTE_IMAGE_BYTES + 1),
        },
      }),
    );

    await expect(
      RemoteContentPolicy.fetchOffOriginImage('https://images.example.com/huge.png', {
        fetchImpl: oversizedFetch,
      }),
    ).rejects.toThrow(/exceeds maximum allowed size/i);
  });
});
