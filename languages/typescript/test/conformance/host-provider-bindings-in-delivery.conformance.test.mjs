import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { invokeDeclaredCapabilityInSession } from '../../src/kernel/bootstrap/invocation-boot.mjs';
import { createDataAccess, DATA_ACCESS_AUTHORITY_GROUND_READ, primeDataAccessAuthority } from '../../src/kernel/bootstrap/data-access.mjs';
import { bindDeclaredReadProvider, DECLARED_READ_PORT_ID, resolveDeclaredReadPort } from '../../src/kernel/bootstrap/declared-read-port.mjs';

// The host's provider bindings in a delivery (declared-read port rules D13-D15),
// run the way the estate runs one: the execution delivery names the delivery
// wrapper, and the graph runner compiles the delivered capability's SEJ sources
// and executes the plan from its own overlay rules, which bind no mechanic of
// the host's (conformance/declared-read-port/host-provider-bindings-in-delivery.v1.json).
// The host's provider authority declares its overlay rules and its providers,
// every one a declared program as a host declares it. Each delivery is a full
// invocation, executed, never a compile stop.

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const fixture = () => JSON.parse(fs.readFileSync(path.join(REPOSITORY_ROOT,
  'conformance', 'declared-read-port', 'host-provider-bindings-in-delivery.v1.json'), 'utf8'));
const SESSION = { snapshotId: 'snapshot:host-provider-bindings', projectionDigest: `sha256:${'0'.repeat(64)}`,
  viewDefinitionDigest: `sha256:${'1'.repeat(64)}` };
const GROUND = { reads: ['execution-delivery', 'capability-authority', 'capability-closure', 'mechanic-definitions']
  .map(readId => ({ readId, sourceKind: 'tsql', statement: `SELECT ${readId}` })) };
const content = value => ({ base64: Buffer.from(JSON.stringify(value), 'utf8').toString('base64') });
const capabilityIdOf = sources => sources.capability?.capabilityId ?? sources.capabilityId;
const rootScenarioOf = sources => sources.capability?.rootScenarioId ?? sources.rootScenarioId;

// The declared programs' module: the host's provider entries name its export.
function programModule(directory) {
  const module = path.join(directory, 'host-program.mjs');
  if (!fs.existsSync(module)) fs.writeFileSync(module, 'export function answer(from) { return { from }; }\n');
  return module;
}

// A provider declared as a host declares one: a program answering {"from": <from>}.
const answeringProvider = (directory, profileId, from) => ({
  providerProfileId: profileId, language: 'node', module: programModule(directory), export: 'answer',
  effectClassification: 'observation',
  operations: [{ operationId: 'answer', parameters: [], result: { from: 'value' },
    program: [{ bind: 'value', invocation: 'answer', arguments: [{ op: 'literal', value: from }] }] }] });

// A declared program that answers its input unchanged.
const passingProvider = (directory, profileId) => ({
  providerProfileId: profileId, language: 'node', module: programModule(directory), export: 'answer',
  effectClassification: 'observation',
  operations: [{ operationId: 'pass', parameters: [{ name: 'request', source: 'input', path: '' }],
    result: { from: 'request' }, program: [] }] });

const hostProviders = directory => [answeringProvider(directory, 'conformance-host-echo', 'host'),
  answeringProvider(directory, 'conformance-shared.v2', 'host'), passingProvider(directory, 'conformance-host-pass')];

const executeConfiguration = runner => runner.interfaceAuthority.portBindings.find(binding => binding.portId === 'execute').configuration;

// The estate's runner, with its own copy of the shared provider among its providers.
function runnerOf(directory, declared) {
  const runner = structuredClone(declared.runDeclaredGraph);
  executeConfiguration(runner).providers.push(answeringProvider(directory, 'conformance-shared', 'estate'));
  return runner;
}

// The host's provider authority: its overlay rules and declared providers (D15),
// and, when a capability is bound at the port, the port's entry (D12, D13).
function providerAuthority(directory, overlayBindings, declaredProviders, capabilityAtThePort) {
  const authority = { overlayBindings, declaredProviders };
  if (capabilityAtThePort !== undefined) authority.eventPorts = [{ platformCapabilityId: DECLARED_READ_PORT_ID,
    kind: 'direct', invocation: 'configuration', providerModule: 'request-named-capability-invocation-provider.mjs',
    providerExport: 'invokeConfiguredCapability', configuration: { graphSource: capabilityAtThePort } }];
  const file = path.join(directory, `provider-authority-${randomUUID()}.json`);
  fs.writeFileSync(file, JSON.stringify(authority));
  return file;
}

