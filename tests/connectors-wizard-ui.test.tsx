// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  $connectors,
  $connectorsAvailable,
  $connectorsSandboxMode,
  resetConnectorsStore,
} from '../packages/glassreef-core/src/store/connectors-store';
import { ReconnectBanner } from '../packages/glassreef-ui/src/shell/ReconnectBanner';

describe('ReconnectBanner UI', () => {
  afterEach(() => {
    cleanup();
    resetConnectorsStore();
    vi.restoreAllMocks();
  });

  it('renders nothing when no connectors require reauth', () => {
    $connectors.set([
      {
        provider: 'google_gmail',
        displayName: 'Business Gmail',
        authType: 'oauth2_pkce',
        status: 'connected',
        connectionId: 'conn_1',
        accountLabel: 'owner@studio.example',
        grantedScopes: ['gmail.readonly'],
        lastRefreshedAt: null,
        lastErrorCode: null,
      },
    ]);
    const { container } = render(<ReconnectBanner />);
    expect(container.textContent).toBe('');
  });

  it('renders an actionable alert for needs_reauth connectors and opens OAuth URL on click', async () => {
    $connectorsAvailable.set(true);
    $connectorsSandboxMode.set(true);
    $connectors.set([
      {
        provider: 'etsy',
        displayName: 'Etsy Shop',
        authType: 'oauth2_pkce',
        status: 'needs_reauth',
        connectionId: 'conn_2',
        accountLabel: 'Craft Studio',
        grantedScopes: ['shops_r'],
        lastRefreshedAt: null,
        lastErrorCode: 'invalid_grant',
      },
    ]);

    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          authorizeUrl: 'http://127.0.0.1:3100/sandbox/authorize?provider=etsy',
          state: 'st_1',
          sandbox: true,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    render(<ReconnectBanner />);
    expect(screen.getByRole('alert').textContent).toContain('Etsy Shop');

    fireEvent.click(screen.getByRole('button', { name: /Reconnect Etsy Shop/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/connectors/etsy/oauth/start',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(openSpy).toHaveBeenCalledWith(
        'http://127.0.0.1:3100/sandbox/authorize?provider=etsy',
        '_blank',
        'noopener,noreferrer',
      );
    });
  });
});
