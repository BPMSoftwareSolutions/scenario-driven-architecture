import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { executeDatabaseCommand, validateDatabaseCommand } from '../../src/kernel/bootstrap/command-carrier.mjs';
import { DATA_ACCESS_AUTHORITY_GROUND_READ } from '../../src/kernel/bootstrap/data-access.mjs';
import { evaluateExpression } from '../../runtimes/node/semantic-transformation-evaluator.mjs';

// The CLI invocation contract is declared authority. The conformance host reads
// the same admitted document the kernel resolves from its retained row.
const CLI_INVOCATION_CONTRACT = JSON.parse(readFileSync(
  new URL('../../../../kernel/contracts/cli/cli-invocation-contract.v1.json', import.meta.url), 'utf8'));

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
    validateDatabaseCommand(envelope(operation, request), operations, CLI_INVOCATION_CONTRACT);
    return null;
  } catch (error) {
    return error.message;
  }
};

test('declared boolean formats admits the named observation format', () => {
  const request = validateDatabaseCommand(envelope('observe', {
    object: 'capability', verb: 'observe', subject: 'say-hello-world',
    input: {}, format: 'circuit', observationAltitudes: ['scenario']
  }), operations, CLI_INVOCATION_CONTRACT);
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
  }), operations, CLI_INVOCATION_CONTRACT);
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

function declaredGraphFacts(graphSource = DECLARED_GRAPH_SOURCE) {
  const executed = { later: false };
  const authority = {
    recordsets: [[{ scenario_id: 'say-hello-world' }]],
    snapshotId: SNAPSHOT_ID, projectionDigest: PROJECTION_DIGEST, viewDefinitionDigest: VIEW_DEFINITION_DIGEST
  };
  const bundle = { authority, closure: { recordsets: [[]] }, mechanics: {}, graphSource };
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
    if (binding.portId === 'compile') {
      executed.input = structuredClone(state.input);
      return { ...state, canonicalGraph: structuredClone(CANONICAL_GRAPH), canonicalGraphDigest: CANONICAL_DIGEST };
    }
    executed.later = true;
    return { ...state, executed: 'ran' };
  };
  return { executed, bundle, readQuery, resolveMechanic };
}

async function runDeclaredCommand(operation, request, operations, graphSource = DECLARED_GRAPH_SOURCE) {
  const facts = declaredGraphFacts(graphSource);
  const result = await executeDatabaseCommand(
    { deliveryType: 'sfx-command-delivery.v1', operation, request },
    { sdaRoot: process.cwd(), commandOperations: operations, cliInvocationContract: CLI_INVOCATION_CONTRACT,
      readQuery: facts.readQuery,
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
    { object: 'capability', verb: 'compile', subject: 'say-hello-world' }), compileOperations, CLI_INVOCATION_CONTRACT);
  assert.equal(admitted.verb, 'compile');
  assert.equal(Object.hasOwn(admitted, 'planOnly'), false);
  assert.equal(Object.hasOwn(admitted, 'stopWhen'), false);
  for (const member of [{ planOnly: true }, { stopWhen: 'canonicalGraph' }, { stop: true }]) {
    assert.throws(() => validateDatabaseCommand(envelope('capability compile',
      { object: 'capability', verb: 'compile', subject: 'say-hello-world', ...member }), compileOperations, CLI_INVOCATION_CONTRACT),
    error => error.message === 'DATABASE_COMMAND_REJECTED', JSON.stringify(member));
  }
  assert.equal(compileOperations.operations.compile.stopWhen.stateMember, 'canonicalGraph');
});

// Host-style JSON input binding (U13). A request that names JSON is bound
// through the capability's declared CLI input mapping and admitted against the
// declared input contract by the same schema-contract capability the graph
// path enforces; the bound document is what the declared graph receives.

const HELLO_CONTRACT = 'hello-world-request.v1';
const HELLO_SCHEMA = Object.freeze({
  $id: `https://schemas.example/${HELLO_CONTRACT}.schema.json`,
  type: 'object',
  required: ['contractId', 'payload'],
  additionalProperties: false,
  properties: {
    contractId: { const: HELLO_CONTRACT },
    payload: {
      type: 'object', required: ['name'], additionalProperties: false,
      properties: { name: { type: 'string', minLength: 1 } }
    }
  }
});
const EQUITY_CONTRACT = 'live-equity-price-request.v1';
const EQUITY_SCHEMA = Object.freeze({
  $id: `https://schemas.example/${EQUITY_CONTRACT}.schema.json`,
  type: 'object',
  required: ['contractId', 'payload'],
  properties: {
    contractId: { const: EQUITY_CONTRACT },
    payload: {
      type: 'object', required: ['symbol', 'region'],
      properties: { symbol: { type: 'string', minLength: 1 }, region: { type: 'string', minLength: 1 } }
    }
  }
});

