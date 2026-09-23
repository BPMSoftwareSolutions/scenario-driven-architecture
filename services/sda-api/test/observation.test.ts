import test from 'node:test';
import assert from 'node:assert/strict';
import { LineSplitter, parseCliErrorRecord, parseObservationLine } from '../src/observation.js';

test('observation lines carry the kernel observation kind', () => {
  const parsed = parseObservationLine(
    'SFX_OBSERVATION {"observationType":"cell-execution-testimony.v1","cell":"greeting"}'
  );
  assert.deepEqual(parsed, {
    kind: 'cell-execution-testimony.v1',
    payload: { observationType: 'cell-execution-testimony.v1', cell: 'greeting' }
  });
});

test('observation lines without a declared type stay generic', () => {
  const parsed = parseObservationLine('SFX_OBSERVATION {"phase":"session-teardown"}');
  assert.equal(parsed?.kind, 'observation');
});

test('malformed observation lines do not kill the lane', () => {
  const parsed = parseObservationLine('SFX_OBSERVATION not-json');
  assert.equal(parsed?.kind, 'observation.malformed');
  assert.deepEqual(parsed?.payload, { line: 'not-json' });
});

test('timing and native lines are not observations', () => {
  assert.equal(parseObservationLine('SFX_TIMING {"phase":"native"}'), null);
  assert.equal(parseObservationLine('{"error":{"code":"SIDEFX_FAILURE"}}'), null);
  assert.equal(parseObservationLine(''), null);
});

test('line splitting survives chunk boundaries and CRLF', () => {
  const splitter = new LineSplitter();
  assert.deepEqual(splitter.push('SFX_OBSERVATION {"a":'), []);
  assert.deepEqual(splitter.push('1}\r\nSFX_TIMING {"b":2}'), ['SFX_OBSERVATION {"a":1}']);
  assert.deepEqual(splitter.push('\r\n'), ['SFX_TIMING {"b":2}']);
  assert.deepEqual(splitter.push('tail'), []);
  assert.deepEqual(splitter.flush(), ['tail']);
  assert.deepEqual(splitter.flush(), []);
});

test('the declared CLI error record is the run failure; other stderr lines are not events', () => {
  assert.deepEqual(
    parseCliErrorRecord('{"error":{"code":"SIDEFX_FAILURE","message":"Object reference not set to an instance of an object."}}'),
    { code: 'SIDEFX_FAILURE', message: 'Object reference not set to an instance of an object.' }
  );
  assert.equal(parseCliErrorRecord('   at ScenarioKernel.Bootstrap.KernelEntry.Main()'), null);
  assert.equal(parseCliErrorRecord('{"error":"not a record"}'), null);
  assert.equal(parseCliErrorRecord('{"error":{"code":"","message":"x"}}'), null);
  const long = parseCliErrorRecord(JSON.stringify({ error: { code: 'X', message: 'm'.repeat(5000) } }));
  assert.ok(long && long.message.length === 1024);
});
