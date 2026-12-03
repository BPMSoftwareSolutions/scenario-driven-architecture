import test from 'node:test';
import assert from 'node:assert/strict';
import { executeResidentEnvelope } from '../../src/kernel/bootstrap/entry.mjs';

test('the resident executor runs the envelope through the session read runner', async () => {
  const session = {
    run: async invoke => invoke(async () => { throw new Error('RESIDENT_READ_RUNNER_REACHED'); }, { pins: 1 }, {})
  };
  await assert.rejects(
    executeResidentEnvelope({ deliveryType: 'sfx-command-delivery.v1', operation: 'invoke',
      request: { object: 'capability', verb: 'invoke', subject: 'resident-conformance' } },
    { session, processEvidence: { spawnDeclared: undefined }, setupTime: 0, outputContext: {} }),
    error => error.message === 'RESIDENT_READ_RUNNER_REACHED');
});

