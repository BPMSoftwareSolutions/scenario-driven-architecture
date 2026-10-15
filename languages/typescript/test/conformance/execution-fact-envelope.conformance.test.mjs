import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createObservationFilter, executeDatabaseCommand } from '../../src/kernel/bootstrap/command-carrier.mjs';
import { executionFactKind, executionFactKinds, stampExecutionFact }
  from '../../src/kernel/bootstrap/execution-fact-envelope.mjs';
import { DATA_ACCESS_AUTHORITY_GROUND_READ } from '../../src/kernel/bootstrap/data-access.mjs';

// The declared execution-fact envelope
// (kernel/semantic-authority/execution/execution-fact-envelope.semantic-authority.json),
// produced by this runtime. The one shared kind mapping
// (conformance/corpus/runtime-facts/execution-fact-kinds.v1.json) is the
// specification for the Node producer's kind stamping; the producer stamps
// occurredAt from the fact's own observed-at instant (or the emission instant
// where it stamps none) and preserves the root execution identity the capture
// step, the nested admission and the scheduler testimony already mint. Under
// the SIDEFX_OBSERVE emission path the envelope members reach the emitted JSON
// when the declared telemetry authority admits them. runId, recordedAt and
// eventId are the admitting host's stamps and never appear on a
// producer-stamped fact; admissionRef and authorityRevision are absent because
// the runtime holds neither.
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const readJson = name => JSON.parse(fs.readFileSync(path.join(repositoryRoot, name), 'utf8'));
const kindsCorpus = readJson('conformance/corpus/runtime-facts/execution-fact-kinds.v1.json');
const nestedCallVector = readJson('conformance/corpus/runtime-facts/nested-call.v1.json');
const envelopeAuthority = readJson('kernel/semantic-authority/execution/execution-fact-envelope.semantic-authority.json');
const CLI_INVOCATION_CONTRACT = readJson('kernel/contracts/cli/cli-invocation-contract.v1.json');

const RFC3339_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const HOST_STAMPED = ['runId', 'recordedAt', 'eventId'];
const NEVER_SYNTHESIZED = ['admissionRef', 'authorityRevision'];

const kindFor = recordType => {
  const entry = kindsCorpus.recordTypes.find(record => record.recordType === recordType);
  assert.ok(entry, `the shared mapping must declare ${recordType}`);
  return entry.kind;
};

test('the runtime consumes the one shared kind mapping', () => {
  assert.equal(kindsCorpus.conformanceType, 'kernel-execution-fact-kinds-conformance.v1');
  assert.equal(kindsCorpus.memberName.kindMember, 'kind');
  assert.deepEqual(kindsCorpus.kinds, envelopeAuthority.rule.kindVocabulary);
  assert.ok(kindsCorpus.recordTypes.length > 0);
  for (const record of kindsCorpus.recordTypes) {
    assert.ok(envelopeAuthority.rule.kindVocabulary.includes(record.kind), record.recordType);
    assert.equal(executionFactKind(record.recordType), record.kind, record.recordType);
  }
  assert.deepEqual(Object.keys(executionFactKinds()).sort(),
    kindsCorpus.recordTypes.map(record => record.recordType).sort());
  assert.equal(executionFactKind('unmapped-record-type.v1'), undefined);
  assert.equal(executionFactKind(null), undefined);
});

test('the shared nested-call vector record types keep the declared kinds', () => {
  const typed = nestedCallVector.expected.facts.filter(fact => fact.recordType !== undefined);
  assert.ok(typed.length > 0);
  for (const fact of typed) assert.equal(executionFactKind(fact.recordType), fact.payloadKind, fact.recordType);
});

test('record types absent from the mapping keep no guessed kind', () => {
  for (const recordType of ['delivery-phase', 'command-timing.v1', 'some-future-record.v1']) {
    assert.equal(executionFactKind(recordType), undefined);
    const source = { observationType: recordType, observedAt: '2026-10-14T00:00:00.000Z' };
    const stamped = stampExecutionFact(source);
    assert.equal(Object.hasOwn(stamped, 'kind'), false, recordType);
    assert.equal(stamped.occurredAt, stamped.observedAt);
    assert.equal(source.occurredAt, undefined, 'stamping must not mutate the fact it reads');
  }
});

