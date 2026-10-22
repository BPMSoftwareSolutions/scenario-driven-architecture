import test from 'node:test';
import assert from 'node:assert/strict';
import { checkParity } from '../../../../tools/scripts/capability-parity-ledger.mjs';

// The capability parity ledger is the executable form of the semantic-
// portability law: every declared capability must have a supplier in csharp,
// node and python, or a declared class/disposition in the parity authority.
// This vector fails on a new one-target supplier, a missing catalog declaration
// for a registry entry, or a stale ledger.
const result = checkParity();

test('every declared capability has an obligation-target supplier or a declared disposition', () => {
  assert.deepEqual(result.failures, []);
});

test('the mandatory mechanic profile is covered per obligation target', () => {
  assert.equal(result.failures.filter(failure => failure.code === 'MANDATORY_MECHANIC_MISSING').length, 0);
});

test('the committed capability parity ledger is current', () => {
  assert.ok(result.current, 'CAPABILITY_PARITY_LEDGER_DRIFT: run node tools/scripts/capability-parity-ledger.mjs --write');
});
