/**
 * Web Crypto AES-GCM 256-bit per-server credential vault.
 * Stores non-extractable CryptoKey material in a dedicated IndexedDB database
 * (`glassreef_keystore_v1`) and encrypted per-server payloads in `glassreef_vault_v1`,
 * redacting secret values from all error messages.
 */

export interface ServerTlsCredentials {
  readonly pfxBase64?: string;
  readonly pfxFileName?: string;
  readonly passphrase?: string;
  readonly certPem?: string;
  readonly certFileName?: string;
  readonly keyPem?: string;
  readonly keyFileName?: string;
  readonly caPem?: string;
  readonly caFileName?: string;
}

export interface ServerCredentials {
  username?: string;
  password?: string;
  accessToken?: string;
  refreshToken?: string;
  sessionToken?: string;
  expiresAtMs?: number;
  provider?: string;
  userId?: string;
  customHeaders?: Record<string, string>;
  tls?: ServerTlsCredentials;
}

interface EncryptedVaultRecord {
  serverId: string;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  updatedAt: number;
}

const KEYSTORE_DB_NAME = 'glassreef_keystore_v1';
const KEYSTORE_STORE = 'keys';
const MASTER_KEY_ID = 'glassreef-vault-aes-gcm-256';

const VAULT_DB_NAME = 'glassreef_vault_v1';
const VAULT_STORE = 'credentials';

const SECRET_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /(?:access_token|refresh_token|session_token|x-hermes-session-token|authorization|cookie)\s*[:=]\s*["']?[^"'\s,;]+["']?/gi,
  /hermes-gateway-ticket\.[A-Za-z0-9._~+/=-]+/gi,
];

/**
 * Redacts tokens, bearer headers, and gateway tickets from any error message
 * or string before logging or displaying to the user.
 */
export function redactSecrets(input: string, knownSecrets: readonly string[] = []): string {
  let output = input;
  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, '[REDACTED]');
  }
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 6) {
      output = output.split(secret).join('[REDACTED]');
    }
  }
  return output;
}

export function sanitizeError(error: unknown, knownSecrets: readonly string[] = []): Error {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const sanitized = new Error(redactSecrets(rawMessage, knownSecrets));
  if (error instanceof Error) {
    sanitized.name = error.name;
  }
  return sanitized;
}

function openIdb(dbName: string, storeName: string, keyPath?: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(storeName)) {
        db.createObjectStore(storeName, keyPath ? { keyPath } : undefined);
      }
    };
    req.addEventListener('success', () => resolve(req.result), { once: true });
    req.addEventListener('error', () => reject(req.error ?? new Error(`Failed to open IndexedDB ${dbName}`)), { once: true });
  });
}

function idbGet<T>(db: IDBDatabase, storeName: string, key: IDBValidKey): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.addEventListener('success', () => resolve(req.result as T | undefined), { once: true });
    req.addEventListener('error', () => reject(req.error ?? new Error(`Failed to read key from ${storeName}`)), { once: true });
  });
}

function idbPut(
  db: IDBDatabase,
  storeName: string,
  value: unknown,
  key?: IDBValidKey,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = key !== undefined ? store.put(value, key) : store.put(value);
    req.addEventListener('success', () => resolve(), { once: true });
    req.addEventListener('error', () => reject(req.error ?? new Error(`Failed to write key to ${storeName}`)), { once: true });
  });
}

function idbDelete(db: IDBDatabase, storeName: string, key: IDBValidKey): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(key);
    req.addEventListener('success', () => resolve(), { once: true });
    req.addEventListener('error', () => reject(req.error ?? new Error(`Failed to delete key from ${storeName}`)), { once: true });
  });
}

export class WebCredentialVault {
  private readonly keystoreDbName: string;
  private readonly vaultDbName: string;
  private readonly masterKeyId: string;
  private cachedKey: CryptoKey | null = null;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();

  constructor(
    keystoreDbName: string = KEYSTORE_DB_NAME,
    vaultDbName: string = VAULT_DB_NAME,
    masterKeyId: string = MASTER_KEY_ID,
  ) {
    this.keystoreDbName = keystoreDbName;
    this.vaultDbName = vaultDbName;
    this.masterKeyId = masterKeyId;
  }

