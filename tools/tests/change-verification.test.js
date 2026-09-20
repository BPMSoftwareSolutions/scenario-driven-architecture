const test = require('node:test');
const assert = require('node:assert/strict');
const modulePromise = import('../../languages/typescript/src/kernel/bootstrap/change-verification.mjs');
const scenario = 'new-scenario';
const fixture = { fixtureId: 'exact-greeting', input: {}, expected: { disposition: 'terminated', terminalScenarioId: scenario,
  scenarioSequence: [scenario], outcomeAssertions: [{ operator: 'equals', path: 'payload.message', value: 'Hello, World!' }] } };
const plan = () => ({ kind: { verification: { kind: 'capability-fixtures', capabilityPath: 'capabilityId', scenarioPath: 'scenarioId', fixturesPath: 'fixtures' } },
  change: { payload: { capabilityId: 'hello', scenarioId: scenario, fixtures: [structuredClone(fixture)] } } });
const result = () => ({ disposition: 'terminated', outcome: { scenarioId: scenario, result: { disposition: 'completed',
  outcome: { payload: { message: 'Hello, World!' } }, cellTestimony: [{ cellAltitude: 'scenario', cellId: 'cell:scenario:' + scenario, logicalOrder: 0 }] } } });

test('every fixture invokes the declared new scenario and checks actual testimony', async () => {
  const { verifyDeclaredChange } = await modulePromise;
  const p = plan(); p.change.payload.fixtures.push({ ...structuredClone(fixture), fixtureId: 'second' });
  const requests = [];
  const verified = await verifyDeclaredChange(p, async request => { requests.push(request); return result(); });
  assert.equal(verified.length, 2);
  assert.deepEqual(requests.map(r => [r.subject, r.scenarioId]), [['hello', scenario], ['hello', scenario]]);
});

for (const [name, mutate] of [
  ['wrong outcome', r => { r.outcome.result.outcome.payload.message = 'wrong'; }],
  ['wrong selected scenario', r => { r.outcome.scenarioId = 'old-root'; }],
  ['root testimony disguised as selected scenario', r => { r.outcome.result.cellTestimony[0].cellId = 'cell:scenario:old-root'; }],
  ['failed execution', r => { r.outcome.result.disposition = 'failed'; }]
]) test(name + ' fails verification', async () => {
  const { verifyDeclaredChange } = await modulePromise;
  const observed = result(); mutate(observed);
  await assert.rejects(verifyDeclaredChange(plan(), async () => observed));
});

for (const [name, mutate] of [
  ['no fixtures', p => { p.change.payload.fixtures = []; }],
  ['wrong scenario expectation', p => { p.change.payload.fixtures[0].expected.terminalScenarioId = 'old-root'; }],
  ['ignored assertion', p => { p.change.payload.fixtures[0].expected.queryAssertions = []; }],
  ['unsupported comparison', p => { p.change.payload.fixtures[0].expected.outcomeAssertions[0].operator = 'contains'; }],
  ['arbitrary command', p => { p.kind.verification.command = 'shell'; }]
]) test(name + ' fails before installation', async () => {
  const { resolveChangeVerification } = await modulePromise;
  const p = plan(); mutate(p);
  assert.throws(() => resolveChangeVerification(p.kind.verification, p.change.payload), /VERIFICATION_REQUIRED/);
});
