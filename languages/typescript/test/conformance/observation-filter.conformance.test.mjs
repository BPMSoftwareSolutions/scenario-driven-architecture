import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createObservationFilter } from '../../src/kernel/bootstrap/command-carrier.mjs';

// The U2 kernel observation filter conformance vector
// (conformance/corpus/kernel/observation-filter.v1.json) is the specification
// for createObservationFilter. Every vector runs through the real filter: a
// fresh instance per input for filterLifetime "per-input", and one instance
// reused across the vector's inputs in order for "per-invocation" so the
// invocationByteBudget state is exercised. Emitted safe observations are
// compared with the vector's expected outputs by JSON value equality (member
// order and whitespace are not significant).
const corpus = JSON.parse(readFileSync(
  new URL('../../../../conformance/corpus/kernel/observation-filter.v1.json', import.meta.url), 'utf8'));

for (const vector of corpus.vectors) {
  test(`observation filter vector ${vector.vectorId}`, () => {
    const authority = corpus.authorities[vector.authorityRef];
    assert.ok(authority, `unknown authorityRef ${vector.authorityRef}`);
    assert.equal(vector.expected.length, vector.inputs.length,
      `${vector.vectorId}: one expected event per input`);

    const outputs = [];
    if (vector.filterLifetime === 'per-invocation') {
      const filter = createObservationFilter(authority);
      for (const input of vector.inputs) {
        const observation = structuredClone(input);
        outputs.push(filter(observation));
        assert.deepEqual(observation, input, `${vector.vectorId}: the filter left its input unchanged`);
      }
    } else {
      for (const input of vector.inputs) {
        const observation = structuredClone(input);
        outputs.push(createObservationFilter(authority)(observation));
        assert.deepEqual(observation, input, `${vector.vectorId}: the filter left its input unchanged`);
      }
    }

    for (let index = 0; index < vector.expected.length; index++)
      assert.deepEqual(outputs[index], vector.expected[index], `${vector.vectorId} event ${index}`);
  });
}