function schemaEntry(contractId, schema) {
  return {
    schemaRef: `https://schemas.example/${contractId}.schema.json`,
    schemaId: `https://schemas.example/${contractId}.schema.json`,
    schemaDigest: crypto.createHash('sha256').update(JSON.stringify(schema)).digest('hex'),
    schema
  };
}

function contractCatalog(contractId, schema) {
  return { contracts: { [contractId]: schemaEntry(contractId, schema) } };
}

const HELLO_INPUT = Object.freeze({ type: 'text', contract: HELLO_CONTRACT, path: 'payload.name' });
const EQUITY_INPUT = Object.freeze({
  type: 'text', contract: EQUITY_CONTRACT, path: 'payload.symbol', fields: { 'payload.region': 'US' }
});
const GREETING_EXPRESSION = Object.freeze({
  op: 'format', template: 'Hello {name}!',
  values: { name: { op: 'path', from: 'scenarioInput', path: 'payload.name' } }
});

const inputOperations = {
  operations: {
    invoke: { object: 'capability', verb: 'invoke', subject: true, subjectField: 'capabilityId',
      input: 'required', inputType: true, execution: 'invocation' }
  },
  defaultView: 'meaning', defaultFormat: 'text'
};

async function runJsonInput({ declared, catalog, input, inputType = 'json' }) {
  const captured = [];
  const bundle = {
    authority: {
      recordsets: [[{ scenario_id: 'hello-world-sql' }]],
      snapshotId: SNAPSHOT_ID, projectionDigest: PROJECTION_DIGEST, viewDefinitionDigest: VIEW_DEFINITION_DIGEST
    },
    closure: { recordsets: [[]] },
    mechanics: {},
    graphSource: {
      executionAuthorities: [{ owningScenarioId: 'hello-world-sql', operations: [{ kind: 'invoke-port', portId: 'compile' }] }],
      interfaceAuthority: {
        interfaces: declared ? [{ interfaceId: 'hello-cli', kind: 'cli', configuration: { input: declared } }] : [],
        portBindings: [{ portId: 'compile', configuration: { platformCapabilityId: 'test-compile' } }]
      },
      ...(catalog === undefined ? {} : { contractAuthorities: catalog })
    }
  };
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
  const result = await executeDatabaseCommand(
    { deliveryType: 'sfx-command-delivery.v1', operation: 'invoke',
      request: { object: 'capability', verb: 'invoke', subject: 'hello-world-sql', input, inputType } },
    { sdaRoot: process.cwd(), commandOperations: inputOperations, cliInvocationContract: CLI_INVOCATION_CONTRACT, readQuery,
      readAuthority: async () => structuredClone(bundle),
      resolveMechanic: async () => (configuration, state) => {
        captured.push(structuredClone(state.input));
        return { ...state, canonicalGraph: structuredClone(CANONICAL_GRAPH), canonicalGraphDigest: CANONICAL_DIGEST };
      } });
  return { captured, result };
}

test('a host-style JSON object binds through the declared CLI input mapping', async () => {
  const { captured } = await runJsonInput({ declared: HELLO_INPUT, catalog: contractCatalog(HELLO_CONTRACT, HELLO_SCHEMA),
    input: { name: 'Sidney' } });
  assert.deepEqual(captured[0], { contractId: HELLO_CONTRACT, payload: { name: 'Sidney' } });
  assert.equal(evaluateExpression(GREETING_EXPRESSION, { scenarioInput: captured[0] }), 'Hello Sidney!');
});

test('a JSON string binds the scalar at the declared leaf', async () => {
  const parsed = await runJsonInput({ declared: HELLO_INPUT, catalog: contractCatalog(HELLO_CONTRACT, HELLO_SCHEMA),
    input: 'Sidney' });
  assert.deepEqual(parsed.captured[0], { contractId: HELLO_CONTRACT, payload: { name: 'Sidney' } });
  assert.equal(evaluateExpression(GREETING_EXPRESSION, { scenarioInput: parsed.captured[0] }), 'Hello Sidney!');
  const quoted = await runJsonInput({ declared: HELLO_INPUT, catalog: contractCatalog(HELLO_CONTRACT, HELLO_SCHEMA),
    input: '"Sidney"' });
  assert.deepEqual(quoted.captured[0], { contractId: HELLO_CONTRACT, payload: { name: 'Sidney' } });
});

