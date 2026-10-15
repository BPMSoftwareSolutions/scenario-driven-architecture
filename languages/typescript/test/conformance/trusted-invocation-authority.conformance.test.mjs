import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TRUSTED_INVOCATION_ALLOWED,
  TRUSTED_INVOCATION_REFUSALS,
  narrowTrustedInvocationContext,
  sealTrustedInvocationContext,
  trustedInvocationRefusal,
  trustedInvocationRequestDigest,
  verificationFromEnvironment,
  verifyTrustedInvocation
} from '../../src/kernel/bootstrap/trusted-invocation-authority.mjs';
import { invokeDeclaredCapabilityInSession } from '../../src/kernel/bootstrap/invocation-boot.mjs';
import { executeDatabaseCommand } from '../../src/kernel/bootstrap/command-carrier.mjs';
import { readAuthority } from '../../src/kernel/bootstrap/authority-read.mjs';
import { DATA_ACCESS_AUTHORITY_GROUND_READ } from '../../src/kernel/bootstrap/data-access.mjs';

// The declared trusted invocation authority
// (kernel/semantic-authority/execution/trusted-invocation-authority.semantic-authority.json):
// an opaque sealed context and the resolved invocation framing in, one bounded
// allow/deny decision out. The seal is the verified-channel proof; the request,
// the model and catalog text can never manufacture it. Refusals use the
// declared vocabulary exactly, and a nested invocation may only narrow scope
// and budgets, never broaden them.
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const readJson = name => JSON.parse(fs.readFileSync(path.join(repositoryRoot, name), 'utf8'));
const authority = readJson('kernel/semantic-authority/execution/trusted-invocation-authority.semantic-authority.json');
const CLI_INVOCATION_CONTRACT = readJson('kernel/contracts/cli/cli-invocation-contract.v1.json');

const CHANNEL_KEY = 'conformance-channel-key-0001';
const KEY_ID = 'conformance-channel';
const NOW = '2026-10-14T00:30:00.000Z';
const RFC3339_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;

const business = Object.freeze({
  object: 'capability', verb: 'invoke', subject: 'read-project-tracker',
  namespace: 'sidefx:capabilities', input: { view: 'active' }
});
const requestDigest = trustedInvocationRequestDigest(business);
const framing = Object.freeze({
  namespace: 'sidefx:capabilities', capabilityId: 'read-project-tracker', scenarioId: null, operation: 'invoke'
});
const presentedAuthority = { generation: 'generation:7', requestDigest };

const claim = (overrides = {}) => ({
  contextRef: 'context:subject-alpha:session-1',
  version: 'sda-trusted-invocation-authority.v1',
  subject: 'subject:alpha',
  session: 'session:alpha:1',
  issuer: 'https://identity.example.test',
  audience: 'sda-public-api',
  issuedAt: '2026-10-14T00:00:00.000Z',
  expiresAt: '2026-10-14T01:00:00.000Z',
  scope: { namespace: 'sidefx:capabilities', capabilityId: 'read-project-tracker', scenarioId: null, operation: 'invoke' },
  authority: { generation: 'generation:7', requestDigest },
  budgets: { effects: 2, steps: 10, timeMs: 60000 },
  policy: { policyId: 'policy:mcp-tooling', revision: '1' },
  delegation: {
    scope: { namespace: 'sidefx:capabilities', capabilityId: ['read-project-tracker', 'apply-declared-change'], scenarioId: null, operation: 'invoke' },
    budgets: { effects: 1, steps: 5, timeMs: 30000 }
  },
  ...overrides
});

const sealed = sealTrustedInvocationContext(claim(), CHANNEL_KEY, { keyId: KEY_ID });

const verify = (overrides = {}) => verifyTrustedInvocation({
  trustedContext: sealed,
  framing,
  authority: presentedAuthority,
  verification: { channelKey: CHANNEL_KEY, keyId: KEY_ID, now: NOW, ...overrides }
});

test('the declared authority pins the refusal vocabulary and the trustedContext member', () => {
  assert.deepEqual(TRUSTED_INVOCATION_REFUSALS, authority.rule.refusals.vocabulary);
  assert.equal(authority.rule.channel.member, 'trustedContext');
  assert.equal(authority.rule.implementations.node.entry, 'verifyTrustedInvocation');
});

