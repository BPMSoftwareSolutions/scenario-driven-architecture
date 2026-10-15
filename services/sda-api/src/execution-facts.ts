import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { declaredExecutionFacts } from './authority.js';

const REPOSITORY_ROOT_URL = new URL('../../../../', import.meta.url);
const FAILURE_KIND = 'failure';

export interface LaneLifecycleRule {
  event: string;
  kind: string;
  when?: string;
}

export interface FactKindMapping {
  kinds: readonly string[];
  laneLifecycle: readonly LaneLifecycleRule[];
  recordTypes: ReadonlyMap<string, string>;
}

let cached: FactKindMapping | undefined;
let cachedEnvelopeMembers: readonly string[] | undefined;

/**
 * The declared envelope member vocabulary
 * (kernel/semantic-authority/execution/execution-fact-envelope.semantic-authority.json,
 * declared as executionFacts.envelope in the interface authority). A producer
 * stamps the members it holds; the host tolerates them on a producer record
 * without treating them as members of the record's own declared contract.
 */
export function declaredEnvelopeMemberNames(env: NodeJS.ProcessEnv = process.env): readonly string[] {
  if (cachedEnvelopeMembers) return cachedEnvelopeMembers;
  const relativePath = declaredExecutionFacts(env).envelopePath;
  const path = fileURLToPath(new URL(relativePath, REPOSITORY_ROOT_URL));
  let document: { rule?: { members?: unknown } };
  try {
    document = JSON.parse(readFileSync(path, 'utf8')) as typeof document;
  } catch (error) {
    throw new Error(`SDA_EXECUTION_FACT_ENVELOPE_INVALID: cannot read ${relativePath}: ${(error as Error).message}`);
  }
  const members = document.rule?.members;
  if (members === null || typeof members !== 'object' || Array.isArray(members) || Object.keys(members).length === 0) {
    throw new Error('SDA_EXECUTION_FACT_ENVELOPE_INVALID: rule.members must declare the envelope member vocabulary.');
  }
  cachedEnvelopeMembers = Object.freeze(Object.keys(members));
  return cachedEnvelopeMembers;
}

/**
 * The one shared execution-fact kind mapping
 * (conformance/corpus/runtime-facts/execution-fact-kinds.v1.json, declared as
 * executionFacts.kindMapping in the interface authority). The producing
 * runtimes and this admitting host classify by it so their facts cannot
 * diverge; a record type it does not name stays unclassified and is a mapping
 * gap, never a guessed kind.
 */
export function declaredFactKindMapping(env: NodeJS.ProcessEnv = process.env): FactKindMapping {
  if (cached) return cached;
  const relativePath = declaredExecutionFacts(env).kindMappingPath;
  const path = fileURLToPath(new URL(relativePath, REPOSITORY_ROOT_URL));
  let document: { kinds?: unknown; laneLifecycle?: unknown; recordTypes?: unknown };
  try {
    document = JSON.parse(readFileSync(path, 'utf8')) as typeof document;
  } catch (error) {
    throw new Error(`SDA_EXECUTION_FACT_KINDS_INVALID: cannot read ${relativePath}: ${(error as Error).message}`);
  }
  const kinds =
    Array.isArray(document.kinds) && document.kinds.every((kind) => typeof kind === 'string' && kind.length > 0)
      ? (document.kinds as string[])
      : undefined;
  if (!kinds) {
    throw new Error('SDA_EXECUTION_FACT_KINDS_INVALID: kinds must be a non-empty string array.');
  }
  const laneLifecycle: LaneLifecycleRule[] = [];
  if (Array.isArray(document.laneLifecycle)) {
    for (const entry of document.laneLifecycle) {
      const rule = entry as { event?: unknown; kind?: unknown; when?: unknown };
      if (typeof rule.event !== 'string' || rule.event.length === 0 || typeof rule.kind !== 'string' || rule.kind.length === 0) {
        throw new Error('SDA_EXECUTION_FACT_KINDS_INVALID: every laneLifecycle row requires event and kind.');
      }
      laneLifecycle.push({
        event: rule.event,
        kind: rule.kind,
        ...(typeof rule.when === 'string' && rule.when.length > 0 ? { when: rule.when } : {})
      });
    }
  }
  const recordTypes = new Map<string, string>();
  if (!Array.isArray(document.recordTypes)) {
    throw new Error('SDA_EXECUTION_FACT_KINDS_INVALID: recordTypes must be an array.');
  }
  for (const entry of document.recordTypes) {
    const rule = entry as { recordType?: unknown; kind?: unknown };
    if (typeof rule.recordType !== 'string' || rule.recordType.length === 0 || typeof rule.kind !== 'string' || rule.kind.length === 0) {
      throw new Error('SDA_EXECUTION_FACT_KINDS_INVALID: every recordTypes row requires recordType and kind.');
    }
    recordTypes.set(rule.recordType, rule.kind);
  }
  cached = Object.freeze({ kinds: Object.freeze(kinds), laneLifecycle: Object.freeze(laneLifecycle), recordTypes });
  return cached;
}

/**
 * The execution-fact kind a declared record type maps to, or undefined for a
 * type the mapping does not name (a mapping gap: no kind is guessed).
 */
export function recordKindOf(recordType: string, env?: NodeJS.ProcessEnv): string | undefined {
  return declaredFactKindMapping(env).recordTypes.get(recordType);
}

/**
 * The execution-fact kind of a lane lifecycle event. The mapping's conditional
 * rows (run.exited) select on the run's declared failure alone: a declared
 * failure is the failure fact; every other lifecycle end is activity, never a
 * return.
 */
export function laneLifecycleKind(
  event: string,
  context: { declaredFailure: boolean },
  env?: NodeJS.ProcessEnv
): string | undefined {
  const rules = declaredFactKindMapping(env).laneLifecycle.filter((rule) => rule.event === event);
  if (rules.length === 0) return undefined;
  const failureRule = rules.find((rule) => rule.kind === FAILURE_KIND);
  if (!failureRule) return rules[0]!.kind;
  const activityRule = rules.find((rule) => rule !== failureRule);
  if (context.declaredFailure) return failureRule.kind;
  return activityRule?.kind;
}

/**
 * The producer's occurred-at instant for a record, passed through under the
 * declared envelope member name: the record's own occurredAt, or the
 * observed-at instant a producer already stamps. Absent where the record
 * holds none.
 */
export function occurredAtOfPayload(payload: unknown): string | undefined {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const record = payload as Record<string, unknown>;
  for (const member of ['occurredAt', 'observedAt'] as const) {
    const value = record[member];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

/**
 * The record with the shared mapping's kind member added when the record type
 * is mapped and the producer did not already stamp one. An existing kind is
 * never overwritten: a divergent kind is an emitting-side defect, not a host
 * correction.
 */
export function payloadWithKind(payload: unknown, kind: string): unknown {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const record = payload as Record<string, unknown>;
  if (Object.hasOwn(record, 'kind')) return payload;
  return { ...record, kind };
}
