import fs from 'node:fs';
import path from 'node:path';
import { SDA_KERNEL_ROOT } from './runtime-configuration.mjs';

// The producer side of the declared execution-fact envelope
// (kernel/semantic-authority/execution/execution-fact-envelope.semantic-authority.json).
// The one shared kind mapping
// (conformance/corpus/runtime-facts/execution-fact-kinds.v1.json) is the
// specification: this seam stamps the members the Node runtime genuinely holds
// as facts - the declared kind of the record it emits beside the record's own
// observationType/testimonyType, and occurredAt (the record's own observed-at
// instant where it already stamps one for the same occurrence, otherwise the
// emission instant). runId, recordedAt and eventId are the admitting host's
// stamps and are never minted here; admissionRef and authorityRevision are
// absent because this runtime holds neither, and a member the producer does
// not hold stays absent rather than synthesized. A record type the shared
// mapping does not name is a mapping gap: it is emitted without a guessed
// kind. The root execution identity is not invented here either: the capture
// step, the nested admission and the scheduler testimony stamp the root they
// execute under.
export const EXECUTION_FACT_KINDS_CONFORMANCE_TYPE = 'kernel-execution-fact-kinds-conformance.v1';
export const EXECUTION_FACT_KINDS_REFERENCE = 'conformance/corpus/runtime-facts/execution-fact-kinds.v1.json';

let declaredKinds;
// The declared record-type to execution-fact kind mapping, consumed from the
// one shared corpus document (never a second copy in this runtime). A mapping
// that cannot be read, or is not the declared conformance document, resolves
// to no kinds: the fact keeps its mapping gap and no kind is guessed.
export function executionFactKinds() {
  if (declaredKinds !== undefined) return declaredKinds;
  declaredKinds = {};
  try {
    const document = JSON.parse(fs.readFileSync(path.join(SDA_KERNEL_ROOT, EXECUTION_FACT_KINDS_REFERENCE), 'utf8'));
    if (document?.conformanceType === EXECUTION_FACT_KINDS_CONFORMANCE_TYPE && Array.isArray(document.recordTypes)) {
      for (const record of document.recordTypes) {
        if (typeof record?.recordType === 'string' && typeof record?.kind === 'string') {
          declaredKinds[record.recordType] = record.kind;
        }
      }
    }
  } catch { /* A mapping that cannot be read resolves to no kinds: no kind is guessed. */ }
  return declaredKinds;
}

// The shared mapping's kind for one emitted record type, or undefined when
// the mapping does not name the type (a mapping finding, never a guess).
export function executionFactKind(recordType) {
  if (typeof recordType !== 'string') return undefined;
  return executionFactKinds()[recordType];
}

// A record's own declared type identity: the observation records carry
// observationType, the scheduler's testimony records carry testimonyType.
const recordTypeOf = fact => typeof fact?.observationType === 'string' ? fact.observationType
  : typeof fact?.testimonyType === 'string' ? fact.testimonyType : undefined;

// Stamp the declared envelope members the producer holds on one emitted fact:
// the shared mapping's kind for the record's own declared type where the
// mapping declares one, and occurredAt - the fact's own observedAt instant
// where it already stamps one for the same occurrence, otherwise the emission
// instant. The record's own observationType/testimonyType is never replaced,
// and an unmapped record type is emitted without a kind.
export function stampExecutionFact(fact) {
  const stamped = { ...fact };
  const kind = executionFactKind(recordTypeOf(stamped));
  if (kind !== undefined) stamped.kind = kind;
  if (stamped.occurredAt === undefined || stamped.occurredAt === null) {
    stamped.occurredAt = typeof stamped.observedAt === 'string' && stamped.observedAt.length > 0
      ? stamped.observedAt : new Date().toISOString();
  }
  return stamped;
}
