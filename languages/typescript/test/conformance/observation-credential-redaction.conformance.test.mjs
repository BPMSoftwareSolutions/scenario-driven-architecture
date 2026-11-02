import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolvePlatformMechanic } from '../../src/kernel/bootstrap/mechanic-registry.mjs';
import { CREDENTIAL_MARKER, createReleasedCredentials, processCredentials }
  from '../../src/kernel/bootstrap/released-credentials.mjs';

// Issue #2: no released credential on the observation channel. The shared
// corpus (conformance/corpus/observation-credential-redaction/vectors.v1.json)
// pins redaction (C3, C4) and registration at declared pointers (C1) on fresh
// registries; a host provider-authority entry with credentialPointers registers
// its provider's result through the resolver.
const REPOSITORY_ROOT = new URL('../../../../', import.meta.url);
const readJson = name => JSON.parse(readFileSync(new URL(name, REPOSITORY_ROOT), 'utf8'));
const corpus = readJson('conformance/corpus/observation-credential-redaction/vectors.v1.json');

test('credential redaction: the corpus marker is the kernel marker', () => {
  assert.deepEqual(corpus.marker, CREDENTIAL_MARKER);
});

test('credential redaction: redaction vectors replace every string that carries a registered credential', () => {
  for (const vector of corpus.redaction) {
    const credentials = createReleasedCredentials();
    for (const value of vector.registered) credentials.register(value);
    const before = JSON.stringify(vector.record);
    assert.deepEqual(credentials.redact(vector.record), vector.expect, vector.vectorId);
    assert.equal(JSON.stringify(vector.record), before, `${vector.vectorId}: the observed record was redacted in place`);
  }
});

test('credential redaction: pointer vectors register exactly the strings under the declared pointers', () => {
  for (const vector of corpus.pointers) {
    const credentials = createReleasedCredentials();
    credentials.registerAt(vector.result, vector.pointers);
    for (const value of vector.registered)
      assert.deepEqual(credentials.redact({ v: value }), { v: CREDENTIAL_MARKER }, `${vector.vectorId}: ${value}`);
    for (const value of vector.notRegistered)
      assert.deepEqual(credentials.redact({ v: value }), { v: value }, `${vector.vectorId}: ${value}`);
  }
});

test('credential redaction: a classified provider registers its result before any cell sees it', async () => {
  const probe = `probe-${randomUUID()}`;
  const root = mkdtempSync(path.join(tmpdir(), 'sda-credential-pointers-'));
  try {
    // The host's own provider module and the entry that classifies its result.
    const providerModule = path.join(root, 'release-provider.mjs');
    writeFileSync(providerModule, 'export async function release(configuration) { return structuredClone(configuration.result); }\n');
    const authority = path.join(root, 'provider-authority.json');
    writeFileSync(authority, JSON.stringify({ eventPorts: [{
      platformCapabilityId: 'conformance-credential-release-port.v1', kind: 'direct',
      providerModule, providerExport: 'release', invocation: 'configuration', credentialPointers: ['/value']
    }] }));
    const mechanic = await resolvePlatformMechanic({ platformCapabilityId: 'conformance-credential-release-port.v1' },
      { sdaRoot: fileURLToPath(REPOSITORY_ROOT), providerAuthorityPath: authority });
    assert.equal(typeof mechanic, 'function');

    const result = await mechanic({ result: { value: probe, disposition: 'RELEASED' } }, {}, {});

    // The result reaches execution unchanged (C5).
    assert.equal(result.value, probe);
    assert.deepEqual(processCredentials.redact({ headerValue: `Bearer ${probe}`, disposition: 'RELEASED' }),
      { headerValue: CREDENTIAL_MARKER, disposition: 'RELEASED' });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