test('a sealed context is admitted with the declared binding and no credential material', () => {
  const decision = verify();
  assert.equal(decision.disposition, 'allow');
  assert.equal(decision.reason, TRUSTED_INVOCATION_ALLOWED);
  assert.match(decision.decisionRef, DIGEST);
  assert.equal(decision.contextRef, 'context:subject-alpha:session-1');
  assert.equal(decision.subject, 'subject:alpha');
  assert.equal(decision.session, 'session:alpha:1');
  assert.equal(decision.issuer, 'https://identity.example.test');
  assert.equal(decision.audience, 'sda-public-api');
  assert.equal(decision.namespace, 'sidefx:capabilities');
  assert.equal(decision.capabilityId, 'read-project-tracker');
  assert.equal(decision.scenarioId, null);
  assert.equal(decision.operation, 'invoke');
  assert.equal(decision.authorityGeneration, 'generation:7');
  assert.equal(decision.requestDigest, requestDigest);
  assert.deepEqual(decision.budgets, { effects: 2, steps: 10, timeMs: 60000 });
  assert.equal(decision.revocation, 'active');
  assert.equal(decision.policy.policyId, 'policy:mcp-tooling');
  assert.ok(Object.isFrozen(decision));
  const written = JSON.stringify(decision);
  assert.equal(written.includes('seal'), false);
  assert.equal(written.includes('signature'), false);
  assert.match(decision.decidedAt, RFC3339_UTC);
});

test('an absent context is missing and a forged or malformed context is invalid', () => {
  const missing = verifyTrustedInvocation({
    framing, authority: presentedAuthority,
    verification: { channelKey: CHANNEL_KEY, now: NOW }
  });
  assert.equal(missing.reason, 'TRUSTED_CONTEXT_MISSING');

  const forgedKey = sealTrustedInvocationContext(claim(), 'a-different-channel-key', { keyId: KEY_ID });
  const forged = verifyTrustedInvocation({
    trustedContext: forgedKey, framing, authority: presentedAuthority,
    verification: { channelKey: CHANNEL_KEY, now: NOW }
  });
  assert.equal(forged.reason, 'TRUSTED_CONTEXT_INVALID');

  const handBuilt = { ...sealed, seal: { ...sealed.seal, signature: 'b'.repeat(64) } };
  const unsealed = verifyTrustedInvocation({
    trustedContext: handBuilt, framing, authority: presentedAuthority,
    verification: { channelKey: CHANNEL_KEY, now: NOW }
  });
  assert.equal(unsealed.reason, 'TRUSTED_CONTEXT_INVALID');

  const closedShapeViolation = sealTrustedInvocationContext(
    { ...claim(), callerSuppliedLabel: 'pretend-authoritative' }, CHANNEL_KEY, { keyId: KEY_ID });
  const extra = verifyTrustedInvocation({
    trustedContext: closedShapeViolation, framing, authority: presentedAuthority,
    verification: { channelKey: CHANNEL_KEY, now: NOW }
  });
  assert.equal(extra.reason, 'TRUSTED_CONTEXT_INVALID');

  const noChannel = verifyTrustedInvocation({
    trustedContext: sealed, framing, authority: presentedAuthority, verification: { now: NOW }
  });
  assert.equal(noChannel.reason, 'TRUSTED_CONTEXT_INVALID');
});

test('an expired context is expired; a revoked context, session or subject is revoked', () => {
  const expired = verify({ now: '2026-10-14T01:00:01.000Z' });
  assert.equal(expired.reason, 'TRUSTED_CONTEXT_EXPIRED');

  assert.equal(verify({ revokedContextRefs: ['context:subject-alpha:session-1'] }).reason, 'TRUSTED_CONTEXT_REVOKED');
  assert.equal(verify({ revokedSessions: ['session:alpha:1'] }).reason, 'TRUSTED_CONTEXT_REVOKED');
  assert.equal(verify({ revokedSubjects: ['subject:alpha'] }).reason, 'TRUSTED_CONTEXT_REVOKED');
});

test('an untrusted issuer or a mismatched audience is invalid', () => {
  assert.equal(verify({ trustedIssuers: ['https://identity.other.test'] }).reason, 'TRUSTED_CONTEXT_INVALID');
  assert.equal(verify({ audience: 'some-other-api' }).reason, 'TRUSTED_CONTEXT_INVALID');
  assert.equal(verify({ trustedIssuers: ['https://identity.example.test'], audience: 'sda-public-api' }).disposition, 'allow');
});

test('a stale authority generation is stale', () => {
  const stale = verifyTrustedInvocation({
    trustedContext: sealed, framing,
    authority: { generation: 'generation:8', requestDigest },
    verification: { channelKey: CHANNEL_KEY, now: NOW }
  });
  assert.equal(stale.reason, 'TRUSTED_AUTHORITY_STALE');
});

test('a target outside the granted scope is a scope mismatch; a rebound request digest too', () => {
  const elsewhere = verifyTrustedInvocation({
    trustedContext: sealed,
    framing: { namespace: 'sidefx:capabilities', capabilityId: 'apply-declared-change', scenarioId: null, operation: 'invoke' },
    authority: presentedAuthority,
    verification: { channelKey: CHANNEL_KEY, now: NOW }
  });
  assert.equal(elsewhere.reason, 'TRUSTED_CONTEXT_SCOPE_MISMATCH');

  const rebound = verifyTrustedInvocation({
    trustedContext: sealed, framing,
    authority: { generation: 'generation:7', requestDigest: 'sha256:' + 'c'.repeat(64) },
    verification: { channelKey: CHANNEL_KEY, now: NOW }
  });
  assert.equal(rebound.reason, 'TRUSTED_CONTEXT_SCOPE_MISMATCH');
});

