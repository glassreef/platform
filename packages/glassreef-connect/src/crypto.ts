/**
 * Envelope encryption for `glassreef-connect` token vault (AES-256-GCM).
 *
 * Each stored token row gets a fresh 32-byte random Data Encryption Key (DEK)
 * wrapped by the tenant/instance master key (or KMS adapter in Mode 2/3).
 * Ciphertext layout: `iv (12B) || authTag (16B) || ciphertext`.
 */

import crypto from 'node:crypto';

const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

export interface EnvelopeCiphertext {
  readonly dekEncrypted: Buffer;
  readonly ciphertext: Buffer;
  readonly kekId?: string;
}

export interface KeyWrappingProvider {
  readonly kekId?: string;
  wrapKey(dek: Buffer): Buffer;
  unwrapKey(wrapped: Buffer): Buffer;
}

function toAadBuffer(aad: string | Buffer | undefined): Buffer | undefined {
  if (aad === undefined) return undefined;
  return Buffer.isBuffer(aad) ? aad : Buffer.from(aad, 'utf8');
}

function aesGcmEncrypt(plaintext: Buffer, key: Buffer, aad?: Buffer): Buffer {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) cipher.setAAD(aad);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]);
}

function aesGcmDecrypt(payload: Buffer, key: Buffer, aad?: Buffer): Buffer {
  if (payload.length < IV_BYTES + TAG_BYTES) {
    throw new Error('Invalid AES-256-GCM payload: truncated buffer.');
  }
  const iv = payload.subarray(0, IV_BYTES);
  const tag = payload.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = payload.subarray(IV_BYTES + TAG_BYTES);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  if (aad) decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function createLocalMasterKeyWrapper(
  masterSecret: string,
  kekId = 'local-v1',
): KeyWrappingProvider {
  const trimmed = masterSecret.trim();
  const kek =
    /^[0-9a-fA-F]{64}$/.test(trimmed)
      ? Buffer.from(trimmed, 'hex')
      : crypto.createHash('sha256').update(trimmed, 'utf8').digest();

  return {
    kekId,
    wrapKey(dek: Buffer): Buffer {
      return aesGcmEncrypt(dek, kek);
    },
    unwrapKey(wrapped: Buffer): Buffer {
      return aesGcmDecrypt(wrapped, kek);
    },
  };
}

export function encryptEnvelopeString(
  plaintext: string,
  wrapper: KeyWrappingProvider,
  aad?: string | Buffer,
): EnvelopeCiphertext {
  const dek = crypto.randomBytes(KEY_BYTES);
  const dekEncrypted = wrapper.wrapKey(dek);
  const ciphertext = aesGcmEncrypt(Buffer.from(plaintext, 'utf8'), dek, toAadBuffer(aad));
  dek.fill(0);
  return {
    dekEncrypted,
    ciphertext,
    ...(wrapper.kekId ? { kekId: wrapper.kekId } : {}),
  };
}

export function decryptEnvelopeString(
  dekEncrypted: Buffer,
  ciphertext: Buffer,
  wrapper: KeyWrappingProvider,
  aad?: string | Buffer,
): string {
  const dek = wrapper.unwrapKey(dekEncrypted);
  try {
    return aesGcmDecrypt(ciphertext, dek, toAadBuffer(aad)).toString('utf8');
  } finally {
    dek.fill(0);
  }
}
