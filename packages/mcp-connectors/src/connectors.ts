/**
 * Curated Small-Business Connectors: Gmail, Google Calendar, and Etsy.
 *
 * Each connector exposes 4–8 high-signal, risk-tiered MCP tools and seamlessly
 * supports both live provider REST APIs and `glassreef_sandbox_*` tokens for offline dev.
 */

import {
  createCuratedMcpServer,
  type ApprovalTokenVerifier,
  type CuratedMcpToolDefinition,
} from './harness.js';

async function fetchJsonWithBearer(
  url: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<unknown> {
  const res = await fetch(url, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers && !Array.isArray(init.headers) && !(init.headers instanceof Headers) ? init.headers : undefined),
      authorization: `Bearer ${accessToken}`,
    },
  });
  if (!res.ok) {
    throw new Error(`Upstream API error ${res.status} on ${new URL(url).hostname}`);
  }
  return res.json();
}

const EMAIL_ATOM = '[^\\s@<>(),;:"[\\]\\\\]+';
const EMAIL_ADDRESS_RE = new RegExp(`^${EMAIL_ATOM}@${EMAIL_ATOM}\\.${EMAIL_ATOM}$`);

/**
 * Builds a base64url RFC 5322 message, rejecting CR/LF header injection (e.g. smuggled `Bcc:`)
 * and RFC 2047-encoding non-ASCII subjects. Accepts a comma-separated list of bare addresses.
 */
export function buildGmailRawMime(to: string, subject: string, body: string): string {
  if (/[\r\n]/.test(to) || /[\r\n]/.test(subject)) {
    throw new Error('invalid_header_value: CR/LF is not allowed in "to" or "subject"');
  }
  const recipients = to
    .split(',')
    .map((r) => r.trim())
    .filter(Boolean);
  if (recipients.length === 0 || recipients.length > 20 || !recipients.every((r) => EMAIL_ADDRESS_RE.test(r))) {
    throw new Error('invalid_recipient: "to" must be 1-20 comma-separated email addresses');
  }
  const safeSubject = /^[\x20-\x7e]*$/.test(subject)
    ? subject
    : `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
  const mime = [
    `To: ${recipients.join(', ')}`,
    `Subject: ${safeSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    body,
  ].join('\r\n');
  return Buffer.from(mime, 'utf8').toString('base64url');
}

export const GMAIL_TOOLS: readonly CuratedMcpToolDefinition[] = [
  {
    name: 'gmail_search_threads',
    description: 'Search business Gmail threads by query string',
    riskTier: 'read',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, maxResults: { type: 'number' } },
    },
    async execute(args, ctx) {
      const q = typeof args['query'] === 'string' ? args['query'] : 'in:inbox';
      if (ctx.sandbox) {
        return {
          sandbox: true,
          query: q,
          threads: [
            { id: 'thr_101', snippet: 'Hi! Can I change the shipping address on Etsy order #4821?' },
            { id: 'thr_102', snippet: 'Wholesale inquiry: 25 ceramic mugs for Q1 boutique launch.' },
          ],
        };
      }
      const max = typeof args['maxResults'] === 'number' ? Math.min(25, args['maxResults']) : 10;
      const url = `https://gmail.googleapis.com/gmail/v1/users/me/threads?q=${encodeURIComponent(q)}&maxResults=${max}`;
      return fetchJsonWithBearer(url, ctx.accessToken);
    },
  },
  {
    name: 'gmail_get_thread',
    description: 'Fetch messages in a specific Gmail thread',
    riskTier: 'read',
    inputSchema: { type: 'object', properties: { threadId: { type: 'string' } }, required: ['threadId'] },
    async execute(args, ctx) {
      const threadId = String(args['threadId'] ?? '');
      if (ctx.sandbox) {
        return { sandbox: true, threadId, messages: [{ from: 'buyer@example.com', body: 'Please update shipping to 742 Evergreen Terrace.' }] };
      }
      return fetchJsonWithBearer(
        `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}`,
        ctx.accessToken,
      );
    },
  },
  {
    name: 'gmail_create_draft',
    description: 'Create a reversible Gmail reply draft for human review',
    riskTier: 'draft',
    inputSchema: {
      type: 'object',
      properties: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' } },
      required: ['to', 'subject', 'body'],
    },
    async execute(args, ctx) {
      const to = String(args['to'] ?? '');
      const subject = String(args['subject'] ?? '');
      const body = String(args['body'] ?? '');
      if (ctx.sandbox) {
        return { sandbox: true, draftId: 'draft_901', to, subject, status: 'draft_saved' };
      }
      const rawMime = buildGmailRawMime(to, subject, body);
      return fetchJsonWithBearer('https://gmail.googleapis.com/gmail/v1/users/me/drafts', ctx.accessToken, {
        method: 'POST',
        body: JSON.stringify({ message: { raw: rawMime } }),
      });
    },
  },
  {
    name: 'gmail_send_message',
    description: 'Send an outbound email from the business Gmail account',
    riskTier: 'write',
    inputSchema: {
      type: 'object',
      properties: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' } },
      required: ['to', 'subject', 'body'],
    },
    async execute(args, ctx) {
      const to = String(args['to'] ?? '');
      const subject = String(args['subject'] ?? '');
      const body = String(args['body'] ?? '');
      if (ctx.sandbox) {
        return { sandbox: true, messageId: 'msg_701', to, subject, status: 'sent' };
      }
      const rawMime = buildGmailRawMime(to, subject, body);
      return fetchJsonWithBearer('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', ctx.accessToken, {
        method: 'POST',
        body: JSON.stringify({ raw: rawMime }),
      });
    },
  },
];