// The delivery's session: the execution delivery, the runner and the delivered
// capability; any other capability is not the estate's.
async function sessionOf(declared, delivered, runner, { atThePort, authorityReads } = {}) {
  const byCapability = { [capabilityIdOf(delivered)]: delivered, 'run-declared-graph': runner };
  const query = async (statement, options = {}) => {
    const input = options.input;
    if (statement === DATA_ACCESS_AUTHORITY_GROUND_READ) return { recordsets: [[{ content_bytes: content(GROUND) }]] };
    if (statement === 'SELECT execution-delivery')
      return { ...SESSION, recordsets: [[{ configuration: JSON.stringify(declared.executionDelivery), provider_id: 'conformance-provider' }],
        [{ default_target: 'conformance-target' }]] };
    const sources = byCapability[input?.capabilityId];
    if (sources === undefined) throw new Error('CAPABILITY_NOT_FOUND:' + input?.capabilityId);
    if (statement === 'SELECT capability-authority') {
      authorityReads?.push(input.capabilityId);
      return { ...SESSION, recordsets: [[{ scenario_id: rootScenarioOf(sources), graph_source: JSON.stringify(sources) }]] };
    }
    return { ...SESSION, recordsets: [[]] };
  };
  primeDataAccessAuthority(query, GROUND);
  if (atThePort !== undefined) bindDeclaredReadProvider(query, atThePort);
  return query;
}

// A full invocation of the delivered capability, executed to its end.
const invoke = (readQuery, capabilityId, providerAuthorityPath) => invokeDeclaredCapabilityInSession({
  request: { object: 'capability', verb: 'invoke', subject: capabilityId, input: {} },
  sdaRoot: REPOSITORY_ROOT, credentialVault: { locatorBindings: {} }, readQuery,
  sessionEvidence: { sessionId: 'host-provider-bindings' }, bootConfiguration: { providerAuthorityPath } });

async function failure(run) {
  try { return JSON.stringify(await run()); } catch (error) { return error.message; }
}

// The delivered capability terminated with the expected output, and the graph
// identity the delivery reports is the graph the run realized: one overlay,
// from the runner's rules and the host's alike.
function assertTerminatedWith(delivery, expected) {
  const text = JSON.stringify(delivery);
  assert.equal(delivery?.disposition, 'terminated', text);
  const result = delivery.outcome?.result;
  assert.deepEqual(result?.outcome, expected, text);
  const realized = [...new Set((result?.cellTestimony ?? []).map(entry => entry?.realizedGraphDigest))];
  assert.ok(realized.length === 1 && typeof realized[0] === 'string'
    && realized[0] === delivery.outcome?.evidence?.graph?.realizedGraphDigest, text);
}

// The delivery reports the pin for the owned capability's authority and the
// session's identity for the runner's.
function assertAuthorities(delivery, pin) {
  const text = JSON.stringify(delivery);
  const authorities = delivery.outcome?.evidence?.authorities ?? [];
  const of = capabilityId => authorities.filter(identity => identity?.capabilityId === capabilityId);
  const owned = of('conformance-owned');
  assert.ok(owned.length > 0 && owned.every(identity => identity.snapshotId === pin
    && identity.projectionDigest === pin && identity.viewDefinitionDigest === pin), text);
  const graphRunner = of('run-declared-graph');
  assert.ok(graphRunner.length > 0 && graphRunner.every(identity => identity.snapshotId === SESSION.snapshotId), text);
}

function inDirectory(body) {
  return async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sda-host-provider-bindings-'));
    try { await body(directory); } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  };
}

test('a delivered capability that binds a host declared mechanic runs', inDirectory(async directory => {
  // D15 in the delivery, not only at the port: the delivered capability's own
  // port binds the host's mechanic. The runner binds none of the host's
  // mechanics, so the plan is realized from the host's overlay rule and the
  // host's declared program, wherever the delivery realizes an overlay.
  const declared = fixture();
  const authority = providerAuthority(directory, declared.hostOverlayBindings, hostProviders(directory));
  const session = await sessionOf(declared, declared.deliveredHostMechanic, runnerOf(directory, declared));

  const outcome = await invoke(session, 'conformance-host-echo', authority);

  assertTerminatedWith(outcome, declared.hostOutput);
}));

