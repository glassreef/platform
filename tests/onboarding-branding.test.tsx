import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GlassReefBlueprint } from '@glassreef/core/lib/blueprint/blueprint';
import { hermesDb } from '@glassreef/core/lib/db/database';
import {
  clearCustomDemoPresets,
  listVisibleDemoPresets,
  registerBlueprintDemoWorld,
} from '@glassreef/core/lib/demo/demo-catalog';
import { extractLibraryItemsFromMessages } from '@glassreef/core/lib/library/library-extractor';
import {
  PKCE_BROADCAST_CHANNEL,
  computeBearerExpiresAtMs,
  pollRelayPkceFlow,
} from '@glassreef/core/lib/network/pkce-auth';
import { HermesRestClient } from '@glassreef/core/lib/network/rest-client';
import { WebCredentialVault } from '@glassreef/core/lib/security/credential-vault';
import { $activeServer, $connectionState, launchDemoWorld } from '@glassreef/core/store';
import { TranscriptMessageList } from '@glassreef/ui/features/chats/TranscriptMessageList';
import {
  OnboardingScreen,
  ServerSecurityModal,
} from '@glassreef/ui/features/onboarding';
import { KanbanBoardView } from '@glassreef/ui/features/work';
import { ConnectionStatusPill } from '@glassreef/ui/shell/ConnectionStatusPill';
import { DemoModeBanner } from '@glassreef/ui/shell/DemoModeBanner';
import { SessionExpiredBanner } from '@glassreef/ui/shell/SessionExpiredBanner';
import {
  applyThemePack,
  buildBrandAccentScale,
  clearBrandAccent,
} from '@glassreef/ui/theme/theme-packs';
import { PkceLoopbackBroker } from '../packages/glassreef-relay/src/pkce-loopback';

afterEach(() => {
  clearCustomDemoPresets();
  clearBrandAccent();
});