test('consumed budgets exhaust the grant and remaining budgets are reported', () => {
  const exhausted = verify({ consumed: { effects: 2 } });
  assert.equal(exhausted.reason, 'TRUSTED_BUDGET_EXHAUSTED');

  const spent = verify({ consumed: { effects: 1, steps: 3, timeMs: 1000 } });
  assert.equal(spent.disposition, 'allow');
  assert.deepEqual(spent.budgets, { effects: 1, steps: 7, timeMs: 59000 });
});

test('a nested context may only narrow scope and budgets, never broaden', () => {
  const allow = verify();
  const childFraming = { namespace: 'sidefx:capabilities', capabilityId: 'apply-declared-change', scenarioId: null, operation: 'invoke' };
  const childDigest = 'sha256:' + 'd'.repeat(64);
  const childScope = { namespace: 'sidefx:capabilities', capabilityId: 'apply-declared-change', scenarioId: null, operation: 'invoke' };
  const wrapper = narrowTrustedInvocationContext(
    { decision: allow, context: sealed },
    { scope: childScope, budgets: { effects: 1, steps: 4, timeMs: 20000 }, requestDigest: childDigest });
  assert.equal(wrapper.inheritedFrom, sealed.contextRef);
  assert.deepEqual(wrapper.parent, sealed);

  const child = verifyTrustedInvocation({
    trustedContext: wrapper, framing: childFraming,
    authority: { generation: 'generation:7', requestDigest: childDigest },
    verification: { channelKey: CHANNEL_KEY, now: NOW }
  });
  assert.equal(child.disposition, 'allow');
  assert.equal(child.inheritedFrom, 'context:subject-alpha:session-1');
  assert.equal(child.contextRef, wrapper.inheritedFrom);
  assert.equal(child.capabilityId, 'apply-declared-change');
  assert.deepEqual(child.budgets, { effects: 1, steps: 4, timeMs: 20000 });

  assert.throws(
    () => narrowTrustedInvocationContext(
      { decision: allow, context: sealed },
      { scope: { ...childScope, capabilityId: 'not-granted' }, budgets: { effects: 1, steps: 1, timeMs: 1000 }, requestDigest: childDigest }),
    error => error.message === 'TRUSTED_CONTEXT_SCOPE_MISMATCH');

  assert.throws(
    () => narrowTrustedInvocationContext(
      { decision: allow, context: sealed },
      { scope: childScope, budgets: { effects: 3, steps: 1, timeMs: 1000 }, requestDigest: childDigest }),
    error => error.message === 'TRUSTED_CONTEXT_SCOPE_MISMATCH');

  assert.throws(
    () => narrowTrustedInvocationContext(
      { decision: allow, context: sealed },
      { scope: childScope, budgets: { effects: 1, steps: 1, timeMs: 1000 } }),
    error => error.message === 'TRUSTED_CONTEXT_INVALID');

  const broadenedWrapper = { ...wrapper, scope: { ...wrapper.scope, capabilityId: 'not-granted' } };
  const broadened = verifyTrustedInvocation({
    trustedContext: broadenedWrapper, framing: { ...childFraming, capabilityId: 'not-granted' },
    authority: { generation: 'generation:7', requestDigest: childDigest },
    verification: { channelKey: CHANNEL_KEY, now: NOW }
  });
  assert.equal(broadened.reason, 'TRUSTED_CONTEXT_SCOPE_MISMATCH');
});

test('the request digest binds business data only, never the trusted context that carries it', () => {
  assert.equal(trustedInvocationRequestDigest({ ...business, trustedContext: sealed }), requestDigest);
  assert.notEqual(trustedInvocationRequestDigest({ ...business, input: { view: 'other' } }), requestDigest);
});

