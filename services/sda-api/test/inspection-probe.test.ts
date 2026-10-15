import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { DECLARED_SCOPES } from '../src/auth.js';
import { EVENT_KEY_PRESERVED_FIELDS, type HostConfig } from '../src/config.js';
import { createHost } from '../src/server.js';
import { RunSupervisor, type RunRecord } from '../src/supervisor.js';

// R7 read-path no-execution probe: an inspection-only session over every
// declared read (including the compile-only capability graph read, which runs
// the kernel's composition read and compile steps) admits zero runs; one
// explicit admit-run command admits exactly one. The read scope is separate
// from the invocation (sda.runs.submit) scope.

const DIGEST = `sha256:${'d'.repeat(64)}`;

const probeChildScript = [
  "const argv = process.argv;",
  "const compile = argv.includes('compile');",
  "const subject = compile ? argv[argv.indexOf('compile') + 1] : 'probe-capability';",
  `const graph = { observationType: 'execution-graph-captured.v1', graphId: 'graph:' + subject, canonicalGraphDigest: '${DIGEST}', rootExecutionId: 'execution:graph:' + subject, cells: [], edges: [] };`,
  "console.error('SFX_OBSERVATION ' + JSON.stringify(graph));",
  "if (compile) { console.log(JSON.stringify(graph)); process.exit(0); }",
  "console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'cell-execution-testimony.v1', cellId: 'cell:probe:0', rootExecutionId: 'execution:graph:' + subject, disposition: 'completed' }));",
  "console.log(JSON.stringify({ contractId: 'probe-output.v1', payload: { ok: true } }));"
].join('\n');

function buildHost(token: string): { host: ReturnType<typeof createHost>; supervisor: RunSupervisor } {
  const estateDir = mkdtempSync(join(tmpdir(), 'sda-inspection-probe-'));
  const cli = { estateDir, command: process.execPath, cwd: estateDir, baseArgs: ['-e', probeChildScript] };
  const supervisor = new RunSupervisor({
    cli,
    outputByteCap: 1048576,
    eventPayloadByteBound: 4096,
    eventKeyPreservedFields: EVENT_KEY_PRESERVED_FIELDS,
    maxEvents: 1000,
    runTimeoutMs: 30000,
    runRetention: 200
  });
  const config: HostConfig = {
    host: '127.0.0.1',
    port: 0,
    requestByteCap: 1048576,
    outputByteCap: 1048576,
    capabilityGraphByteCap: 8388608,
    eventPayloadByteBound: 4096,
    eventKeyPreservedFields: EVENT_KEY_PRESERVED_FIELDS,
    maxEvents: 1000,
    runTimeoutMs: 30000,
    runRetention: 200,
    auth: { token, grantedScopes: [...DECLARED_SCOPES] },
    cli
  };
  return { host: createHost(config, supervisor), supervisor };
}

async function waitForTerminal(record: RunRecord, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (record.state === 'completed' || record.state === 'failed') return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`run did not reach a terminal state within ${timeoutMs}ms`);
}

test('inspection-only session admits zero runs; one explicit command admits exactly one', async () => {
  const token = 'probe-token';
  const { host, supervisor } = buildHost(token);
  await new Promise<void>((resolve) => host.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(host.server.address() as AddressInfo).port}`;
  const auth = { authorization: `Bearer ${token}` };
  try {
    // The precondition run is admitted before the session and is outside its scope.
    const { record: existing } = supervisor.admit({
      object: 'capability',
      operation: 'observe',
      subject: 'probe-capability',
      input: {}
    });
    await waitForTerminal(existing);
    assert.equal(existing.state, 'completed', JSON.stringify(existing.failure));
    const before = supervisor.runCount;
    assert.equal(before, 1);

    // The declared reads: run, events, graph, output, evidence, and the
    // compile-only capability graph read (which spawns the kernel's compile).
    const reads: Array<[string, number]> = [];
    const read = async (path: string): Promise<number> => {
      const response = await fetch(`${base}${path}`, { headers: auth });
      return response.status;
    };
    reads.push([`/v1/runs/${existing.runId}`, await read(`/v1/runs/${existing.runId}`)]);
    reads.push([`/v1/runs/${existing.runId}/events`, await read(`/v1/runs/${existing.runId}/events`)]);
    reads.push([`/v1/runs/${existing.runId}/graph`, await read(`/v1/runs/${existing.runId}/graph`)]);
    reads.push([`/v1/runs/${existing.runId}/output`, await read(`/v1/runs/${existing.runId}/output`)]);
    reads.push([`/v1/runs/${existing.runId}/evidence`, await read(`/v1/runs/${existing.runId}/evidence`)]);
    reads.push(['/v1/capabilities/probe-capability/graph', await read('/v1/capabilities/probe-capability/graph')]);
    for (const [path, status] of reads) {
      assert.ok(status === 200, `read ${path} answered ${status}`);
    }
    assert.equal(supervisor.runCount, before, 'not one declared read admitted a run');

    // One explicit command admits exactly one run.
    const admitted = await fetch(`${base}/v1/runs`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ object: 'capability', operation: 'observe', subject: 'probe-capability', input: {} })
    });
    assert.equal(admitted.status, 202);
    const body = (await admitted.json()) as { runId: string; admissionRef: string };
    assert.equal(supervisor.runCount, before + 1, 'exactly one admission from the explicit command');

    const newRecord = supervisor.get(body.runId);
    assert.ok(newRecord);
    await waitForTerminal(newRecord);
    const admissions = newRecord.buffer.list().filter((event) => {
      const payload = event.payload as { kind?: unknown } | null;
      return event.kind === 'run.admitted' && payload !== null && typeof payload === 'object' && payload.kind === 'admission';
    });
    assert.equal(admissions.length, 1);
    assert.equal(admissions[0]!.eventId, body.admissionRef);
  } finally {
    supervisor.close();
    host.server.closeAllConnections?.();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
