import assert from 'node:assert/strict';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const pathPattern = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const at = (value, path) => path.split('.').reduce((node, key) =>
  node && Object.hasOwn(node, key) ? node[key] : undefined, value);
const fail = () => { throw new Error('DECLARED_CHANGE_VERIFICATION_REQUIRED'); };

// A bounded recipe vocabulary, independent of change kinds. Paths and the route
// come from pinned authority; invocation inputs/fixtures come from the admitted
// document. No caller-supplied command or verification override is executed.
export function resolveChangeVerification(recipe, payload) {
  if (!object(recipe)) fail();
  const allowed = recipe.kind === 'capability-fixtures'
    ? ['kind', 'capabilityPath', 'scenarioPath', 'fixturesPath']
    : recipe.kind === 'capability-invocation'
      ? ['kind', 'capabilityPath', 'inputPath', 'expectedPath', 'dispositionPath'] : [];
  if (!allowed.length || Object.keys(recipe).some(key => !allowed.includes(key))
    || Object.entries(recipe).some(([key, value]) => key !== 'kind' && (typeof value !== 'string' || !pathPattern.test(value)))) fail();
  if (!recipe.capabilityPath) fail();
  const capabilityId = at(payload, recipe.capabilityPath);
  if (typeof capabilityId !== 'string' || !capabilityId) fail();
  if (recipe.kind === 'capability-invocation') {
    if (!recipe.inputPath || !recipe.dispositionPath) fail();
    const input = at(payload, recipe.inputPath), disposition = at(payload, recipe.dispositionPath);
    const expected = recipe.expectedPath ? at(payload, recipe.expectedPath) : undefined;
    if (!object(input) || typeof disposition !== 'string' || !disposition
      || (expected !== undefined && (!object(expected) || !Object.keys(expected).length
        || Object.keys(expected).some(key => !pathPattern.test(key))
        || (expected.disposition !== undefined && expected.disposition !== disposition)))) fail();
    return [{ capabilityId, input, expected: { ...expected, disposition } }];
  }
  if (!recipe.scenarioPath || !recipe.fixturesPath) fail();
  const scenarioId = at(payload, recipe.scenarioPath), fixtures = at(payload, recipe.fixturesPath);
  if (typeof scenarioId !== 'string' || !scenarioId || !Array.isArray(fixtures) || fixtures.length === 0) fail();
  const ids = new Set();
  return fixtures.map(fixture => {
    if (!object(fixture) || Object.keys(fixture).some(key => !['fixtureId', 'input', 'expected'].includes(key))
      || typeof fixture.fixtureId !== 'string' || !fixture.fixtureId || ids.has(fixture.fixtureId) || !object(fixture.input)) fail();
    ids.add(fixture.fixtureId);
    const expected = fixture.expected;
    if (!object(expected) || Object.keys(expected).some(key => !['disposition', 'outcomeAssertions', 'scenarioSequence', 'terminalScenarioId'].includes(key))
      || expected.disposition !== 'terminated' || expected.terminalScenarioId !== scenarioId
      || !Array.isArray(expected.scenarioSequence) || expected.scenarioSequence.length !== 1 || expected.scenarioSequence[0] !== scenarioId
      || !Array.isArray(expected.outcomeAssertions) || !expected.outcomeAssertions.length) fail();
    for (const condition of expected.outcomeAssertions) {
      if (!object(condition) || Object.keys(condition).some(key => !['conditionId', 'operator', 'path', 'value'].includes(key))
        || condition.operator !== 'equals' || typeof condition.path !== 'string' || !pathPattern.test(condition.path)
        || !Object.hasOwn(condition, 'value')) fail();
    }
    return { capabilityId, scenarioId, input: fixture.input, fixture };
  });
}

export async function verifyDeclaredChange(plan, invoke) {
  const results = [];
  for (const verification of resolveChangeVerification(plan.kind.verification, plan.change.payload)) {
    const execution = await invoke({ subject: verification.capabilityId, input: verification.input,
      ...(verification.scenarioId ? { scenarioId: verification.scenarioId } : {}) });
    const result = execution.outcome?.result;
    assert.ok(['completed', 'terminated'].includes(result?.disposition), 'DECLARED_CHANGE_VERIFICATION_EXECUTION_FAILED');
    const outcome = result.outcome;
    if (verification.fixture) {
      assert.equal(execution.disposition, verification.fixture.expected.disposition);
      assert.equal(execution.outcome.scenarioId, verification.scenarioId, 'DECLARED_CHANGE_VERIFICATION_SCENARIO_MISMATCH');
      const sequence = (result.cellTestimony ?? []).filter(cell => cell.cellAltitude === 'scenario')
        .sort((a, b) => a.logicalOrder - b.logicalOrder).map(cell => cell.cellId.replace(/^cell:scenario:/, ''));
      assert.deepEqual(sequence, verification.fixture.expected.scenarioSequence, 'DECLARED_CHANGE_VERIFICATION_SCENARIO_SEQUENCE');
      assert.equal(sequence.at(-1), verification.fixture.expected.terminalScenarioId);
      for (const condition of verification.fixture.expected.outcomeAssertions)
        assert.deepEqual(at(outcome, condition.path), condition.value, verification.fixture.fixtureId + ': ' + condition.path);
    } else {
      for (const [path, expected] of Object.entries(verification.expected)) assert.deepEqual(at(outcome, path), expected, path);
    }
    results.push({ fixtureId: verification.fixture?.fixtureId, scenarioId: execution.outcome.scenarioId,
      disposition: 'PASSED', result });
  }
  return results;
}
