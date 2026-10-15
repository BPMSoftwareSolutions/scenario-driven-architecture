export type RunState = 'admitted' | 'executing' | 'completed' | 'failed';

export interface EvidenceReference {
  ref: string;
  digest: string;
  mediaType: string;
  size: number;
  producer: string;
}

export interface LaneFactMembers {
  occurredAt?: string;
  rootExecutionId?: string;
  admissionRef?: string;
}

export interface RunEvent {
  eventId: string;
  cursor: number;
  at: string;
  recordedAt: string;
  kind: string;
  payload: unknown;
  occurredAt?: string;
  rootExecutionId?: string;
  admissionRef?: string;
  truncated?: boolean;
  byteLength?: number;
  evidenceRef?: EvidenceReference;
}

export interface RunGraphProjection {
  graphId: string;
  canonicalGraphDigest: string;
  rootExecutionId?: string;
  [member: string]: unknown;
}

export interface RunRequest {
  object: string;
  operation: string;
  subject: string;
  namespace?: string;
  input: unknown;
}

export interface RunFailure {
  code: string;
  message: string;
}

export interface RunOutputView {
  available: boolean;
  bytes: number;
  byteCap: number;
  overflow: boolean;
}

export interface EventGap {
  requestedAfter: number;
  oldestCursor: number;
  reason: 'retention';
  evictedCount: number;
}