test('every refusal is a declared vocabulary value and a refusal converts to a non-execution outcome', () => {
  const denials = [
    verifyTrustedInvocation({ framing, authority: presentedAuthority, verification: { channelKey: CHANNEL_KEY, now: NOW } }),
    verify({ now: '2026-10-14T02:00:00.000Z' }),
    verify({ revokedSessions: ['session:alpha:1'] }),
    verify({ consumed: { steps: 10 } }),
    verifyTrustedInvocation({ trustedContext: sealed, framing, authority: { generation: 'generation:1', requestDigest }, verification: { channelKey: CHANNEL_KEY, now: NOW } }),
    verifyTrustedInvocation({ trustedContext: sealed, framing, authority: presentedAuthority, verification: { now: NOW } }),
    verifyTrustedInvocation({ trustedContext: sealed, framing: { ...framing, capabilityId: 'elsewhere' }, authority: presentedAuthority, verification: { channelKey: CHANNEL_KEY, now: NOW } })
  ];
  for (const decision of denials) {
    assert.equal(decision.disposition, 'deny');
    assert.ok(TRUSTED_INVOCATION_REFUSALS.includes(decision.reason), decision.reason);
    assert.match(decision.decisionRef, DIGEST);
  }
  const refusal = trustedInvocationRefusal(denials[0]);
  assert.equal(refusal.message, denials[0].reason);
  assert.deepEqual(refusal.details.decision, denials[0]);
});

// ---- the carrier wiring: the boot's gate and the command carrier's carry ----
// The fixture resolves every declared read of one pinned session: the boot's
// delivery and authority reads and the reader path's authority reads. No
// estate is touched, and no channel material is configured unless a test sets
// it explicitly through the environment helper (restored in `finally`).
const WIRING_SNAPSHOT_ID = 'snapshot:trusted-invocation-wiring';
const WIRING_PROJECTION_DIGEST = `sha256:${'0'.repeat(64)}`;
const WIRING_VIEW_DIGEST = `sha256:${'1'.repeat(64)}`;
const WIRING_CAPABILITY = 'trusted-wiring-capability';
const WIRING_SCENARIO = 'trusted-wiring-scenario';
const WIRING_READER = 'trusted-wiring-reader';
const RUN_DECLARED_GRAPH = 'run-declared-graph';
const CHANNEL_ENVIRONMENT_KEYS = ['SDA_TRUSTED_INVOCATION_CHANNEL_KEY', 'SDA_TRUSTED_INVOCATION_KEY_ID'];

