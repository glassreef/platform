/**
 * PostgreSQL ConnectionStore for HA Enterprise VPC (Mode 2) & Multi-Tenant GlassReef (Mode 3).
 *
 * Accepts any standard SQL query executor (`pg.Pool`, `postgres.js`, `@neondatabase/serverless`)
 * via `PgQueryable`, uses `pg_advisory_xact_lock` to serialize single-use rotating refresh tokens
 * (such as Etsy v3), and ships the canonical DDL migration script.
 */

import type {
  ConnectionStatus,
  ConnectorConnectionRecord,
  EncryptedTokenRecord,
} from './store.js';

export interface PgQueryResult<Row = Record<string, unknown>> {
  readonly rows: readonly Row[];
  readonly rowCount?: number | null;
}

export interface PgClient extends PgQueryable {
  release(): void;
}

export interface PgQueryable {
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<PgQueryResult<Row>>;
  /** Optional pool checkout so `withRefreshLock` runs BEGIN / advisory lock / COMMIT on one session. */
  connect?(): Promise<PgClient>;
}

export const POSTGRES_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS connections (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL,
  provider            TEXT NOT NULL,
  external_account_id TEXT,
  account_label       TEXT NOT NULL,
  granted_scopes      JSONB NOT NULL DEFAULT '[]'::jsonb,
  status              TEXT NOT NULL,
  last_refreshed_at   TIMESTAMPTZ,
  last_error_code     TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_connections_tenant_provider
  ON connections (tenant_id, provider);

CREATE TABLE IF NOT EXISTS connection_tokens (
  connection_id     TEXT PRIMARY KEY REFERENCES connections(id) ON DELETE CASCADE,
  tenant_id         TEXT NOT NULL,
  dek_encrypted     BYTEA NOT NULL,
  access_token_enc  BYTEA NOT NULL,
  refresh_token_enc BYTEA,
  expires_at        TIMESTAMPTZ NOT NULL,
  token_version     INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  provider    TEXT NOT NULL,
  delivery_id TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, delivery_id)
);

CREATE TABLE IF NOT EXISTS usage_ledger (
  tenant_id  TEXT NOT NULL,
  month_key  TEXT NOT NULL,
  profile    TEXT NOT NULL,
  spent_usd  DOUBLE PRECISION NOT NULL DEFAULT 0,
  tokens_in  BIGINT NOT NULL DEFAULT 0,
  tokens_out BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, month_key, profile)
);
`;

interface PgConnectionRow {
  id: string;
  tenant_id: string;
  provider: string;
  external_account_id: string | null;
  account_label: string;
  granted_scopes: string[] | string;
  status: string;
  last_refreshed_at: string | Date | null;
  last_error_code: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

interface PgTokenRow {
  connection_id: string;
  tenant_id: string;
  dek_encrypted: Buffer | Uint8Array;
  access_token_enc: Buffer | Uint8Array;
  refresh_token_enc: Buffer | Uint8Array | null;
  expires_at: string | Date;
  token_version: number;
}

function toIso(val: string | Date | null): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : val;
}

function mapPgConnection(row: PgConnectionRow): ConnectorConnectionRecord {
  const scopes = Array.isArray(row.granted_scopes)
    ? row.granted_scopes
    : (JSON.parse(row.granted_scopes || '[]') as string[]);
  return {
    id: row.id,
    tenantId: row.tenant_id,
    provider: row.provider,
    externalAccountId: row.external_account_id,
    accountLabel: row.account_label,
    grantedScopes: scopes,
    status: row.status as ConnectionStatus,
    lastRefreshedAt: toIso(row.last_refreshed_at),
    lastErrorCode: row.last_error_code,
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
    updatedAt: toIso(row.updated_at) ?? new Date().toISOString(),
  };
}

export class PostgresConnectionStore {
  private readonly pg: PgQueryable;

  constructor(pg: PgQueryable) {
    this.pg = pg;
  }

  async migrate(): Promise<void> {
    await this.pg.query(POSTGRES_SCHEMA_DDL);
  }

  async listConnections(tenantId: string): Promise<ConnectorConnectionRecord[]> {
    const res = await this.pg.query<PgConnectionRow>(
      `SELECT * FROM connections WHERE tenant_id = $1 ORDER BY created_at ASC`,
      [tenantId],
    );
    return res.rows.map(mapPgConnection);
  }

  async getConnectionByProvider(
    tenantId: string,
    provider: string,
  ): Promise<ConnectorConnectionRecord | null> {
    const res = await this.pg.query<PgConnectionRow>(
      `SELECT * FROM connections WHERE tenant_id = $1 AND provider = $2 ORDER BY updated_at DESC LIMIT 1`,
      [tenantId, provider],
    );
    return res.rows[0] ? mapPgConnection(res.rows[0]) : null;
  }

  async getTokens(tenantId: string, connectionId: string): Promise<EncryptedTokenRecord | null> {
    const res = await this.pg.query<PgTokenRow>(
      `SELECT * FROM connection_tokens WHERE tenant_id = $1 AND connection_id = $2`,
      [tenantId, connectionId],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      connectionId: row.connection_id,
      tenantId: row.tenant_id,
      dekEncrypted: Buffer.from(row.dek_encrypted),
      accessTokenEnc: Buffer.from(row.access_token_enc),
      refreshTokenEnc: row.refresh_token_enc ? Buffer.from(row.refresh_token_enc) : null,
      expiresAt: toIso(row.expires_at) ?? new Date().toISOString(),
      tokenVersion: row.token_version,
    };
  }

  /**
   * Acquires a PostgreSQL transaction-scoped 64-bit advisory lock for `connectionId`
   * on a dedicated checked-out client (when pooled) so multiple `glassreef-connect` replicas
   * never double-refresh a single-use Etsy token.
   */
  async withRefreshLock<T>(
    connectionId: string,
    fn: (tx: PgQueryable) => Promise<T>,
  ): Promise<T> {
    const client = this.pg.connect ? await this.pg.connect() : null;
    const executor: PgQueryable = client ?? this.pg;
    try {
      await executor.query('BEGIN');
      try {
        await executor.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
          connectionId,
        ]);
        const result = await fn(executor);
        await executor.query('COMMIT');
        return result;
      } catch (err) {
        await executor.query('ROLLBACK');
        throw err;
      }
    } finally {
      client?.release();
    }
  }

  async updateConnectionStatus(
    tenantId: string,
    connectionId: string,
    status: ConnectionStatus,
    lastErrorCode: string | null = null,
  ): Promise<void> {
    await this.pg.query(
      `UPDATE connections SET status = $1, last_error_code = $2, updated_at = now()
       WHERE tenant_id = $3 AND id = $4`,
      [status, lastErrorCode, tenantId, connectionId],
    );
  }

  async recordWebhookDelivery(provider: string, deliveryId: string): Promise<boolean> {
    const res = await this.pg.query(
      `INSERT INTO webhook_deliveries (provider, delivery_id)
       VALUES ($1, $2) ON CONFLICT (provider, delivery_id) DO NOTHING`,
      [provider, deliveryId],
    );
    return (res.rowCount ?? 0) > 0;
  }
}
