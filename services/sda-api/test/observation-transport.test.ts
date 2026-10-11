import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { DECLARED_SCOPES } from '../src/auth.js';
import { EVENT_KEY_PRESERVED_FIELDS, type HostConfig } from '../src/config.js';
import { createHost } from '../src/server.js';
import { RunSupervisor, type RunRecord } from '../src/supervisor.js';

// The Node host transport disposition for the asynchronous launcher
// observation request: the child's stderr callback only classifies records and
// appends to the bounded RunBuffer; event-stream delivery runs on its own poll
// and pauses on socket backpressure, so a stalled subscriber cannot stall the
// run and retention never grows past the declared event bound.
const OBSERVATIONS = 5000;
const MAX_EVENTS = 100;

const childScript = `
for (let index = 1; index <= ${OBSERVATIONS}; index += 1) {
  console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'cell-execution-testimony.v1', transportSeq: index }));
}
console.log(JSON.stringify({ contractId: 'transport-fixture-result.v1', payload: { observations: ${OBSERVATIONS} } }));
`;

function buildHost(token: string): { host: ReturnType<typeof createHost>; supervisor: RunSupervisor } {
  const estateDir = mkdtempSync(join(tmpdir(), 'sda-transport-'));
  const cli = { estateDir, command: process.execPath, cwd: estateDir, baseArgs: ['-e', childScript] };
  const supervisor = new RunSupervisor({
    cli,
    outputByteCap: 1048576,
    eventPayloadByteBound: 4096,
    eventKeyPreservedFields: EVENT_KEY_PRESERVED_FIELDS,
    maxEvents: MAX_EVENTS,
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
    maxEvents: MAX_EVENTS,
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

test('a stalled event-stream subscriber cannot stall execution or unbounded retention', async () => {
  const token = 'transport-token';
  const { host, supervisor } = buildHost(token);
  await new Promise<void>((resolve) => host.server.listen(0, '127.0.0.1', resolve));
  const port = (host.server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const auth = { authorization: `Bearer ${token}` };
  let stalled: Socket | undefined;
  try {
    const { record } = supervisor.admit({ object: 'capability', operation: 'observe', subject: 'transport-fixture', input: {} });
    // Open the stream and never read: the server's writes must pause at the
    // socket bound while the child keeps executing.
    stalled = connect(port, '127.0.0.1');
    await new Promise<void>((resolve) => stalled!.once('connect', resolve));
    stalled.write(`GET /v1/runs/${record.runId}/events/stream HTTP/1.1\r\n`
      + `Host: 127.0.0.1:${port}\r\nAuthorization: Bearer ${token}\r\nAccept: text/event-stream\r\n\r\n`);
    await waitForTerminal(record);
    assert.equal(record.state, 'completed', JSON.stringify(record.failure));
    assert.equal(supervisor.outputText(record),
      `${JSON.stringify({ contractId: 'transport-fixture-result.v1', payload: { observations: OBSERVATIONS } })}\n`);
    assert.equal(record.buffer.partial, true);
    assert.ok(record.buffer.evictedCount > 0);
    assert.ok(record.buffer.retainedEvents <= MAX_EVENTS);

    const run = (await (await fetch(`${base}/v1/runs/${record.runId}`, { headers: auth })).json()) as Record<string, unknown>;
    assert.equal(run.state, 'completed');
    assert.equal(run.partial, true);
    assert.ok((run.evictedCount as number) > 0);

    const page = (await (await fetch(`${base}/v1/runs/${record.runId}/events?after=0&limit=500`, { headers: auth })).json()) as Record<string, unknown>;
    const gap = page.gap as { reason?: string } | undefined;
    assert.equal(gap?.reason, 'retention');
    assert.equal(page.partial, true);

    // A normal subscriber still receives an ordered terminal stream after the
    // stalled one is released.
    stalled.destroy();
    stalled = undefined;
    const response = await fetch(`${base}/v1/runs/${record.runId}/events/stream?after=0`, { headers: auth });
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.match(text, /event: end\n/);
  } finally {
    stalled?.destroy();
    supervisor.close();
    host.server.closeAllConnections?.();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
