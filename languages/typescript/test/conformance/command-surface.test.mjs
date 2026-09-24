import test from 'node:test';
import assert from 'node:assert/strict';
import { executeDatabaseCommand, validateDatabaseCommand } from '../../src/kernel/bootstrap/command-carrier.mjs';
import { DATA_ACCESS_AUTHORITY_GROUND_READ } from '../../src/kernel/bootstrap/data-access.mjs';

// The declared command surface on the Node carrier. A declared command never
// collapses to DATABASE_COMMAND_REJECTED because a carrier did not honor a
// declared option form (`formats: true`, the observation's circuit view) or
// because an option the operation does not offer was passed (that is
// OPTION_NOT_APPLICABLE, the same code the terminal and the entry report).

const operations = {
  operations: {
    observe: {
      object: 'capability', subject: true, input: 'required', inputType: true,
      display: true, observationAltitudes: true, formats: true
    },
    circuit: {
      object: 'capability', subject: true, input: 'optional',
      reader: 'read-capability-circuit'
    },
    reveal: {
      object: 'capability', subject: true, input: 'optional', scenario: true,
      views: ['circuit', 'meaning'], formats: ['text', 'markdown'],
      readers: { meaning: 'read-capability-meaning', circuit: 'read-retained-publication' }
    },
    list: { object: 'capability', subject: false, input: 'rejected', reader: 'list-capabilities' }
  },
  defaultView: 'meaning',
  defaultFormat: 'text'
};

const envelope = (operation, request) => ({ deliveryType: 'sfx-command-delivery.v1', operation, request });
const refusal = (operation, request) => {
  try {
    validateDatabaseCommand(envelope(operation, request), operations);
    return null;
  } catch (error) {
    return error.message;
  }
};

test('declared boolean formats admits the named observation format', () => {
  const request = validateDatabaseCommand(envelope('observe', {
    object: 'capability', verb: 'observe', subject: 'say-hello-world',
    input: {}, format: 'circuit', observationAltitudes: ['scenario']
  }), operations);
  assert.equal(request.format, 'circuit');
});

test('an undeclared observation format is refused specifically', () => {
  assert.equal(refusal('observe', {
    object: 'capability', verb: 'observe', subject: 'say-hello-world',
    input: {}, format: 'nonsense', observationAltitudes: ['scenario']
  }), 'CAPABILITY_FORMAT_NOT_OFFERED');
  const declaredStyle = validateDatabaseCommand(envelope('observe', {
    object: 'capability', verb: 'observe', subject: 'say-hello-world',
    input: {}, format: 'markdown', observationAltitudes: ['scenario']
  }), operations);
  assert.equal(declaredStyle.format, 'markdown');
});

test('declared view and format refusals carry their specific codes', () => {
  assert.equal(refusal('reveal', {
    object: 'capability', verb: 'reveal', subject: 'say-hello-world', as: 'meaning', format: 'pdf'
  }), 'CAPABILITY_FORMAT_NOT_OFFERED');
  assert.equal(refusal('reveal', {
    object: 'capability', verb: 'reveal', subject: 'say-hello-world', as: 'nonsense'
  }), 'CAPABILITY_VIEW_NOT_OFFERED');
});

test('a declared option not offered is not applicable, never a collapsed rejection', () => {
  assert.equal(refusal('list', {
    object: 'capability', verb: 'list', format: 'markdown'
  }), 'OPTION_NOT_APPLICABLE');
  assert.equal(refusal('list', {
    object: 'capability', verb: 'list', display: true
  }), 'OPTION_NOT_APPLICABLE');
});

// The declared compile-only stop (D4): the stop is data on the operation row
// (`stopWhen.stateMember`), interpreted by the carrier's stopWhen seam. No
// request member, flag or verb branch decides it.

const CANONICAL_GRAPH = Object.freeze({ graphId: 'graph:say-hello-world', cells: [], edges: [] });
const CANONICAL_DIGEST = `sha256:${'a'.repeat(64)}`;
const SNAPSHOT_ID = 'snapshot:conformance';
const PROJECTION_DIGEST = `sha256:${'0'.repeat(64)}`;
const VIEW_DEFINITION_DIGEST = `sha256:${'1'.repeat(64)}`;

const compileOperation = stopWhen => ({
  object: 'capability', verb: 'compile', subject: true, execution: 'invocation', subjectField: 'capabilityId',
  ...(stopWhen === undefined ? {} : { stopWhen: { stateMember: stopWhen } })
});