async function withChannelEnvironment(material, work) {
  const saved = new Map(CHANNEL_ENVIRONMENT_KEYS.map(key => [key, process.env[key]]));
  for (const key of CHANNEL_ENVIRONMENT_KEYS) delete process.env[key];
  if (material !== null) {
    process.env.SDA_TRUSTED_INVOCATION_CHANNEL_KEY = material.channelKey;
    if (material.keyId !== undefined) process.env.SDA_TRUSTED_INVOCATION_KEY_ID = material.keyId;
  }
  try { return await work(); }
  finally {
    for (const key of CHANNEL_ENVIRONMENT_KEYS) {
      const value = saved.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const WIRING_GROUND = { reads: [
  { readId: 'execution-delivery', sourceKind: 'tsql', statement: 'SELECT execution-delivery' },
  { readId: 'capability-authority', sourceKind: 'tsql', statement: 'SELECT capability-authority' },
  { readId: 'capability-closure', sourceKind: 'tsql', statement: 'SELECT capability-closure' },
  { readId: 'mechanic-definitions', sourceKind: 'tsql', statement: 'SELECT mechanic-definitions' }
] };
const WIRING_GROUND_BYTES = Buffer.from(JSON.stringify(WIRING_GROUND), 'utf8');

function wiringAuthority(recordsets) {
  return { recordsets, snapshotId: WIRING_SNAPSHOT_ID,
    projectionDigest: WIRING_PROJECTION_DIGEST, viewDefinitionDigest: WIRING_VIEW_DIGEST };
}

function wiringGraphSource(capabilityId, scenarioId) {
  return { capabilityId, rootScenarioId: scenarioId,
    executionAuthorities: [{ owningScenarioId: scenarioId, operations: [] }], interfaceAuthority: {} };
}

const WIRING_ROWS = new Map([
  [WIRING_CAPABILITY, { scenario_id: WIRING_SCENARIO,
    graph_source: JSON.stringify(wiringGraphSource(WIRING_CAPABILITY, WIRING_SCENARIO)) }],
  [WIRING_READER, { scenario_id: WIRING_READER,
    graph_source: JSON.stringify(wiringGraphSource(WIRING_READER, WIRING_READER)) }],
  [RUN_DECLARED_GRAPH, { scenario_id: RUN_DECLARED_GRAPH,
    graph_source: JSON.stringify(wiringGraphSource(RUN_DECLARED_GRAPH, RUN_DECLARED_GRAPH)) }]
]);

function wiringDeliveryResult() {
  return { recordsets: [
    [{ configuration: JSON.stringify({ capabilityId: RUN_DECLARED_GRAPH, requestExpression: 'request',
      resultExpression: 'result' }), provider_id: 'trusted-invocation-wiring' }],
    [{ default_target: 'trusted-invocation-target' }]
  ], snapshotId: WIRING_SNAPSHOT_ID, projectionDigest: WIRING_PROJECTION_DIGEST, viewDefinitionDigest: WIRING_VIEW_DIGEST };
}

function wiringReadQuery(readLog) {
  return async (statement, options = {}) => {
    if (statement === DATA_ACCESS_AUTHORITY_GROUND_READ)
      return { recordsets: [[{ content_bytes: { base64: WIRING_GROUND_BYTES.toString('base64') } }]] };
    if (statement === 'SELECT execution-delivery') return wiringDeliveryResult();
    if (statement === 'SELECT capability-authority') {
      readLog.push(options.input?.capabilityId);
      const row = WIRING_ROWS.get(options.input?.capabilityId);
      if (row === undefined) throw new Error('DATA_ACCESS_READ_NOT_DECLARED:' + statement);
      return wiringAuthority([[row]]);
    }
    if (statement === 'SELECT capability-closure' || statement === 'SELECT mechanic-definitions')
      return wiringAuthority([[]]);
    throw new Error('DATA_ACCESS_READ_NOT_DECLARED:' + statement);
  };
}

function wiringInvocation(request, readLog) {
  return invokeDeclaredCapabilityInSession({
    request, sdaRoot: repositoryRoot, credentialVault: { locatorBindings: {} },
    readQuery: wiringReadQuery(readLog), sessionEvidence: { sessionId: 'trusted-invocation-wiring' }
  });
}

function wiringClaim(request, overrides = {}) {
  return {
    contextRef: 'context:trusted-wiring:1',
    version: 'sda-trusted-invocation-authority.v1',
    subject: 'subject:trusted-wiring',
    session: 'session:trusted-wiring:1',
    issuer: 'https://identity.example.test',
    audience: 'sda-public-api',
    issuedAt: '2026-10-14T00:00:00.000Z',
    expiresAt: '2099-01-01T00:00:00.000Z',
    scope: { namespace: null, capabilityId: WIRING_CAPABILITY, scenarioId: WIRING_SCENARIO, operation: null },
    authority: { generation: WIRING_SNAPSHOT_ID, requestDigest: trustedInvocationRequestDigest(request) },
    budgets: { effects: 2, steps: 10, timeMs: 60000 },
    policy: { policyId: 'policy:trusted-wiring', revision: '1' },
    delegation: null,
    ...overrides
  };
}

test('the verification material resolves from the declared process environment', async () => {
  await withChannelEnvironment(null, () => {
    assert.equal(verificationFromEnvironment(), null);
  });
  await withChannelEnvironment({ channelKey: 'environment-channel-key', keyId: 'environment-channel' }, () => {
    assert.deepEqual(verificationFromEnvironment(), { channelKey: 'environment-channel-key', keyId: 'environment-channel' });
  });
  await withChannelEnvironment({ channelKey: 'environment-channel-key' }, () => {
    assert.deepEqual(verificationFromEnvironment(), { channelKey: 'environment-channel-key' });
  });
  await withChannelEnvironment(null, () => {
    assert.equal(verificationFromEnvironment(), null);
  });
});

test('an invocation without a trusted context is unchanged', async () => {
  const readLog = [];
  const result = await wiringInvocation({ subject: WIRING_CAPABILITY, input: { view: 'active' }, inputType: 'json' }, readLog);
  assert.equal(result.disposition, 'terminated');
  assert.deepEqual(result.outcome.result.input, { view: 'active' });
  assert.ok(readLog.includes(RUN_DECLARED_GRAPH), 'the invocation executed');
});

test('a carried context that cannot verify is refused before any operation runs', async () => {
  const request = { subject: WIRING_CAPABILITY, input: { view: 'active' }, inputType: 'json' };
  const sealed = sealTrustedInvocationContext(wiringClaim(request), CHANNEL_KEY, { keyId: KEY_ID });
  const readLog = [];
  await withChannelEnvironment(null, async () => {
    await assert.rejects(
      () => wiringInvocation({ ...request, trustedContext: sealed }, readLog),
      error => error.message === 'TRUSTED_CONTEXT_INVALID'
        && error.details.decision.reason === 'TRUSTED_CONTEXT_INVALID');
  });
  assert.equal(readLog.includes(RUN_DECLARED_GRAPH), false, 'no operation ran without channel material');

  const elsewhere = sealTrustedInvocationContext(
    wiringClaim(request, { scope: { namespace: null, capabilityId: 'somewhere-else', scenarioId: WIRING_SCENARIO, operation: null } }),
    CHANNEL_KEY, { keyId: KEY_ID });
  const scopedLog = [];
  await withChannelEnvironment({ channelKey: CHANNEL_KEY, keyId: KEY_ID }, async () => {
    await assert.rejects(
      () => wiringInvocation({ ...request, trustedContext: elsewhere }, scopedLog),
      error => error.message === 'TRUSTED_CONTEXT_SCOPE_MISMATCH'
        && TRUSTED_INVOCATION_REFUSALS.includes(error.message));
  });
  assert.equal(scopedLog.includes(RUN_DECLARED_GRAPH), false, 'no operation ran outside the framed scope');
});

test('a verified context admits the invocation and never rides the business input', async () => {
  const request = { subject: WIRING_CAPABILITY, input: { view: 'active' }, inputType: 'json' };
  const sealed = sealTrustedInvocationContext(wiringClaim(request), CHANNEL_KEY, { keyId: KEY_ID });
  const readLog = [];
  const result = await withChannelEnvironment({ channelKey: CHANNEL_KEY, keyId: KEY_ID },
    () => wiringInvocation({ ...request, trustedContext: sealed }, readLog));
  assert.equal(result.disposition, 'terminated');
  assert.deepEqual(result.outcome.result.input, { view: 'active' });
  assert.ok(readLog.includes(RUN_DECLARED_GRAPH), 'the operation ran after the gate');
  assert.equal(JSON.stringify(result.outcome.result).includes('trustedContext'), false);
  assert.equal(JSON.stringify(result.outcome.result).includes('delegationType'), false);
});

const COMMAND_SUBJECT_REQUEST = { object: 'capability', verb: 'invoke', subject: WIRING_CAPABILITY,
  input: { view: 'active' } };

const CIRCUIT_OPERATIONS = {
  operations: {
    circuit: { object: 'capability', verb: 'circuit', subject: true, subjectField: 'capabilityId',
      execution: 'declared-read', reader: WIRING_READER,
      request: { contractId: 'circuit-view-request.v1', build: 'executed-testimony',
        execution: { object: 'capability', verb: 'invoke' } } }
  },
  defaultView: 'meaning', defaultFormat: 'text'
};

function commandTrustedContext() {
  return sealTrustedInvocationContext(wiringClaim(COMMAND_SUBJECT_REQUEST, {
    contextRef: 'context:trusted-wiring:command',
    scope: { namespace: null, capabilityId: WIRING_CAPABILITY, scenarioId: WIRING_SCENARIO, operation: 'invoke' }
  }), CHANNEL_KEY, { keyId: KEY_ID });
}

function wiringCircuitCommand(readLog, trustedContext) {
  const readQuery = wiringReadQuery(readLog);
  return executeDatabaseCommand({
    deliveryType: 'sfx-command-delivery.v1', operation: 'capability circuit',
    request: { object: 'capability', verb: 'circuit', subject: WIRING_CAPABILITY,
      input: { view: 'active' },
      ...(trustedContext === undefined ? {} : { trustedContext }) }
  }, {
    sdaRoot: repositoryRoot,
    credentialVault: { locatorBindings: {} },
    commandOperations: CIRCUIT_OPERATIONS,
    cliInvocationContract: CLI_INVOCATION_CONTRACT,
    sessionEvidence: { sessionId: 'trusted-invocation-wiring-command' },
    readQuery,
    readAuthority: (selection, options) => readAuthority(selection, { ...options, query: readQuery })
  });
}

test('a reader operation carries the trusted context into its subject invocation, never into the input', async () => {
  const readLog = [];
  const result = await withChannelEnvironment({ channelKey: CHANNEL_KEY, keyId: KEY_ID },
    () => wiringCircuitCommand(readLog, commandTrustedContext()));
  assert.equal(result.disposition, 'terminated');
  assert.ok(readLog.includes(RUN_DECLARED_GRAPH), 'the subject executed through the boot after the gate');
  const readerInput = result.outcome.result.input;
  assert.equal(readerInput.contractId, 'circuit-view-request.v1');
  assert.equal(readerInput.payload.capabilityId, WIRING_CAPABILITY);
  assert.equal(JSON.stringify(result).includes('trustedContext'), false);
  assert.equal(JSON.stringify(result).includes('delegationType'), false);
});

test('a context-bearing reader request without channel material is refused before the subject executes', async () => {
  const readLog = [];
  await withChannelEnvironment(null, async () => {
    await assert.rejects(
      () => wiringCircuitCommand(readLog, commandTrustedContext()),
      error => error.message === 'TRUSTED_CONTEXT_INVALID');
  });
  assert.equal(readLog.includes(RUN_DECLARED_GRAPH), false, 'the subject never executed');
});

// ---- the direct invocation command: the gate and the root capture ----
// The CLI command path executes an invocation-class operation's declared graph
// directly (command-carrier.mjs) instead of the boot, so the verify-before-
// execute law is proven there too: a forged, unverifiable or out-of-scope
// context refuses with the declared code before any operation runs, a
// context-free request is unchanged, and a verified context rides the carrier
// so the root admission captures its grouping-only correlation. The fixture
// drives the real carrier over an injected authority and a compile mechanic,
// so no estate is touched and nothing beyond the compile runs.
const DIRECT_CAPABILITY = 'trusted-direct-capability';
const DIRECT_SCENARIO = 'trusted-direct-scenario';
const DIRECT_GRAPH_ID = 'graph:trusted-direct-capability';
const DIRECT_GRAPH = Object.freeze({ graphId: DIRECT_GRAPH_ID, cells: [], edges: [] });
const DIRECT_GRAPH_DIGEST = `sha256:${'a'.repeat(64)}`;
const DIRECT_SNAPSHOT_ID = 'snapshot:trusted-direct-invocation';
const DIRECT_PROJECTION_DIGEST = `sha256:${'2'.repeat(64)}`;
const DIRECT_VIEW_DIGEST = `sha256:${'3'.repeat(64)}`;
const DIRECT_TARGET = 'trusted-direct-target';
const DIRECT_GROUND_BYTES = Buffer.from(JSON.stringify(WIRING_GROUND), 'utf8');

const DIRECT_OPERATIONS = {
  operations: { invoke: { object: 'capability', verb: 'invoke', subject: true, subjectField: 'capabilityId',
    input: 'required', inputType: true, execution: 'invocation' } },
  defaultView: 'meaning', defaultFormat: 'text'
};

const DIRECT_GRAPH_SOURCE = Object.freeze({
  executionAuthorities: [{ owningScenarioId: DIRECT_SCENARIO,
    operations: [{ kind: 'invoke-port', portId: 'compile' }] }],
  interfaceAuthority: { portBindings: [{ portId: 'compile',
    configuration: { platformCapabilityId: 'trusted-direct-compile' } }] }
});

function directCommandReadQuery() {
  return async statement => {
    if (statement === DATA_ACCESS_AUTHORITY_GROUND_READ)
      return { recordsets: [[{ content_bytes: { base64: DIRECT_GROUND_BYTES.toString('base64') } }]] };
    return { recordsets: [
      [{ configuration: JSON.stringify({ capabilityId: RUN_DECLARED_GRAPH, requestExpression: 'request',
        resultExpression: 'result' }), provider_id: 'trusted-direct-host' }],
      [{ default_target: DIRECT_TARGET }]
    ], snapshotId: DIRECT_SNAPSHOT_ID, projectionDigest: DIRECT_PROJECTION_DIGEST, viewDefinitionDigest: DIRECT_VIEW_DIGEST };
  };
}

function directCommandBundle() {
  return {
    authority: { recordsets: [[{ scenario_id: DIRECT_SCENARIO }]],
      snapshotId: DIRECT_SNAPSHOT_ID, projectionDigest: DIRECT_PROJECTION_DIGEST, viewDefinitionDigest: DIRECT_VIEW_DIGEST },
    closure: { recordsets: [[]] }, mechanics: {}, graphSource: DIRECT_GRAPH_SOURCE
  };
}

function directInvocationRequest(trustedContext) {
  return { object: 'capability', verb: 'invoke', subject: DIRECT_CAPABILITY, input: { view: 'active' },
    ...(trustedContext === undefined ? {} : { trustedContext }) };
}

function directClaim(overrides = {}) {
  return {
    contextRef: 'context:trusted-direct:1',
    version: 'sda-trusted-invocation-authority.v1',
    subject: 'subject:trusted-direct',
    session: 'session:trusted-direct:1',
    issuer: 'https://identity.example.test',
    audience: 'sda-public-api',
    issuedAt: '2026-10-14T00:00:00.000Z',
    expiresAt: '2099-01-01T00:00:00.000Z',
    scope: { namespace: null, capabilityId: DIRECT_CAPABILITY, scenarioId: DIRECT_SCENARIO, operation: 'invoke' },
    authority: { generation: DIRECT_SNAPSHOT_ID, requestDigest: trustedInvocationRequestDigest(directInvocationRequest()) },
    budgets: { effects: 2, steps: 10, timeMs: 60000 },
    policy: { policyId: 'policy:trusted-direct', revision: '1' },
    delegation: null,
    ...overrides
  };
}

function directCommand(request, { onObservation, onExecution } = {}) {
  const bundle = directCommandBundle();
  return executeDatabaseCommand(
    { deliveryType: 'sfx-command-delivery.v1', operation: 'capability invoke', request },
    { sdaRoot: repositoryRoot, credentialVault: { locatorBindings: {} },
      commandOperations: DIRECT_OPERATIONS, cliInvocationContract: CLI_INVOCATION_CONTRACT,
      readQuery: directCommandReadQuery(), readAuthority: async () => structuredClone(bundle),
      resolveMechanic: async () => (configuration, state) => {
        onExecution?.();
        return { ...state, canonicalGraph: structuredClone(DIRECT_GRAPH), canonicalGraphDigest: DIRECT_GRAPH_DIGEST };
      },
      ...(onObservation === undefined ? {} : { onObservation }) });
}

test('a direct invocation command without a trusted context is unchanged and captures no correlation', async () => {
  const observed = [];
  const result = await directCommand(directInvocationRequest(), { onObservation: value => observed.push(value) });
  assert.equal(result.disposition, 'terminated');
  assert.equal(result.outcome.result.canonicalGraph.graphId, DIRECT_GRAPH_ID);
  assert.equal(observed.filter(value => value.observationType === 'execution-ingress-capture.v1').length, 1,
    'the root admission captures the process ingress');
  assert.equal(observed.filter(value => value.observationType === 'execution-correlation-capture.v1').length, 0,
    'no correlation is captured where no trusted context verified');
});

test('a forged or unverifiable direct-invocation context is refused before any operation runs', async () => {
  const forged = sealTrustedInvocationContext(directClaim(), 'a-forged-direct-channel-key', { keyId: KEY_ID });
  let forgedExecuted = false;
  await withChannelEnvironment({ channelKey: CHANNEL_KEY, keyId: KEY_ID }, async () => {
    await assert.rejects(
      () => directCommand(directInvocationRequest(forged), { onExecution: () => { forgedExecuted = true; } }),
      error => error.message === 'TRUSTED_CONTEXT_INVALID'
        && error.details?.decision?.reason === 'TRUSTED_CONTEXT_INVALID');
  });
  assert.equal(forgedExecuted, false, 'the forged context never reached execution');

  const sealedContext = sealTrustedInvocationContext(directClaim(), CHANNEL_KEY, { keyId: KEY_ID });
  let unconfiguredExecuted = false;
  await withChannelEnvironment(null, async () => {
    await assert.rejects(
      () => directCommand(directInvocationRequest(sealedContext), { onExecution: () => { unconfiguredExecuted = true; } }),
      error => error.message === 'TRUSTED_CONTEXT_INVALID');
  });
  assert.equal(unconfiguredExecuted, false, 'no channel material fails closed before execution');

  const elsewhere = sealTrustedInvocationContext(
    directClaim({ scope: { namespace: null, capabilityId: 'somewhere-else', scenarioId: DIRECT_SCENARIO, operation: 'invoke' } }),
    CHANNEL_KEY, { keyId: KEY_ID });
  let scopedExecuted = false;
  await withChannelEnvironment({ channelKey: CHANNEL_KEY, keyId: KEY_ID }, async () => {
    await assert.rejects(
      () => directCommand(directInvocationRequest(elsewhere), { onExecution: () => { scopedExecuted = true; } }),
      error => error.message === 'TRUSTED_CONTEXT_SCOPE_MISMATCH'
        && TRUSTED_INVOCATION_REFUSALS.includes(error.message));
  });
  assert.equal(scopedExecuted, false, 'a context outside the framed scope never reaches execution');
});

test('a verified context admits the direct invocation and captures the grouping-only correlation', async () => {
  const sealedContext = sealTrustedInvocationContext(directClaim(), CHANNEL_KEY, { keyId: KEY_ID });
  const observed = [];
  const result = await withChannelEnvironment({ channelKey: CHANNEL_KEY, keyId: KEY_ID },
    () => directCommand({ ...directInvocationRequest(), trustedContext: sealedContext },
      { onObservation: value => observed.push(value) }));
  assert.equal(result.disposition, 'terminated');
  assert.equal(result.outcome.result.canonicalGraph.graphId, DIRECT_GRAPH_ID);
  const ingressFacts = observed.filter(value => value.observationType === 'execution-ingress-capture.v1');
  assert.equal(ingressFacts.length, 1);
  const correlations = observed.filter(value => value.observationType === 'execution-correlation-capture.v1');
  assert.equal(correlations.length, 1);
  const correlation = correlations[0];
  assert.equal(correlation.kind, 'correlation');
  assert.match(correlation.occurredAt, RFC3339_UTC);
  assert.equal(correlation.rootExecutionId, 'execution:' + DIRECT_GRAPH_ID);
  assert.equal(correlation.correlationRef, 'session:trusted-direct:1');
  assert.deepEqual(Object.keys(correlation).sort(),
    ['correlationRef', 'kind', 'observationType', 'occurredAt', 'rootExecutionId'].sort(),
    'grouping only: no causal or host member rides the correlation capture');
  const captures = observed.filter(value => value.observationType === 'execution-graph-captured.v1');
  assert.equal(captures.length, 1);
  assert.ok(observed.indexOf(ingressFacts[0]) < observed.indexOf(correlation)
    && observed.indexOf(correlation) < observed.indexOf(captures[0]),
    'the admission capture rides immediately before the graph-capture observation');
  assert.equal(JSON.stringify(result).includes('trustedContext'), false);
  assert.equal(JSON.stringify(result).includes('delegationType'), false);
});
