import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createObservationFilter } from '../../src/kernel/bootstrap/command-carrier.mjs';

// The O4 kernel observation signal projection conformance vector
// (conformance/corpus/kernel/observation-signal-projection.v1.json) is the
// specification for the declared signalDictionaries/signalProjections addition
// to createObservationFilter. Every vector runs through the real filter: a
// fresh instance per input for filterLifetime "per-input", and one instance
// reused across the vector's inputs in order for "per-invocation". Emitted
// safe observations are compared with the vector's expected outputs by JSON
// value equality (member order and whitespace are not significant). A vector
// that declares a refusal is a property of the declaration, so construction
// itself must fail with the declared code and no observation is filtered.
const corpus = JSON.parse(readFileSync(
  new URL('../../../../conformance/corpus/kernel/observation-signal-projection.v1.json', import.meta.url), 'utf8'));

for (const vector of corpus.vectors) {
  test(`observation signal projection vector ${vector.vectorId}`, () => {
    const authority = corpus.authorities[vector.authorityRef];
    assert.ok(authority, `unknown authorityRef ${vector.authorityRef}`);
    if (vector.refusal) {
      assert.equal(vector.refusal.locus, 'authority-resolution',
        `${vector.vectorId}: the missing-dictionary refusal is a declaration property`);
      assert.equal(vector.expected.length, 0, `${vector.vectorId}: a refusal filters no input`);
      assert.throws(() => createObservationFilter(authority),
        error => error instanceof Error && error.message === vector.refusal.code,
        `${vector.vectorId}: construction must fail with ${vector.refusal.code}`);
      return;
    }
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
