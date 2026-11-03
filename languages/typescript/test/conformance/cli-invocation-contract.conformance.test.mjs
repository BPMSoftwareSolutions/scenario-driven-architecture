import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { validateDatabaseCommand } from '../../src/kernel/bootstrap/command-carrier.mjs';
import { DELIVERY_TYPE, ENVELOPE_ID_MEMBER, ENVELOPE_ID_PATTERN, OBSERVATION_MEMBER } from '../../src/kernel/bootstrap/delivery-transport.mjs';
import { declaredIdentity, declaredInputTypeOffered, declaredObservationAltitudesOffered }
  from '../../src/kernel/bootstrap/cli-invocation-contract.mjs';

// The shared CLI invocation contract corpus. The contract document is read from
// the repository (the retained authority row carries the same bytes); the
// operation rows are the corpus fixture. Every target must satisfy these
// vectors with the same admission results and refusal codes.
const REPOSITORY_ROOT = new URL('../../../../', import.meta.url);
const readJson = name => JSON.parse(readFileSync(new URL(name, REPOSITORY_ROOT), 'utf8'));

const corpus = readJson('conformance/corpus/kernel/cli-invocation-contract.v1.json');
const contract = readJson(corpus.authorities.contractRef);
const operations = corpus.authorities.operations;

const refusal = envelope => {
  try { validateDatabaseCommand(envelope, operations, contract); return null; }
  catch (error) { return error.message; }
};

test('CLI invocation contract: the corpus and the admitted contract agree', () => {
  assert.equal(corpus.conformanceType, 'kernel-cli-invocation-contract-conformance.v1');
  assert.equal(contract.contractType, 'cli-invocation-contract.v1');
  assert.equal(contract.requestSchemaId, readJson('kernel/schemas/cli-invocation-request.v1.schema.json').$id);
  assert.deepEqual(contract.requestFields, Object.keys(contract.requestSchema.properties));
  // The contract is admitted by its own schema.
  const admits = new Ajv2020({ strict: false, allErrors: true }).compile(readJson('kernel/schemas/cli-invocation-contract.v1.schema.json'));
  assert.equal(admits(contract), true, JSON.stringify(admits.errors));
});

test('CLI invocation contract: the transport ground is the declared contract\'s', () => {
  // What the transport reads before any declared read is the contract's
  // transport member, value for value.
  assert.equal(DELIVERY_TYPE, contract.deliveryType);
  assert.equal(DELIVERY_TYPE, contract.transport.deliveryType);
  assert.equal(OBSERVATION_MEMBER, contract.transport.observationMember);
  assert.equal(ENVELOPE_ID_MEMBER, contract.transport.envelopeIdMember);
  assert.equal(ENVELOPE_ID_PATTERN, contract.transport.envelopeIdSchema.pattern);
  assert.ok(contract.deliveryMembers.includes(OBSERVATION_MEMBER));
  assert.ok(contract.deliveryMembers.includes(ENVELOPE_ID_MEMBER));
});

test('CLI invocation contract: carrier admission vectors', () => {
  for (const vector of corpus.vectors) {
    const envelope = vector.envelope
      ?? { deliveryType: contract.deliveryType, operation: vector.operation, request: vector.request };
    if (vector.expect.admission === 'ADMITTED') {
      const admitted = validateDatabaseCommand(envelope, operations, contract);
      assert.equal(admitted.object, vector.request.object, vector.vectorId);
      assert.equal(admitted.verb, vector.request.verb, vector.vectorId);
    } else {
      assert.equal(refusal(envelope), vector.expect.refusal, vector.vectorId);
    }
  }
});

test('CLI invocation contract: declared vocabulary vectors', () => {
  for (const vector of corpus.vocabularyVectors) {
    if (vector.inputType !== undefined) {
      assert.equal(declaredInputTypeOffered(vector.inputType, contract), vector.expect === 'OFFERED', vector.vectorId);
    }
    if (vector.observationAltitudes !== undefined) {
      assert.equal(declaredObservationAltitudesOffered(vector.observationAltitudes, contract), vector.expect === 'OFFERED', vector.vectorId);
    }
    if (vector.identity !== undefined) {
      assert.equal(declaredIdentity(contract, vector.identity.object).test(vector.identity.value), vector.expect === 'ADMITTED', vector.vectorId);
    }
  }
});

test('CLI invocation contract: a vocabulary change is a contract edit, never a language change', () => {
  // The delivery's members, the request's fields and the entry's input types
  // follow the declared contract: an edit there is admitted here.
  const edited = structuredClone(contract);
  edited.deliveryMembers.push('conformanceFrame');
  edited.requestSchema.properties.conformanceField = { type: 'string' };
  edited.inputTypes.push('conformance-type');
  const envelope = { deliveryType: edited.deliveryType, operation: 'find', conformanceFrame: 'declared',
    request: { object: 'capability', verb: 'find', query: 'hello', conformanceField: 'declared' } };

  assert.equal(validateDatabaseCommand(structuredClone(envelope), operations, edited).verb, 'find');
  assert.equal(declaredInputTypeOffered('conformance-type', edited), true);
  assert.equal(refusal(structuredClone(envelope)), 'DELIVERY_PROTOCOL_REJECTED');
});

