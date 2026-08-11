import {
  RealizationPlanIdempotencyConflictError,
  type StoredRealizationPlan
} from "../interfaces/http/realization-api-model.js";
import type { RealizationPlanRepository } from "../interfaces/http/realization-api-ports.js";

function freezeDeep<TValue>(value: TValue): TValue {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const member of Object.values(value as Record<string, unknown>)) freezeDeep(member);
  return Object.freeze(value);
}

function idempotencyIndex(tenantId: string, idempotencyKey: string): string {
  return `${tenantId}\u0000${idempotencyKey}`;
}

export class InMemoryRealizationPlanRepository implements RealizationPlanRepository {
  private readonly plans = new Map<string, StoredRealizationPlan>();
  private readonly planIdByIdempotency = new Map<string, string>();

  findByIdempotency(tenantId: string, idempotencyKey: string): StoredRealizationPlan | null {
    const planId = this.planIdByIdempotency.get(idempotencyIndex(tenantId, idempotencyKey));
    return planId ? this.plans.get(planId) ?? null : null;
  }

  putIfAbsent(record: StoredRealizationPlan): { readonly record: StoredRealizationPlan; readonly duplicate: boolean } {
    const index = idempotencyIndex(record.tenantId, record.idempotencyKey);
    const existingPlanId = this.planIdByIdempotency.get(index);
    if (existingPlanId) {
      const existing = this.plans.get(existingPlanId);
      if (!existing) throw new Error("Realization idempotency index references a missing plan.");
      if (existing.requestFingerprint !== record.requestFingerprint) {
        throw new RealizationPlanIdempotencyConflictError(record.tenantId, record.idempotencyKey);
      }
      return Object.freeze({ record: existing, duplicate: true });
    }
    if (this.plans.has(record.planId)) {
      throw new Error(`Realization plan identity '${record.planId}' is already present.`);
    }
    const stored = freezeDeep(structuredClone(record));
    this.plans.set(stored.planId, stored);
    this.planIdByIdempotency.set(index, stored.planId);
    return Object.freeze({ record: stored, duplicate: false });
  }

  get(planId: string): StoredRealizationPlan | null {
    return this.plans.get(planId) ?? null;
  }
}
