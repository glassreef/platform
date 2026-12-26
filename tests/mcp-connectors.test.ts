import { afterEach, describe, expect, it } from 'vitest';
import {
  createCalendarMcpServer,
  createEtsyMcpServer,
  createGmailMcpServer,
} from '../packages/mcp-connectors/src/connectors';
import {
  createMultiplexedMcpServer,
  type CuratedMcpServerInstance,
} from '../packages/mcp-connectors/src/harness';

describe('Curated small-business MCP connectors (Gmail, Calendar, Etsy)', () => {
  const servers: CuratedMcpServerInstance[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      await servers.pop()?.stop();
    }
  });

  it('serves Gmail, Calendar, and Etsy tools with sandbox OAuth tokens and rejects missing auth', async () => {
    const gmail = createGmailMcpServer();
    const cal = createCalendarMcpServer();
    const etsy = createEtsyMcpServer();
    servers.push(gmail, cal, etsy);

    const [gPort, cPort, ePort] = await Promise.all([gmail.start(0), cal.start(0), etsy.start(0)]);
    const sandboxToken = 'glassreef_sandbox_test_token';

    // Missing Authorization header -> 401
    const noAuth = await fetch(`http://127.0.0.1:${gPort.port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'gmail_search_threads', arguments: {} },
      }),
    });
    expect(noAuth.status).toBe(401);

    // Gmail read with injected token
    const gRes = await fetch(`http://127.0.0.1:${gPort.port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${sandboxToken}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'gmail_search_threads', arguments: { query: 'Etsy' } },
      }),
    });
    expect(gRes.status).toBe(200);
    const gBody = (await gRes.json()) as { result: { content: Array<{ text: string }> } };
    expect(gBody.result.content[0]?.text).toContain('Etsy order #4821');

    // Calendar read with injected token
    const cRes = await fetch(`http://127.0.0.1:${cPort.port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${sandboxToken}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'calendar_list_events', arguments: {} },
      }),
    });
    expect(cRes.status).toBe(200);
    const cBody = (await cRes.json()) as { result: { content: Array<{ text: string }> } };
    expect(cBody.result.content[0]?.text).toContain('Holiday Market Booth Prep');

    // Etsy read with injected token
    const eRes = await fetch(`http://127.0.0.1:${ePort.port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${sandboxToken}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'etsy_list_open_orders', arguments: {} },
      }),
    });
    expect(eRes.status).toBe(200);
    const eBody = (await eRes.json()) as { result: { content: Array<{ text: string }> } };
    expect(eBody.result.content[0]?.text).toContain('Speckled Stoneware Mug');
  });

  it('multiplexes gmail, calendar, and etsy onto a single HTTP server under /mcp/<slug>', async () => {
    const mux = createMultiplexedMcpServer({
      gmail: createGmailMcpServer(),
      calendar: createCalendarMcpServer(),
      etsy: createEtsyMcpServer(),
    });
    servers.push(mux);
    const { port } = await mux.start(0);

    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(health.status).toBe(200);
    const healthJson = (await health.json()) as { mode: string; connectors: string[] };
    expect(healthJson.mode).toBe('multiplexed');
    expect(healthJson.connectors).toEqual(['gmail', 'calendar', 'etsy']);

    const token = 'glassreef_sandbox_mux_token';
    for (const [slug, tool] of [
      ['gmail', 'gmail_search_threads'],
      ['calendar', 'calendar_list_events'],
      ['etsy', 'etsy_list_open_orders'],
    ] as const) {
      const res = await fetch(`http://127.0.0.1:${port}/mcp/${slug}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: {} } }),
      });
      expect(res.status).toBe(200);
    }

    const unknown = await fetch(`http://127.0.0.1:${port}/mcp/unknown`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(unknown.status).toBe(404);
  });
});
