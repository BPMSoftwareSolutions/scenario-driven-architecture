import { createHash } from 'node:crypto';
import { EVENT_KEY_PRESERVED_FIELDS, HOST_EVENT_PAYLOAD_BYTE_BOUND } from './config.js';
import type { EvidenceReference, EventGap, RunEvent } from './types.js';

export interface RunBufferOptions {
  runId: string;
  maxEvents?: number;
  payloadByteBound?: number;
  keyPreservedFields?: readonly string[];
  producer?: string;
  now?: () => Date;
}

export interface EventPage {
  events: RunEvent[];
  nextCursor: number;
  latestCursor: number;
  hasMore: boolean;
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
  private readonly producer: string;
  private readonly now: () => Date;
  private readonly events: RunEvent[] = [];
  private readonly listeners = new Set<(event: RunEvent) => void>();
  private nextCursor = 1;
  private evictedThrough = 0;

  constructor(options: RunBufferOptions) {
    this.runId = options.runId;
    this.maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
    this.payloadByteBound = options.payloadByteBound ?? HOST_EVENT_PAYLOAD_BYTE_BOUND;
    this.keyPreservedFields = options.keyPreservedFields ?? EVENT_KEY_PRESERVED_FIELDS;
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

  append(kind: string, payload: unknown): RunEvent {
    const cursor = this.nextCursor++;
    const serialized = JSON.stringify(payload ?? null);
    const byteLength = Buffer.byteLength(serialized, 'utf8');
    const event: RunEvent = { cursor, at: this.now().toISOString(), kind, payload };
    if (byteLength > this.payloadByteBound) {
      event.truncated = true;
      event.byteLength = byteLength;
      event.payload = this.preserveKeyFields(payload);
      event.evidenceRef = this.produceReference(cursor, serialized, byteLength);
    }
    this.events.push(event);
    while (this.events.length > this.maxEvents) {
      const evicted = this.events.shift();
      if (evicted) this.evictedThrough = evicted.cursor;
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
        ? { requestedAfter: cursor, oldestCursor: this.oldestCursor }
        : undefined;
    return {
      events: page,
      nextCursor: page.length > 0 ? page[page.length - 1]!.cursor : cursor,
      latestCursor: this.latestCursor,
      hasMore: matched.length > page.length,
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

  private preserveKeyFields(payload: unknown): Record<string, unknown> | null {
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const source = payload as Record<string, unknown>;
    const preserved: Record<string, unknown> = {};
    for (const field of this.keyPreservedFields) {
      if (Object.hasOwn(source, field)) preserved[field] = source[field];
    }
    return Object.keys(preserved).length > 0 ? preserved : null;
  }

  private produceReference(cursor: number, serialized: string, byteLength: number): EvidenceReference {
    const digest = createHash('sha256').update(serialized, 'utf8').digest('hex');
    return {
      ref: `urn:sda-api:run-event:${this.runId}:${cursor}`,
      digest: `sha256:${digest}`,
      mediaType: 'application/json',
      size: byteLength,
      producer: this.producer
    };
  }
}
