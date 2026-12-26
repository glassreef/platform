/**
 * One-time silent startup migration from legacy `hermes_*` / `hermes.*` browser
 * storage names to `glassreef_*` / `glassreef.*`.
 *
 * Preserves user-owned state (saved servers, encrypted credentials, unsent
 * drafts, UI preferences, App Lock config, board overrides, spend budgets, and
 * recent searches) while letting pure server caches re-hydrate cleanly.
 */

import Dexie from 'dexie';
import { HermesDatabase, hermesDb } from './database';
import { WebCredentialVault, credentialVault } from '../security/credential-vault';

export const LEGACY_DB_NAME = 'hermes_eidolon_v1';
export const LEGACY_KEYSTORE_DB_NAME = 'hermes_keystore_v1';
export const LEGACY_VAULT_DB_NAME = 'hermes_vault_v1';
export const LEGACY_MASTER_KEY_ID = 'hermes-vault-aes-gcm-256';
export const LEGACY_MIGRATION_MARKER_KEY = 'glassreef.migration.legacy_v1_done';

const EXACT_KEY_MAP: ReadonlyArray<readonly [string, string]> = [
  ['hermes.ui.preferences.v1', 'glassreef.ui.preferences.v1'],
  ['hermes.security.app_lock_config', 'glassreef.security.app_lock_config'],
];

const PREFIX_KEY_MAP: ReadonlyArray<readonly [string, string]> = [
  ['hermes.blueprint.boards.', 'glassreef.blueprint.boards.'],
  ['hermes.spend_budget.v1.', 'glassreef.spend_budget.v1.'],
  ['hermes.search.recent.', 'glassreef.search.recent.'],
];

export interface LegacyWebMigrationOptions {
  readonly targetDb?: HermesDatabase;
  readonly targetVault?: WebCredentialVault;
  readonly legacyDbName?: string;
  readonly legacyKeystoreDbName?: string;
  readonly legacyVaultDbName?: string;
  readonly legacyMasterKeyId?: string;
  readonly ignoreMarker?: boolean;
}

export interface LegacyWebMigrationResult {
  readonly migratedLocalStorageKeys: number;
  readonly migratedServers: number;
  readonly migratedDrafts: number;
  readonly migratedCredentials: number;
}

function deleteIdbQuietly(dbName: string): Promise<void> {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.deleteDatabase !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(dbName);
      req.addEventListener('success', () => resolve(), { once: true });
      req.addEventListener('error', () => resolve(), { once: true });
      req.addEventListener('blocked', () => resolve(), { once: true });
    } catch {
      resolve();
    }
  });
}

/**
 * Synchronously migrates legacy `hermes.*` `localStorage` keys to `glassreef.*`
 * without overwriting any `glassreef.*` key that already exists.
 */
export function migrateLegacyLocalStorageKeys(): number {
  if (
    typeof localStorage === 'undefined' ||
    typeof localStorage.getItem !== 'function' ||
    typeof localStorage.setItem !== 'function'
  ) {
    return 0;
  }

  let migrated = 0;

  for (const [legacyKey, nextKey] of EXACT_KEY_MAP) {
    try {
      const legacyVal = localStorage.getItem(legacyKey);
      if (legacyVal !== null) {
        if (localStorage.getItem(nextKey) === null) {
          localStorage.setItem(nextKey, legacyVal);
          migrated += 1;
        }
        localStorage.removeItem(legacyKey);
      }
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }

  if (typeof localStorage.key === 'function') {
    const dynamicMoves: Array<readonly [string, string]> = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key) continue;
      for (const [legacyPrefix, nextPrefix] of PREFIX_KEY_MAP) {
        if (key.startsWith(legacyPrefix)) {
          dynamicMoves.push([key, `${nextPrefix}${key.slice(legacyPrefix.length)}`]);
          break;
        }
      }
    }

    for (const [legacyKey, nextKey] of dynamicMoves) {
      try {
        const legacyVal = localStorage.getItem(legacyKey);
        if (legacyVal !== null) {
          if (localStorage.getItem(nextKey) === null) {
            localStorage.setItem(nextKey, legacyVal);
            migrated += 1;
          }
          localStorage.removeItem(legacyKey);
        }
      } catch {
        // Ignore storage errors
      }
    }
  }

  return migrated;
}

