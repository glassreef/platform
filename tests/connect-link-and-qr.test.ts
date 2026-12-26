import { describe, expect, it } from 'vitest';

import {
  buildGlassReefConnectUrl,
  isLoopbackOrContainerUrl,
  parseGlassReefConnectUrl,
  resolveLocalSuggestedServer,
} from '../packages/glassreef-core/src/lib/protocol/connect-link';
import { generateQrMatrix } from '../packages/glassreef-ui/src/features/onboarding/qr-matrix';

describe('GlassReef connect deep link & local suggested server', () => {
  it('builds and round-trips a zero-secret glassreef://connect URL', () => {
    const link = buildGlassReefConnectUrl({
      url: 'https://studio.glassreef.cloud/',
      name: 'Acme Studio',
      username: 'admin',
    });
    expect(link).toBe(
      'glassreef://connect?url=https%3A%2F%2Fstudio.glassreef.cloud&name=Acme+Studio&user=admin',
    );

    const parsed = parseGlassReefConnectUrl(link!);
    expect(parsed).toEqual({
      name: 'Acme Studio',
      url: 'https://studio.glassreef.cloud',
      username: 'admin',
      authMode: 'password',
      note: 'Loaded from connect link',
    });
  });

  it('strips embedded URL credentials and ignores password/token query params', () => {
    const built = buildGlassReefConnectUrl({
      url: 'http://user:supersecret@192.168.1.50:9120',
      name: 'Local LAN',
    });
    expect(built).not.toContain('supersecret');
    expect(built).toContain('http%3A%2F%2F192.168.1.50%3A9120');

    const parsed = parseGlassReefConnectUrl(
      'hermes://connect?url=https%3A%2F%2Fapp.ts.net&user=mark&password=leaked&token=abc',
    );
    expect(parsed).toEqual({
      name: 'app.ts.net',
      url: 'https://app.ts.net',
      username: 'mark',
      authMode: 'password',
      note: 'Loaded from connect link',
    });
  });

  it('rejects non-http(s) URLs and unknown schemes', () => {
    expect(buildGlassReefConnectUrl({ url: 'javascript:alert(1)' })).toBeNull();
    expect(parseGlassReefConnectUrl('https://evil.example/connect?url=https://a.b')).toBeNull();
    expect(parseGlassReefConnectUrl('glassreef://connect?url=file%3A%2F%2F%2Fetc%2Fpasswd')).toBeNull();
  });

  it('detects loopback and Docker container hostnames vs LAN/cloud URLs', () => {
    expect(isLoopbackOrContainerUrl('http://localhost:9120')).toBe(true);
    expect(isLoopbackOrContainerUrl('http://127.0.0.1:9120')).toBe(true);
    expect(isLoopbackOrContainerUrl('http://hermes-gateway:9120')).toBe(true);
    expect(isLoopbackOrContainerUrl('http://192.168.1.50:9120')).toBe(false);
    expect(isLoopbackOrContainerUrl('https://my-factory.glassreef.cloud')).toBe(false);
  });

  it('resolves local suggested server from Vite env vars', () => {
    expect(resolveLocalSuggestedServer({})).toBeNull();
    expect(
      resolveLocalSuggestedServer({
        VITE_GLASSREEF_LOCAL_HERMES_URL: 'http://localhost:9120',
        VITE_GLASSREEF_LOCAL_HERMES_NAME: 'Forge Local',
        VITE_GLASSREEF_LOCAL_USERNAME: 'admin',
      }),
    ).toEqual({
      name: 'Forge Local',
      url: 'http://localhost:9120',
      username: 'admin',
      authMode: 'password',
      note: 'Local Docker Compose Hermes backend',
    });
  });
});

describe('Zero-dependency QR Code generator', () => {
  it('generates valid square ISO 18004 matrices with finder patterns and dark module', () => {
    const payload = buildGlassReefConnectUrl({
      url: 'https://acme-studio.glassreef.cloud',
      name: 'Acme Software Factory',
      username: 'admin',
    })!;
    const qr = generateQrMatrix(payload);
    expect(qr.version).toBeGreaterThanOrEqual(4);
    expect(qr.size).toBe(17 + qr.version * 4);
    expect(qr.modules).toHaveLength(qr.size);

    // Top-left 7x7 finder border & 3x3 center
    expect(qr.modules[0]![0]).toBe(true);
    expect(qr.modules[0]![6]).toBe(true);
    expect(qr.modules[6]![0]).toBe(true);
    expect(qr.modules[3]![3]).toBe(true);
    expect(qr.modules[1]![1]).toBe(false);

    // Mandatory fixed dark module at (size - 8, 8)
    expect(qr.modules[qr.size - 8]![8]).toBe(true);
  });
});