const compileOperations = {
  operations: { compile: compileOperation('canonicalGraph') },
  defaultView: 'meaning', defaultFormat: 'text'
};

const executeOperations = {
  operations: { compile: compileOperation(undefined) },
  defaultView: 'meaning', defaultFormat: 'text'
};

// The declared graph: a compile port then a later port that would execute. The
// declared stop must return the compile port's state before the later port runs.
const DECLARED_GRAPH_SOURCE = Object.freeze({
  executionAuthorities: [{ owningScenarioId: 'say-hello-world', operations: [
    { kind: 'invoke-port', portId: 'compile' },
    { kind: 'invoke-port', portId: 'execute' }
  ]}],
  interfaceAuthority: { portBindings: [
    { portId: 'compile', configuration: { platformCapabilityId: 'test-compile' } },
    { portId: 'execute', configuration: { platformCapabilityId: 'test-execute' } }
  ]}
});

const GROUND_AUTHORITY_BYTES = Buffer.from(JSON.stringify({ reads: [
  { readId: 'execution-delivery', sourceKind: 'tsql', statement: 'SELECT execution-delivery' }
]}), 'utf8');

function declaredGraphFacts() {
  const executed = { later: false };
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
  const resolveMechanic = async binding => (configuration, state) => {
    if (binding.portId === 'compile')
      return { ...state, canonicalGraph: structuredClone(CANONICAL_GRAPH), canonicalGraphDigest: CANONICAL_DIGEST };
    executed.later = true;
    return { ...state, executed: 'ran' };
  };
  return { executed, bundle, readQuery, resolveMechanic };
}

async function runDeclaredCommand(operation, request, operations) {
  const facts = declaredGraphFacts();
  const result = await executeDatabaseCommand(
    { deliveryType: 'sfx-command-delivery.v1', operation, request },
    { sdaRoot: process.cwd(), commandOperations: operations, readQuery: facts.readQuery,
      readAuthority: async () => structuredClone(facts.bundle), resolveMechanic: facts.resolveMechanic });
  return { ...facts, result };
}

test('a declared stop returns the captured graph state and runs no later operation', async () => {
  const { executed, result } = await runDeclaredCommand('capability compile',
    { object: 'capability', verb: 'compile', subject: 'say-hello-world' }, compileOperations);
  assert.equal(executed.later, false, 'the operation after the declared stop never runs');
  assert.equal(result.disposition, 'terminated');
  assert.equal(result.outcome.capabilityId, 'say-hello-world');
  assert.equal(result.outcome.scenarioId, 'say-hello-world');
  assert.equal(result.outcome.result.observationType, 'execution-graph-captured.v1');
  assert.equal(result.outcome.result.graphId, 'graph:say-hello-world');
  assert.equal(result.outcome.result.canonicalGraphDigest, CANONICAL_DIGEST);
  assert.deepEqual(result.outcome.result.cells, []);
  assert.deepEqual(result.outcome.result.edges, []);
  assert.equal(result.outcome.result.cellTestimony, undefined, 'the compile-only result carries no testimony');
  assert.deepEqual(result.outcome.evidence, {});
});

test('an operation without a declared stop executes fully', async () => {
  const { executed, result } = await runDeclaredCommand('capability compile',
    { object: 'capability', verb: 'compile', subject: 'say-hello-world' }, executeOperations);
  assert.equal(executed.later, true, 'the later operation runs when the row declares no stop');
  assert.equal(result.outcome.result.executed, 'ran');
  assert.equal(result.outcome.result.canonicalGraph.graphId, 'graph:say-hello-world');
  assert.equal(result.outcome.evidence.authoritySource, 'DATABASE');
});

test('the stop is declared on the operation row, never carried by the request', () => {
  const admitted = validateDatabaseCommand(envelope('capability compile',
    { object: 'capability', verb: 'compile', subject: 'say-hello-world' }), compileOperations);
  assert.equal(admitted.verb, 'compile');
  assert.equal(Object.hasOwn(admitted, 'planOnly'), false);
  assert.equal(Object.hasOwn(admitted, 'stopWhen'), false);
  for (const member of [{ planOnly: true }, { stopWhen: 'canonicalGraph' }, { stop: true }]) {
    assert.throws(() => validateDatabaseCommand(envelope('capability compile',
      { object: 'capability', verb: 'compile', subject: 'say-hello-world', ...member }), compileOperations),
    error => error.message === 'DATABASE_COMMAND_REJECTED', JSON.stringify(member));
  }
  assert.equal(compileOperations.operations.compile.stopWhen.stateMember, 'canonicalGraph');
});