export const LEGACY_MIGRATION_ATTEMPTS_KEY = 'glassreef.migration.legacy_v1_attempts';
/** After this many incomplete attempts we stop retrying on every boot but keep legacy data intact. */
export const LEGACY_MIGRATION_MAX_ATTEMPTS = 5;
const LEGACY_MIGRATION_LOCK_NAME = 'glassreef-legacy-storage-migration-v1';

export interface LegacyWebMigrationResultDetail extends LegacyWebMigrationResult {
  /** `true` only when every legacy record was copied (or already present) and legacy stores were removed. */
  readonly completed: boolean;
  readonly failedCredentialServerIds: readonly string[];
}

function readLocal(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function'
      ? localStorage.getItem(key)
      : null;
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

interface WebLocksLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

/** Serialises the migration across tabs (Web Locks API) when available. */
async function withCrossTabLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { locks?: WebLocksLike }).locks
      : undefined;
  if (locks && typeof locks.request === 'function') {
    return locks.request(LEGACY_MIGRATION_LOCK_NAME, fn);
  }
  return fn();
}

let inFlightMigration: Promise<LegacyWebMigrationResultDetail> | null = null;

/**
 * Runs a one-time silent migration from legacy `hermes_eidolon_v1` /
 * `hermes_vault_v1` / `hermes.*` storage into `glassreef_workspace_v1` /
 * `glassreef_vault_v1` / `glassreef.*`. Safe to call on every app startup.
 *
 * Data-safety invariants:
 *  - Copy → verify → delete: legacy databases are deleted only after *every* legacy server,
 *    draft, and credential is confirmed present in the target stores.
 *  - Idempotent per record: existing target rows/credentials are never overwritten, so an
 *    interrupted run simply resumes on the next boot.
 *  - Serialised across tabs (Web Locks) and within a tab (shared in-flight promise).
 *  - The completion marker is only written on full success. After
 *    {@link LEGACY_MIGRATION_MAX_ATTEMPTS} incomplete attempts, retries stop but legacy data is
 *    left in place for recovery.
 */
export async function migrateLegacyWebStorageIfNeeded(
  options: LegacyWebMigrationOptions = {},
): Promise<LegacyWebMigrationResultDetail> {
  if (!options.ignoreMarker && inFlightMigration) return inFlightMigration;
  const run = withCrossTabLock(() => runLegacyWebMigration(options));
  if (!options.ignoreMarker) {
    inFlightMigration = run.finally(() => {
      inFlightMigration = null;
    });
    return inFlightMigration;
  }
  return run;
}

