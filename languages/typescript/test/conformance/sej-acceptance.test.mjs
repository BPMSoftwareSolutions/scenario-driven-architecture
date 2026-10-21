import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { TransformationProgram, loadTransformationProgram } from '../../runtimes/node/semantic-transformation-program.mjs';
import { evaluateDelivery, validateSuite, ACCEPTANCE_SEJ_AUTHORITY_DIGEST, constructInvocationEnvelope, constructSuiteReadEnvelope } from '../../src/kernel/install/kernel-acceptance.mjs';

const root = new URL('../../../../', import.meta.url);
const read = name => JSON.parse(fs.readFileSync(new URL(name, root), 'utf8'));
const authority = read('kernel/semantic-authority/consumer/kernel-acceptance.sej.v1.json');
const profile = read('kernel/semantic-authority/consumer/sej-pure-profile.v1.json');
const corpus = read('conformance/corpus/sej/kernel-acceptance.v1.json');
const bytes = name => fs.readFileSync(new URL('kernel/semantic-authority/consumer/' + name, root));
const bundle = read('kernel/semantic-authority/consumer/kernel-acceptance.sej.bundle.v1.json');
const program = loadTransformationProgram(bytes(bundle.authorityRef), bytes(bundle.profileRef), bundle);

const envelopeBundle = read('kernel/semantic-authority/consumer/command-envelope.sej.bundle.v1.json');
const envelopeProgram = loadTransformationProgram(bytes(envelopeBundle.authorityRef), bytes(envelopeBundle.profileRef), envelopeBundle);
for (const vector of read('conformance/corpus/sej/command-envelope.v1.json').vectors) test(`command envelope: ${vector.id}`, () => {
  assert.deepEqual(envelopeProgram.execute(vector.entry, vector.input), vector.expected);
  const actual = vector.entry === 'construct-suite-read-envelope'
    ? constructSuiteReadEnvelope() : constructInvocationEnvelope(vector.input);
  assert.deepEqual(actual, vector.expected);
});
test('command envelope bundle refuses changed authority before execution', () => {
  assert.throws(() => loadTransformationProgram(Buffer.from('{}'), bytes(envelopeBundle.profileRef), envelopeBundle), /SEJ_AUTHORITY_DIGEST_MISMATCH/);
});

const dispatchBundle = read('kernel/semantic-authority/consumer/graph-dispatch-policy.sej.bundle.v1.json');
const dispatchProgram = loadTransformationProgram(bytes(dispatchBundle.authorityRef), bytes(dispatchBundle.profileRef), dispatchBundle);
test('graph dispatch policy: pinned authority and shared corpus agree', () => {
  assert.throws(() => loadTransformationProgram(Buffer.from('{}'), bytes(dispatchBundle.profileRef), dispatchBundle), /SEJ_AUTHORITY_DIGEST_MISMATCH/);
  for (const vector of read('conformance/corpus/sej/graph-dispatch.v1.json').vectors) {
    if (vector.refused) assert.throws(() => dispatchProgram.execute(vector.entry, vector.input), error => error.code === vector.refused, vector.id);
    else assert.deepEqual(dispatchProgram.execute(vector.entry, vector.input), vector.expected, vector.id);
  }
});

test('SEJ artifacts, obligations, and pure decisions satisfy their declared contracts', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  ajv.addSchema(read('kernel/schemas/semantic-primitives.schema.json'), 'https://schemas.scenario-driven.dev/kernel/semantic-primitives.schema.json');
  ajv.addSchema(read('kernel/schemas/sfx-kernel-acceptance-suite.v1.schema.json'));
  const check = (schema, value) => { const document = read('kernel/schemas/' + schema);
    const validate = ajv.getSchema(document.$id) ?? ajv.compile(document);
    assert.equal(validate(value), true, JSON.stringify(validate.errors)); };
  check('semantic-transformation-authority.schema.json', authority);
  check('semantic-transformation-profile.v1.schema.json', profile);
  check('semantic-transformation-bundle.v1.schema.json', bundle);
  for (const name of ['command-envelope', 'command-timing']) {
    check('semantic-transformation-authority.schema.json', read(`kernel/semantic-authority/consumer/${name}.sej.v1.json`));
    check('semantic-transformation-bundle.v1.schema.json', read(`kernel/semantic-authority/consumer/${name}.sej.bundle.v1.json`));
  }
  for (const name of ['kernel-acceptance', 'command-envelope', 'java-sej-profile', 'graph-dispatch-policy']) {
    const obligation = read('governance/sej-migrations/' + name + '.v1.json');
    check('sej-migration-obligation.v1.schema.json', obligation);
    for (const path of [...obligation.contracts, ...obligation.corpora, obligation.verificationRecipe,
      ...obligation.sourceBodies.map(source => source.path)]) assert.ok(fs.existsSync(new URL(path, root)), path);
  }
  const contract = read('kernel/schemas/kernel-acceptance-decision.v1.schema.json');
  ajv.addSchema(contract);
  const input = ajv.compile({ $ref: contract.$id + '#/$defs/input' });
  const output = ajv.compile({ $ref: contract.$id + '#/$defs/output' });
  for (const vector of corpus.vectors.filter(v => v.entry === 'evaluate-delivery' && !v.refused)) {
    assert.equal(input(vector.input), true, vector.id + JSON.stringify(input.errors));
    assert.equal(output(program.execute(vector.entry, vector.input)), true, vector.id + JSON.stringify(output.errors));
  }
});

