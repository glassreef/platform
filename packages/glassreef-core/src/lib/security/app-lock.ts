/**
 * App Lock service supporting WebAuthn Passkey authentication + salted SHA-256
 * 6-digit PIN fallback, configurable inactivity timer, and lock state listeners.
 */

export type AppLockTimeoutMs = 0 | 60_000 | 300_000 | 900_000;

export interface AppLockConfig {
  enabled: boolean;
  passkeyCredentialId?: string;
  pinHashHex?: string;
  pinSaltHex?: string;
  inactivityTimeoutMs: AppLockTimeoutMs;
}

export interface AppLockState {
  enabled: boolean;
  locked: boolean;
  hasPasskey: boolean;
  hasPin: boolean;
  inactivityTimeoutMs: AppLockTimeoutMs;
}

export type AppLockListener = (state: AppLockState) => void;

import { migrateLegacyLocalStorageKeys } from '../db/legacy-migration';

const STORAGE_KEY = 'glassreef.security.app_lock_config';
const PIN_REGEX = /^\d{6}$/;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hashPinWithSalt(pin: string, saltHex: string): Promise<string> {
  const data = new TextEncoder().encode(`${saltHex}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export class AppLockService {
  private config: AppLockConfig;
  private locked = false;
  private inactivityTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<AppLockListener>();

  constructor() {
    this.config = this.loadConfig();
    if (this.config.enabled && (this.config.pinHashHex || this.config.passkeyCredentialId)) {
      this.locked = true;
    }
  }

  private loadConfig(): AppLockConfig {
    if (typeof localStorage === 'undefined') {
      return { enabled: false, inactivityTimeoutMs: 300_000 };
    }
    migrateLegacyLocalStorageKeys();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { enabled: false, inactivityTimeoutMs: 300_000 };
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) {
        return { enabled: false, inactivityTimeoutMs: 300_000 };
      }
      const obj = parsed as Partial<AppLockConfig>;
      return {
        enabled: obj.enabled === true,
        passkeyCredentialId:
          typeof obj.passkeyCredentialId === 'string' ? obj.passkeyCredentialId : undefined,
        pinHashHex: typeof obj.pinHashHex === 'string' ? obj.pinHashHex : undefined,
        pinSaltHex: typeof obj.pinSaltHex === 'string' ? obj.pinSaltHex : undefined,
        inactivityTimeoutMs:
          obj.inactivityTimeoutMs === 0 ||
          obj.inactivityTimeoutMs === 60_000 ||
          obj.inactivityTimeoutMs === 300_000 ||
          obj.inactivityTimeoutMs === 900_000
            ? obj.inactivityTimeoutMs
            : 300_000,
      };
    } catch {
      return { enabled: false, inactivityTimeoutMs: 300_000 };
    }
  }

  private saveConfig(): void {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
  }

  private emit(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  getState(): AppLockState {
    return {
      enabled: this.config.enabled,
      locked: this.locked,
      hasPasskey: Boolean(this.config.passkeyCredentialId),
      hasPin: Boolean(this.config.pinHashHex && this.config.pinSaltHex),
      inactivityTimeoutMs: this.config.inactivityTimeoutMs,
    };
  }

  subscribe(listener: AppLockListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  isPasskeySupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof PublicKeyCredential !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.credentials)
    );
  }

  /**
   * Configures a 6-digit PIN using a 16-byte random salt + SHA-256 hash.
   */
  async setPin(pin: string): Promise<void> {
    if (!PIN_REGEX.test(pin)) {
      throw new Error('PIN must be exactly 6 digits.');
    }
    const saltBytes = crypto.getRandomValues(new Uint8Array(16));
    const saltHex = bytesToHex(saltBytes);
    const hashHex = await hashPinWithSalt(pin, saltHex);

    this.config = {
      ...this.config,
      enabled: true,
      pinSaltHex: saltHex,
      pinHashHex: hashHex,
    };
    this.saveConfig();
    this.resetInactivityTimer();
    this.emit();
  }

  async verifyPin(pin: string): Promise<boolean> {
    if (!PIN_REGEX.test(pin)) return false;
    if (!this.config.pinSaltHex || !this.config.pinHashHex) return false;
    const candidateHash = await hashPinWithSalt(pin, this.config.pinSaltHex);
    const valid = constantTimeEquals(candidateHash, this.config.pinHashHex);
    if (valid) {
      this.unlock();
    }
    return valid;
  }

  /**
   * Registers a platform WebAuthn Passkey for biometric / OS unlock on HTTPS or localhost.
   */
  async registerPasskey(userDisplayName = 'Eidolon for Hermes'): Promise<boolean> {
    if (!this.isPasskeySupported()) return false;
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userId = crypto.getRandomValues(new Uint8Array(16));

    const credential = await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: 'Eidolon for Hermes' },
        user: {
          id: userId,
          name: 'hermes-local-user',
          displayName: userDisplayName,
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 }, // ES256
          { type: 'public-key', alg: -257 }, // RS256
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
        },
        timeout: 60_000,
      },
    });

    if (!credential || credential.type !== 'public-key') return false;
    const pkCred = credential as PublicKeyCredential;
    const credId = bytesToBase64Url(new Uint8Array(pkCred.rawId));
    this.config = {
      ...this.config,
      enabled: true,
      passkeyCredentialId: credId,
    };
    this.saveConfig();
    this.resetInactivityTimer();
    this.emit();
    return true;
  }

  async unlockWithPasskey(): Promise<boolean> {
    if (!this.isPasskeySupported() || !this.config.passkeyCredentialId) {
      return false;
    }
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const allowId = base64UrlToBytes(this.config.passkeyCredentialId);

    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        allowCredentials: [
          {
            type: 'public-key',
            id: allowId.buffer as ArrayBuffer,
          },
        ],
        userVerification: 'required',
        timeout: 60_000,
      },
    });

    if (assertion) {
      this.unlock();
      return true;
    }
    return false;
  }

  setInactivityTimeout(timeoutMs: AppLockTimeoutMs): void {
    this.config = {
      ...this.config,
      inactivityTimeoutMs: timeoutMs,
    };
    this.saveConfig();
    this.resetInactivityTimer();
    this.emit();
  }

  disable(): void {
    this.clearInactivityTimer();
    this.config = {
      enabled: false,
      inactivityTimeoutMs: this.config.inactivityTimeoutMs,
    };
    this.locked = false;
    this.saveConfig();
    this.emit();
  }

  lockNow(): void {
    if (!this.config.enabled) return;
    this.clearInactivityTimer();
    if (!this.locked) {
      this.locked = true;
      this.emit();
    }
  }

  private unlock(): void {
    this.locked = false;
    this.resetInactivityTimer();
    this.emit();
  }

  /**
   * Call on user interaction (pointerdown, keydown) to defer auto-lock.
   */
  recordActivity(): void {
    if (!this.config.enabled || this.locked) return;
    this.resetInactivityTimer();
  }

  /**
   * Call on `document.visibilitychange` when tab becomes hidden.
   */
  handleVisibilityHidden(): void {
    if (!this.config.enabled || this.locked) return;
    if (this.config.inactivityTimeoutMs === 0) {
      this.lockNow();
    }
  }

  private resetInactivityTimer(): void {
    this.clearInactivityTimer();
    if (!this.config.enabled || this.locked) return;
    const timeout = this.config.inactivityTimeoutMs;
    if (timeout > 0) {
      this.inactivityTimer = setTimeout(() => {
        this.lockNow();
      }, timeout);
    }
  }

  private clearInactivityTimer(): void {
    if (this.inactivityTimer !== null) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
  }
}

export const appLockService = new AppLockService();
