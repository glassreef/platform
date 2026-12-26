import { describe, expect, it } from 'vitest';
import {
  isCleartextWarningUrl,
  isSameOriginRedirect,
  normalizeServerUrl,
  toWebSocketUrl,
  validateCustomHeaders,
} from '@glassreef/core/lib/protocol/address-parser';

describe('address-parser', () => {
  it('infers http:// for loopback, .local, RFC1918, and Tailscale CGNAT, and https:// for public hosts', () => {
    expect(normalizeServerUrl('127.0.0.1:9120')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:9120',
    });
    expect(normalizeServerUrl('localhost:9120')).toEqual({
      ok: true,
      url: 'http://localhost:9120',
    });
    expect(normalizeServerUrl('mac-mini.local:9120')).toEqual({
      ok: true,
      url: 'http://mac-mini.local:9120',
    });
    expect(normalizeServerUrl('192.168.1.42:9120')).toEqual({
      ok: true,
      url: 'http://192.168.1.42:9120',
    });
    expect(normalizeServerUrl('10.0.0.5:9120')).toEqual({
      ok: true,
      url: 'http://10.0.0.5:9120',
    });
    expect(normalizeServerUrl('172.20.1.9:9120')).toEqual({
      ok: true,
      url: 'http://172.20.1.9:9120',
    });
    // Tailscale CGNAT 100.64.0.0/10
    expect(normalizeServerUrl('100.100.12.34:9120')).toEqual({
      ok: true,
      url: 'http://100.100.12.34:9120',
    });
    // Public domain starting with private-looking digits must still get https://
    expect(normalizeServerUrl('10.0.0.1.example.com')).toEqual({
      ok: true,
      url: 'https://10.0.0.1.example.com',
    });
    expect(normalizeServerUrl('hermes.example.com')).toEqual({
      ok: true,
      url: 'https://hermes.example.com',
    });
  });

  it('normalizes ws(s):// schemes and strips dashboard path suffixes', () => {
    expect(normalizeServerUrl('wss://hermes.example.com/api/ws')).toEqual({
      ok: true,
      url: 'https://hermes.example.com',
    });
    expect(normalizeServerUrl('ws://127.0.0.1:9120/login')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:9120',
    });
    expect(normalizeServerUrl('https://hermes.example.com/subpath/sessions/abc')).toEqual({
      ok: true,
      url: 'https://hermes.example.com/subpath',
    });
    expect(normalizeServerUrl('https://hermes.example.com/chat/123')).toEqual({
      ok: true,
      url: 'https://hermes.example.com',
    });
  });

  it('rejects empty inputs and unsupported schemes', () => {
    const empty = normalizeServerUrl('   ');
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error.code).toBe('empty');

    const ftp = normalizeServerUrl('ftp://hermes.example.com');
    expect(ftp.ok).toBe(false);
    if (!ftp.ok) expect(ftp.error.code).toBe('unsupported_scheme');
  });

  it('builds WebSocket URLs with optional profile query param', () => {
    expect(toWebSocketUrl('https://hermes.example.com')).toBe(
      'wss://hermes.example.com/api/ws',
    );
    expect(toWebSocketUrl('http://127.0.0.1:9120/', 'atlas')).toBe(
      'ws://127.0.0.1:9120/api/ws?profile=atlas',
    );
  });

  it('flags cleartext warning only for public http:// hosts', () => {
    expect(isCleartextWarningUrl('http://hermes.example.com')).toBe(true);
    expect(isCleartextWarningUrl('https://hermes.example.com')).toBe(false);
    expect(isCleartextWarningUrl('http://127.0.0.1:9120')).toBe(false);
    expect(isCleartextWarningUrl('http://100.88.1.2:9120')).toBe(false);
    expect(isCleartextWarningUrl('http://box.tail123.ts.net:9120')).toBe(false);
  });

  it('enforces same-origin redirect verification', () => {
    expect(isSameOriginRedirect('https://hermes.example.com/api/status', '/login')).toBe(true);
    expect(
      isSameOriginRedirect('https://hermes.example.com:443/a', 'https://hermes.example.com/b'),
    ).toBe(true);
    expect(
      isSameOriginRedirect('https://hermes.example.com/a', 'http://hermes.example.com/a'),
    ).toBe(false);
    expect(
      isSameOriginRedirect('https://hermes.example.com/a', 'https://evil.example.com/a'),
    ).toBe(false);
  });

  it('blocks reserved proxy headers and CRLF injection', () => {
    const blocked = validateCustomHeaders({
      Authorization: 'Bearer fake',
      Cookie: 'a=b',
      Host: 'evil.local',
      'Content-Length': '0',
      Connection: 'keep-alive',
      'Transfer-Encoding': 'chunked',
      Upgrade: 'websocket',
      'Sec-WebSocket-Protocol': 'hermes-gateway-v1',
      'X-Hermes-Session-Token': 'secret',
      'CF-Access-Client-Id': 'valid-id',
      'CF-Access-Client-Secret': 'valid-secret',
    });

    expect(blocked.valid).toBe(false);
    expect(blocked.errors.length).toBe(9);
    expect(blocked.sanitized).toEqual({
      'CF-Access-Client-Id': 'valid-id',
      'CF-Access-Client-Secret': 'valid-secret',
    });

    const crlf = validateCustomHeaders({ 'X-Custom': 'ok\r\nInjected: 1' });
    expect(crlf.valid).toBe(false);
  });
});
