import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConnectorClient } from '@glassreef/core/lib/network/connectors-client';
import { edgeSession } from '@glassreef/core/lib/network/edge-session';
import { isEdgeManagedServer } from '@glassreef/core/lib/network/rest-client';
import {
  $activeServer,
  $edgeSignInError,
  $edgeWorkspaceRoles,
  $savedServers,
  completeEdgeSignInIfPending,
  launchDemoWorld,
  removeServer,
  signOutOfEdge,
  startEdgeSignIn,
  syncEdgeWorkspaces,
} from '@glassreef/core/store';
import { OnboardingScreen } from '@glassreef/ui/features/onboarding';
import { SettingsModal, WorkspaceMembersModal } from '@glassreef/ui/features/settings';

const ISSUER = 'https://id.example';
const AUDIENCE = 'glassreef-web-client';

function b64url(value: string): string {
  return btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/** An unsigned token is enough here: the browser never verifies signatures, the edge does. */
function fakeIdToken(claims: Record<string, unknown>): string {
  return `${b64url(JSON.stringify({ alg: 'RS256' }))}.${b64url(JSON.stringify(claims))}.sig`;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

interface FakeBackend {
  edgeOn: boolean;
  nonce: string;
  workspaces: Array<{ id: string; name: string; role: 'owner' | 'member' }>;
  acceptedInvites: string[];
  members: Array<{ userId: string; email: string; role: 'owner' | 'member' }>;
  memberWrites: string[];
  calls: Array<{ url: string; authorization: string | null; workspace: string | null }>;
}

function installBackend(): FakeBackend {
  const backend: FakeBackend = { edgeOn: true, nonce: '', workspaces: [], acceptedInvites: [], members: [], memberWrites: [], calls: [] };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      backend.calls.push({
        url,
        authorization: headers.get('authorization'),
        workspace: headers.get('x-glassreef-workspace'),
      });
      if (url === '/edge/v1/status') {
        return backend.edgeOn ? json({ edge: true, issuer: ISSUER, audience: AUDIENCE }) : json({ error: 'not_found' }, 404);
      }
      if (url === `${ISSUER}/.well-known/openid-configuration`) {
        return json({
          issuer: ISSUER,
          authorization_endpoint: `${ISSUER}/authorize`,
          token_endpoint: `${ISSUER}/token`,
        });
      }
      if (url === `${ISSUER}/token`) {
        const exp = Math.floor(Date.now() / 1000) + 3600;
        return json({
          id_token: fakeIdToken({ iss: ISSUER, aud: AUDIENCE, sub: 'user-1', exp, nonce: backend.nonce }),
          refresh_token: 'refresh-1',
        });
      }
      if (url === '/edge/v1/me') {
        return json({ user: { id: 'usr_1', email: 'user@example.com' }, workspaces: backend.workspaces });
      }
      if (url === '/edge/v1/invitations/accept') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { token: string };
        backend.acceptedInvites.push(body.token);
        return json({ workspace: { id: 'ws_invited', name: 'Invited', role: 'member' } });
      }
      const method = init?.method ?? 'GET';
      if (url === '/edge/v1/workspaces/ws_acme/members') return json({ members: backend.members });
      if (url === '/edge/v1/workspaces/ws_acme/invitations' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { email: string; role: string };
        backend.memberWrites.push(`invite ${body.email} ${body.role}`);
        return json(
          { id: 'inv_1', token: 'T'.repeat(43), email: body.email, role: body.role, expiresAt: '2027-01-01T00:00:00.000Z' },
          201,
        );
      }
      const memberMatch = /^\/edge\/v1\/workspaces\/ws_acme\/members\/(.+)$/.exec(url);
      if (memberMatch?.[1]) {
        const target = backend.members.find((m) => m.userId === memberMatch[1]);
        const owners = backend.members.filter((m) => m.role === 'owner').length;
        if (method === 'PATCH') {
          const role = (JSON.parse(String(init?.body ?? '{}')) as { role: 'owner' | 'member' }).role;
          if (target?.role === 'owner' && role === 'member' && owners === 1) return json({ error: 'last_owner' }, 409);
          backend.memberWrites.push(`role ${memberMatch[1]} ${role}`);
          if (target) target.role = role;
          return json({ ok: true });
        }
        if (method === 'DELETE') {
          backend.memberWrites.push(`remove ${memberMatch[1]}`);
          backend.members = backend.members.filter((m) => m.userId !== memberMatch[1]);
          if (memberMatch[1] === 'usr_1') backend.workspaces = backend.workspaces.filter((w) => w.id !== 'ws_acme');
          return json({ ok: true });
        }
      }
      // Anything aimed at Hermes fails fast; these tests are about sign-in, not the workspace.
      return json({ error: 'unavailable' }, 503);
    }),
  );
  return backend;
}

