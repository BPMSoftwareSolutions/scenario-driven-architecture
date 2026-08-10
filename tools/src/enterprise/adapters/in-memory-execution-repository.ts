import type { ExecutionRecord, ExecutionRequest, OrchestrationEvent, SubmissionResult } from "../data-plane/model.js";
import type { ExecutionRepository } from "../data-plane/ports.js";

export class InMemoryExecutionRepository implements ExecutionRepository {
  private readonly records = new Map<string, ExecutionRecord>();
  private readonly idempotency = new Map<string, string>();
  private readonly pending: string[] = [];
  private readonly testimony = new Map<string, OrchestrationEvent[]>();

  admit(request: ExecutionRequest, admittedEvent: OrchestrationEvent): SubmissionResult {
    const idempotencyScope = `${request.tenant.tenantId}:${request.capabilityId}:${request.idempotencyKey}`;
    const existingId = this.idempotency.get(idempotencyScope);
    if (existingId) {
      const existing = this.records.get(existingId);
      if (!existing) throw new Error(`Idempotency index refers to missing execution '${existingId}'.`);
      return { record: existing, duplicate: true };
    }
    if (this.records.has(request.executionId)) throw new Error(`Execution '${request.executionId}' already exists.`);
    const record: ExecutionRecord = { request, status: "ADMITTED", attempt: 0 };
    this.records.set(request.executionId, record);
    this.idempotency.set(idempotencyScope, request.executionId);
    this.pending.push(request.executionId);
    this.appendEvent(admittedEvent);
    return { record, duplicate: false };
  }

  deny(request: ExecutionRequest, deniedEvent: OrchestrationEvent, reasonCode: string): ExecutionRecord {
    const record: ExecutionRecord = { request, status: "POLICY_DENIED", attempt: 0, reasonCode };
    this.records.set(request.executionId, record);
    this.appendEvent(deniedEvent);
    return record;
  }

  appendEvent(event: OrchestrationEvent): void {
    const events = this.testimony.get(event.executionId) ?? [];
    events.push(event);
    this.testimony.set(event.executionId, events);
  }

  claimNext(): ExecutionRecord | null {
    const executionId = this.pending.shift();
    if (!executionId) return null;
    const record = this.records.get(executionId);
    if (!record) throw new Error(`Pending execution '${executionId}' has no state.`);
    const running: ExecutionRecord = { ...record, status: "RUNNING", attempt: record.attempt + 1 };
    this.records.set(executionId, running);
    return running;
  }

  save(record: ExecutionRecord): void {
    this.records.set(record.request.executionId, record);
    if (record.status === "RETRY_PENDING") this.pending.push(record.request.executionId);
  }

  get(executionId: string): ExecutionRecord | null {
    return this.records.get(executionId) ?? null;
  }

  events(executionId: string): readonly OrchestrationEvent[] {
    return this.testimony.get(executionId) ?? [];
  }
}