test('an emitted testimony record carries the declared kind and occurredAt', () => {
  const observedAt = '2026-10-14T12:00:01.200Z';
  const fact = stampExecutionFact({ testimonyType: 'cell-execution-testimony.v1',
    cellId: 'cell:scenario:say-hello-world', cellAltitude: 'scenario',
    rootExecutionId: 'execution:graph:say-hello-world', observedAt });
  assert.equal(fact.kind, kindFor('cell-execution-testimony.v1'));
  assert.equal(fact.kind, 'testimony');
  assert.equal(fact.occurredAt, observedAt);
  assert.equal(fact.testimonyType, 'cell-execution-testimony.v1');
  assert.equal(fact.rootExecutionId, 'execution:graph:say-hello-world');
  for (const member of [...HOST_STAMPED, ...NEVER_SYNTHESIZED])
    assert.equal(Object.hasOwn(fact, member), false, member);
  const edge = stampExecutionFact({ testimonyType: 'edge-execution-testimony.v1',
    edgeId: 'edge:scenario:say-hello-world', rootExecutionId: 'execution:graph:say-hello-world',
    observedAt: '2026-10-14T12:00:01.300Z' });
  assert.equal(edge.kind, kindFor('edge-execution-testimony.v1'));
  assert.equal(edge.occurredAt, edge.observedAt);
});

test('a stamped fact without an observed-at instant takes the emission instant', () => {
  const fact = stampExecutionFact({ observationType: 'execution-graph-captured.v1',
    rootExecutionId: 'execution:graph:say-hello-world' });
  assert.match(fact.occurredAt, RFC3339_UTC);
});

// The declared command surface drives the real delivery: the compile-only
// operation row stops at the compiled plan, the running carrier's state seam
// emits the declared public circuit record on the observation channel, and the
// delivery phases ride the same channel. The fixture is the command-surface
// conformance host: an injected authority read and an injected compile
// mechanic, so no estate is touched.
const CANONICAL_GRAPH = Object.freeze({ graphId: 'graph:say-hello-world', cells: [], edges: [] });
const CANONICAL_DIGEST = `sha256:${'a'.repeat(64)}`;
const SNAPSHOT_ID = 'snapshot:runtime-facts';
const PROJECTION_DIGEST = `sha256:${'0'.repeat(64)}`;
const VIEW_DEFINITION_DIGEST = `sha256:${'1'.repeat(64)}`;
const DECLARED_GRAPH_SOURCE = Object.freeze({
  executionAuthorities: [{ owningScenarioId: 'say-hello-world', operations: [
    { kind: 'invoke-port', portId: 'compile' } ]}],
  interfaceAuthority: { portBindings: [
    { portId: 'compile', configuration: { platformCapabilityId: 'test-compile' } } ]}
});
const GROUND_AUTHORITY_BYTES = Buffer.from(JSON.stringify({ reads: [
  { readId: 'execution-delivery', sourceKind: 'tsql', statement: 'SELECT execution-delivery' }
]}), 'utf8');
const COMPILE_OPERATIONS = {
  operations: { compile: { object: 'capability', verb: 'compile', subject: true, execution: 'invocation',
    subjectField: 'capabilityId', stopWhen: { stateMember: 'canonicalGraph' } } },
  defaultView: 'meaning', defaultFormat: 'text'
};

