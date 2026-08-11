import {
  ExecutionIdempotencyConflictError,
  type ClaimedExecution,
  type ExecutionRecord,
  type ExecutionRequest,
  type OrchestrationEvent,
  type OrchestrationEventInput,
  type SubmissionResult
} from "../data-plane/model.js";
import type { ExecutionRepository } from "../data-plane/ports.js";
import { canonicalizeJson } from "../control-plane/canonical-json.js";

interface ClaimLease {
  readonly fencingToken: string;
  readonly leaseExpiresAt: string;
}

function immutableSnapshot<T>(value: T): T {
  const snapshot = structuredClone(value);
  const freeze = (candidate: unknown): void => {
    if (!candidate || typeof candidate !== "object" || Object.isFrozen(candidate)) return;
    for (const child of Object.values(candidate)) freeze(child);
    Object.freeze(candidate);
  };
  freeze(snapshot);
  return snapshot;
}

export class InMemoryExecutionRepository implements ExecutionRepository {
  private readonly records = new Map<string, ExecutionRecord>();
  private readonly idempotency = new Map<string, string>();
  private readonly pending: string[] = [];
  private readonly testimony = new Map<string, readonly OrchestrationEvent[]>();
  private readonly claims = new Map<string, ClaimLease>();
  private readonly requestAuthorities = new Map<string, string>();
  private readonly idempotencyAuthorities = new Map<string, string>();
  private fencingSequence = 0;

  admit(request: ExecutionRequest, admittedEvent: OrchestrationEventInput): SubmissionResult {
    const idempotencyScope = `${request.tenant.tenantId}:${request.capabilityId}:${request.idempotencyKey}`;
    const existingId = this.idempotency.get(idempotencyScope);
    if (existingId) {
      const existing = this.records.get(existingId);
      if (!existing) throw new Error(`Idempotency index refers to missing execution '${existingId}'.`);
      if (this.idempotencyAuthorities.get(idempotencyScope) !== this.idempotencyAuthority(request)) {
        throw new ExecutionIdempotencyConflictError(existingId);
      }
      return { record: existing, duplicate: true };
    }
    if (this.records.has(request.executionId)) throw new Error(`Execution '${request.executionId}' already exists.`);
    const admittedRequest = immutableSnapshot(request);
    this.assertEventLineage(admittedRequest, admittedEvent);
    const record: ExecutionRecord = Object.freeze({
      request: admittedRequest,
      version: 1,
      status: "ADMITTED",
      attempt: 0
    });
    this.records.set(request.executionId, record);
    this.requestAuthorities.set(request.executionId, canonicalizeJson(admittedRequest));
    this.idempotency.set(idempotencyScope, request.executionId);
    this.idempotencyAuthorities.set(idempotencyScope, this.idempotencyAuthority(admittedRequest));
    this.pending.push(request.executionId);
    this.appendEvents(request.executionId, [admittedEvent]);
    return { record, duplicate: false };
  }

  deny(request: ExecutionRequest, deniedEvent: OrchestrationEventInput, reasonCode: string): ExecutionRecord {
    if (this.records.has(request.executionId)) throw new Error(`Execution '${request.executionId}' already exists.`);
    const deniedRequest = immutableSnapshot(request);
    this.assertEventLineage(deniedRequest, deniedEvent);
    const record: ExecutionRecord = Object.freeze({
      request: deniedRequest,
      version: 1,
      status: "POLICY_DENIED",
      attempt: 0,
      reasonCode
    });
    this.records.set(request.executionId, record);
    this.requestAuthorities.set(request.executionId, canonicalizeJson(deniedRequest));
    this.appendEvents(request.executionId, [deniedEvent]);
    return record;
  }