describe('Tier-3 Brand-Configurable OnboardingScreen & ServerSecurityModal', () => {
  it('renders custom appTitle, appSubtitle, vector emblem fallback (no broken /icons/hermes-icon.png), and hides Demo Mode footer when showDemoButton=false', () => {
    const { container } = render(
      <OnboardingScreen
        mode="initial"
        appTitle="Lemon Juice Labs"
        appSubtitle="Sign in to your citrus formulation cluster."
        allowedModes={['sso', 'token']}
        showDemoButton={false}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Lemon Juice Labs' })).toBeTruthy();
    expect(screen.getByText('Sign in to your citrus formulation cluster.')).toBeTruthy();
    expect(screen.queryByText('Try Demo Mode')).toBeNull();
    // Standalone vertical apps without logoUrl render a branded initial badge instead of /icons/hermes-icon.png
    expect(container.querySelector('img[src="/icons/hermes-icon.png"]')).toBeNull();
    expect(screen.queryByText('Setup Guide')).toBeNull();
  });

  it('registers & launches a domain-native Blueprint Demo World with zero GlassReef Software Factory leakage and brandAccent CSS tokens', async () => {
    const lemonBlueprint: GlassReefBlueprint = {
      apiVersion: 'glassreef.dev/v1',
      kind: 'Blueprint',
      metadata: {
        id: 'lemon-juice-labs',
        name: 'Lemon Juice Labs',
        description: 'Autonomous citrus formulation & QA lab.',
        defaultDemoPresetId: 'demo-lemon-juice-labs',
      },
      hermesBackend: {
        profiles: [
          {
            name: 'citrus-director',
            displayName: 'Citrus Director',
            role: 'orchestrator',
            primaryOrchestrator: true,
            skills: ['batch-routing', 'brix-audit'],
          },
          {
            name: 'flavor-chemist',
            displayName: 'Flavor Chemist',
            role: 'worker',
            skills: ['acidity-titration'],
          },
        ],
        boards: [
          {
            slug: 'formulation-bench',
            name: 'Formulation Bench',
            primary: true,
            columns: ['triage', 'ready', 'running', 'review', 'blocked', 'done'],
          },
        ],
        rooms: [
          {
            id: 'tasting-bridge',
            title: 'Tasting & QC Bridge',
            members: ['citrus-director', 'flavor-chemist'],
          },
        ],
        routines: [
          {
            name: 'Hourly Brix Drift Sweep',
            schedule: '0 * * * *',
            targetProfile: 'citrus-director',
          },
        ],
      },
      uiComposition: {
        themePack: 'glassreef-industrial',
        brandAccent: '#eab308',
        entrySurface: 'kanban-command-center',
      },
    };

    applyThemePack('glassreef-industrial', { brandAccent: lemonBlueprint.uiComposition.brandAccent });
    expect(document.documentElement.style.getPropertyValue('--glassreef-brand-500')).toBe('#eab308');

    const preset = registerBlueprintDemoWorld(lemonBlueprint);
    expect(preset.id).toBe('demo-lemon-juice-labs');
    expect(listVisibleDemoPresets().map((p) => p.id)).toEqual(['demo-lemon-juice-labs']);

    await launchDemoWorld('demo-lemon-juice-labs');
    expect($activeServer.get()?.id).toBe('demo-lemon-juice-labs');
    expect($activeServer.get()?.name).toBe('Lemon Juice Labs');

    const tasks = await hermesDb.kanbanTasks
      .where('serverId')
      .equals('demo-lemon-juice-labs')
      .toArray();
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((t) => t.boardSlug === 'formulation-bench')).toBe(true);
    expect(tasks.some((t) => t.title.includes('SPEC-RULE-GATE'))).toBe(false);

    const crons = await hermesDb.cronJobs
      .where('serverId')
      .equals('demo-lemon-juice-labs')
      .toArray();
    expect(crons.map((c) => c.name)).toEqual(['Hourly Brix Drift Sweep']);

    // DemoModeBanner hides "Switch Demo" when only the vertical's own Demo World is visible
    render(<DemoModeBanner onSwitchDemo={() => {}} onConnectServer={() => {}} />);
    expect(screen.getByText('Demo · Lemon Juice Labs')).toBeTruthy();
    expect(screen.queryByText('Switch Demo')).toBeNull();
  });

  it('converts Unix-second expires_at to milliseconds and wakes pollRelayPkceFlow immediately on BroadcastChannel callback', async () => {
    expect(computeBearerExpiresAtMs({ expires_at: 1_797_600_000 })).toBe(1_797_600_000_000);
    expect(computeBearerExpiresAtMs({ expires_at: 1_797_600_000_000 })).toBe(1_797_600_000_000);

    let pollCount = 0;
    const fakeFetch: typeof fetch = vi.fn(async () => {
      pollCount += 1;
      const body =
        pollCount === 1
          ? { status: 'pending' }
          : { status: 'complete', code: 'gw-code-123', state: 'st-abc' };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const startMs = Date.now();
    const pollPromise = pollRelayPkceFlow('flow-1', 'st-abc', {
      fetchImpl: fakeFetch,
      pollIntervalMs: 60_000, // Would take 60s without BroadcastChannel wakeup!
    });

    await waitFor(() => expect(pollCount).toBe(1));
    const sender = new BroadcastChannel(PKCE_BROADCAST_CHANNEL);
    sender.postMessage({ type: 'glassreef-pkce-complete', success: true, state: 'st-abc' });
    sender.close();

    const result = await pollPromise;
    expect(result).toEqual({ code: 'gw-code-123', state: 'st-abc' });
    expect(Date.now() - startMs).toBeLessThan(2_000);

    // Also verify PkceLoopbackBroker ephemeral listener emits BroadcastChannel script
    const broker = new PkceLoopbackBroker();
    try {
      const started = await broker.startFlow({
        baseUrl: 'https://hermes.example.com',
        codeChallenge: 'cc_test_123',
        state: 'st-ephemeral',
      });
      expect(started.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
      const cbRes = await fetch(`${started.redirectUri}?code=code99&state=st-ephemeral`);
      const html = await cbRes.text();
      expect(html).toContain('glassreef-pkce-callback');
      expect(broker.pollFlow(started.flowId)).toEqual({
        status: 'complete',
        code: 'code99',
        state: 'st-ephemeral',
      });
    } finally {
      await broker.closeAll();
    }
  });

  it('hides Web mTLS controls by default and shows them only when showMtlsControls=true', () => {
    const onSave = vi.fn();
    const { rerender } = render(
      <ServerSecurityModal
        open={true}
        onOpenChange={() => {}}
        initialHeaders={{}}
        relayActive={true}
        onSave={onSave}
      />,
    );

    expect(screen.getByText('Proxy Headers')).toBeTruthy();
    expect(screen.queryByText(/Local Relay mTLS & Custom Root CA/i)).toBeNull();
    expect(screen.queryByText('.p12 / .pfx')).toBeNull();

    rerender(
      <ServerSecurityModal
        open={true}
        onOpenChange={() => {}}
        initialHeaders={{}}
        relayActive={true}
        showMtlsControls={true}
        onSave={onSave}
      />,
    );

    expect(screen.getByText(/Local Relay mTLS & Custom Root CA/i)).toBeTruthy();
    expect(screen.getByText('.p12 / .pfx')).toBeTruthy();
    expect(screen.getByText('PEM Cert + Key')).toBeTruthy();

    fireEvent.click(screen.getByText('PEM Cert + Key'));
    fireEvent.change(screen.getByLabelText('Client certificate PEM'), {
      target: { value: '-----BEGIN CERTIFICATE-----\nCERTDATA\n-----END CERTIFICATE-----' },
    });
    fireEvent.change(screen.getByLabelText('Client private key PEM'), {
      target: { value: '-----BEGIN PRIVATE KEY-----\nKEYDATA\n-----END PRIVATE KEY-----' },
    });
    fireEvent.change(screen.getByLabelText('Custom Root CA PEM'), {
      target: { value: '-----BEGIN CERTIFICATE-----\nCADATA\n-----END CERTIFICATE-----' },
    });
    fireEvent.click(screen.getByText('Save Security Settings'));

    expect(onSave).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        certPem: '-----BEGIN CERTIFICATE-----\nCERTDATA\n-----END CERTIFICATE-----',
        keyPem: '-----BEGIN PRIVATE KEY-----\nKEYDATA\n-----END PRIVATE KEY-----',
        caPem: '-----BEGIN CERTIFICATE-----\nCADATA\n-----END CERTIFICATE-----',
      }),
    );

    rerender(
      <ServerSecurityModal
        open={true}
        onOpenChange={() => {}}
        initialHeaders={{}}
        relayActive={false}
        showMtlsControls={true}
        onSave={onSave}
      />,
    );
    expect(screen.getByText(/Static Cloud PWA Mode — Browser OS-Managed Certificates/i)).toBeTruthy();
  });

  it('auto-recovers password session across relay restart (404/401) and triggers SessionExpiredBanner + ConnectionStatusPill on unrecoverable 401', async () => {
    const vault = new WebCredentialVault('ks_test_relogin', 'vault_test_relogin');
    await vault.saveCredentials('srv-live-1', {
      username: 'admin',
      password: 'secret-password',
    });

    let cookieRestored = false;
    let targetRegistered = false;
    const unauthorizedEvents: string[] = [];

    const fakeFetch: typeof fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url === '/api/relay/targets') {
        targetRegistered = true;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.endsWith('/auth/password-login')) {
        cookieRestored = true;
        return new Response(JSON.stringify({ ok: true, next: '/' }), { status: 200 });
      }
      if (url.endsWith('/api/plugins/kanban/boards')) {
        if (!targetRegistered) {
          return new Response(JSON.stringify({ error: 'unknown_target' }), { status: 404 });
        }
        if (!cookieRestored) {
          return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
        }
        return new Response(JSON.stringify({ current: 'main', boards: [{ slug: 'main', name: 'Main' }] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
    });

    const client = new HermesRestClient({
      fetchImpl: fakeFetch,
      vault,
      onUnauthorized: (id) => unauthorizedEvents.push(id),
    });

    const boards = await client.listKanbanBoards({
      id: 'srv-live-1',
      baseUrl: 'https://hermes.example.com',
      useRelay: true,
      authType: 'password',
    });
    expect(boards.current).toBe('main');
    expect(targetRegistered).toBe(true);
    expect(cookieRestored).toBe(true);
    expect(unauthorizedEvents).toEqual([]);

    // Now test unrecoverable 401 -> fires onUnauthorized & surfaces SessionExpiredBanner + ConnectionStatusPill
    await vault.deleteCredentials('srv-expired-2');
    const unauthRes = await client.withValidBearerRetry(
      { id: 'srv-expired-2', baseUrl: 'https://hermes.example.com', useRelay: false },
      '/api/sessions',
    );
    expect(unauthRes.status).toBe(401);
    expect(unauthorizedEvents).toEqual(['srv-expired-2']);

    $activeServer.set({
      id: 'srv-expired-2',
      name: 'Lemon Live Gateway',
      baseUrl: 'https://hermes.example.com',
      isActive: true,
      isDemo: false,
      authRequired: true,
      authType: 'password',
      useRelay: true,
      createdAt: Date.now(),
    });
    $connectionState.set('session_expired');

    render(
      <div>
        <ConnectionStatusPill />
        <SessionExpiredBanner />
      </div>,
    );
    expect(screen.getByText('Session Expired · Sign In')).toBeTruthy();
    expect(screen.getByTestId('session-expired-banner')).toBeTruthy();
    expect(screen.getByText('Re-authenticate')).toBeTruthy();
  });

  it('prevents duplicate attachment keys across profiles, suppresses empty tool-only headers, and darkens bright brandAccent for Light WCAG AA', () => {
    const sharedAttachmentMsg = [
      {
        role: 'assistant',
        content: 'MEDIA:~/.hermes/attachments/web-8d57c36b6fd53e11-deep-research-report.md',
      },
    ];
    const itemsA = extractLibraryItemsFromMessages(sharedAttachmentMsg, {
      profileName: 'default',
      sessionKey: 'room-war',
      sessionTitle: 'War Room',
    });
    const itemsB = extractLibraryItemsFromMessages(sharedAttachmentMsg, {
      profileName: 'content-worker',
      sessionKey: 'room-war',
      sessionTitle: 'War Room',
    });
    expect(itemsA[0]?.id).toBeTruthy();
    expect(itemsA[0]?.id).not.toBe(itemsB[0]?.id);

    // Bright gold (#eab308) gets dark ink (#0b0b0d) and deep Light-mode step 700
    const goldScale = buildBrandAccentScale('#eab308');
    expect(goldScale?.fg).toBe('#0b0b0d');
    expect(goldScale?.['700']).toBe('#7a5d04');

    // Tool-only assistant turn suppresses empty Copy/Speak header, and duplicate @file: paths never emit duplicate React keys
    const errSpy = vi.spyOn(console, 'error');
    render(
      <TranscriptMessageList
        profileName="strategist"
        sessionKey="s-1"
        messages={[
          {
            serverId: 'srv-1',
            profileName: 'strategist',
            conversationKey: 's-1',
            rowId: 'm-user-1',
            role: 'user',
            content:
              'Compare @file:.hermes/attachments/web-8d57c36b6fd53e11-deep-research-report.md and @file:.hermes/attachments/web-8d57c36b6fd53e11-deep-research-report.md',
            createdAt: 999,
          },
          {
            serverId: 'srv-1',
            profileName: 'strategist',
            conversationKey: 's-1',
            rowId: 'm-empty-asst',
            role: 'assistant',
            content: '   ',
            createdAt: 1_000,
          },
          {
            serverId: 'srv-1',
            profileName: 'strategist',
            conversationKey: 's-1',
            rowId: 'm-tool-1',
            role: 'tool',
            toolName: 'tool_search',
            content: '{"hits":3}',
            createdAt: 1_001,
          },
        ]}
        pendingDecisions={[]}
        pendingConnections={[]}
      />,
    );
    expect(screen.getByText('Used tool_search')).toBeTruthy();
    expect(screen.queryByText('Copy')).toBeNull();
    expect(screen.queryByText('Speak')).toBeNull();
    expect(
      errSpy.mock.calls.some((args) => args.join(' ').includes('Encountered two children with the same key')),
    ).toBe(false);
    errSpy.mockRestore();

    // KanbanBoardView supports custom newCardLabel
    render(<KanbanBoardView newCardLabel="Analyze Ticker" />);
    expect(screen.getByText('Analyze Ticker')).toBeTruthy();
  });
});
