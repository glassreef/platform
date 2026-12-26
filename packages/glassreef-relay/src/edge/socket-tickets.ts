/**
 * Single-use WebSocket tickets.
 *
 * Browsers cannot set an `Authorization` header on a WebSocket handshake, so a signed-in client
 * first trades its ID token for a ticket (`POST /edge/v1/socket-ticket`) and offers it as a
 * `Sec-WebSocket-Protocol` entry (`glassreef-edge-ticket.<ticket>`), next to the Hermes protocols. That
 * keeps the ticket out of URLs and access logs. A ticket is bound to one user and one workspace,
 * works once, and expires fast. The edge removes its entry before connecting upstream.
 */

import crypto from 'node:crypto';
import type { EdgeRole } from './directory.js';

export const SOCKET_TICKET_TTL_MS = 30_000;
export const SOCKET_TICKET_PROTOCOL_PREFIX = 'glassreef-edge-ticket.';

const MAX_OUTSTANDING_TICKETS = 10_000;

export interface SocketTicketGrant {
  readonly userId: string;
  readonly workspaceId: string;
  readonly role: EdgeRole;
}

interface StoredTicket extends SocketTicketGrant {
  readonly expiresAt: number;
}

export class SocketTicketStore {
  private readonly tickets = new Map<string, StoredTicket>();
  private readonly now: () => number;

  constructor(options?: { readonly now?: () => number }) {
    this.now = options?.now ?? Date.now;
  }

  private static hash(ticket: string): string {
    return crypto.createHash('sha256').update(ticket, 'utf8').digest('hex');
  }

  private sweep(): void {
    const now = this.now();
    for (const [key, entry] of this.tickets) {
      if (entry.expiresAt <= now) this.tickets.delete(key);
    }
  }

  issue(grant: SocketTicketGrant): { readonly ticket: string; readonly expiresAt: number } {
    this.sweep();
    if (this.tickets.size >= MAX_OUTSTANDING_TICKETS) {
      // Map iteration is insertion-ordered, so this drops the oldest outstanding ticket.
      const oldest = this.tickets.keys().next();
      if (!oldest.done) this.tickets.delete(oldest.value);
    }
    const ticket = crypto.randomBytes(32).toString('base64url');
    const expiresAt = this.now() + SOCKET_TICKET_TTL_MS;
    this.tickets.set(SocketTicketStore.hash(ticket), { ...grant, expiresAt });
    return { ticket, expiresAt };
  }

  /** Returns the grant and invalidates the ticket. `null` when unknown, used or expired. */
  consume(ticket: string): SocketTicketGrant | null {
    if (typeof ticket !== 'string' || ticket.length === 0 || ticket.length > 128) return null;
    const key = SocketTicketStore.hash(ticket);
    const entry = this.tickets.get(key);
    if (!entry) return null;
    this.tickets.delete(key);
    if (entry.expiresAt <= this.now()) return null;
    return { userId: entry.userId, workspaceId: entry.workspaceId, role: entry.role };
  }
}
