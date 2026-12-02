import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolvePlatformMechanic } from '../../src/kernel/bootstrap/mechanic-registry.mjs';
import { CREDENTIAL_MARKER, processCredentials }
  from '../../src/kernel/bootstrap/released-credentials.mjs';

// Issue #2: no released credential on the observation channel. Redaction (C3,
// C4) and registration at declared pointers (C1) are the conformance suite
// conformance/suites/released-credentials-redaction.v1.json; here a host
// provider-authority entry with credentialPointers registers its provider's
// result through the resolver.
const REPOSITORY_ROOT = new URL('../../../../', import.meta.url);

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
