import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeclaredApplicationResolver } from './declared-application-resolver.mjs';

test('application references use the declared read with opaque identity and bounded result', async () => {
  const calls = [];
  const resolve = createDeclaredApplicationResolver({ dataAccess: { read: async (...args) => {
    calls.push(args);
    return { recordsets: [[{ content_bytes: Buffer.from('{"label":"référence"}') }]] };
  } } });
  assert.deepEqual(await resolve('opaque:ref', 'sha256:identity'), { label: 'référence' });
  assert.deepEqual(calls, [['projected-application-document',
    { ref: 'opaque:ref', digest: 'sha256:identity' }, { rowLimit: 1 }]]);
});

test('absent documents remain unresolved and malformed documents fail closed', async () => {
  const make = recordsets => createDeclaredApplicationResolver({ dataAccess: { read: async () => ({ recordsets }) } });
  assert.equal(await make([[]])('missing', 'digest'), undefined);
  for (const value of ['null', '[]', '"text"'])
    await assert.rejects(make([[{ content_bytes: Buffer.from(value) }]])('ref', 'digest'), /PROJECTED_APPLICATION_DOCUMENT_NOT_OBJECT/);
  await assert.rejects(make([[{ content_bytes: Buffer.from('{') }]])('ref', 'digest'), SyntaxError);
});
