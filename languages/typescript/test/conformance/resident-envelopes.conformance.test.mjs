import test from 'node:test';
import assert from 'node:assert/strict';
import { executeResidentEnvelope } from '../../src/kernel/bootstrap/entry.mjs';

test('the resident executor runs the envelope through the host session read', async () => {
  const reads = [];
  const hostSession = { read: async (session, request) => { reads.push({ session, readId: request.readId });
    throw new Error('RESIDENT_READ_RUNNER_REACHED'); } };
  await assert.rejects(
    executeResidentEnvelope({ deliveryType: 'sfx-command-delivery.v1', operation: 'invoke',
      request: { object: 'capability', verb: 'invoke', subject: 'resident-conformance' } },
    { session: 'envelope-session', hostSession, processEvidence: { spawnDeclared: undefined }, setupTime: 0, outputContext: {} }),
    error => error.message === 'RESIDENT_READ_RUNNER_REACHED');
  assert.equal(reads[0].session, 'envelope-session');
});
