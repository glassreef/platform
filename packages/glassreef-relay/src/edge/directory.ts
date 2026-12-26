/**
 * Edge directory: users, workspaces, memberships and invitations.
 *
 * Backed by Node's built-in SQLite (`node:sqlite`), matching `glassreef-connect`'s zero-external-DB
 * default. A workspace id is the tenant id used everywhere downstream.
 *
 * Invariants enforced here rather than by callers:
 *  - a user is unique on `(issuer, subject)`; email is informational and never an identity key;
 *  - once a workspace has an owner, its last owner cannot be removed or demoted;
 *  - an invitation is single-use, expires, and stores only a SHA-256 hash of its token.
 */

import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { EdgeError } from './errors.js';

export type EdgeRole = 'owner' | 'member';

export interface EdgeUser {
  readonly id: string;
  readonly issuer: string;
  readonly subject: string;
  readonly email: string | null;
  readonly createdAt: string;
}

export interface EdgeWorkspace {
  readonly id: string;
  readonly name: string;
  readonly hermesBaseUrl: string;
  /** Where the workspace's Hermes service token lives: `env:NAME` or `file:/absolute/path`. */
  readonly hermesServiceTokenRef: string;
  readonly connectBaseUrl: string | null;
  /** `Host` to present to Hermes when it differs from the one in `hermesBaseUrl`. */
  readonly hermesHostHeader: string | null;
  readonly createdAt: string;
}

export interface EdgeMembership {
  readonly workspace: EdgeWorkspace;
  readonly role: EdgeRole;
}

export interface EdgeMember {
  readonly user: EdgeUser;
  readonly role: EdgeRole;
}

export interface CreateWorkspaceInput {
  readonly id?: string;
  readonly name: string;
  readonly hermesBaseUrl: string;
  readonly hermesServiceTokenRef: string;
  readonly connectBaseUrl?: string | null;
  readonly hermesHostHeader?: string | null;
}

export interface CreatedInvitation {
  readonly id: string;
  /** The plaintext token. Returned once; only its hash is stored. */
  readonly token: string;
  readonly workspaceId: string;
  readonly email: string;
  readonly role: EdgeRole;
  readonly expiresAt: string;
}

export const DEFAULT_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const WORKSPACE_ID_PATTERN = /^[A-Za-z0-9_-]{1,96}$/;
/** Path segments the relay already uses under `/api/relay/`. */
const RESERVED_WORKSPACE_IDS = new Set<string>(['targets', 'pkce']);
const SERVICE_TOKEN_REF_PATTERN = /^(env:[A-Za-z_][A-Za-z0-9_]*|file:\/[^\0]+)$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;
const MAX_NAME_LENGTH = 120;

export function isEdgeRole(value: unknown): value is EdgeRole {
  return value === 'owner' || value === 'member';
}

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) return null;
  return email;
}

export function hashInvitationToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}

type Row = Record<string, unknown>;

/**
 * Loads `node:sqlite` only when a directory is opened, so a relay with the edge off never touches
 * the module (no experimental-feature warning, and no hard dependency on a Node build that has it).
 */
function openDatabase(location: string): DatabaseSync {
  const sqlite = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite') | undefined;
  if (!sqlite) {
    throw new Error('this Node.js build has no node:sqlite module (Node 22.5 or newer is required)');
  }
  return new sqlite.DatabaseSync(location);
}

function str(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') {
    throw new Error(`edge directory: column ${key} is not a string`);
  }
  return value;
}

function nullableStr(row: Row, key: string): string | null {
  const value = row[key];
  return typeof value === 'string' ? value : null;
}

function toUser(row: Row): EdgeUser {
  return {
    id: str(row, 'id'),
    issuer: str(row, 'issuer'),
    subject: str(row, 'subject'),
    email: nullableStr(row, 'email'),
    createdAt: str(row, 'created_at'),
  };
}