  private async getOrCreateMasterKey(): Promise<CryptoKey> {
    if (this.cachedKey) return this.cachedKey;
    const db = await openIdb(this.keystoreDbName, KEYSTORE_STORE);
    try {
      const existing = await idbGet<CryptoKey>(db, KEYSTORE_STORE, this.masterKeyId);
      if (existing) {
        this.cachedKey = existing;
        return existing;
      }
      const key = await crypto.subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        false, // non-extractable
        ['encrypt', 'decrypt'],
      );
      await idbPut(db, KEYSTORE_STORE, key, this.masterKeyId);
      this.cachedKey = key;
      return key;
    } finally {
      db.close();
    }
  }

  async saveCredentials(serverId: string, credentials: ServerCredentials): Promise<void> {
    const knownSecrets = collectSecretValues(credentials);
    try {
      const key = await this.getOrCreateMasterKey();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const plaintext = this.encoder.encode(JSON.stringify(credentials));
      const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);

      const record: EncryptedVaultRecord = {
        serverId,
        iv,
        ciphertext,
        updatedAt: Date.now(),
      };

      const db = await openIdb(this.vaultDbName, VAULT_STORE, 'serverId');
      try {
        await idbPut(db, VAULT_STORE, record);
      } finally {
        db.close();
      }
    } catch (error) {
      throw sanitizeError(error, knownSecrets);
    }
  }

  async loadCredentials(serverId: string): Promise<ServerCredentials | null> {
    try {
      const db = await openIdb(this.vaultDbName, VAULT_STORE, 'serverId');
      let record: EncryptedVaultRecord | undefined;
      try {
        record = await idbGet<EncryptedVaultRecord>(db, VAULT_STORE, serverId);
      } finally {
        db.close();
      }
      if (!record) return null;

      const key = await this.getOrCreateMasterKey();
      const ivBytes = new Uint8Array(record.iv);
      const plaintextBuffer = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: ivBytes },
        key,
        record.ciphertext,
      );
      const parsed: unknown = JSON.parse(this.decoder.decode(plaintextBuffer));
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return null;
      }
      return parsed as ServerCredentials;
    } catch (error) {
      throw sanitizeError(error);
    }
  }

  async deleteCredentials(serverId: string): Promise<void> {
    try {
      const db = await openIdb(this.vaultDbName, VAULT_STORE, 'serverId');
      try {
        await idbDelete(db, VAULT_STORE, serverId);
      } finally {
        db.close();
      }
    } catch (error) {
      throw sanitizeError(error);
    }
  }

  async patchCredentials(
    serverId: string,
    patch: Partial<ServerCredentials>,
  ): Promise<ServerCredentials> {
    const existing = (await this.loadCredentials(serverId)) ?? {};
    const merged: ServerCredentials = {
      ...existing,
      ...patch,
      customHeaders:
        patch.customHeaders !== undefined ? patch.customHeaders : existing.customHeaders,
      tls: patch.tls !== undefined ? patch.tls : existing.tls,
    };
    await this.saveCredentials(serverId, merged);
    return merged;
  }
}

function collectSecretValues(credentials: ServerCredentials): string[] {
  const values: string[] = [];
  if (credentials.password) values.push(credentials.password);
  if (credentials.accessToken) values.push(credentials.accessToken);
  if (credentials.refreshToken) values.push(credentials.refreshToken);
  if (credentials.sessionToken) values.push(credentials.sessionToken);
  if (credentials.customHeaders) {
    for (const val of Object.values(credentials.customHeaders)) {
      if (val) values.push(val);
    }
  }
  if (credentials.tls) {
    if (credentials.tls.passphrase) values.push(credentials.tls.passphrase);
    if (credentials.tls.pfxBase64) values.push(credentials.tls.pfxBase64);
    if (credentials.tls.keyPem) values.push(credentials.tls.keyPem);
  }
  return values;
}

export const credentialVault = new WebCredentialVault();
