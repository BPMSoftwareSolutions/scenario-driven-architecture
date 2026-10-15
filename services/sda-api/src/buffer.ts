import { createHash } from 'node:crypto';
import { declaredLaneRules } from './authority.js';
import type { EvidenceReference, EventGap, LaneFactMembers, RunEvent } from './types.js';

export interface RunBufferOptions {
  runId: string;
  maxEvents?: number;
  payloadByteBound?: number;
  keyPreservedFields?: readonly string[];
  evidenceMembers?: readonly string[];
  evidenceRecordKinds?: readonly string[];
  producer?: string;
  now?: () => Date;
}

export interface EventPage {
  events: RunEvent[];
  nextCursor: number;
  latestCursor: number;
  hasMore: boolean;
  retainedFrom: number;
  evictedCount: number;
  partial: boolean;
  gap?: EventGap;
}

export interface AfterOptions {
  kinds?: string[];
  limit?: number;
}

const DEFAULT_MAX_EVENTS = 1000;
const DEFAULT_PRODUCER = 'sda-api-host';

export class RunBuffer {
  private readonly runId: string;
  private readonly maxEvents: number;
  private readonly payloadByteBound: number;
  private readonly keyPreservedFields: readonly string[];
  private readonly evidenceMembers: readonly string[];
  private readonly evidenceRecordKinds: readonly string[];
  private readonly producer: string;
  private readonly now: () => Date;
  private readonly events: RunEvent[] = [];
  private readonly listeners = new Set<(event: RunEvent) => void>();
  private nextCursor = 1;
  private evictedThrough = 0;
  private evictedCountValue = 0;

  constructor(options: RunBufferOptions) {
    this.runId = options.runId;
    this.maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
    const declared = declaredLaneRules();
    this.payloadByteBound = options.payloadByteBound ?? declared.eventPayloadByteBound;
    this.keyPreservedFields = options.keyPreservedFields ?? declared.keyPreservedFields;
    this.evidenceMembers = options.evidenceMembers ?? declared.evidenceMembers;
    this.evidenceRecordKinds = options.evidenceRecordKinds ?? declared.evidenceRecordKinds;
    this.producer = options.producer ?? DEFAULT_PRODUCER;
    this.now = options.now ?? (() => new Date());
  }

  get latestCursor(): number {
    return this.nextCursor - 1;
  }

  get oldestCursor(): number {
    return this.evictedThrough + 1;
  }

  get retainedEvents(): number {
    return this.events.length;
  }

  get evictedCount(): number {
    return this.evictedCountValue;
  }

  get partial(): boolean {
    return this.evictedCountValue > 0;
  }

  /**
   * The immutable identity the next append will carry (the declared eventId
   * urn). Lets an admission fact reference its own receipt before it lands.
   */
  nextEventId(): string {
    return this.eventIdentity(this.nextCursor);
  }

  append(kind: string, payload: unknown, members: LaneFactMembers = {}): RunEvent {
    const cursor = this.nextCursor++;
    const serialized = JSON.stringify(payload ?? null);
    const byteLength = Buffer.byteLength(serialized, 'utf8');
    const at = this.now().toISOString();
    const event: RunEvent = {
      eventId: this.eventIdentity(cursor),
      cursor,
      at,
      recordedAt: at,
      kind,
      payload,
      ...(members.occurredAt === undefined ? {} : { occurredAt: members.occurredAt }),
      ...(members.rootExecutionId === undefined ? {} : { rootExecutionId: members.rootExecutionId }),
      ...(members.admissionRef === undefined ? {} : { admissionRef: members.admissionRef })
    };
    // Evidence never rides the lane (laneEvidenceSeparation): a record of a declared evidence
    // kind keeps only its key fields, and every declared evidence member leaves every event.
    // The full record stays addressable by reference; the bound then applies to what remains.
    const lane = this.evidenceRecordKinds.includes(kind) ? this.preserveKeyFields(payload) : this.withoutEvidence(payload);
    const separated = lane !== payload;
    const laneBytes = separated ? Buffer.byteLength(JSON.stringify(lane ?? null), 'utf8') : byteLength;
    if (laneBytes > this.payloadByteBound) {
      event.truncated = true;
      event.byteLength = byteLength;
      event.payload = this.preserveKeyFields(lane);
    } else if (separated) {
      event.payload = lane;
    }
    if (separated || event.truncated) event.evidenceRef = this.produceReference(cursor, serialized, byteLength);
    this.events.push(event);
    while (this.events.length > this.maxEvents) {
      const evicted = this.events.shift();
      if (evicted) {
        this.evictedThrough = evicted.cursor;
        this.evictedCountValue += 1;
      }
    }
    for (const listener of this.listeners) listener(event);
    return event;
  }

  after(cursor: number, options: AfterOptions = {}): EventPage {
    const limit = options.limit ?? 100;
    const kinds = options.kinds;
    const matched = this.events.filter(
      (event) => event.cursor > cursor && (kinds === undefined || kinds.includes(event.kind))
    );
    const page = matched.slice(0, limit);
    const gap: EventGap | undefined =
      cursor + 1 < this.oldestCursor
        ? {
            requestedAfter: cursor,
            oldestCursor: this.oldestCursor,
            reason: 'retention',
            evictedCount: this.evictedCountValue
          }
        : undefined;
    return {
      events: page,
      nextCursor: page.length > 0 ? page[page.length - 1]!.cursor : cursor,
      latestCursor: this.latestCursor,
      hasMore: matched.length > page.length,
      retainedFrom: this.oldestCursor,
      evictedCount: this.evictedCountValue,
      partial: this.evictedCountValue > 0,
      ...(gap === undefined ? {} : { gap })
    };
  }

  list(): RunEvent[] {
    return [...this.events];
  }

  references(): EvidenceReference[] {
    return this.events.flatMap((event) => (event.evidenceRef ? [event.evidenceRef] : []));
  }

  subscribe(listener: (event: RunEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private withoutEvidence(payload: unknown): unknown {
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return payload;
    const source = payload as Record<string, unknown>;
    if (!this.evidenceMembers.some((member) => Object.hasOwn(source, member))) return payload;
    const lane: Record<string, unknown> = {};
    for (const [member, value] of Object.entries(source)) {
      if (!this.evidenceMembers.includes(member)) lane[member] = value;
    }
    return lane;
  }

  private preserveKeyFields(payload: unknown): Record<string, unknown> | null {
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const source = payload as Record<string, unknown>;
    const preserved: Record<string, unknown> = {};
    for (const field of this.keyPreservedFields) {
      if (Object.hasOwn(source, field)) preserved[field] = source[field];
    }
    return Object.keys(preserved).length > 0 ? preserved : null;
  }

  private eventIdentity(cursor: number): string {
    return `urn:sda-api:run-event:${this.runId}:${cursor}`;
  }

  private produceReference(cursor: number, serialized: string, byteLength: number): EvidenceReference {
    const digest = createHash('sha256').update(serialized, 'utf8').digest('hex');
    return {
      ref: this.eventIdentity(cursor),
      digest: `sha256:${digest}`,
      mediaType: 'application/json',
      size: byteLength,
      producer: this.producer
    };
  }
}
