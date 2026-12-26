/**
 * Cloud KMS Envelope Key Wrapping (`AWS KMS` / `GCP Cloud KMS` / cached async wrapper).
 *
 * Keeps `glassreef-connect` zero-dependency by accepting pluggable async KMS wrap/unwrap
 * delegates and caching unwrapped DEKs in memory for a short TTL (default 5m) so
 * high-QPS `extAuthz` token resolution does not hit cloud KMS on every request.
 */

import crypto from 'node:crypto';

export interface AsyncKeyWrappingProvider {
  readonly providerName: string;
  wrapKey(dek: Buffer): Promise<Buffer>;
  unwrapKey(wrapped: Buffer): Promise<Buffer>;
}

export interface KmsCacheOptions {
  readonly ttlMs?: number;
  readonly maxEntries?: number;
}

export function createCachedKmsWrapper(
  inner: AsyncKeyWrappingProvider,
  options: KmsCacheOptions = {},
): AsyncKeyWrappingProvider {
  const ttlMs = options.ttlMs ?? 5 * 60 * 1000;
  const maxEntries = options.maxEntries ?? 500;
  const cache = new Map<string, { readonly dek: Buffer; readonly expiresAtMs: number }>();

  return {
    providerName: `${inner.providerName}:cached`,
    wrapKey(dek: Buffer): Promise<Buffer> {
      return inner.wrapKey(dek);
    },
    async unwrapKey(wrapped: Buffer): Promise<Buffer> {
      const key = crypto.createHash('sha256').update(wrapped).digest('base64');
      const now = Date.now();
      const hit = cache.get(key);
      if (hit && hit.expiresAtMs > now) {
        return Buffer.from(hit.dek);
      }
      const dek = await inner.unwrapKey(wrapped);
      if (cache.size >= maxEntries) {
        const oldest = cache.keys().next().value;
        if (oldest) cache.delete(oldest);
      }
      cache.set(key, { dek: Buffer.from(dek), expiresAtMs: now + ttlMs });
      return dek;
    },
  };
}