test('a wrong-shaped JSON object is refused, never Hello null!', async () => {
  await assert.rejects(
    () => runJsonInput({ declared: HELLO_INPUT, catalog: contractCatalog(HELLO_CONTRACT, HELLO_SCHEMA),
      input: { nome: 'Sidney' } }),
    error => /CAPABILITY_INPUT_JSON_REJECTED/.test(error.message));
});

test('an already-canonical document passes through admission unchanged', async () => {
  const canonical = { contractId: HELLO_CONTRACT, payload: { name: 'Sidney' } };
  const { captured } = await runJsonInput({ declared: HELLO_INPUT, catalog: contractCatalog(HELLO_CONTRACT, HELLO_SCHEMA),
    input: canonical });
  assert.deepEqual(captured[0], canonical);
});

test('declared fields merge at their declared paths for a JSON object', async () => {
  const { captured } = await runJsonInput({ declared: EQUITY_INPUT,
    catalog: contractCatalog(EQUITY_CONTRACT, EQUITY_SCHEMA), input: { symbol: 'QQQ' } });
  assert.deepEqual(captured[0], {
    contractId: EQUITY_CONTRACT, payload: { symbol: 'QQQ', region: 'US' }
  });
});

test('without a declared input mapping the parsed JSON value passes verbatim', async () => {
  const { captured } = await runJsonInput({ declared: null, catalog: undefined, input: { name: 'Sidney' } });
  assert.deepEqual(captured[0], { name: 'Sidney' });
});

test('a contract authority without a declared digest binds (live estate shape)', async () => {
  const catalog = {
    contracts: {
      [HELLO_CONTRACT]: {
        schemaRef: `https://schemas.example/${HELLO_CONTRACT}.schema.json`,
        schemaId: `https://schemas.example/${HELLO_CONTRACT}.schema.json`,
        schema: HELLO_SCHEMA
      }
    }
  };
  const { captured } = await runJsonInput({ declared: HELLO_INPUT, catalog, input: { name: 'Sidney' } });
  assert.deepEqual(captured[0], { contractId: HELLO_CONTRACT, payload: { name: 'Sidney' } });
});

// U13b (compile-only must not admit invocation input): the U13 binding and
// admission gate execution, never compilation. The declared compile-only stop
// returns the same compiled circuit for an empty, bindable or wrong-shaped JSON
// input, and threads the parsed value verbatim (the declared mapping is not
// applied), because the compiled graph and its digest are a function of the
// declared sources, never the invocation input (U12). The execution path still
// binds or refuses the same documents (the U13 tests above).
const inputContractGraphSource = () => ({
  executionAuthorities: [{ owningScenarioId: 'say-hello-world', operations: [
    { kind: 'invoke-port', portId: 'compile' },
    { kind: 'invoke-port', portId: 'execute' }
  ]}],
  interfaceAuthority: {
    interfaces: [{ interfaceId: 'hello-cli', kind: 'cli', configuration: { input: HELLO_INPUT } }],
    portBindings: [
      { portId: 'compile', configuration: { platformCapabilityId: 'test-compile' } },
      { portId: 'execute', configuration: { platformCapabilityId: 'test-execute' } }
    ]
  },
  contractAuthorities: contractCatalog(HELLO_CONTRACT, HELLO_SCHEMA)
});

const inputContractCompileOperations = {
  operations: { compile: { ...compileOperation('canonicalGraph'), input: 'optional', inputType: true } },
  defaultView: 'meaning', defaultFormat: 'text'
};

test('a declared compile-only stop does not bind or admit the invocation input', async () => {
  for (const input of [{}, { name: 'Sidney' }, { nome: 'Sidney' }]) {
    const { executed, result } = await runDeclaredCommand('capability compile',
      { object: 'capability', verb: 'compile', subject: 'say-hello-world', input, inputType: 'json' },
      inputContractCompileOperations, inputContractGraphSource());
    assert.equal(executed.later, false, `the later operation must not run for ${JSON.stringify(input)}`);
    assert.deepEqual(executed.input, input, `compile-only threads ${JSON.stringify(input)} verbatim`);
    assert.equal(result.disposition, 'terminated');
    assert.equal(result.outcome.result.observationType, 'execution-graph-captured.v1');
    assert.equal(result.outcome.result.canonicalGraphDigest, CANONICAL_DIGEST);
  }
});
