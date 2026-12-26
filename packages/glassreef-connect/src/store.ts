/**
 * Pluggable storage layer for `glassreef-connect`.
 *
 * Defaults to embedded SQLite (WAL mode via Node's built-in `node:sqlite`)
 * so Local Dev and Single-Tenant Enterprise VPC require zero external DB containers.
 * Multi-replica HA VPC / GlassReef implement the same `ConnectionStore` over PostgreSQL.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type ConnectionStatus = 'connected' | 'expiring' | 'needs_reauth' | 'revoked';

export interface ConnectorConnectionRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly provider: string;
  readonly externalAccountId: string | null;
  readonly accountLabel: string;
  readonly grantedScopes: readonly string[];
  readonly status: ConnectionStatus;
  readonly lastRefreshedAt: string | null;
  readonly lastErrorCode: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface EncryptedTokenRecord {
  readonly connectionId: string;
  readonly tenantId: string;
  readonly dekEncrypted: Buffer;
  readonly accessTokenEnc: Buffer;
  readonly refreshTokenEnc: Buffer | null;
  readonly expiresAt: string;
  readonly tokenVersion: number;
}

export interface LlmProviderCredentialRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly provider: string;
  readonly baseUrl: string | null;
  readonly dekEncrypted: Buffer;
  readonly apiKeyEnc: Buffer;
  readonly updatedAt: string;
}

export interface UsageLedgerRow {
  readonly tenantId: string;
  readonly monthKey: string;
  readonly profile: string;
  readonly spentUsd: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
}

export interface ConnectionStore {
  listConnections(tenantId: string): ConnectorConnectionRecord[];
  getConnectionById(tenantId: string, id: string): ConnectorConnectionRecord | null;
  getConnectionByProvider(tenantId: string, provider: string): ConnectorConnectionRecord | null;
  getConnectionByExternalAccount(
    provider: string,
    externalAccountId: string,
  ): ConnectorConnectionRecord | null;
  upsertConnection(
    record: Omit<ConnectorConnectionRecord, 'createdAt' | 'updatedAt'>,
    tokens?: Omit<EncryptedTokenRecord, 'tokenVersion'>,
  ): ConnectorConnectionRecord;
  getTokens(tenantId: string, connectionId: string): EncryptedTokenRecord | null;
  updateTokens(
    tenantId: string,
    connectionId: string,
    tokens: Omit<EncryptedTokenRecord, 'connectionId' | 'tenantId' | 'tokenVersion'>,
  ): void;
  updateConnectionStatus(
    tenantId: string,
    connectionId: string,
    status: ConnectionStatus,
    lastErrorCode?: string | null,
  ): void;
  deleteConnection(tenantId: string, connectionId: string): boolean;
  listExpiringTokens(withinIso: string): EncryptedTokenRecord[];
  upsertLlmCredential(record: Omit<LlmProviderCredentialRecord, 'updatedAt'>): void;
  listLlmCredentials(tenantId: string): LlmProviderCredentialRecord[];
  recordWebhookDelivery(provider: string, deliveryId: string): boolean;
  recordUsageDelta?(
    tenantId: string,
    monthKey: string,
    profile: string,
    spentUsd: number,
    tokensIn: number,
    tokensOut: number,
  ): void;
  getMonthlyUsageLedger?(tenantId: string, monthKey: string): UsageLedgerRow[];
  close(): void;
}

interface SqlConnectionRow {
  id: string;
  tenant_id: string;
  provider: string;
  external_account_id: string | null;
  account_label: string;
  granted_scopes: string;
  status: string;
  last_refreshed_at: string | null;
  last_error_code: string | null;
  created_at: string;
  updated_at: string;
}

interface SqlTokenRow {
  connection_id: string;
  tenant_id: string;
  dek_encrypted: Uint8Array;
  access_token_enc: Uint8Array;
  refresh_token_enc: Uint8Array | null;
  expires_at: string;
  token_version: number;
}

interface SqlLlmRow {
  id: string;
  tenant_id: string;
  provider: string;
  base_url: string | null;
  dek_encrypted: Uint8Array;
  api_key_enc: Uint8Array;
  updated_at: string;
}

function mapConnectionRow(row: SqlConnectionRow): ConnectorConnectionRecord {
  let scopes: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.granted_scopes);
    if (Array.isArray(parsed)) {
      scopes = parsed.filter((s): s is string => typeof s === 'string');
    }
  } catch {
    scopes = [];
  }
  return {
    id: row.id,
    tenantId: row.tenant_id,
    provider: row.provider,
    externalAccountId: row.external_account_id,
    accountLabel: row.account_label,
    grantedScopes: scopes,
    status: row.status as ConnectionStatus,
    lastRefreshedAt: row.last_refreshed_at,
    lastErrorCode: row.last_error_code,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapTokenRow(row: SqlTokenRow): EncryptedTokenRecord {
  return {
    connectionId: row.connection_id,
    tenantId: row.tenant_id,
    dekEncrypted: Buffer.from(row.dek_encrypted),
    accessTokenEnc: Buffer.from(row.access_token_enc),
    refreshTokenEnc: row.refresh_token_enc ? Buffer.from(row.refresh_token_enc) : null,
    expiresAt: row.expires_at,
    tokenVersion: row.token_version,
  };
}

export class SqliteConnectionStore implements ConnectionStore {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS connections (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        external_account_id TEXT,
        account_label TEXT NOT NULL,
        granted_scopes TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        last_refreshed_at TEXT,
        last_error_code TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_connections_tenant_provider
        ON connections (tenant_id, provider);

      CREATE TABLE IF NOT EXISTS connection_tokens (
        connection_id TEXT PRIMARY KEY REFERENCES connections(id) ON DELETE CASCADE,
        tenant_id TEXT NOT NULL,
        dek_encrypted BLOB NOT NULL,
        access_token_enc BLOB NOT NULL,
        refresh_token_enc BLOB,
        expires_at TEXT NOT NULL,
        token_version INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS llm_credentials (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        base_url TEXT,
        dek_encrypted BLOB NOT NULL,
        api_key_enc BLOB NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_llm_tenant_provider
        ON llm_credentials (tenant_id, provider);

      CREATE TABLE IF NOT EXISTS webhook_deliveries (
        provider TEXT NOT NULL,
        delivery_id TEXT NOT NULL,
        received_at TEXT NOT NULL,
        PRIMARY KEY (provider, delivery_id)
      );

      CREATE TABLE IF NOT EXISTS usage_ledger (
        tenant_id TEXT NOT NULL,
        month_key TEXT NOT NULL,
        profile TEXT NOT NULL,
        spent_usd REAL NOT NULL DEFAULT 0,
        tokens_in INTEGER NOT NULL DEFAULT 0,
        tokens_out INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, month_key, profile)
      );
    `);
  }

  listConnections(tenantId: string): ConnectorConnectionRecord[] {
    const stmt = this.db.prepare(
      `SELECT * FROM connections WHERE tenant_id = ? ORDER BY created_at ASC`,
    );
    return (stmt.all(tenantId) as unknown as SqlConnectionRow[]).map(mapConnectionRow);
  }

  getConnectionById(tenantId: string, id: string): ConnectorConnectionRecord | null {
    const stmt = this.db.prepare(`SELECT * FROM connections WHERE tenant_id = ? AND id = ?`);
    const row = stmt.get(tenantId, id) as unknown as SqlConnectionRow | undefined;
    return row ? mapConnectionRow(row) : null;
  }

  getConnectionByProvider(tenantId: string, provider: string): ConnectorConnectionRecord | null {
    const stmt = this.db.prepare(
      `SELECT * FROM connections WHERE tenant_id = ? AND provider = ? ORDER BY updated_at DESC LIMIT 1`,
    );
    const row = stmt.get(tenantId, provider) as unknown as SqlConnectionRow | undefined;
    return row ? mapConnectionRow(row) : null;
  }

  getConnectionByExternalAccount(
    provider: string,
    externalAccountId: string,
  ): ConnectorConnectionRecord | null {
    const stmt = this.db.prepare(
      `SELECT * FROM connections WHERE provider = ? AND external_account_id = ? LIMIT 1`,
    );
    const row = stmt.get(provider, externalAccountId) as unknown as SqlConnectionRow | undefined;
    return row ? mapConnectionRow(row) : null;
  }

  upsertConnection(
    record: Omit<ConnectorConnectionRecord, 'createdAt' | 'updatedAt'>,
    tokens?: Omit<EncryptedTokenRecord, 'tokenVersion'>,
  ): ConnectorConnectionRecord {
    const now = new Date().toISOString();
    const existing = this.getConnectionById(record.tenantId, record.id);
    const createdAt = existing?.createdAt ?? now;

    this.db
      .prepare(
        `INSERT INTO connections (
          id, tenant_id, provider, external_account_id, account_label,
          granted_scopes, status, last_refreshed_at, last_error_code, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          external_account_id = excluded.external_account_id,
          account_label = excluded.account_label,
          granted_scopes = excluded.granted_scopes,
          status = excluded.status,
          last_refreshed_at = excluded.last_refreshed_at,
          last_error_code = excluded.last_error_code,
          updated_at = excluded.updated_at`,
      )
      .run(
        record.id,
        record.tenantId,
        record.provider,
        record.externalAccountId,
        record.accountLabel,
        JSON.stringify(record.grantedScopes),
        record.status,
        record.lastRefreshedAt,
        record.lastErrorCode,
        createdAt,
        now,
      );

    if (tokens) {
      this.db
        .prepare(
          `INSERT INTO connection_tokens (
            connection_id, tenant_id, dek_encrypted, access_token_enc,
            refresh_token_enc, expires_at, token_version
          ) VALUES (?, ?, ?, ?, ?, ?, 1)
          ON CONFLICT(connection_id) DO UPDATE SET
            dek_encrypted = excluded.dek_encrypted,
            access_token_enc = excluded.access_token_enc,
            refresh_token_enc = excluded.refresh_token_enc,
            expires_at = excluded.expires_at,
            token_version = connection_tokens.token_version + 1`,
        )
        .run(
          tokens.connectionId,
          tokens.tenantId,
          tokens.dekEncrypted,
          tokens.accessTokenEnc,
          tokens.refreshTokenEnc,
          tokens.expiresAt,
        );
    }

    return { ...record, createdAt, updatedAt: now };
  }

  getTokens(tenantId: string, connectionId: string): EncryptedTokenRecord | null {
    const stmt = this.db.prepare(
      `SELECT * FROM connection_tokens WHERE tenant_id = ? AND connection_id = ?`,
    );
    const row = stmt.get(tenantId, connectionId) as unknown as SqlTokenRow | undefined;
    return row ? mapTokenRow(row) : null;
  }

  updateTokens(
    tenantId: string,
    connectionId: string,
    tokens: Omit<EncryptedTokenRecord, 'connectionId' | 'tenantId' | 'tokenVersion'>,
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE connection_tokens
         SET dek_encrypted = ?, access_token_enc = ?, refresh_token_enc = ?,
             expires_at = ?, token_version = token_version + 1
         WHERE tenant_id = ? AND connection_id = ?`,
      )
      .run(
        tokens.dekEncrypted,
        tokens.accessTokenEnc,
        tokens.refreshTokenEnc,
        tokens.expiresAt,
        tenantId,
        connectionId,
      );
    this.db
      .prepare(
        `UPDATE connections
         SET status = 'connected', last_refreshed_at = ?, last_error_code = NULL, updated_at = ?
         WHERE tenant_id = ? AND id = ?`,
      )
      .run(now, now, tenantId, connectionId);
  }

  updateConnectionStatus(
    tenantId: string,
    connectionId: string,
    status: ConnectionStatus,
    lastErrorCode: string | null = null,
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE connections SET status = ?, last_error_code = ?, updated_at = ?
         WHERE tenant_id = ? AND id = ?`,
      )
      .run(status, lastErrorCode, now, tenantId, connectionId);
  }

  deleteConnection(tenantId: string, connectionId: string): boolean {
    const result = this.db
      .prepare(`DELETE FROM connections WHERE tenant_id = ? AND id = ?`)
      .run(tenantId, connectionId);
    return Number(result.changes) > 0;
  }

  listExpiringTokens(withinIso: string): EncryptedTokenRecord[] {
    const stmt = this.db.prepare(
      `SELECT t.* FROM connection_tokens t
       JOIN connections c ON c.id = t.connection_id
       WHERE c.status = 'connected' AND t.expires_at <= ?`,
    );
    return (stmt.all(withinIso) as unknown as SqlTokenRow[]).map(mapTokenRow);
  }

  upsertLlmCredential(record: Omit<LlmProviderCredentialRecord, 'updatedAt'>): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO llm_credentials (id, tenant_id, provider, base_url, dek_encrypted, api_key_enc, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, provider) DO UPDATE SET
           base_url = excluded.base_url,
           dek_encrypted = excluded.dek_encrypted,
           api_key_enc = excluded.api_key_enc,
           updated_at = excluded.updated_at`,
      )
      .run(
        record.id,
        record.tenantId,
        record.provider,
        record.baseUrl,
        record.dekEncrypted,
        record.apiKeyEnc,
        now,
      );
  }

  listLlmCredentials(tenantId: string): LlmProviderCredentialRecord[] {
    const stmt = this.db.prepare(`SELECT * FROM llm_credentials WHERE tenant_id = ?`);
    return (stmt.all(tenantId) as unknown as SqlLlmRow[]).map((row) => ({
      id: row.id,
      tenantId: row.tenant_id,
      provider: row.provider,
      baseUrl: row.base_url,
      dekEncrypted: Buffer.from(row.dek_encrypted),
      apiKeyEnc: Buffer.from(row.api_key_enc),
      updatedAt: row.updated_at,
    }));
  }

  recordWebhookDelivery(provider: string, deliveryId: string): boolean {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO webhook_deliveries (provider, delivery_id, received_at)
         VALUES (?, ?, ?)`,
      )
      .run(provider, deliveryId, new Date().toISOString());
    return Number(result.changes) > 0;
  }

  recordUsageDelta(
    tenantId: string,
    monthKey: string,
    profile: string,
    spentUsd: number,
    tokensIn: number,
    tokensOut: number,
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO usage_ledger (tenant_id, month_key, profile, spent_usd, tokens_in, tokens_out, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, month_key, profile) DO UPDATE SET
           spent_usd = usage_ledger.spent_usd + excluded.spent_usd,
           tokens_in = usage_ledger.tokens_in + excluded.tokens_in,
           tokens_out = usage_ledger.tokens_out + excluded.tokens_out,
           updated_at = excluded.updated_at`,
      )
      .run(tenantId, monthKey, profile, spentUsd, tokensIn, tokensOut, now);
  }

  getMonthlyUsageLedger(tenantId: string, monthKey: string): UsageLedgerRow[] {
    const rows = this.db
      .prepare(
        `SELECT tenant_id, month_key, profile, spent_usd, tokens_in, tokens_out
         FROM usage_ledger
         WHERE tenant_id = ? AND month_key = ?`,
      )
      .all(tenantId, monthKey) as unknown as Array<{
      tenant_id: string;
      month_key: string;
      profile: string;
      spent_usd: number;
      tokens_in: number;
      tokens_out: number;
    }>;
    return rows.map((r) => ({
      tenantId: r.tenant_id,
      monthKey: r.month_key,
      profile: r.profile,
      spentUsd: r.spent_usd,
      tokensIn: r.tokens_in,
      tokensOut: r.tokens_out,
    }));
  }

  close(): void {
    this.db.close();
  }
}