  appendTestimony(executionId: string, event: OrchestrationEventInput): void {
    const record = this.records.get(executionId);
    if (!record) throw new Error(`Execution '${executionId}' does not exist.`);
    this.assertEventLineage(record.request, event);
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

  renewClaim(options: {
    readonly executionId: string;
    readonly fencingToken: string;
    readonly renewedAt: string;
    readonly leaseExpiresAt: string;
  }): { readonly leaseExpiresAt: string } {
    const claim = this.claims.get(options.executionId);
    if (!claim || claim.fencingToken !== options.fencingToken) {
      throw new Error(`Execution '${options.executionId}' has a stale or missing fencing token.`);
    }
    const renewedAt = Date.parse(options.renewedAt);
    const currentExpiry = Date.parse(claim.leaseExpiresAt);
    const nextExpiry = Date.parse(options.leaseExpiresAt);
    if (!Number.isFinite(renewedAt) || !Number.isFinite(nextExpiry)) {
      throw new Error("Claim renewal timestamps must be valid ISO timestamps.");
    }
    if (currentExpiry <= renewedAt) throw new Error(`Execution '${options.executionId}' claim lease has expired.`);
    if (nextExpiry <= currentExpiry) throw new Error("A claim renewal must extend the current lease.");
    const renewed = { fencingToken: claim.fencingToken, leaseExpiresAt: options.leaseExpiresAt };
    this.claims.set(options.executionId, renewed);
    return { leaseExpiresAt: renewed.leaseExpiresAt };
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
    const requestAuthority = this.requestAuthorities.get(options.executionId);
    if (!requestAuthority ||
        canonicalizeJson(current.request) !== requestAuthority ||
        canonicalizeJson(options.next.request) !== requestAuthority) {
      throw new Error("A repository transition cannot change its immutable execution request.");
    }
    for (const event of options.events) this.assertEventLineage(current.request, event);
    const claim = this.claims.get(options.executionId);
    if (!claim || claim.fencingToken !== options.fencingToken) {
      throw new Error(`Execution '${options.executionId}' has a stale or missing fencing token.`);
    }
    if (claim.leaseExpiresAt <= options.committedAt) {
      throw new Error(`Execution '${options.executionId}' claim lease has expired.`);
    }

    const next: ExecutionRecord = Object.freeze({ ...options.next, version: current.version + 1 });
    const nextEvents = this.materializeEvents(options.executionId, options.events);
    this.records.set(options.executionId, next);
    this.testimony.set(options.executionId, Object.freeze([
      ...(this.testimony.get(options.executionId) ?? []),
      ...nextEvents
    ]));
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
    this.testimony.set(executionId, Object.freeze([
      ...(this.testimony.get(executionId) ?? []),
      ...this.materializeEvents(executionId, events)
    ]));
  }

  private materializeEvents(
    executionId: string,
    events: readonly OrchestrationEventInput[]
  ): readonly OrchestrationEvent[] {
    const firstOrdinal = (this.testimony.get(executionId) ?? []).length + 1;
    return events.map((event, index) => Object.freeze({
      ...event,
      eventId: `${executionId}.event-${firstOrdinal + index}`
    }));
  }

  private assertEventLineage(request: ExecutionRequest, event: OrchestrationEventInput): void {
    const expected = {
      executionId: request.executionId,
      rootExecutionId: request.executionId,
      tenantId: request.tenant.tenantId,
      bundleDigest: request.bundleDigest,
      scenarioId: request.scenarioId
    };
    for (const [field, value] of Object.entries(expected)) {
      if (event[field as keyof typeof event] !== value) {
        throw new Error(`Orchestration event ${field} does not match immutable execution lineage.`);
      }
    }
  }

  private idempotencyAuthority(request: ExecutionRequest): string {
    return canonicalizeJson({
      bundleDigest: request.bundleDigest,
      capabilityId: request.capabilityId,
      scenarioId: request.scenarioId,
      tenant: request.tenant,
      subject: request.subject,
      environment: request.environment,
      region: request.region,
      purpose: request.purpose,
      ...(request.dataClassification ? { dataClassification: request.dataClassification } : {}),
      ...(request.deadline ? { deadline: request.deadline } : {}),
      input: request.input
    });
  }
}