function toWorkspace(row: Row, prefix = ''): EdgeWorkspace {
  return {
    id: str(row, `${prefix}id`),
    name: str(row, `${prefix}name`),
    hermesBaseUrl: str(row, `${prefix}hermes_base_url`),
    hermesServiceTokenRef: str(row, `${prefix}hermes_service_token_ref`),
    connectBaseUrl: nullableStr(row, `${prefix}connect_base_url`),
    hermesHostHeader: nullableStr(row, `${prefix}hermes_host_header`),
    createdAt: str(row, `${prefix}created_at`),
  };
}

function toRole(value: unknown): EdgeRole {
  if (!isEdgeRole(value)) {
    throw new Error('edge directory: unknown role');
  }
  return value;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    email TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (issuer, subject)
  );
  CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    hermes_base_url TEXT NOT NULL,
    hermes_service_token_ref TEXT NOT NULL,
    connect_base_url TEXT,
    created_at TEXT NOT NULL,
    hermes_host_header TEXT
  );
  CREATE TABLE IF NOT EXISTS memberships (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, workspace_id)
  );
  CREATE INDEX IF NOT EXISTS memberships_by_workspace ON memberships (workspace_id);
  CREATE TABLE IF NOT EXISTS invitations (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    accepted_at TEXT,
    created_at TEXT NOT NULL
  );
