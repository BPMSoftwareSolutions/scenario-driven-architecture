import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeclaredChangeRunner } from './declared-change-runner.mjs';

// The governed runner resolves and admits a declared change and executes it in
// its own explicit transaction. These checks pin the fail-closed surface that
// runs before any connection: an unknown runner mode or a malformed envelope
// never borrows a database session.
test('a runner mode outside preflight|install is refused at construction', () => {
  assert.throws(() => createDeclaredChangeRunner({ mode: 'mutate' }),
    error => error.message === 'DECLARED_CHANGE_RUNNER_MODE_INVALID');
});

test('a malformed envelope is refused before any connection opens', async () => {
  const runner = createDeclaredChangeRunner({
    mode: 'preflight',
    connect: async () => { throw new Error('CONNECT_SHOULD_NOT_RUN'); }
  });
  for (const change of [
    null,
    [],
    { changeKind: 'provider-binding', payload: {} },
    { contractId: 'not-declared-change.v1', changeKind: 'provider-binding', payload: {} },
    { contractId: 'declared-change.v1', changeKind: '', payload: {} },
    { contractId: 'declared-change.v1', changeKind: 'provider-binding', payload: [] }
  ]) {
    await assert.rejects(() => runner(change),
      error => error.message === 'DECLARED_CHANGE_ENVELOPE_INVALID', JSON.stringify(change));
  }
});

test('a per-call mode override is validated before any connection opens', async () => {
  const runner = createDeclaredChangeRunner({
    mode: 'preflight',
    connect: async () => { throw new Error('CONNECT_SHOULD_NOT_RUN'); }
  });
  await assert.rejects(() => runner({ contractId: 'declared-change.v1', changeKind: 'provider-binding', payload: {} },
    { mode: 'mutate' }),
  error => error.message === 'DECLARED_CHANGE_RUNNER_MODE_INVALID');
});
