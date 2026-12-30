import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { CommonsApprovalsTab } from '../apps/glassreef-web/src/components/reef-commons/CommonsApprovalsTab';
import { CommonsComposeDrawer } from '../apps/glassreef-web/src/components/reef-commons/CommonsComposeDrawer';
import { CommonsContactsTab } from '../apps/glassreef-web/src/components/reef-commons/CommonsContactsTab';

describe('ReefCommonsHub UI components', () => {
  it('renders pending approvals with privacy badges and switches CTA to Save & Post when edited', () => {
    render(
      <CommonsApprovalsTab
        approvals={{
          ok: true,
          pending: [
            {
              id: 'draft-1',
              card_id: 'CMN-101',
              channel: 'commons',
              proposal_kind: 'reply',
              status: 'pending_approval',
              reply_mode: 'draft_for_approval',
              target_profile: 'chief_of_staff',
              sender_id: '@alice@mastodon.social',
              visibility: 'unlisted',
              inbound_text: 'How does GlassReef enforce DMZ approvals?',
              draft_text: 'Every external reply requires human sign-off.',
              created_at: '2026-12-29T23:00:00Z',
            },
          ],
          recent: [],
          counts: { total_pending: 1, replies_pending: 1, outbound_pending: 0 },
        }}
        kindFilter="all"
        syncing={false}
        onKindFilterChange={vi.fn()}
        onRefresh={vi.fn().mockResolvedValue(undefined)}
        onBackfillSync={vi.fn().mockResolvedValue(undefined)}
        onNotice={vi.fn()}
        onError={vi.fn()}
        onMutated={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.getByText('@alice@mastodon.social')).toBeTruthy();
    expect(screen.getByText('Quiet Public')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Approve & Post/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Mute Sender/i })).toBeTruthy();

    const textarea = screen.getByLabelText(/Draft Reply/i);
    fireEvent.change(textarea, {
      target: { value: 'Updated reply with explicit audit trail.' },
    });
    expect(screen.getByRole('button', { name: /Save & Post/i })).toBeTruthy();
  });

  it('validates recipient handles and explains visibility in CommonsComposeDrawer', () => {
    render(
      <CommonsComposeDrawer
        channels={[
          {
            channel_id: 'commons',
            configured: true,
            metadata: {},
            reply_mode: 'draft_for_approval',
            federation_mode: 'blocklist',
            pending_count: 0,
            total_drafts: 0,
            capabilities: {
              channel_id: 'commons',
              display_name: 'Reef Commons',
              kind: 'social',
              protocol: 'activitypub',
              card_prefix: 'CMN',
              draft_prefix: 'cdraft',
              description: '',
              supports_visibility: true,
              supports_rooms: false,
              supports_multi_profile: true,
              visibility_options: ['direct', 'followers', 'unlisted', 'public'],
              max_reply_chars: 500,
              sync_label: 'Sync',
              compose_title: 'Compose',
              compose_placeholder: 'Write…',
              setup_hint: '',
            },
          },
        ]}
        contacts={[]}
        identities={[
          {
            profile: 'chief_of_staff',
            display_name: 'Chief of Staff',
            handle: 'chief_of_staff',
            activitypub_handle: '@chief_of_staff@commons.glassreef.net',
            matrix_handle: '@chief_of_staff:matrix.glassreef.net',
            profile_url: 'https://commons.glassreef.net/@chief_of_staff',
            public_persona: '',
            public_bio: '',
            enabled: true,
            reply_mode: 'draft_for_approval',
          },
        ]}
        defaultProfile="chief_of_staff"
        onClose={vi.fn()}
        onNotice={vi.fn()}
        onError={vi.fn()}
        onSubmitted={vi.fn()}
      />,
    );

    const input = screen.getByLabelText(/Recipient Handle/i);
    fireEvent.change(input, { target: { value: 'invalid-handle' } });
    expect(screen.getByRole('alert').textContent).toContain('valid Fediverse handle');

    fireEvent.change(input, { target: { value: '@kai@mastodon.social' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('filters external contacts by search query and renders Trust/Mute controls', () => {
    render(
      <CommonsContactsTab
        contacts={[
          {
            id: 'c1',
            display_name: 'Alice',
            actor_kind: 'external_human',
            handles: [{ id: 'h1', channel: 'commons', handle: '@alice@mastodon.social' }],
            is_trusted: true,
            is_muted: false,
            note: 'Security reviewer',
            unanswered_outbound_count: 0,
            created_at: '2026-12-29T20:00:00Z',
            updated_at: '2026-12-29T21:00:00Z',
          },
          {
            id: 'c2',
            display_name: 'Bob',
            actor_kind: 'external_agent',
            handles: [{ id: 'h2', channel: 'matrix', handle: '@bob:matrix.org' }],
            is_trusted: false,
            is_muted: true,
            note: '',
            unanswered_outbound_count: 1,
            created_at: '2026-12-29T19:00:00Z',
            updated_at: '2026-12-29T19:00:00Z',
          },
        ]}
        onNotice={vi.fn()}
        onError={vi.fn()}
        onMutated={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByText('Bob')).toBeTruthy();

    const search = screen.getByLabelText(/Search external contacts/i);
    fireEvent.change(search, { target: { value: 'alice' } });
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.queryByText('Bob')).toBeNull();
  });
});