`;

export class EdgeDirectory {
  private readonly db: DatabaseSync;
  private readonly now: () => number;

  /** `location` is a filesystem path, or `:memory:` for tests. */
  constructor(location: string, options?: { readonly now?: () => number }) {
    this.db = openDatabase(location);
    this.now = options?.now ?? Date.now;
    if (location !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
    // Directories created before the Host override existed lack its column.
    const columns = this.db.prepare('PRAGMA table_info(workspaces)').all() as Row[];
    if (!columns.some((column) => column['name'] === 'hermes_host_header')) {
      this.db.exec('ALTER TABLE workspaces ADD COLUMN hermes_host_header TEXT');
    }
  }

  close(): void {
    this.db.close();
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ── Users ────────────────────────────────────────────────────────────────────────────────

  /** Finds or creates the user for a verified `(issuer, subject)` and refreshes the stored email. */
  upsertUser(issuer: string, subject: string, email: string | null): EdgeUser {
    // Fast path for the common case (known user, unchanged email): a plain read, no write lock.
    const known = this.db
      .prepare('SELECT * FROM users WHERE issuer = ? AND subject = ?')
      .get(issuer, subject) as Row | undefined;
    if (known && (email === null || known['email'] === email)) {
      return toUser(known);
    }
    return this.transaction(() => {
      const existing = this.db
        .prepare('SELECT * FROM users WHERE issuer = ? AND subject = ?')
        .get(issuer, subject) as Row | undefined;
      if (existing) {
        const user = toUser(existing);
        if (email !== null && email !== user.email) {
          this.db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email, user.id);
          return { ...user, email };
        }
        return user;
      }
      const user: EdgeUser = {
        id: newId('user'),
        issuer,
        subject,
        email,
        createdAt: this.nowIso(),
      };
      this.db
        .prepare('INSERT INTO users (id, issuer, subject, email, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(user.id, user.issuer, user.subject, user.email, user.createdAt);
      return user;
    });
  }

  // ── Workspaces ───────────────────────────────────────────────────────────────────────────

  createWorkspace(input: CreateWorkspaceInput): EdgeWorkspace {
    const id = input.id ?? newId('ws');
    const name = input.name.trim();
    if (!WORKSPACE_ID_PATTERN.test(id) || RESERVED_WORKSPACE_IDS.has(id.toLowerCase())) {
      throw new EdgeError(400, 'invalid_workspace', { detail: 'workspace id has unsupported characters' });
    }
    if (name.length === 0 || name.length > MAX_NAME_LENGTH) {
      throw new EdgeError(400, 'invalid_workspace', { detail: 'workspace name is required' });
    }
    if (!SERVICE_TOKEN_REF_PATTERN.test(input.hermesServiceTokenRef)) {
      throw new EdgeError(400, 'invalid_workspace', {
        detail: 'hermesServiceTokenRef must be env:NAME or file:/absolute/path',
      });
    }
    const workspace: EdgeWorkspace = {
      id,
      name,
      hermesBaseUrl: input.hermesBaseUrl,
      hermesServiceTokenRef: input.hermesServiceTokenRef,
      connectBaseUrl: input.connectBaseUrl ?? null,
      hermesHostHeader: input.hermesHostHeader ?? null,
      createdAt: this.nowIso(),
    };
    try {
      this.db
        .prepare(
          `INSERT INTO workspaces (id, name, hermes_base_url, hermes_service_token_ref, connect_base_url, created_at, hermes_host_header)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          workspace.id,
          workspace.name,
          workspace.hermesBaseUrl,
          workspace.hermesServiceTokenRef,
          workspace.connectBaseUrl,
          workspace.createdAt,
          workspace.hermesHostHeader,
        );
    } catch {
      throw new EdgeError(409, 'workspace_exists');
    }
    return workspace;
  }

  getWorkspace(workspaceId: string): EdgeWorkspace | null {
    const row = this.db.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId) as Row | undefined;
    return row ? toWorkspace(row) : null;
  }

  // ── Memberships ──────────────────────────────────────────────────────────────────────────

  /** Repoints a workspace at its Hermes. `hermesHostHeader: null` clears the Host override. */
  updateWorkspaceHermes(
    workspaceId: string,
    update: { readonly hermesBaseUrl?: string; readonly hermesHostHeader?: string | null },
  ): EdgeWorkspace {
    const current = this.getWorkspace(workspaceId);
    if (!current) throw new EdgeError(404, 'workspace_not_found');
    const next: EdgeWorkspace = {
      ...current,
      hermesBaseUrl: update.hermesBaseUrl ?? current.hermesBaseUrl,
      hermesHostHeader:
        update.hermesHostHeader === undefined ? current.hermesHostHeader : update.hermesHostHeader,
    };
    this.db
      .prepare('UPDATE workspaces SET hermes_base_url = ?, hermes_host_header = ? WHERE id = ?')
      .run(next.hermesBaseUrl, next.hermesHostHeader, workspaceId);
    return next;
  }

  listMemberships(userId: string): EdgeMembership[] {
    const rows = this.db
      .prepare(
        `SELECT m.role AS role, w.* FROM memberships m
           JOIN workspaces w ON w.id = m.workspace_id
          WHERE m.user_id = ?
          ORDER BY w.created_at, w.id`,
      )
      .all(userId) as Row[];
    return rows.map((row) => ({ workspace: toWorkspace(row), role: toRole(row['role']) }));
  }

  getMembership(userId: string, workspaceId: string): EdgeMembership | null {
    const row = this.db
      .prepare(
        `SELECT m.role AS role, w.* FROM memberships m
           JOIN workspaces w ON w.id = m.workspace_id
          WHERE m.user_id = ? AND m.workspace_id = ?`,
      )
      .get(userId, workspaceId) as Row | undefined;
    return row ? { workspace: toWorkspace(row), role: toRole(row['role']) } : null;
  }

  listMembers(workspaceId: string): EdgeMember[] {
    const rows = this.db
      .prepare(
        `SELECT m.role AS role, u.* FROM memberships m
           JOIN users u ON u.id = m.user_id
          WHERE m.workspace_id = ?
          ORDER BY m.rowid`,
      )
      .all(workspaceId) as Row[];
    return rows.map((row) => ({ user: toUser(row), role: toRole(row['role']) }));
  }

  private countOwners(workspaceId: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS n FROM memberships WHERE workspace_id = ? AND role = 'owner'`)
      .get(workspaceId) as Row | undefined;
    return Number(row?.['n'] ?? 0);
  }

  private roleOf(userId: string, workspaceId: string): EdgeRole | null {
    const row = this.db
      .prepare('SELECT role FROM memberships WHERE user_id = ? AND workspace_id = ?')
      .get(userId, workspaceId) as Row | undefined;
    return row ? toRole(row['role']) : null;
  }

  /** Changes a member's role. Refuses to demote the last owner. */
  setMemberRole(workspaceId: string, userId: string, role: EdgeRole): void {
    this.transaction(() => {
      const current = this.roleOf(userId, workspaceId);
      if (!current) throw new EdgeError(404, 'member_not_found');
      if (current === role) return;
      if (current === 'owner' && this.countOwners(workspaceId) <= 1) {
        throw new EdgeError(409, 'last_owner');
      }
      this.db
        .prepare('UPDATE memberships SET role = ? WHERE user_id = ? AND workspace_id = ?')
        .run(role, userId, workspaceId);
    });
  }

  /** Removes a member. Refuses to remove the last owner. */
  removeMember(workspaceId: string, userId: string): void {
    this.transaction(() => {
      const current = this.roleOf(userId, workspaceId);
      if (!current) throw new EdgeError(404, 'member_not_found');
      if (current === 'owner' && this.countOwners(workspaceId) <= 1) {
        throw new EdgeError(409, 'last_owner');
      }
      this.db.prepare('DELETE FROM memberships WHERE user_id = ? AND workspace_id = ?').run(userId, workspaceId);
    });
  }

  // ── Invitations ──────────────────────────────────────────────────────────────────────────

  createInvitation(
    workspaceId: string,
    rawEmail: string,
    role: EdgeRole,
    ttlMs: number = DEFAULT_INVITATION_TTL_MS,
  ): CreatedInvitation {
    const email = normalizeEmail(rawEmail);
    if (!email) throw new EdgeError(400, 'invalid_email');
    if (!this.getWorkspace(workspaceId)) throw new EdgeError(404, 'workspace_not_found');
    const token = crypto.randomBytes(32).toString('base64url');
    const invitation: CreatedInvitation = {
      id: newId('inv'),
      token,
      workspaceId,
      email,
      role,
      expiresAt: new Date(this.now() + ttlMs).toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO invitations (id, workspace_id, email, role, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        invitation.id,
        workspaceId,
        email,
        role,
        hashInvitationToken(token),
        invitation.expiresAt,
        this.nowIso(),
      );
    return invitation;
  }

  /**
   * Accepts an invitation for a signed-in user. The caller must pass the user's *verified* email:
   * the invitation only applies when it matches the address the invitation was sent to, so a
   * leaked token is useless to anyone who cannot also prove that mailbox to the identity provider.
   * Every failure returns the same error so the response does not reveal which check failed.
   */
  acceptInvitation(token: string, user: EdgeUser, verifiedEmail: string | null): EdgeMembership {
    const refused = (): EdgeError => new EdgeError(403, 'invitation_invalid');
    return this.transaction(() => {
      const row = this.db
        .prepare('SELECT * FROM invitations WHERE token_hash = ?')
        .get(hashInvitationToken(token)) as Row | undefined;
      if (!row || row['accepted_at'] !== null) throw refused();
      if (Date.parse(str(row, 'expires_at')) <= this.now()) throw refused();
      if (verifiedEmail === null || verifiedEmail !== str(row, 'email')) throw refused();

      const workspaceId = str(row, 'workspace_id');
      const invitedRole = toRole(row['role']);
      const existing = this.roleOf(user.id, workspaceId);
      if (!existing) {
        this.db
          .prepare('INSERT INTO memberships (user_id, workspace_id, role, created_at) VALUES (?, ?, ?, ?)')
          .run(user.id, workspaceId, invitedRole, this.nowIso());
      } else if (existing === 'member' && invitedRole === 'owner') {
        this.db
          .prepare('UPDATE memberships SET role = ? WHERE user_id = ? AND workspace_id = ?')
          .run('owner', user.id, workspaceId);
      }
      this.db.prepare('UPDATE invitations SET accepted_at = ? WHERE id = ?').run(this.nowIso(), str(row, 'id'));

      const membership = this.getMembership(user.id, workspaceId);
      if (!membership) throw refused();
      return membership;
    });
  }
}