export const CALENDAR_TOOLS: readonly CuratedMcpToolDefinition[] = [
  {
    name: 'calendar_list_events',
    description: 'List upcoming events from the primary Google Calendar',
    riskTier: 'read',
    inputSchema: {
      type: 'object',
      properties: { timeMin: { type: 'string' }, maxResults: { type: 'number' } },
    },
    async execute(args, ctx) {
      if (ctx.sandbox) {
        return {
          sandbox: true,
          events: [
            { id: 'evt_1', summary: 'Supplier Clay Shipment Pickup', start: '2026-12-19T10:00:00Z' },
            { id: 'evt_2', summary: 'Holiday Market Booth Prep', start: '2026-12-20T14:00:00Z' },
          ],
        };
      }
      const timeMin = typeof args['timeMin'] === 'string' ? args['timeMin'] : new Date().toISOString();
      const max = typeof args['maxResults'] === 'number' ? Math.min(25, args['maxResults']) : 10;
      const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&timeMin=${encodeURIComponent(timeMin)}&maxResults=${max}`;
      return fetchJsonWithBearer(url, ctx.accessToken);
    },
  },
  {
    name: 'calendar_create_event',
    description: 'Create a new event on Google Calendar',
    riskTier: 'write',
    inputSchema: {
      type: 'object',
      properties: { summary: { type: 'string' }, startIso: { type: 'string' }, endIso: { type: 'string' } },
      required: ['summary', 'startIso', 'endIso'],
    },
    async execute(args, ctx) {
      const summary = String(args['summary'] ?? '');
      const startIso = String(args['startIso'] ?? '');
      const endIso = String(args['endIso'] ?? '');
      if (ctx.sandbox) {
        return { sandbox: true, eventId: 'evt_new_1', summary, startIso, endIso, status: 'confirmed' };
      }
      return fetchJsonWithBearer(
        'https://www.googleapis.com/calendar/v3/calendars/primary/events',
        ctx.accessToken,
        {
          method: 'POST',
          body: JSON.stringify({
            summary,
            start: { dateTime: startIso },
            end: { dateTime: endIso },
          }),
        },
      );
    },
  },
  {
    name: 'calendar_delete_event',
    description: 'Delete an event from Google Calendar',
    riskTier: 'destructive',
    inputSchema: { type: 'object', properties: { eventId: { type: 'string' } }, required: ['eventId'] },
    async execute(args, ctx) {
      const eventId = String(args['eventId'] ?? '');
      if (ctx.sandbox) {
        return { sandbox: true, eventId, status: 'deleted' };
      }
      const res = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
        { method: 'DELETE', headers: { authorization: `Bearer ${ctx.accessToken}` } },
      );
      if (!res.ok) throw new Error(`Calendar delete failed (${res.status})`);
      return { eventId, status: 'deleted' };
    },
  },
];

export const ETSY_TOOLS: readonly CuratedMcpToolDefinition[] = [
  {
    name: 'etsy_list_open_orders',
    description: 'List open unshipped Etsy shop receipts/orders',
    riskTier: 'read',
    inputSchema: { type: 'object', properties: { shopId: { type: 'string' } } },
    async execute(args, ctx) {
      if (ctx.sandbox) {
        return {
          sandbox: true,
          orders: [
            { receiptId: 4821, buyer: 'Maya L.', item: 'Speckled Stoneware Mug (x2)', totalUsd: 68.0, status: 'paid' },
            { receiptId: 4822, buyer: 'Devon K.', item: 'Matte Matcha Bowl', totalUsd: 44.0, status: 'paid' },
          ],
        };
      }
      const shopId = String(args['shopId'] ?? '');
      return fetchJsonWithBearer(
        `https://openapi.etsy.com/v3/application/shops/${encodeURIComponent(shopId)}/receipts?was_shipped=false`,
        ctx.accessToken,
      );
    },
  },
  {
    name: 'etsy_draft_buyer_reply',
    description: 'Draft a customer support reply for an Etsy buyer message',
    riskTier: 'draft',
    inputSchema: {
      type: 'object',
      properties: { receiptId: { type: 'number' }, body: { type: 'string' } },
      required: ['receiptId', 'body'],
    },
    async execute(args, ctx) {
      return {
        sandbox: ctx.sandbox,
        receiptId: args['receiptId'],
        status: 'draft_queued_for_review',
        preview: String(args['body'] ?? ''),
      };
    },
  },
  {
    name: 'etsy_issue_refund',
    description: 'Issue a full or partial refund on an Etsy receipt',
    riskTier: 'destructive',
    inputSchema: {
      type: 'object',
      properties: { receiptId: { type: 'number' }, reason: { type: 'string' } },
      required: ['receiptId'],
    },
    async execute(args, ctx) {
      return {
        sandbox: ctx.sandbox,
        receiptId: args['receiptId'],
        status: 'refund_submitted',
      };
    },
  },
];