test('acceptance meets the declared pure execution budgets', t => {
  const budget = read('governance/sej-migrations/verification.v1.json').budgets;
  let start = performance.now();
  const cold = loadTransformationProgram(bytes(bundle.authorityRef), bytes(bundle.profileRef), bundle);
  const coldMs = performance.now() - start;
  const cases = corpus.vectors.filter(v => v.entry === 'evaluate-delivery' && !v.refused);
  start = performance.now();
  for (let round = 0; round < 20; round++) for (const v of cases) cold.execute(v.entry, v.input);
  const warmMs = (performance.now() - start) / (20 * cases.length);
  t.diagnostic(JSON.stringify({ target: 'node', coldMs, warmMs, decisions: 20 * cases.length }));
  assert.ok(coldMs < budget.coldLoadMilliseconds && warmMs < budget.warmDecisionMeanMilliseconds);
});

for (const vector of corpus.vectors) test(`shared SEJ: ${vector.id}`, () => {
  if (vector.refused) assert.throws(() => program.execute(vector.entry, vector.input), error => error.code === vector.refused);
  else assert.deepEqual(program.execute(vector.entry, vector.input), vector.expected);
});

test('installed host consumes the pinned authority for every public corpus case', () => {
  assert.equal(ACCEPTANCE_SEJ_AUTHORITY_DIGEST, bundle.authorityDigest);
  for (const vector of corpus.vectors) {
    const run = vector.entry === 'evaluate-delivery'
      ? () => evaluateDelivery(vector.input.invocation, vector.input.exitCode, vector.input.standardOutput)
      : vector.entry === 'validate-suite' ? () => validateSuite(vector.input) : null;
    if (!run) continue;
    if (vector.refused) assert.throws(run, error => error.code === vector.refused, vector.id);
    else assert.deepEqual(run(), vector.expected, vector.id);
  }
  assert.throws(() => loadTransformationProgram(Buffer.from('{}'), bytes(bundle.profileRef), bundle), /SEJ_AUTHORITY_DIGEST_MISMATCH/);
});

for (const vector of read('conformance/corpus/sej/pure-profile.v1.json').vectors) test(`pure profile: ${vector.id}`, () => {
  const run = () => new TransformationProgram(vector.authority, {
    ...profile, limits: { ...profile.limits, ...vector.limits }
  }).execute(vector.entry, vector.input);
  if (vector.refused) assert.throws(run, error => error.code === vector.refused);
  else assert.deepEqual(run(), vector.expected);
});

const documents = read('conformance/corpus/sej/document-selection.v1.json');
for (const vector of documents.vectors) test(`document selection: ${vector.id}`, () => {
  const input = structuredClone(vector.input);
  for (const [key, fixture] of Object.entries(vector.documentFixtures ?? {}))
    input[key] = documents.documents[fixture].map(part => typeof part === 'string' ? part : part.repeat.repeat(part.count)).join('');
  const run = () => new TransformationProgram(vector.authority ?? authority, {
    ...profile, limits: { ...profile.limits, ...vector.limits }
  }).execute(vector.entry, input);
  const runs = [run];
  if (!vector.authority && !vector.limits)
    runs.push(() => evaluateDelivery(input.invocation, input.exitCode, input.standardOutput));
  for (const execute of runs) {
    if (vector.refused) assert.throws(execute, error => error.code === vector.refused);
    else assert.deepEqual(execute(), vector.expected);
  }
});

test('the arithmetic pure profile admits an LCG step through the production program loader', () => {
  const arithmeticProfile = read('kernel/semantic-authority/consumer/sej-pure-profile.v2.json');
  const arithmeticAuthority = {
    authorityType: 'semantic-transformation-authority.v1',
    transformations: [{
      id: 'draw-step',
      expression: {
        op: 'modulo',
        left: {
          op: 'add',
          left: {
            op: 'multiply',
            left: { op: 'literal', value: 1664525 },
            right: { op: 'path', path: 'state' }
          },
          right: { op: 'literal', value: 1013904223 }
        },
        right: { op: 'literal', value: 2147483647 }
      }
    }]
  };
  const program = new TransformationProgram(arithmeticAuthority, arithmeticProfile);
  assert.equal(program.execute('draw-step', { state: 1 }), 1015568748);
});

test('unknown and malformed nested operations are rejected before execution', () => {
  for (const expression of [
    { op: 'host-execute', value: 'anything' },
    { op: 'if', when: { op: 'literal', value: false }, then: { op: 'host-execute' }, else: { op: 'literal', value: null } },
    { op: 'object', fields: { result: { op: 'equals', left: { op: 'literal', value: 1 } } } }
  ]) assert.throws(() => new TransformationProgram({ authorityType: authority.authorityType,
    transformations: [{ id: 'probe', expression }] }, profile), /SEJ_EXPRESSION_REJECTED/);
});

test('unknown references, cycles, and duplicate transformation identities fail admission', () => {
  const definition = target => ({ id: 'probe', expression: { op: 'call', target, value: { op: 'literal', value: null } } });
  for (const [transformations, code] of [
    [[definition('missing')], 'SEJ_REFERENCE_REJECTED'],
    [[definition('probe')], 'SEJ_REFERENCE_CYCLE'],
    [[definition('probe'), definition('probe')], 'SEJ_AUTHORITY_REJECTED']
  ]) assert.throws(() => new TransformationProgram({ authorityType: authority.authorityType, transformations }, profile), new RegExp(code));
});

test('execution limits and non-JSON values cannot be bypassed by input', () => {
  assert.throws(() => program.execute('present', { bad: NaN }), /SEJ_VALUE_REJECTED/);
  assert.throws(() => program.execute('present', 'x'.repeat(profile.limits.stringLength + 1)), /SEJ_LIMIT_EXCEEDED/);
  const tight = new TransformationProgram(authority, { ...profile, limits: { ...profile.limits, steps: 1 } });
  assert.throws(() => tight.execute('present', 'x'), /SEJ_LIMIT_EXCEEDED/);
});