function declaredGraphFacts() {
  const authority = {
    recordsets: [[{ scenario_id: 'say-hello-world' }]],
    snapshotId: SNAPSHOT_ID, projectionDigest: PROJECTION_DIGEST, viewDefinitionDigest: VIEW_DEFINITION_DIGEST
  };
  const bundle = { authority, closure: { recordsets: [[]] }, mechanics: {}, graphSource: DECLARED_GRAPH_SOURCE };
  const readQuery = statement => statement === DATA_ACCESS_AUTHORITY_GROUND_READ
    ? { recordsets: [[{ content_bytes: { base64: GROUND_AUTHORITY_BYTES.toString('base64') } }]] }
    : {
        recordsets: [
          [{ configuration: JSON.stringify({ capabilityId: 'run-declared-graph',
            requestExpression: 'request', resultExpression: 'result' }), provider_id: 'test-provider' }],
          [{ default_target: 'test-target' }]
        ],
        snapshotId: SNAPSHOT_ID, projectionDigest: PROJECTION_DIGEST, viewDefinitionDigest: VIEW_DEFINITION_DIGEST
      };
  const resolveMechanic = async () => (configuration, state) => ({
    ...state, canonicalGraph: structuredClone(CANONICAL_GRAPH), canonicalGraphDigest: CANONICAL_DIGEST });
  return { bundle, readQuery, resolveMechanic };
}

async function runCompile({ rootExecutionId, onObservation } = {}) {
  const facts = declaredGraphFacts();
  return executeDatabaseCommand(
    { deliveryType: 'sfx-command-delivery.v1', operation: 'capability compile',
      request: { object: 'capability', verb: 'compile', subject: 'say-hello-world' } },
    { sdaRoot: process.cwd(), commandOperations: COMPILE_OPERATIONS, cliInvocationContract: CLI_INVOCATION_CONTRACT,
      readQuery: facts.readQuery, readAuthority: async () => structuredClone(facts.bundle),
      resolveMechanic: facts.resolveMechanic,
      ...(rootExecutionId === undefined ? {} : { rootExecutionId }),
      ...(onObservation === undefined ? {} : { onObservation }) });
}

test('an emitted graph capture carries kind, occurredAt and the run root', async () => {
  const observed = [];
  await runCompile({ onObservation: value => observed.push(value) });
  const captures = observed.filter(value => value.observationType === 'execution-graph-captured.v1');
  assert.equal(captures.length, 1);
  const capture = captures[0];
  assert.equal(capture.kind, kindFor('execution-graph-captured.v1'));
  assert.equal(capture.kind, 'activity');
  assert.match(capture.occurredAt, RFC3339_UTC);
  assert.equal(capture.rootExecutionId, 'execution:graph:say-hello-world');
  assert.equal(capture.graphId, 'graph:say-hello-world');
  for (const member of [...HOST_STAMPED, ...NEVER_SYNTHESIZED])
    assert.equal(Object.hasOwn(capture, member), false, member);
  const phases = observed.filter(value => value.observationType === 'delivery-phase');
  assert.ok(phases.length > 0, 'the delivery phases ride the observation channel');
  for (const phase of phases) {
    assert.match(phase.occurredAt, RFC3339_UTC);
    assert.equal(Object.hasOwn(phase, 'kind'), false, 'delivery-phase is a mapping gap, never a guessed kind');
    for (const member of HOST_STAMPED) assert.equal(Object.hasOwn(phase, member), false, member);
  }
});

test('a nested child capture keeps its distinct root identity', async () => {
  const nestedRoot = 'nested:execution:graph:parent-capability:cell:scenario:parent-capability:invoke-child:1';
  const observed = [];
  await runCompile({ rootExecutionId: nestedRoot, onObservation: value => observed.push(value) });
  const capture = observed.find(value => value.observationType === 'execution-graph-captured.v1');
  assert.ok(capture);
  assert.equal(capture.kind, 'activity');
  assert.equal(capture.rootExecutionId, nestedRoot);
  assert.notEqual(capture.rootExecutionId, 'execution:graph:say-hello-world');
  // The process-ingress admission belongs to the root that owns the surface;
  // a nested child's admission is nested-capability-invocation.v1, so the
  // child seam holds no ingress and no correlation capture.
  assert.equal(observed.filter(value => value.observationType === 'execution-ingress-capture.v1').length, 0);
  assert.equal(observed.filter(value => value.observationType === 'execution-correlation-capture.v1').length, 0);
});

