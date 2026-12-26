// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGlassReefConnectServer } from '../packages/glassreef-connect/src/index';
import { ApprovalTokenService } from '../packages/glassreef-connect/src/approval-tokens';

const create = () =>
  createGlassReefConnectServer({ port: 0, host: '127.0.0.1', dbPath: ':memory:', sandboxMode: true });

describe('glassreef-connect signing key persistence', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glassreef-connect-keys-'));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('keeps issued JWTs valid across a restart when GLASSREEF_CONNECT_KEY_DIR is set', () => {
    vi.stubEnv('GLASSREEF_CONNECT_KEY_DIR', path.join(dir, 'keys'));
    const token = create().jwks.mintProfileJwt({ sub: 'profile:default', tid: 't1' });
    const [header, payload, signature] = token.split('.');
    expect(create().jwks.verifySignature(`${header}.${payload}`, signature!)).toBe(true);
    const mode = fs.statSync(path.join(dir, 'keys', 'jwks-private.pem')).mode & 0o777;
    expect(mode).toBe(0o600);
  });

  it('generates a new key per process when no directory is configured', () => {
    vi.stubEnv('GLASSREEF_CONNECT_KEY_DIR', '');
    const [header, payload, signature] = create()
      .jwks.mintProfileJwt({ sub: 'profile:default', tid: 't1' })
      .split('.');
    expect(create().jwks.verifySignature(`${header}.${payload}`, signature!)).toBe(false);
  });

  it('refuses approval tokens issued before a restart, so a used one cannot be replayed', () => {
    vi.stubEnv('GLASSREEF_CONNECT_KEY_DIR', dir);
    vi.useFakeTimers({ now: new Date('2026-12-21T12:00:00Z'), toFake: ['Date'] });
    const first = create().approvals;
    const mint = (service: ApprovalTokenService) =>
      service.mintApprovalToken({ tenantId: 't1', tool: 'gmail_send_message', cardId: 'c1', approvedBy: 'Ada' }).token;
    const verify = (service: ApprovalTokenService, token: string) =>
      service.verifyAndConsume({ token, expectedTenantId: 't1', expectedTool: 'gmail_send_message' });

    const used = mint(first);
    expect(verify(first, used).valid).toBe(true);
    expect(verify(first, used).reason).toBe('replayed');

    vi.setSystemTime(new Date('2026-12-21T12:00:30Z'));
    const restarted = create().approvals;
    expect(verify(restarted, used)).toEqual({ valid: false, reason: 'expired' });
    expect(verify(restarted, mint(restarted)).valid).toBe(true);
  });
});