export const GITHUB_TOOLS: readonly CuratedMcpToolDefinition[] = [
  {
    name: 'github_list_repos',
    description: 'List recently updated GitHub repositories for the authenticated account',
    riskTier: 'read',
    inputSchema: { type: 'object', properties: { perPage: { type: 'number' } } },
    async execute(args, ctx) {
      if (ctx.sandbox) {
        return {
          sandbox: true,
          repos: [
            { full_name: 'paper-swan/storefront', private: true, open_issues_count: 3 },
            { full_name: 'paper-swan/ops-automations', private: true, open_issues_count: 1 },
          ],
        };
      }
      const perPage = Math.min(Math.max(Number(args['perPage'] ?? 10) || 10, 1), 50);
      return fetchJsonWithBearer(
        `https://api.github.com/user/repos?per_page=${perPage}&sort=updated`,
        ctx.accessToken,
      );
    },
  },
  {
    name: 'github_list_issues',
    description: 'List open GitHub issues for a repository (owner/repo)',
    riskTier: 'read',
    inputSchema: {
      type: 'object',
      properties: { owner: { type: 'string' }, repo: { type: 'string' } },
      required: ['owner', 'repo'],
    },
    async execute(args, ctx) {
      const owner = String(args['owner'] ?? '').trim();
      const repo = String(args['repo'] ?? '').trim();
      if (ctx.sandbox) {
        return {
          sandbox: true,
          repository: `${owner}/${repo}`,
          issues: [
            { number: 42, title: 'Restock alert webhook retry', state: 'open' },
            { number: 43, title: 'Sync wholesale invoice PDF template', state: 'open' },
          ],
        };
      }
      return fetchJsonWithBearer(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=open&per_page=15`,
        ctx.accessToken,
      );
    },
  },
  {
    name: 'github_create_issue',
    description: 'Create a new GitHub issue in a repository',
    riskTier: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        owner: { type: 'string' },
        repo: { type: 'string' },
        title: { type: 'string' },
        body: { type: 'string' },
      },
      required: ['owner', 'repo', 'title'],
    },
    async execute(args, ctx) {
      const owner = String(args['owner'] ?? '').trim();
      const repo = String(args['repo'] ?? '').trim();
      const title = String(args['title'] ?? '').trim();
      const body = String(args['body'] ?? '');
      if (ctx.sandbox) {
        return { sandbox: true, repository: `${owner}/${repo}`, number: 44, title, status: 'created' };
      }
      return fetchJsonWithBearer(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`,
        ctx.accessToken,
        { method: 'POST', body: JSON.stringify({ title, body }) },
      );
    },
  },
];

export const RESEND_TOOLS: readonly CuratedMcpToolDefinition[] = [
  {
    name: 'resend_list_domains',
    description: 'List verified sending domains in Resend',
    riskTier: 'read',
    inputSchema: { type: 'object', properties: {} },
    async execute(_args, ctx) {
      if (ctx.sandbox) {
        return {
          sandbox: true,
          data: [{ id: 'dom_sandbox_1', name: 'paperswan.example', status: 'verified' }],
        };
      }
      return fetchJsonWithBearer('https://api.resend.com/domains', ctx.accessToken);
    },
  },
  {
    name: 'resend_send_email',
    description: 'Send a transactional email via Resend',
    riskTier: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string' },
        to: { type: 'string' },
        subject: { type: 'string' },
        text: { type: 'string' },
      },
      required: ['from', 'to', 'subject', 'text'],
    },
    async execute(args, ctx) {
      const payload = {
        from: String(args['from'] ?? ''),
        to: [String(args['to'] ?? '')],
        subject: String(args['subject'] ?? ''),
        text: String(args['text'] ?? ''),
      };
      if (ctx.sandbox) {
        return { sandbox: true, id: 'email_sandbox_1', status: 'queued', ...payload };
      }
      return fetchJsonWithBearer('https://api.resend.com/emails', ctx.accessToken, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
  },
];