// The root invocation's admission capture (R3): the execution-ingress.v1
// members emitted as a flat admission fact at the runtime's own entry, at the
// root admission seam just before the graph-capture observation. The process
// surface holds no authenticated client and captures no caller-supplied label,
// so the classification is authored UNKNOWN with its basis - never inferred
// from the endpoint or upgraded from a caller's claim. No correlation fact is
// emitted where no trusted context verified.
const INGRESS_MEMBERS = ['observationType', 'rootExecutionId', 'surface', 'receiptRef',
  'authenticatedClientRef', 'classification', 'classificationBasis', 'callerSuppliedLabel',
  'kind', 'occurredAt'];

test('a root invocation emits the process-ingress admission with its exact declared members', async () => {
  const observed = [];
  await runCompile({ onObservation: value => observed.push(value) });
  const ingressFacts = observed.filter(value => value.observationType === 'execution-ingress-capture.v1');
  assert.equal(ingressFacts.length, 1);
  const ingress = ingressFacts[0];
  assert.equal(ingress.kind, kindFor('execution-ingress-capture.v1'));
  assert.equal(ingress.kind, 'admission');
  assert.match(ingress.occurredAt, RFC3339_UTC);
  assert.equal(ingress.rootExecutionId, 'execution:graph:say-hello-world');
  assert.equal(ingress.surface, 'cli:process-delivery');
  assert.ok(Object.hasOwn(ingress, 'receiptRef'), 'receiptRef is emitted explicitly');
  assert.equal(ingress.receiptRef, null);
  assert.ok(Object.hasOwn(ingress, 'authenticatedClientRef'), 'authenticatedClientRef is emitted explicitly');
  assert.equal(ingress.authenticatedClientRef, null);
  assert.equal(ingress.classification, 'UNKNOWN');
  assert.equal(ingress.classificationBasis,
    'direct process delivery: no authenticated client and no caller-supplied label are captured at this surface');
  assert.ok(Object.hasOwn(ingress, 'callerSuppliedLabel'), 'callerSuppliedLabel is emitted explicitly');
  assert.equal(ingress.callerSuppliedLabel, null);
  assert.deepEqual(Object.keys(ingress).sort(), [...INGRESS_MEMBERS].sort(),
    'the admission fact carries exactly the declared members and no host stamp');
  const captures = observed.filter(value => value.observationType === 'execution-graph-captured.v1');
  assert.equal(captures.length, 1);
  assert.ok(observed.indexOf(ingress) < observed.indexOf(captures[0]),
    'the admission rides immediately before the graph-capture observation');
  assert.equal(observed.filter(value => value.observationType === 'execution-correlation-capture.v1').length, 0,
    'no correlation is captured where no trusted context verified');
});

// The SIDEFX_OBSERVE emission path: the entry applies the declared telemetry
// allowlist to every observed fact and writes the admitted bytes as the
// SFX_OBSERVATION JSON line. The local authority declares the envelope members
// (the estate's allowlist admits `kind` and `occurredAt` for the payload to
// travel); the host's own stamps are never on a producer-stamped fact.
const TELEMETRY_AUTHORITY = {
  observationFields: ['observationType', 'testimonyType', 'kind', 'observedAt', 'occurredAt',
    'rootExecutionId', 'phase', 'status', 'outcomeContractId', 'disposition', 'outcomeVariant',
    'surface', 'receiptRef', 'authenticatedClientRef', 'classification', 'classificationBasis', 'callerSuppliedLabel'],
  entryFields: ['status', 'text'],
  objectFields: { display: ['entry'], providerEvidence: ['reachedStage'] }
};

