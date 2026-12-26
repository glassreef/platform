/**
 * Per-tenant & per-profile Monthly USD Budget Metering for `glassreef-connect`.
 *
 * Complements `agentgateway.dev`'s native two-phase token rate limits (RPM/TPM)
 * by maintaining a persistent monthly USD ledger across restarts and firing
 * `onBudgetExceeded` when a tenant or profile hits its configured cap.
 */

export interface UsageEvent {
  readonly tenantId: string;
  readonly profile: string;
  readonly model: string;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly estimatedUsd: number;
  readonly timestamp?: string;
}

export interface TenantBudgetStatus {
  readonly tenantId: string;
  readonly monthKey: string;
  readonly spentUsd: number;
  readonly monthlyCapUsd: number | null;
  readonly remainingUsd: number | null;
  readonly budgetExceeded: boolean;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly byProfile: Readonly<Record<string, { readonly spentUsd: number; readonly tokens: number }>>;
}

function currentMonthKey(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

interface LedgerBucket {
  spentUsd: number;
  tokensIn: number;
  tokensOut: number;
  byProfile: Record<string, { spentUsd: number; tokens: number }>;
}

import type { UsageLedgerRow } from './store.js';

export interface MeteringPersistence {
  recordUsageDelta(
    tenantId: string,
    monthKey: string,
    profile: string,
    spentUsd: number,
    tokensIn: number,
    tokensOut: number,
  ): void;
  getMonthlyUsageLedger(tenantId: string, monthKey: string): UsageLedgerRow[];
}

export class BudgetMeteringService {
  private readonly monthlyCaps = new Map<string, number>();
  private readonly ledgers = new Map<string, LedgerBucket>();
  private readonly onBudgetExceeded?: (status: TenantBudgetStatus) => void;
  private readonly persistence?: MeteringPersistence;

  constructor(
    options: {
      readonly onBudgetExceeded?: (status: TenantBudgetStatus) => void;
      readonly persistence?: MeteringPersistence;
    } = {},
  ) {
    this.onBudgetExceeded = options.onBudgetExceeded;
    this.persistence = options.persistence;
  }

  setTenantMonthlyCap(tenantId: string, monthlyCapUsd: number): void {
    this.monthlyCaps.set(tenantId, monthlyCapUsd);
  }

  recordUsage(event: UsageEvent): TenantBudgetStatus {
    const monthKey = currentMonthKey(event.timestamp);
    const usd = Math.max(0, Number.isFinite(event.estimatedUsd) ? event.estimatedUsd : 0);
    const tIn = Math.max(0, Math.floor(event.tokensIn));
    const tOut = Math.max(0, Math.floor(event.tokensOut));

    const prevStatus = this.getStatus(event.tenantId, monthKey);
    const wasExceeded = prevStatus.budgetExceeded;

    if (this.persistence) {
      this.persistence.recordUsageDelta(event.tenantId, monthKey, event.profile, usd, tIn, tOut);
    } else {
      const key = `${event.tenantId}:${monthKey}`;
      const bucket = this.ledgers.get(key) ?? {
        spentUsd: 0,
        tokensIn: 0,
        tokensOut: 0,
        byProfile: {},
      };
      bucket.spentUsd = Number((bucket.spentUsd + usd).toFixed(6));
      bucket.tokensIn += tIn;
      bucket.tokensOut += tOut;
      const prof = bucket.byProfile[event.profile] ?? { spentUsd: 0, tokens: 0 };
      prof.spentUsd = Number((prof.spentUsd + usd).toFixed(6));
      prof.tokens += tIn + tOut;
      bucket.byProfile[event.profile] = prof;
      this.ledgers.set(key, bucket);
    }

    const status = this.getStatus(event.tenantId, monthKey);
    if (!wasExceeded && status.budgetExceeded) {
      this.onBudgetExceeded?.(status);
    }
    return status;
  }

  getStatus(tenantId: string, monthKey = currentMonthKey()): TenantBudgetStatus {
    let spentUsd = 0;
    let tokensIn = 0;
    let tokensOut = 0;
    const byProfile: Record<string, { readonly spentUsd: number; readonly tokens: number }> = {};

    if (this.persistence) {
      const rows = this.persistence.getMonthlyUsageLedger(tenantId, monthKey);
      for (const row of rows) {
        spentUsd += row.spentUsd;
        tokensIn += row.tokensIn;
        tokensOut += row.tokensOut;
        byProfile[row.profile] = {
          spentUsd: Number(row.spentUsd.toFixed(6)),
          tokens: row.tokensIn + row.tokensOut,
        };
      }
      spentUsd = Number(spentUsd.toFixed(6));
    } else {
      const bucket = this.ledgers.get(`${tenantId}:${monthKey}`);
      spentUsd = bucket?.spentUsd ?? 0;
      tokensIn = bucket?.tokensIn ?? 0;
      tokensOut = bucket?.tokensOut ?? 0;
      if (bucket) {
        for (const [k, v] of Object.entries(bucket.byProfile)) {
          byProfile[k] = { ...v };
        }
      }
    }

    const cap = this.monthlyCaps.get(tenantId) ?? null;
    const remainingUsd = cap !== null ? Math.max(0, Number((cap - spentUsd).toFixed(6))) : null;
    const budgetExceeded = cap !== null && spentUsd >= cap;

    return {
      tenantId,
      monthKey,
      spentUsd,
      monthlyCapUsd: cap,
      remainingUsd,
      budgetExceeded,
      tokensIn,
      tokensOut,
      byProfile,
    };
  }
}