/** Runs the redirect out and back, leaving the browser on the provider's callback URL. */
async function redirectOutAndBack(backend: FakeBackend, startPath = '/'): Promise<void> {
  window.history.replaceState({}, '', startPath);
  let authorizeUrl = '';
  await startEdgeSignIn({ navigate: (url) => (authorizeUrl = url) });
  const q = new URL(authorizeUrl).searchParams;
  backend.nonce = q.get('nonce') ?? '';
  expect(q.get('redirect_uri')).toBe(`${window.location.origin}/`);
  window.history.replaceState({}, '', `/?code=one-time-code&state=${q.get('state') ?? ''}`);
}

describe('cloud sign-in in the web app', () => {
  let backend: FakeBackend;

  beforeEach(() => {
    backend = installBackend();
    window.history.replaceState({}, '', '/');
    sessionStorage.clear();
    $edgeSignInError.set(null);
  });

  afterEach(async () => {
    await signOutOfEdge();
    for (const server of $savedServers.get()) await removeServer(server.id);
    vi.unstubAllGlobals();
  });

  it('shows the sign-in card only when the relay runs the edge', async () => {
    const first = render(<OnboardingScreen mode="initial" appTitle="Acme" showDemoButton={false} />);
    await waitFor(() => expect(screen.getByTestId('cloud-sign-in-card')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    first.unmount();

    backend.edgeOn = false;
    render(<OnboardingScreen mode="initial" appTitle="Acme" showDemoButton={false} />);
    await waitFor(() => expect(backend.calls.filter((c) => c.url === '/edge/v1/status').length).toBe(2));
    expect(screen.queryByTestId('cloud-sign-in-card')).toBeNull();
  });

  it('does not ask the relay about the edge when the shell leaves cloud out', async () => {
    render(<OnboardingScreen mode="initial" appTitle="Acme" allowedModes={['sso', 'token']} showDemoButton={false} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(backend.calls.some((c) => c.url === '/edge/v1/status')).toBe(false);
    expect(screen.queryByTestId('cloud-sign-in-card')).toBeNull();
  });

  it('turns the redirect back into saved workspaces and cleans the address bar', async () => {
    backend.workspaces = [
      { id: 'ws_acme', name: 'Acme', role: 'owner' },
      { id: 'ws_beta', name: 'Beta', role: 'member' },
    ];
    await redirectOutAndBack(backend);

    expect(await completeEdgeSignInIfPending()).toBe('signed_in');
    expect(window.location.search).toBe('');
    expect(await edgeSession.isSignedIn()).toBe(true);

    const cloud = $savedServers.get().filter(isEdgeManagedServer);
    expect(cloud.map((s) => s.edgeWorkspaceId).sort()).toEqual(['ws_acme', 'ws_beta']);
    for (const server of cloud) {
      // Server ids stay local and random; the workspace id is only the relay address.
      expect(server.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(server.id).not.toBe(server.edgeWorkspaceId);
      expect(server.authType).toBe('cloud');
      expect(server.useRelay).toBe(true);
    }
    const active = $activeServer.get();
    expect(active?.edgeWorkspaceId).toBe('ws_acme');
    expect(Object.values($edgeWorkspaceRoles.get()).sort()).toEqual(['member', 'owner']);

    // Requests for the workspace went to the edge by workspace id, and no relay target was registered.
    expect(backend.calls.some((c) => c.url === '/api/relay/ws_acme/api/status' && c.authorization?.startsWith('Bearer '))).toBe(true);
    expect(backend.calls.some((c) => c.url.includes('/api/relay/targets'))).toBe(false);

    // A second pass over the same URL is not a callback any more.
    expect(await completeEdgeSignInIfPending()).toBe('not_a_callback');
  });

  it('shares one attempt between concurrent callers, since the code is single-use', async () => {
    backend.workspaces = [{ id: 'ws_acme', name: 'Acme', role: 'owner' }];
    await redirectOutAndBack(backend);
    const [a, b] = await Promise.all([completeEdgeSignInIfPending(), completeEdgeSignInIfPending()]);
    expect([a, b]).toEqual(['signed_in', 'signed_in']);
    expect(backend.calls.filter((c) => c.url === `${ISSUER}/token`)).toHaveLength(1);
  });

  it('removes workspaces the user no longer belongs to and keeps the rest', async () => {
    backend.workspaces = [
      { id: 'ws_acme', name: 'Acme', role: 'owner' },
      { id: 'ws_beta', name: 'Beta', role: 'member' },
    ];
    await redirectOutAndBack(backend);
    await completeEdgeSignInIfPending();
    const keptId = $savedServers.get().find((s) => s.edgeWorkspaceId === 'ws_acme')?.id;

    backend.workspaces = [{ id: 'ws_acme', name: 'Acme Renamed', role: 'member' }];
    const after = await syncEdgeWorkspaces();
    expect(after.map((s) => [s.id, s.edgeWorkspaceId, s.name])).toEqual([[keptId, 'ws_acme', 'Acme Renamed']]);
    expect($edgeWorkspaceRoles.get()).toEqual({ [String(keptId)]: 'member' });
  });

  it('explains when the account has no workspace', async () => {
    await redirectOutAndBack(backend);
    expect(await completeEdgeSignInIfPending()).toBe('no_workspace');
    expect($edgeSignInError.get()).toMatch(/does not belong to a workspace/);
    expect($savedServers.get().filter(isEdgeManagedServer)).toEqual([]);

    render(<OnboardingScreen mode="initial" appTitle="Acme" showDemoButton={false} />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/does not belong to a workspace/));
  });

  it('carries an invitation link through sign-in and removes it from the address bar', async () => {
    const token = 'A'.repeat(43);
    backend.workspaces = [{ id: 'ws_invited', name: 'Invited', role: 'member' }];
    window.history.replaceState({}, '', `/?invite=${token}`);
    let authorizeUrl = '';
    await startEdgeSignIn({ navigate: (url) => (authorizeUrl = url) });
    const q = new URL(authorizeUrl).searchParams;
    backend.nonce = q.get('nonce') ?? '';
    // The invitation is not sent to the identity provider.
    expect(authorizeUrl).not.toContain(token);
    window.history.replaceState({}, '', `/?invite=${token}&code=c&state=${q.get('state') ?? ''}`);

    expect(await completeEdgeSignInIfPending()).toBe('signed_in');
    expect(backend.acceptedInvites).toEqual([token]);
    expect(window.location.search).toBe('');
    expect(sessionStorage.getItem('glassreef.edge.pendingInvite')).toBeNull();
  });

  it('records a failed sign-in and still strips the one-time code', async () => {
    await redirectOutAndBack(backend);
    backend.nonce = 'nonce-from-another-browser';
    await expect(completeEdgeSignInIfPending()).rejects.toThrow(/does not match this browser/);
    expect(window.location.search).toBe('');
    expect(await edgeSession.isSignedIn()).toBe(false);
  });

  it('adds edge headers to connector calls only while a cloud workspace is active', async () => {
    backend.workspaces = [{ id: 'ws_acme', name: 'Acme', role: 'owner' }];
    await redirectOutAndBack(backend);
    await completeEdgeSignInIfPending();

    const seen: Array<{ authorization: string | null; workspace: string | null; tenant: string | null }> = [];
    const capture: typeof fetch = async (_input, init) => {
      const headers = new Headers(init?.headers);
      seen.push({
        authorization: headers.get('authorization'),
        workspace: headers.get('x-glassreef-workspace'),
        tenant: headers.get('x-glassreef-tenant-id'),
      });
      return json({ connectors: [] });
    };
    const client = new ConnectorClient({ fetchImpl: capture, tenantId: 'spoofed-tenant' });
    await client.listConnectors();
    expect(seen[0]?.authorization).toBe(`Bearer ${await edgeSession.getIdToken()}`);
    expect(seen[0]?.workspace).toBe('ws_acme');

    await launchDemoWorld();
    await client.listConnectors();
    expect(seen[1]).toEqual({ authorization: null, workspace: null, tenant: 'spoofed-tenant' });
  });

  it('signs out by removing the session and every cloud workspace', async () => {
    backend.workspaces = [{ id: 'ws_acme', name: 'Acme', role: 'owner' }];
    await redirectOutAndBack(backend);
    await completeEdgeSignInIfPending();
    await signOutOfEdge();
    expect(await edgeSession.isSignedIn()).toBe(false);
    expect($savedServers.get().filter(isEdgeManagedServer)).toEqual([]);
    expect($edgeWorkspaceRoles.get()).toEqual({});
  });

  describe('members and sign-out', () => {
    async function signedInAs(role: 'owner' | 'member') {
      backend.workspaces = [{ id: 'ws_acme', name: 'Acme', role }];
      backend.members = [
        { userId: 'usr_1', email: 'user@example.com', role },
        { userId: 'usr_2', email: 'colleague@example.com', role: role === 'owner' ? 'member' : 'owner' },
      ];
      await redirectOutAndBack(backend);
      await completeEdgeSignInIfPending();
      const server = $savedServers.get().find((s) => s.edgeWorkspaceId === 'ws_acme');
      if (!server) throw new Error('workspace was not saved');
      return server;
    }

    it('lets an owner change roles, remove a member after confirming, and create an invitation link', async () => {
      const server = await signedInAs('owner');
      render(<WorkspaceMembersModal server={server} onOpenChange={() => undefined} />);
      await waitFor(() => expect(screen.getAllByTestId('workspace-member-row')).toHaveLength(2));
      expect(screen.getByText('You')).toBeTruthy();

      fireEvent.change(screen.getByLabelText('Role for colleague@example.com'), { target: { value: 'owner' } });
      await waitFor(() => expect(backend.memberWrites).toContain('role usr_2 owner'));
      fireEvent.change(screen.getByLabelText('Role for colleague@example.com'), { target: { value: 'member' } });
      await waitFor(() => expect(backend.memberWrites).toContain('role usr_2 member'));

      // Demoting the only owner is refused by the edge and explained.
      fireEvent.change(screen.getByLabelText('Role for user@example.com'), { target: { value: 'member' } });
      await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/at least one owner/));

      fireEvent.change(screen.getByLabelText('Email address to invite'), { target: { value: 'new@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create invitation' }));
      const panel = await screen.findByTestId('invitation-link-panel');
      const link = within(panel).getByLabelText<HTMLInputElement>('Invitation link').value;
      expect(link).toBe(`${window.location.origin}/?invite=${'T'.repeat(43)}`);
      expect(backend.memberWrites).toContain('invite new@example.com member');

      // Removing takes two clicks.
      fireEvent.click(screen.getByRole('button', { name: 'Remove colleague@example.com' }));
      expect(backend.memberWrites.some((w) => w.startsWith('remove'))).toBe(false);
      fireEvent.click(screen.getByRole('button', { name: 'Confirm remove' }));
      await waitFor(() => expect(screen.getAllByTestId('workspace-member-row')).toHaveLength(1));
      expect(backend.memberWrites).toContain('remove usr_2');
    });

    it('shows a member the list with no owner controls, and lets them leave', async () => {
      const server = await signedInAs('member');
      let closed = false;
      render(<WorkspaceMembersModal server={server} onOpenChange={(open) => (closed = !open)} />);
      await waitFor(() => expect(screen.getAllByTestId('workspace-member-row')).toHaveLength(2));
      expect(screen.queryByLabelText('Email address to invite')).toBeNull();
      expect(screen.queryByLabelText('Role for colleague@example.com')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Remove colleague@example.com' })).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm leave' }));
      await waitFor(() => expect($savedServers.get().filter(isEdgeManagedServer)).toEqual([]));
      expect(backend.memberWrites).toEqual(['remove usr_1']);
      expect(closed).toBe(true);
    });

    it('offers Members and Sign out in settings for a cloud workspace, and not the remove or headers buttons', async () => {
      await signedInAs('owner');
      render(<SettingsModal open onOpenChange={() => undefined} />);
      const account = await screen.findByTestId('cloud-account-row');
      expect(within(account).getByText('user@example.com')).toBeTruthy();
      expect(screen.getByText('Cloud workspace · owner')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Members' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Remove server Acme' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Headers' })).toBeNull();

      fireEvent.click(within(account).getByRole('button', { name: 'Sign out' }));
      expect(await edgeSession.isSignedIn()).toBe(true);
      fireEvent.click(within(account).getByRole('button', { name: 'Confirm sign out' }));
      await waitFor(async () => expect(await edgeSession.isSignedIn()).toBe(false));
      await waitFor(() => expect($savedServers.get().filter(isEdgeManagedServer)).toEqual([]));
    });
  });
});