test('the envelope members appear in the emitted JSON under the observe path', async () => {
  const emit = createObservationFilter(TELEMETRY_AUTHORITY);
  const lines = [];
  await runCompile({ onObservation: value => lines.push('SFX_OBSERVATION ' + JSON.stringify(emit(value))) });
  assert.ok(lines.length > 0);
  const text = lines.join('\n');
  assert.match(text, /"kind":"activity"/);
  assert.match(text, /"occurredAt":"\d{4}-/);
  assert.match(text, /"rootExecutionId":"execution:graph:say-hello-world"/);
  for (const member of [...HOST_STAMPED, ...NEVER_SYNTHESIZED])
    assert.doesNotMatch(text, new RegExp(`"${member}"`), member);
  // The process-ingress admission travels the declared telemetry allowlist as
  // flat scalars: the surface, the authored UNKNOWN classification with its
  // basis and the explicitly null capture members ride beside its kind.
  assert.match(text, /"kind":"admission"/);
  assert.match(text, /"surface":"cli:process-delivery"/);
  assert.match(text, /"classification":"UNKNOWN"/);
  assert.match(text, /"classificationBasis":"direct process delivery: no authenticated client and no caller-supplied label are captured at this surface"/);
  assert.match(text, /"callerSuppliedLabel":null/);
  assert.doesNotMatch(text, /"capture":/);
});

test('a stamped nested admission keeps the envelope members through the allowlist', () => {
  const emit = createObservationFilter(TELEMETRY_AUTHORITY);
  const admitted = stampExecutionFact({
    observationType: 'nested-capability-invocation.v1',
    capabilityId: 'child-capability',
    rootExecutionId: 'nested:execution:graph:parent-capability:cell:scenario:parent-capability:invoke-child:1',
    observedAt: '2026-10-14T12:00:01.000Z'
  });
  const emitted = emit(admitted);
  assert.equal(emitted.kind, kindFor('nested-capability-invocation.v1'));
  assert.equal(emitted.kind, 'admission');
  assert.equal(emitted.occurredAt, '2026-10-14T12:00:01.000Z');
  assert.equal(emitted.rootExecutionId, admitted.rootExecutionId);
  for (const member of [...HOST_STAMPED, ...NEVER_SYNTHESIZED])
    assert.equal(Object.hasOwn(emitted, member), false, member);
});

// The declared invocation path (the command carrier's direct invocation): the
// requested capability's own declared graph executes under the command, and
// the boot's outcome resolution emits the return fact. The fixture resolves a
// scheduler-shaped outcome carrying its declared contract identity, disposition
// and variant, so the fact's held members and their exact set are pinned.
const INVOKE_OPERATIONS = {
  operations: { invoke: { object: 'capability', verb: 'invoke', subject: true, subjectField: 'capabilityId',
    input: 'required', inputType: true, execution: 'invocation' } },
  defaultView: 'meaning', defaultFormat: 'text'
};
const DECLARED_OUTCOME = {
  disposition: 'completed',
  outcome: { contractId: 'hello-world-greeting.v1', payload: { message: 'Hello, World!' } },
  outcomeVariant: 'TERMINAL',
  cellTestimony: [],
  edgeTestimony: []
};

function invocationFacts({ resolved = DECLARED_OUTCOME, failExecution = false } = {}) {
  const facts = declaredGraphFacts();
  const resolveMechanic = async () => (configuration, state) => {
    if (failExecution) throw new Error('DECLARED_GRAPH_EXECUTION_FAILED');
    return { ...state, canonicalGraph: structuredClone(CANONICAL_GRAPH), canonicalGraphDigest: CANONICAL_DIGEST,
      ...structuredClone(resolved) };
  };
  return { ...facts, resolveMechanic };
}

async function runInvoke({ rootExecutionId, onObservation, resolved, failExecution } = {}) {
  const facts = invocationFacts({ resolved, failExecution });
  return executeDatabaseCommand(
    { deliveryType: 'sfx-command-delivery.v1', operation: 'capability invoke',
      request: { object: 'capability', verb: 'invoke', subject: 'say-hello-world', input: {} } },
    { sdaRoot: process.cwd(), commandOperations: INVOKE_OPERATIONS, cliInvocationContract: CLI_INVOCATION_CONTRACT,
      readQuery: facts.readQuery, readAuthority: async () => structuredClone(facts.bundle),
      resolveMechanic: facts.resolveMechanic,
      ...(rootExecutionId === undefined ? {} : { rootExecutionId }),
      ...(onObservation === undefined ? {} : { onObservation }) });
}

test('the declared outcome resolution emits exactly one return fact for the root instance', async () => {
  const observed = [];
  const result = await runInvoke({ onObservation: value => observed.push(value) });
  assert.equal(result.disposition, 'terminated');
  const returns = observed.filter(value => value.observationType === 'execution-outcome-returned.v1');
  assert.equal(returns.length, 1, 'a resolved instance emits exactly one return fact');
  const fact = returns[0];
  assert.equal(fact.kind, kindFor('execution-outcome-returned.v1'));
  assert.equal(fact.kind, 'return');
  assert.equal(fact.rootExecutionId, 'execution:graph:say-hello-world');
  assert.equal(fact.outcomeContractId, 'hello-world-greeting.v1',
    'the outcome contract identity comes from the resolved outcome\'s own declared contract');
  assert.equal(fact.disposition, 'completed');
  assert.equal(fact.outcomeVariant, 'TERMINAL');
  assert.match(fact.occurredAt, RFC3339_UTC);
  assert.deepEqual(Object.keys(fact).sort(), ['disposition', 'kind', 'observationType', 'occurredAt',
    'outcomeContractId', 'outcomeVariant', 'rootExecutionId'].sort(),
    'the fact carries exactly the declared members it holds and no host stamp');
  for (const member of [...HOST_STAMPED, ...NEVER_SYNTHESIZED])
    assert.equal(Object.hasOwn(fact, member), false, member);
});

test('a nested child instance emits its own return fact under its nested root', async () => {
  const nestedRoot = 'nested:execution:graph:parent-capability:cell:scenario:parent-capability:invoke-child:1';
  const observed = [];
  await runInvoke({ rootExecutionId: nestedRoot, onObservation: value => observed.push(value) });
  const returns = observed.filter(value => value.observationType === 'execution-outcome-returned.v1');
  assert.equal(returns.length, 1);
  assert.equal(returns[0].kind, 'return');
  assert.equal(returns[0].rootExecutionId, nestedRoot,
    'the child carries its own nested root, never the run default root');
  assert.notEqual(returns[0].rootExecutionId, 'execution:graph:say-hello-world');
  assert.equal(returns[0].outcomeContractId, 'hello-world-greeting.v1');
});

test('members the resolved outcome does not hold are omitted, never synthesized', async () => {
  const observed = [];
  await runInvoke({ resolved: {}, onObservation: value => observed.push(value) });
  const returns = observed.filter(value => value.observationType === 'execution-outcome-returned.v1');
  assert.equal(returns.length, 1);
  assert.deepEqual(Object.keys(returns[0]).sort(),
    ['kind', 'observationType', 'occurredAt', 'rootExecutionId'].sort(),
    'a contract, disposition or variant the runtime does not hold stays absent');
});

test('an invocation that never resolves its outcome emits no return fact', async () => {
  const observed = [];
  await assert.rejects(() => runInvoke({ failExecution: true, onObservation: value => observed.push(value) }),
    error => error.message === 'DECLARED_GRAPH_EXECUTION_FAILED');
  assert.equal(observed.filter(value => value.observationType === 'execution-outcome-returned.v1').length, 0,
    'a failure path emits no return fact');
});

test('a compile-only stop emits no return fact', async () => {
  const observed = [];
  const result = await runCompile({ onObservation: value => observed.push(value) });
  assert.equal(result.disposition, 'terminated');
  assert.equal(observed.filter(value => value.observationType === 'execution-outcome-returned.v1').length, 0,
    'no outcome was resolved, so no return fact exists');
});

test('the return fact rides the emission seam with its declared members flat', async () => {
  const emit = createObservationFilter(TELEMETRY_AUTHORITY);
  const lines = [];
  await runInvoke({ onObservation: value => lines.push(JSON.stringify(emit(value))) });
  const text = lines.join('\n');
  assert.match(text, /"kind":"return"/);
  assert.match(text, /"rootExecutionId":"execution:graph:say-hello-world"/);
  assert.match(text, /"outcomeContractId":"hello-world-greeting.v1"/);
  assert.match(text, /"disposition":"completed"/);
  assert.match(text, /"outcomeVariant":"TERMINAL"/);
});
