import type {
  ClaimedExecution,
  ExecutionRecord,
  ExecutionRequest,
  OrchestrationEvent,
  OrchestrationEventInput,
  SubmissionResult
} from "../data-plane/model.js";
import type { ExecutionRepository } from "../data-plane/ports.js";

interface ClaimLease {
  readonly fencingToken: string;
  readonly leaseExpiresAt: string;
}

export class InMemoryExecutionRepository implements ExecutionRepository {
  private readonly records = new Map<string, ExecutionRecord>();
  private readonly idempotency = new Map<string, string>();
  private readonly pending: string[] = [];
  private readonly testimony = new Map<string, OrchestrationEvent[]>();
  private readonly claims = new Map<string, ClaimLease>();
  private fencingSequence = 0;

  admit(request: ExecutionRequest, admittedEvent: OrchestrationEventInput): SubmissionResult {
    const idempotencyScope = `${request.tenant.tenantId}:${request.capabilityId}:${request.idempotencyKey}`;
    const existingId = this.idempotency.get(idempotencyScope);
    if (existingId) {
      const existing = this.records.get(existingId);
      if (!existing) throw new Error(`Idempotency index refers to missing execution '${existingId}'.`);
      return { record: existing, duplicate: true };
    }
    if (this.records.has(request.executionId)) throw new Error(`Execution '${request.executionId}' already exists.`);
    const record: ExecutionRecord = { request, version: 1, status: "ADMITTED", attempt: 0 };
    this.records.set(request.executionId, record);
    this.idempotency.set(idempotencyScope, request.executionId);
    this.pending.push(request.executionId);
    this.appendEvents(request.executionId, [admittedEvent]);
    return { record, duplicate: false };
  }

  deny(request: ExecutionRequest, deniedEvent: OrchestrationEventInput, reasonCode: string): ExecutionRecord {
    if (this.records.has(request.executionId)) throw new Error(`Execution '${request.executionId}' already exists.`);
    const record: ExecutionRecord = {
      request,
      version: 1,
      status: "POLICY_DENIED",
      attempt: 0,
      reasonCode
    };
    this.records.set(request.executionId, record);
    this.appendEvents(request.executionId, [deniedEvent]);
    return record;
  }

  appendTestimony(executionId: string, event: OrchestrationEventInput): void {
    if (!this.records.has(executionId)) throw new Error(`Execution '${executionId}' does not exist.`);
    if (event.executionId !== executionId) throw new Error("Testimony execution identity does not match its record.");
    this.appendEvents(executionId, [event]);
  }

  claimNext(options: { readonly claimedAt: string; readonly leaseExpiresAt: string }): ClaimedExecution | null {
    const rotations = this.pending.length;
    for (let index = 0; index < rotations; index += 1) {
      const executionId = this.pending.shift();
      if (!executionId) return null;
      const record = this.records.get(executionId);
      if (!record) throw new Error(`Pending execution '${executionId}' has no state.`);
      if (record.status !== "ADMITTED" && record.status !== "RETRY_PENDING" && record.status !== "RUNNING") continue;
      if (record.nextAttemptAt && record.nextAttemptAt > options.claimedAt) {
        this.pending.push(executionId);
        continue;
      }
      const currentClaim = this.claims.get(executionId);
      if (currentClaim && currentClaim.leaseExpiresAt > options.claimedAt) {
        this.pending.push(executionId);
        continue;
      }
      const claim = {
        fencingToken: `${executionId}.fence-${++this.fencingSequence}`,
        leaseExpiresAt: options.leaseExpiresAt
      };
      this.claims.set(executionId, claim);
      this.pending.push(executionId);
      return { record, ...claim };
    }
    return null;
  }

  commit(options: {
    readonly executionId: string;
    readonly expectedVersion: number;
    readonly committedAt: string;
    readonly fencingToken: string;
    readonly next: Omit<ExecutionRecord, "version">;
    readonly events: readonly OrchestrationEventInput[];
    readonly releaseClaim?: boolean;
  }): ExecutionRecord {
    const current = this.records.get(options.executionId);
    if (!current) throw new Error(`Execution '${options.executionId}' does not exist.`);
    if (current.version !== options.expectedVersion) {
      throw new Error(
        `Execution '${options.executionId}' version conflict: expected ${options.expectedVersion}, found ${current.version}.`
      );
    }
    if (options.next.request.executionId !== options.executionId) {
      throw new Error("A repository transition cannot change execution identity.");
    }
    const claim = this.claims.get(options.executionId);
    if (!claim || claim.fencingToken !== options.fencingToken) {
      throw new Error(`Execution '${options.executionId}' has a stale or missing fencing token.`);
    }
    if (claim.leaseExpiresAt <= options.committedAt) {
      throw new Error(`Execution '${options.executionId}' claim lease has expired.`);
    }

    const next: ExecutionRecord = { ...options.next, version: current.version + 1 };
    const nextEvents = this.materializeEvents(options.executionId, options.events);
    this.records.set(options.executionId, next);
    this.testimony.set(options.executionId, [
      ...(this.testimony.get(options.executionId) ?? []),
      ...nextEvents
    ]);
    if (next.status === "RETRY_PENDING" && !this.pending.includes(options.executionId)) {
      this.pending.push(options.executionId);
    }
    if (next.status === "RUNNING" && !this.pending.includes(options.executionId)) {
      this.pending.push(options.executionId);
    }
    if (options.releaseClaim) this.claims.delete(options.executionId);
    return next;
  }

  get(executionId: string): ExecutionRecord | null {
    return this.records.get(executionId) ?? null;
  }

  events(executionId: string): readonly OrchestrationEvent[] {
    return this.testimony.get(executionId) ?? [];
  }

  private appendEvents(executionId: string, events: readonly OrchestrationEventInput[]): void {
    this.testimony.set(executionId, [
      ...(this.testimony.get(executionId) ?? []),
      ...this.materializeEvents(executionId, events)
    ]);
  }

  private materializeEvents(
    executionId: string,
    events: readonly OrchestrationEventInput[]
  ): readonly OrchestrationEvent[] {
    const firstOrdinal = (this.testimony.get(executionId) ?? []).length + 1;
    return events.map((event, index) => ({
      ...event,
      eventId: `${executionId}.event-${firstOrdinal + index}`
    }));
  }
}
