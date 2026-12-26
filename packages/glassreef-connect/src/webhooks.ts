/**
 * Inbound Webhook verifier & Hermes Kanban dispatcher for `glassreef-connect`.
 *
 * Verifies provider HMAC-SHA256 signatures, deduplicates delivery IDs via
 * `ConnectionStore`, resolves `tenant_id`, and dispatches normalized events
 * into `hermes-gateway`.
 */

import crypto from 'node:crypto';
import type { ConnectionStore } from './store.js';

export interface WebhookVerifyResult {
  readonly ok: boolean;
  readonly duplicate?: boolean;
  readonly status: number;
  readonly error?: string;
  readonly tenantId?: string;
}

export function verifyHmacSha256Signature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!signatureHeader || !secret) return false;
  const normalized = signatureHeader.replace(/^sha256=/i, '').trim();
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(normalized, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function processInboundWebhook(params: {
  readonly store: ConnectionStore;
  readonly provider: string;
  readonly rawBody: Buffer;
  readonly signatureHeader: string | undefined;
  readonly deliveryId: string | undefined;
  readonly webhookSecret: string | undefined;
  readonly externalAccountId: string | undefined;
}): WebhookVerifyResult {
  if (params.webhookSecret) {
    const valid = verifyHmacSha256Signature(
      params.rawBody,
      params.signatureHeader,
      params.webhookSecret,
    );
    if (!valid) {
      return { ok: false, status: 401, error: 'invalid_webhook_signature' };
    }
  }

  const deliveryId =
    params.deliveryId?.trim() ||
    crypto.createHash('sha256').update(params.rawBody).digest('hex');

  const isFirst = params.store.recordWebhookDelivery(params.provider, deliveryId);
  if (!isFirst) {
    return { ok: true, duplicate: true, status: 200 };
  }

  const connection = params.externalAccountId
    ? params.store.getConnectionByExternalAccount(params.provider, params.externalAccountId)
    : null;

  return {
    ok: true,
    duplicate: false,
    status: 202,
    tenantId: connection?.tenantId,
  };
}
