// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SavedServerRow } from '../packages/glassreef-core/src/lib/db/schema';
import { cloudStudioClient } from '../packages/glassreef-core/src/lib/network/cloud-studio-client';
import { $activeServer } from '../packages/glassreef-core/src/store/servers-store';
import { RemoteMcpPanel } from '../packages/glassreef-ui/src/features/companions/RemoteMcpPanel';

const LIVE_SERVER: SavedServerRow = {
  id: 'srv-live-1',
  name: 'Local Reef',
  baseUrl: 'http://localhost:8080',
  isActive: true,
  isDemo: false,
  authRequired: false,
  authType: 'none',
  useRelay: false,
  createdAt: 1,
};

describe('RemoteMcpPanel', () => {
  afterEach(() => {
    cleanup();
    $activeServer.set(null);
    vi.restoreAllMocks();
  });

  it('loads catalog, filters by category, and registers a custom Bearer MCP with probe', async () => {
    $activeServer.set(LIVE_SERVER);

    vi.spyOn(cloudStudioClient, 'listRemoteMcpCatalog').mockResolvedValue([
      {
        name: 'notion',
        label: 'Notion',
        category: 'Knowledge & Docs',
        description: 'Pages & databases',
        url: 'https://mcp.notion.com/mcp',
        authMode: 'oauth2',
        requiresOAuth: true,
      },
      {
        name: 'cloudflare',
        label: 'Cloudflare',
        category: 'Cloud & Infrastructure',
        description: 'Workers & bindings',
        url: 'https://bindings.mcp.cloudflare.com/mcp',
        authMode: 'oauth2',
        requiresOAuth: true,
      },
    ]);
    vi.spyOn(cloudStudioClient, 'listRemoteMcpServers').mockResolvedValue([]);
    vi.spyOn(cloudStudioClient, 'listRemoteMcpTools').mockResolvedValue([]);

    const regSpy = vi.spyOn(cloudStudioClient, 'registerRemoteMcpServer').mockResolvedValue({ ok: true });
    const testSpy = vi.spyOn(cloudStudioClient, 'testRemoteMcpServer').mockResolvedValue({
      ok: true,
      server: 'my-k8s',
      url: 'https://k8s.example.com/mcp',
      authMode: 'bearer',
      statusCode: 200,
      latencyMs: 42,
      toolCount: 5,
      toolsPreview: ['list_pods'],
      authRequired: false,
      error: null,
    });

    render(<RemoteMcpPanel active />);

    await waitFor(() => {
      expect(screen.getByText('Notion')).toBeTruthy();
      expect(screen.getByText('Cloudflare')).toBeTruthy();
    });

    // Filter to Cloud & Infrastructure
    fireEvent.click(screen.getByRole('button', { name: 'Cloud & Infrastructure' }));
    expect(screen.queryByText('Notion')).toBeNull();
    expect(screen.getByText('Cloudflare')).toBeTruthy();

    // Fill custom Bearer MCP form
    fireEvent.change(screen.getByLabelText('Custom MCP server name'), {
      target: { value: 'my-k8s' },
    });
    fireEvent.change(screen.getByLabelText('Custom MCP server URL'), {
      target: { value: 'https://k8s.example.com/mcp' },
    });
    fireEvent.change(screen.getByLabelText('Custom MCP auth mode'), {
      target: { value: 'bearer' },
    });
    fireEvent.change(screen.getByLabelText('Bearer token or API key'), {
      target: { value: 'tok_secret_123' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Register & Test' }));

    await waitFor(() => {
      expect(regSpy).toHaveBeenCalledWith(LIVE_SERVER, {
        name: 'my-k8s',
        url: 'https://k8s.example.com/mcp',
        authMode: 'bearer',
        bearerToken: 'tok_secret_123',
      });
      expect(testSpy).toHaveBeenCalledWith(LIVE_SERVER, 'my-k8s');
    });
  });

  it('supports testing, toggling, and deleting a registered remote MCP server', async () => {
    $activeServer.set(LIVE_SERVER);

    vi.spyOn(cloudStudioClient, 'listRemoteMcpCatalog').mockResolvedValue([]);
    vi.spyOn(cloudStudioClient, 'listRemoteMcpServers').mockResolvedValue([
      {
        name: 'custom-bridge',
        url: 'https://bridge.example.com/mcp',
        authMode: 'headers',
        enabled: true,
        connected: true,
        headerKeys: ['X-API-Key'],
      },
    ]);
    vi.spyOn(cloudStudioClient, 'listRemoteMcpTools').mockResolvedValue([]);
    const updateSpy = vi.spyOn(cloudStudioClient, 'updateRemoteMcpServer').mockResolvedValue({ ok: true });
    const deleteSpy = vi.spyOn(cloudStudioClient, 'deleteRemoteMcpServer').mockResolvedValue({ ok: true, deleted: true });

    render(<RemoteMcpPanel active />);

    await waitFor(() => {
      expect(screen.getByText('custom-bridge')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Disable' }));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(LIVE_SERVER, 'custom-bridge', { enabled: false });
    });

    fireEvent.click(screen.getByLabelText('Remove custom-bridge'));
    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith(LIVE_SERVER, 'custom-bridge');
    });
  });
});
