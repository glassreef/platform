import { describe, expect, it, vi } from 'vitest';

import {
  HermesRestClient,
  HttpStatusError,
  PINNED_HERMES_TAG,
  checkHermesVersionCompatibility,
} from '@glassreef/core/lib/network/rest-client';
import type { SavedServerRow } from '@glassreef/core/lib/db/schema';

const LIVE_SERVER: SavedServerRow = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Mac Mini v1.0.6',
  baseUrl: 'https://hermes.example.com',
  isActive: true,
  isDemo: false,
  authRequired: false,
  authType: 'none',
  useRelay: false,
  createdAt: 1,
};

describe('Hermes v1.0.7 Wire Contract Alignment', () => {
  it('verifies supported Hermes server version range around pinned v1.0.7', () => {
    expect(PINNED_HERMES_TAG).toBe('v1.0.7');
    expect(checkHermesVersionCompatibility('1.0.7').compatible).toBe(true);
    expect(checkHermesVersionCompatibility('1.0.6').compatible).toBe(true);
    expect(checkHermesVersionCompatibility('v1.0.5').compatible).toBe(true);
    expect(checkHermesVersionCompatibility('1.2.0').compatible).toBe(true);
    expect(checkHermesVersionCompatibility('1.0.4').compatible).toBe(false);
    expect(checkHermesVersionCompatibility('2.0.0').compatible).toBe(false);
  });

  it('unwraps { task } envelopes on POST /tasks and PATCH /tasks/:id', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/plugins/kanban/tasks?board=software-factory') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            task: { id: 'k-101', title: 'Envelope Card', status: 'ready' },
            dispatcher_warning: null,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/plugins/kanban/tasks/k-101?board=software-factory') && init?.method === 'PATCH') {
        return new Response(
          JSON.stringify({
            task: { id: 'k-101', title: 'Envelope Card', status: 'review' },
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const client = new HermesRestClient({ fetchImpl: fetchMock as unknown as typeof fetch });
    const created = await client.createKanbanTask(LIVE_SERVER, {
      title: 'Envelope Card',
      boardSlug: 'software-factory',
    });
    expect(created.id).toBe('k-101');
    expect(created.status).toBe('ready');

    const moved = await client.updateKanbanTask(
      LIVE_SERVER,
      'k-101',
      { status: 'review' },
      'software-factory',
    );
    expect(moved.id).toBe('k-101');
    expect(moved.status).toBe('review');
  });

  it('calls v1.0.6 /trigger, /api/analytics/usage, /reclaim & /runs/:id/terminate with legacy 404 fallbacks', async () => {
    const paths: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      paths.push(`${url.pathname}${url.search}`);
      if (url.pathname === '/api/cron/jobs/j-legacy/trigger') {
        return new Response('Not found', { status: 404 });
      }
      if (url.pathname === '/api/analytics/usage' && url.searchParams.get('days') === '14') {
        return new Response('Not found', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          period_days: 7,
          totals: { total_sessions: 3, total_estimated_cost: 1.2, total_actual_cost: 1.5 },
          daily: [],
          by_model: [],
          skills: {
            summary: {
              distinct_skills_used: 0,
              total_skill_actions: 0,
              total_skill_edits: 0,
              total_skill_loads: 0,
            },
            top_skills: [],
          },
        }),
        { status: 200 },
      );
    });

    const client = new HermesRestClient({ fetchImpl: fetchMock as unknown as typeof fetch });

    await client.runCronJobNow(LIVE_SERVER, 'j-v106');
    await client.runCronJobNow(LIVE_SERVER, 'j-legacy');
    await client.stopKanbanTaskRun(LIVE_SERVER, 'card-1', 'software-factory');
    await client.stopKanbanTaskRun(LIVE_SERVER, 'card-1', 'software-factory', 42);
    await client.getUsageAnalytics(LIVE_SERVER, 7);
    await client.getUsageAnalytics(LIVE_SERVER, 14);

    expect(paths).toEqual([
      '/api/cron/jobs/j-v106/trigger',
      '/api/cron/jobs/j-legacy/trigger',
      '/api/cron/jobs/j-legacy/run',
      '/api/plugins/kanban/tasks/card-1/reclaim?board=software-factory',
      '/api/plugins/kanban/runs/42/terminate?board=software-factory',
      '/api/analytics/usage?days=7',
      '/api/analytics/usage?days=14',
      '/api/usage?days=14',
    ]);
    expect(HttpStatusError).toBeDefined();
  });
});