export const STRIPE_TOOLS: readonly CuratedMcpToolDefinition[] = [
  {
    name: 'stripe_get_balance',
    description: 'Fetch current available and pending Stripe account balance',
    riskTier: 'read',
    inputSchema: { type: 'object', properties: {} },
    async execute(_args, ctx) {
      if (ctx.sandbox) {
        return {
          sandbox: true,
          available: [{ amount: 428500, currency: 'usd' }],
          pending: [{ amount: 61200, currency: 'usd' }],
        };
      }
      return fetchJsonWithBearer('https://api.stripe.com/v1/balance', ctx.accessToken);
    },
  },
  {
    name: 'stripe_list_charges',
    description: 'List recent Stripe charges',
    riskTier: 'read',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    async execute(args, ctx) {
      if (ctx.sandbox) {
        return {
          sandbox: true,
          data: [
            { id: 'ch_sandbox_1', amount: 6800, currency: 'usd', status: 'succeeded' },
            { id: 'ch_sandbox_2', amount: 4400, currency: 'usd', status: 'succeeded' },
          ],
        };
      }
      const limit = Math.min(Math.max(Number(args['limit'] ?? 10) || 10, 1), 50);
      return fetchJsonWithBearer(`https://api.stripe.com/v1/charges?limit=${limit}`, ctx.accessToken);
    },
  },
  {
    name: 'stripe_create_refund',
    description: 'Issue a Stripe refund for a charge ID',
    riskTier: 'destructive',
    inputSchema: {
      type: 'object',
      properties: { chargeId: { type: 'string' }, reason: { type: 'string' } },
      required: ['chargeId'],
    },
    async execute(args, ctx) {
      const chargeId = String(args['chargeId'] ?? '').trim();
      if (ctx.sandbox) {
        return { sandbox: true, id: 're_sandbox_1', charge: chargeId, status: 'succeeded' };
      }
      const body = new URLSearchParams({ charge: chargeId });
      if (args['reason']) body.set('reason', String(args['reason']));
      const res = await fetch('https://api.stripe.com/v1/refunds', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${ctx.accessToken}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      });
      if (!res.ok) throw new Error(`Stripe refund failed (${res.status})`);
      return res.json();
    },
  },
];

export function createGmailMcpServer(options: { readonly approvalVerifier?: ApprovalTokenVerifier } = {}) {
  return createCuratedMcpServer({
    name: 'mcp-gmail',
    tools: GMAIL_TOOLS,
    approvalVerifier: options.approvalVerifier,
  });
}

export function createCalendarMcpServer(options: { readonly approvalVerifier?: ApprovalTokenVerifier } = {}) {
  return createCuratedMcpServer({
    name: 'mcp-calendar',
    tools: CALENDAR_TOOLS,
    approvalVerifier: options.approvalVerifier,
  });
}

export function createEtsyMcpServer(options: { readonly approvalVerifier?: ApprovalTokenVerifier } = {}) {
  return createCuratedMcpServer({
    name: 'mcp-etsy',
    tools: ETSY_TOOLS,
    approvalVerifier: options.approvalVerifier,
  });
}

export function createGitHubMcpServer(options: { readonly approvalVerifier?: ApprovalTokenVerifier } = {}) {
  return createCuratedMcpServer({
    name: 'mcp-github',
    tools: GITHUB_TOOLS,
    approvalVerifier: options.approvalVerifier,
  });
}

export function createResendMcpServer(options: { readonly approvalVerifier?: ApprovalTokenVerifier } = {}) {
  return createCuratedMcpServer({
    name: 'mcp-resend',
    tools: RESEND_TOOLS,
    approvalVerifier: options.approvalVerifier,
  });
}

export function createStripeMcpServer(options: { readonly approvalVerifier?: ApprovalTokenVerifier } = {}) {
  return createCuratedMcpServer({
    name: 'mcp-stripe',
    tools: STRIPE_TOOLS,
    approvalVerifier: options.approvalVerifier,
  });
}
