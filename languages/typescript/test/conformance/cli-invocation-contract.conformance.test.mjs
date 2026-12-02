import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DELIVERY_TYPE, ENVELOPE_ID_MEMBER, ENVELOPE_ID_PATTERN, OBSERVATION_MEMBER } from '../../src/kernel/bootstrap/delivery-transport.mjs';
import { declaredIdentity } from '../../src/kernel/bootstrap/cli-invocation-contract.mjs';

// The CLI invocation contract: what no suite holds yet. Carrier admission,
// offered input types and observation altitudes, and the edited-contract
// vectors are conformance suites (conformance/suites/cli-*.v1.json); the
// contract document is a manifest source held to its own schema
// (docs/testing.md). What remains: the contract's cross-member agreement, the
// transport ground read before any declared read, and the declared identity
// patterns, which return a pattern rather than a JSON value.
const REPOSITORY_ROOT = new URL('../../../../', import.meta.url);
const readJson = name => JSON.parse(readFileSync(new URL(name, REPOSITORY_ROOT), 'utf8'));

const corpus = readJson('conformance/corpus/kernel/cli-invocation-contract.v1.json');
const contract = readJson(corpus.authorities.contractRef);

test('CLI invocation contract: the corpus and the admitted contract agree', () => {
  assert.equal(contract.requestSchemaId, readJson('kernel/schemas/cli-invocation-request.v1.schema.json').$id);
  assert.deepEqual(contract.requestFields, Object.keys(contract.requestSchema.properties));
});

test('CLI invocation contract: the transport ground is the declared contract\x27s', () => {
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

test('CLI invocation contract: declared identity vectors', () => {
  for (const vector of corpus.vocabularyVectors) {
    if (vector.identity === undefined) continue;
    assert.equal(declaredIdentity(contract, vector.identity.object).test(vector.identity.value), vector.expect === 'ADMITTED', vector.vectorId);
  }
});
