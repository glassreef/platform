import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  HermesDatabase,
  WebCredentialVault,
  migrateLegacyLocalStorageKeys,
  migrateLegacyWebStorageIfNeeded,
} from '../packages/glassreef-core/src/index';
import {
  LEGACY_MIGRATION_ATTEMPTS_KEY,
  LEGACY_MIGRATION_MARKER_KEY,
  LEGACY_MIGRATION_MAX_ATTEMPTS,
} from '../packages/glassreef-core/src/lib/db/legacy-migration';

const SERVER_ROW = {
  id: 'srv-prod-1',
  name: 'Prod Factory',
  baseUrl: 'https://factory.example.com',
  isActive: true,
  isDemo: false,
  authRequired: true,
  authType: 'password' as const,
  useRelay: true,
  createdAt: 1700000000000,
};
const LEGACY_CREDS = { username: 'operator', password: 'super-secret-password', accessToken: 'tok-123' };

describe('legacy web storage migration (hermes_* -> glassreef_*)', () => {
  let suffix: string;
  let legacyDbName: string;
  let targetDbName: string;
  let legacyKeystoreName: string;
  let legacyVaultName: string;
  let targetKeystoreName: string;
  let targetVaultName: string;
  let targetDb: HermesDatabase;

  beforeEach(() => {
    suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    legacyDbName = `test_legacy_db_${suffix}`;
    targetDbName = `test_target_db_${suffix}`;
    legacyKeystoreName = `test_legacy_ks_${suffix}`;
    legacyVaultName = `test_legacy_vault_${suffix}`;
    targetKeystoreName = `test_target_ks_${suffix}`;
    targetVaultName = `test_target_vault_${suffix}`;
    targetDb = new HermesDatabase(targetDbName);
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
  });

  afterEach(async () => {
    await targetDb.delete();
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
  });

  it('migrates legacy localStorage keys without overwriting existing glassreef.* keys', () => {
    localStorage.setItem('hermes.ui.preferences.v1', JSON.stringify({ themeMode: 'light' }));
    localStorage.setItem('hermes.security.app_lock_config', JSON.stringify({ enabled: true }));
    localStorage.setItem('hermes.blueprint.boards.srv-1', JSON.stringify({ main: 'ops' }));
    localStorage.setItem('hermes.spend_budget.v1.srv-1', JSON.stringify({ monthlyUsd: 50 }));
    localStorage.setItem('hermes.search.recent.srv-1', JSON.stringify(['deploy']));
    // Pre-existing glassreef.* key must win over legacy key
    localStorage.setItem('glassreef.search.recent.srv-2', JSON.stringify(['keep-me']));
    localStorage.setItem('hermes.search.recent.srv-2', JSON.stringify(['old-val']));

    const count = migrateLegacyLocalStorageKeys();
    expect(count).toBe(5);
    expect(localStorage.getItem('glassreef.ui.preferences.v1')).toBe(JSON.stringify({ themeMode: 'light' }));
    expect(localStorage.getItem('glassreef.security.app_lock_config')).toBe(JSON.stringify({ enabled: true }));
    expect(localStorage.getItem('glassreef.blueprint.boards.srv-1')).toBe(JSON.stringify({ main: 'ops' }));
    expect(localStorage.getItem('glassreef.spend_budget.v1.srv-1')).toBe(JSON.stringify({ monthlyUsd: 50 }));
    expect(localStorage.getItem('glassreef.search.recent.srv-1')).toBe(JSON.stringify(['deploy']));
    expect(localStorage.getItem('glassreef.search.recent.srv-2')).toBe(JSON.stringify(['keep-me']));
    expect(localStorage.getItem('hermes.ui.preferences.v1')).toBeNull();
    expect(localStorage.getItem('hermes.search.recent.srv-2')).toBeNull();
  });

  it('migrates saved servers, drafts, and re-encrypts credentials from legacy IndexedDB into glassreef_*', async () => {
    const legacyDb = new HermesDatabase(legacyDbName);
    const legacyVault = new WebCredentialVault(
      legacyKeystoreName,
      legacyVaultName,
      'hermes-vault-aes-gcm-256',
    );
    const targetVault = new WebCredentialVault(
      targetKeystoreName,
      targetVaultName,
      'glassreef-vault-aes-gcm-256',
    );

    await legacyDb.servers.put({
      id: 'srv-prod-1',
      name: 'Prod Factory',
      baseUrl: 'https://factory.example.com',
      isActive: true,
      isDemo: false,
      authRequired: true,
      authType: 'password',
      useRelay: true,
      createdAt: 1700000000000,
    });
    await legacyDb.drafts.put({
      serverId: 'srv-prod-1',
      profileName: 'default',
      conversationKey: 'sess-1',
      text: 'Unsent draft message',
      updatedAt: 1700000001000,
    });
    await legacyVault.saveCredentials('srv-prod-1', {
      username: 'operator',
      password: 'super-secret-password',
      accessToken: 'tok-123',
    });
    legacyDb.close();

    const result = await migrateLegacyWebStorageIfNeeded({
      targetDb,
      targetVault,
      legacyDbName,
      legacyKeystoreDbName: legacyKeystoreName,
      legacyVaultDbName: legacyVaultName,
      legacyMasterKeyId: 'hermes-vault-aes-gcm-256',
      ignoreMarker: true,
    });

    expect(result.migratedServers).toBe(1);
    expect(result.migratedDrafts).toBe(1);
    expect(result.migratedCredentials).toBe(1);

    const migratedServer = await targetDb.servers.get('srv-prod-1');
    expect(migratedServer?.name).toBe('Prod Factory');
    const migratedDraft = await targetDb.drafts.get(['srv-prod-1', 'default', 'sess-1']);
    expect(migratedDraft?.text).toBe('Unsent draft message');

    const migratedCreds = await targetVault.loadCredentials('srv-prod-1');
    expect(migratedCreds?.username).toBe('operator');
    expect(migratedCreds?.password).toBe('super-secret-password');
    expect(migratedCreds?.accessToken).toBe('tok-123');
  });

  async function seedLegacy(): Promise<WebCredentialVault> {
    const legacyDb = new HermesDatabase(legacyDbName);
    const legacyVault = new WebCredentialVault(legacyKeystoreName, legacyVaultName, 'hermes-vault-aes-gcm-256');
    await legacyDb.servers.put(SERVER_ROW);
    await legacyVault.saveCredentials('srv-prod-1', LEGACY_CREDS);
    legacyDb.close();
    return legacyVault;
  }

  function migrationOptions(targetVault: WebCredentialVault, ignoreMarker = false) {
    return {
      targetDb,
      targetVault,
      legacyDbName,
      legacyKeystoreDbName: legacyKeystoreName,
      legacyVaultDbName: legacyVaultName,
      legacyMasterKeyId: 'hermes-vault-aes-gcm-256',
      ignoreMarker,
    };
  }

  it('resumes an interrupted run (server copied, credentials not) instead of deleting legacy credentials', async () => {
    await seedLegacy();
    // Simulate a previous run that crashed after copying servers but before credentials.
    await targetDb.servers.put(SERVER_ROW);
    const targetVault = new WebCredentialVault(targetKeystoreName, targetVaultName, 'glassreef-vault-aes-gcm-256');

    const result = await migrateLegacyWebStorageIfNeeded(migrationOptions(targetVault));
    expect(result.completed).toBe(true);
    expect(result.migratedCredentials).toBe(1);
    expect((await targetVault.loadCredentials('srv-prod-1'))?.password).toBe('super-secret-password');
    expect(await Dexie.exists(legacyDbName)).toBe(false);
    expect(localStorage.getItem(LEGACY_MIGRATION_MARKER_KEY)).toBe('1');
  });

  it('keeps legacy stores and skips the marker when a credential copy fails, then completes on retry', async () => {
    const legacyVault = await seedLegacy();
    const failingVault = new WebCredentialVault(targetKeystoreName, targetVaultName, 'glassreef-vault-aes-gcm-256');
    failingVault.saveCredentials = async () => {
      throw new Error('QuotaExceededError');
    };

    const failed = await migrateLegacyWebStorageIfNeeded(migrationOptions(failingVault));
    expect(failed.completed).toBe(false);
    expect(failed.failedCredentialServerIds).toEqual(['srv-prod-1']);
    expect(await Dexie.exists(legacyDbName)).toBe(true);
    expect((await legacyVault.loadCredentials('srv-prod-1'))?.password).toBe('super-secret-password');
    expect(localStorage.getItem(LEGACY_MIGRATION_MARKER_KEY)).toBeNull();
    expect(localStorage.getItem(LEGACY_MIGRATION_ATTEMPTS_KEY)).toBe('1');

    const workingVault = new WebCredentialVault(targetKeystoreName, targetVaultName, 'glassreef-vault-aes-gcm-256');
    const retried = await migrateLegacyWebStorageIfNeeded(migrationOptions(workingVault));
    expect(retried.completed).toBe(true);
    expect((await workingVault.loadCredentials('srv-prod-1'))?.accessToken).toBe('tok-123');
    expect(await Dexie.exists(legacyDbName)).toBe(false);
    expect(localStorage.getItem(LEGACY_MIGRATION_MARKER_KEY)).toBe('1');
    expect(localStorage.getItem(LEGACY_MIGRATION_ATTEMPTS_KEY)).toBeNull();
  });

  it('never overwrites credentials or server rows that already exist in the target', async () => {
    await seedLegacy();
    await targetDb.servers.put({ ...SERVER_ROW, name: 'Renamed After Migration' });
    const targetVault = new WebCredentialVault(targetKeystoreName, targetVaultName, 'glassreef-vault-aes-gcm-256');
    await targetVault.saveCredentials('srv-prod-1', { username: 'operator', password: 'rotated-password' });

    const result = await migrateLegacyWebStorageIfNeeded(migrationOptions(targetVault, true));
    expect(result.completed).toBe(true);
    expect(result.migratedCredentials).toBe(0);
    expect(result.migratedServers).toBe(0);
    expect((await targetVault.loadCredentials('srv-prod-1'))?.password).toBe('rotated-password');
    expect((await targetDb.servers.get('srv-prod-1'))?.name).toBe('Renamed After Migration');
  });

  it('stops retrying after the attempt budget but leaves legacy data intact', async () => {
    const legacyVault = await seedLegacy();
    const failingVault = new WebCredentialVault(targetKeystoreName, targetVaultName, 'glassreef-vault-aes-gcm-256');
    failingVault.saveCredentials = async () => {
      throw new Error('blocked');
    };
    for (let i = 0; i < LEGACY_MIGRATION_MAX_ATTEMPTS; i += 1) {
      await migrateLegacyWebStorageIfNeeded(migrationOptions(failingVault));
    }
    expect(localStorage.getItem(LEGACY_MIGRATION_MARKER_KEY)).toBe('gave_up');
    expect(await Dexie.exists(legacyDbName)).toBe(true);
    expect((await legacyVault.loadCredentials('srv-prod-1'))?.username).toBe('operator');
    await Dexie.delete(legacyDbName);
  });

  it('shares one in-flight run for concurrent same-tab callers', async () => {
    await seedLegacy();
    const targetVault = new WebCredentialVault(targetKeystoreName, targetVaultName, 'glassreef-vault-aes-gcm-256');
    const [a, b] = await Promise.all([
      migrateLegacyWebStorageIfNeeded(migrationOptions(targetVault)),
      migrateLegacyWebStorageIfNeeded(migrationOptions(targetVault)),
    ]);
    expect(a).toBe(b);
    expect(a.migratedCredentials).toBe(1);
  });
});
