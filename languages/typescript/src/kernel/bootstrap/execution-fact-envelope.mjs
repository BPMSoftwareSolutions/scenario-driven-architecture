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

// The instant every stamp reads: a clock the host supplies (a function
// answering an RFC 3339 instant), as the host's clock is a host-owned port.
// Absent, the process's own wall clock is read (KV-006 debt).
const wallClockInstant = () => new Date().toISOString();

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
export function stampExecutionFact(fact, clock = wallClockInstant) {
  const stamped = { ...fact };
  const kind = executionFactKind(recordTypeOf(stamped));
  if (kind !== undefined) stamped.kind = kind;
  if (stamped.occurredAt === undefined || stamped.occurredAt === null) {
    stamped.occurredAt = typeof stamped.observedAt === 'string' && stamped.observedAt.length > 0
      ? stamped.observedAt : clock();
  }
  return stamped;
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// The invocation's resolved outcome. The graph scheduler's record carries its
// terminal outcome as the `outcome` member; any other carrier result is itself
// the declared outcome (the ScenarioOutput law the request-named provider and
// the C# KernelEntry apply). This is the outcome document whose own declared
// contract the return fact carries where held.
function resolvedOutcome(result) {
  if (!object(result)) return result;
  return result.cellTestimony !== undefined || result.edgeTestimony !== undefined
    ? (result.outcome ?? null) : result;
}

// The invocation's declared outcome resolved and captured: the return fact the
// producer emits at the boot's outcome resolution (the runtime-facts request
// R8; the envelope's execution-fact.outcome-honesty rule). The instance's own
// root rides flat - the carried rootExecutionId or the captured canonical
// graph's identity - and an execution whose root the runtime does not hold
// emits nothing rather than a synthesized root. The outcome contract identity
// is the resolved outcome's own declared contract where it holds one; the
// carrier disposition and outcome variant ride where the carrier holds them.
// A member genuinely not held stays absent, never synthesized. Process
// completion, exit zero, an idle stream and disconnection never produce this
// fact: it exists only where the invocation's declared result was captured,
// and its absence means no captured outcome and establishes nothing.
export function outcomeReturnedFact(result, rootExecutionId) {
  if (typeof rootExecutionId !== 'string' || rootExecutionId.length === 0) return null;
  const fact = { observationType: 'execution-outcome-returned.v1', rootExecutionId };
  if (object(result)) {
    const outcome = resolvedOutcome(result);
    if (object(outcome) && typeof outcome.contractId === 'string' && outcome.contractId.length > 0)
      fact.outcomeContractId = outcome.contractId;
    if (typeof result.disposition === 'string' && result.disposition.length > 0)
      fact.disposition = result.disposition;
    if (typeof result.outcomeVariant === 'string' && result.outcomeVariant.length > 0)
      fact.outcomeVariant = result.outcomeVariant;
  }
  return fact;
}

// The failure testimony a failed delivery phase publishes on the observation
// channel (execution-failure-testimony.v1, the shared mapping's failure kind):
// the phase, the failure code (the first upper-case code token of the message,
// or SIDEFX_FAILURE where it names none), the message bounded to 512
// characters and the failed disposition, at the instant it was observed. It is
// the record every kernel's boot publishes when a measured phase fails, so a
// lane-only consumer can explain the failure.
export const FAILURE_MESSAGE_CHARACTER_BOUND = 512;

export function failureTestimonyRecord(phase, failureMessage, clock = wallClockInstant) {
  const message = typeof failureMessage === 'string' ? failureMessage : '';
  const code = /\b[A-Z][A-Z0-9_]{2,}\b/u.exec(message)?.[0] ?? 'SIDEFX_FAILURE';
  return {
    observationType: 'execution-failure-testimony.v1',
    phase,
    failureCode: code,
    failureMessage: message.length > FAILURE_MESSAGE_CHARACTER_BOUND
      ? message.slice(0, FAILURE_MESSAGE_CHARACTER_BOUND - 1) + '…' : message,
    disposition: 'failed',
    observedAt: clock()
  };
}

// The nested child's admission (nested-capability-invocation.v1, the shared
// mapping's admission kind), stamped: the child invocation identity minted
// from the invoking parent cell's execution identity (nested:<cellExecutionId>)
// with the parent linkage beside it - the parent's root, the invoking cell and
// its execution - and the child's declared namespace and scenario where it
// names them, at the instant it was observed. No invoking cell execution, no
// admission: a direct event-port entry has no parent cell to link back to. The
// request-named provider of every kernel emits this record.
export function nestedCapabilityAdmission(capabilityId, namespaceId, scenarioId, invokingCell, clock = wallClockInstant) {
  if (invokingCell === null || typeof invokingCell !== 'object' || Array.isArray(invokingCell)
    || typeof invokingCell.cellExecutionId !== 'string' || invokingCell.cellExecutionId.length === 0) return null;
  const admission = {
    observationType: 'nested-capability-invocation.v1',
    capabilityId,
    rootExecutionId: 'nested:' + invokingCell.cellExecutionId,
    parentRootExecutionId: invokingCell.rootExecutionId ?? null,
    invokingCellId: invokingCell.cellId ?? null,
    invokingCellExecutionId: invokingCell.cellExecutionId ?? null,
    observedAt: clock()
  };
  if (namespaceId !== null && namespaceId !== undefined) admission.namespaceId = namespaceId;
  if (scenarioId !== null && scenarioId !== undefined) admission.scenarioId = scenarioId;
  return stampExecutionFact(admission, clock);
}