async function runLegacyWebMigration(
  options: LegacyWebMigrationOptions,
): Promise<LegacyWebMigrationResultDetail> {
  const migratedLocalStorageKeys = migrateLegacyLocalStorageKeys();
  const noop = (completed: boolean): LegacyWebMigrationResultDetail => ({
    migratedLocalStorageKeys,
    migratedServers: 0,
    migratedDrafts: 0,
    migratedCredentials: 0,
    completed,
    failedCredentialServerIds: [],
  });

  // Re-checked inside the cross-tab lock: another tab may have just finished.
  if (!options.ignoreMarker) {
    const marker = readLocal(LEGACY_MIGRATION_MARKER_KEY);
    if (marker === '1') return noop(true);
    if (marker === 'gave_up') return noop(false);
  }

  const targetDb = options.targetDb ?? hermesDb;
  const targetVault = options.targetVault ?? credentialVault;
  const legacyDbName = options.legacyDbName ?? LEGACY_DB_NAME;
  const legacyKeystoreDbName = options.legacyKeystoreDbName ?? LEGACY_KEYSTORE_DB_NAME;
  const legacyVaultDbName = options.legacyVaultDbName ?? LEGACY_VAULT_DB_NAME;
  const legacyMasterKeyId = options.legacyMasterKeyId ?? LEGACY_MASTER_KEY_ID;

  let migratedServers = 0;
  let migratedDrafts = 0;
  let migratedCredentials = 0;
  const failedCredentialServerIds: string[] = [];
  let allCopied = true;

  try {
    const legacyExists = await Dexie.exists(legacyDbName).catch(() => false);
    if (legacyExists) {
      const legacyDb = new HermesDatabase(legacyDbName);
      try {
        const [legacyServers, legacyDrafts] = await Promise.all([
          legacyDb.servers.toArray(),
          legacyDb.drafts.toArray(),
        ]);

        // 1. Credentials first (most valuable, slowest to recreate). Never overwrite a target
        //    credential; verify each copy by reading it back before counting it as migrated.
        if (legacyServers.length > 0) {
          const legacyVault = new WebCredentialVault(
            legacyKeystoreDbName,
            legacyVaultDbName,
            legacyMasterKeyId,
          );
          for (const server of legacyServers) {
            try {
              const existingTarget = await targetVault.loadCredentials(server.id);
              if (existingTarget) continue;
              const creds = await legacyVault.loadCredentials(server.id);
              if (!creds) continue;
              await targetVault.saveCredentials(server.id, creds);
              const verified = await targetVault.loadCredentials(server.id);
              if (!verified) throw new Error('credential_verify_failed');
              migratedCredentials += 1;
            } catch {
              allCopied = false;
              failedCredentialServerIds.push(server.id);
            }
          }
        }

        // 2. Servers and drafts: add only rows missing from the target (never clobber edits made
        //    since a previous partial run).
        await targetDb.transaction('rw', targetDb.servers, targetDb.drafts, async () => {
          for (const server of legacyServers) {
            if (!(await targetDb.servers.get(server.id))) {
              await targetDb.servers.put(server);
              migratedServers += 1;
            }
          }
          for (const draft of legacyDrafts) {
            const key: [string, string, string] = [
              draft.serverId,
              draft.profileName,
              draft.conversationKey,
            ];
            if (!(await targetDb.drafts.get(key))) {
              await targetDb.drafts.put(draft);
              migratedDrafts += 1;
            }
          }
        });

        // 3. Verify every legacy server row landed before allowing deletion.
        const presentIds = new Set(
          (await targetDb.servers.bulkGet(legacyServers.map((s) => s.id)))
            .filter((row): row is NonNullable<typeof row> => Boolean(row))
            .map((row) => row.id),
        );
        if (legacyServers.some((s) => !presentIds.has(s.id))) allCopied = false;
      } finally {
        legacyDb.close();
      }

      // 4. Only now is it safe to remove the legacy databases.
      if (allCopied) {
        await Promise.all([
          deleteIdbQuietly(legacyDbName),
          deleteIdbQuietly(legacyVaultDbName),
          deleteIdbQuietly(legacyKeystoreDbName),
        ]);
      }
    }

    if (allCopied && typeof caches !== 'undefined' && typeof caches.keys === 'function') {
      const names = await caches.keys().catch(() => [] as string[]);
      await Promise.all(
        names
          .filter((name) => name.startsWith('hermes-media-'))
          .map((name) => caches.delete(name).catch(() => false)),
      );
    }
  } catch {
    // Migration is strictly best-effort and must never block app bootstrap. Legacy data is kept.
    allCopied = false;
  }

  if (!options.ignoreMarker) {
    if (allCopied) {
      writeLocal(LEGACY_MIGRATION_MARKER_KEY, '1');
      writeLocal(LEGACY_MIGRATION_ATTEMPTS_KEY, null);
    } else {
      const attempts = Number(readLocal(LEGACY_MIGRATION_ATTEMPTS_KEY) ?? '0') + 1;
      if (attempts >= LEGACY_MIGRATION_MAX_ATTEMPTS) {
        writeLocal(LEGACY_MIGRATION_MARKER_KEY, 'gave_up');
        writeLocal(LEGACY_MIGRATION_ATTEMPTS_KEY, null);
      } else {
        writeLocal(LEGACY_MIGRATION_ATTEMPTS_KEY, String(attempts));
      }
    }
  }

  return {
    migratedLocalStorageKeys,
    migratedServers,
    migratedDrafts,
    migratedCredentials,
    completed: allCopied,
    failedCredentialServerIds,
  };
}