test('a host declared provider that is a declared program runs at the port', inDirectory(async directory => {
  // D13-D15: the capability bound at the port binds a host mechanic whose
  // provider is a declared program, the form every host provider takes. The
  // program passes the read request on, and the built-in read step answers it
  // in the delivery's session: the port answers as the built-in reads do.
  const declared = fixture();
  const runner = runnerOf(directory, declared);
  const authority = providerAuthority(directory, declared.hostOverlayBindings, hostProviders(directory),
    declared.atThePortDeclaredProgram);
  const reads = [];
  const atThePort = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: authority });
  const served = await createDataAccess({ query: await sessionOf(declared, declared.deliveredHostMechanic, runner,
    { atThePort, authorityReads: reads }) });
  const builtIn = await createDataAccess({ query: await sessionOf(declared, declared.deliveredHostMechanic, runner) });

  assert.deepEqual(await served.read('execution-delivery'), await builtIn.read('execution-delivery'));
  const selection = { capabilityId: 'conformance-host-echo' };
  assert.deepEqual(await served.read('capability-authority', selection), await builtIn.read('capability-authority', selection));
  // The port ran the capability through the runner, and the read it passed on
  // reached the delivery's session.
  assert.ok(reads.includes('run-declared-graph'));
  assert.ok(reads.includes('conformance-host-echo'));
}));

test('a host identity runs beside the estate runners copy of its provider', inDirectory(async directory => {
  // The host's own version of a provider whose copy the estate's runner already
  // binds: under a new identity it is no duplicate, the capability bound to it
  // runs the host's program, and the capability bound to the estate's copy
  // still runs the estate's.
  const declared = fixture();
  const runner = runnerOf(directory, declared);
  const authority = providerAuthority(directory, declared.hostOverlayBindings, hostProviders(directory));

  const estates = await invoke(await sessionOf(declared, declared.deliveredSharedV1, runner), 'conformance-shared-v1', authority);
  assertTerminatedWith(estates, declared.estateOutput);

  const hosts = await invoke(await sessionOf(declared, declared.deliveredSharedV2, runner), 'conformance-shared-v2', authority);
  assertTerminatedWith(hosts, declared.hostOutput);
}));

test('a host rule for a mechanic the estate runner binds is refused', inDirectory(async directory => {
  // D15: the host never overrides the estate's runner. A host rule for the
  // mechanic the runner binds, or a host provider under the runner's profile, is
  // refused by name when a delivery runs.
  const declared = fixture();
  const runner = runnerOf(directory, declared);
  const delivered = declared.deliveredSharedV1;

  const rules = [...structuredClone(declared.hostOverlayBindings), structuredClone(declared.hostRuleForTheEstateCopy)];
  const ruleRefused = await failure(async () => invoke(await sessionOf(declared, delivered, runner), 'conformance-shared-v1',
    providerAuthority(directory, rules, hostProviders(directory))));

  const providers = [...hostProviders(directory), answeringProvider(directory, 'conformance-shared', 'host')];
  const providerRefused = await failure(async () => invoke(await sessionOf(declared, delivered, runner), 'conformance-shared-v1',
    providerAuthority(directory, declared.hostOverlayBindings, providers)));

  assert.equal(ruleRefused, 'SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_DUPLICATE:conformance-shared-port.v1');
  assert.equal(providerRefused, 'PROVIDER_AUTHORITY_DUPLICATE:conformance-shared');
}));

test('a capability answered from the hosts own source runs its host mechanic and reports the pin', inDirectory(async directory => {
  // The host's whole shape: the capability bound at the port answers the owned
  // capability's reads from its own source under the pin, and passes every other
  // read to the built-in read step through a selection. The delivered capability
  // is the owned one, and it binds a host mechanic. Its own reads never reach the
  // estate; the runner's do, in the session.
  const declared = fixture();
  const runner = runnerOf(directory, declared);
  const authority = providerAuthority(directory, declared.hostOverlayBindings, hostProviders(directory), declared.hostDeclaredRead);
  const authorityReads = [];
  const atThePort = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: authority });
  const session = await sessionOf(declared, declared.deliveredHostMechanic, runner, { atThePort, authorityReads });

  const outcome = await invoke(session, 'conformance-owned', authority);

  assertTerminatedWith(outcome, declared.hostOutput);
  assertAuthorities(outcome, declared.pin);
  assert.ok(!authorityReads.includes('conformance-owned'));
  assert.ok(authorityReads.includes('run-declared-graph'));
}));
