import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { DECLARED_SCOPES } from '../src/auth.js';
import { RunBuffer } from '../src/buffer.js';
import { EVENT_KEY_PRESERVED_FIELDS, type HostConfig } from '../src/config.js';
import { createHost } from '../src/server.js';
import { RunSupervisor, type RunRecord } from '../src/supervisor.js';

const DIGEST = `sha256:${'a'.repeat(64)}`;
const GRAPH_ID = 'graph:test-capability';

const graphChildScript = [
  "const graph = {",
  "  graphId: 'graph:test-capability',",
  `  canonicalGraphDigest: '${DIGEST}',`,
  "  rootCellId: 'cell:test:0',",
  "  cells: [",
  "    { cellId: 'cell:test:0', parentCellId: null, altitude: 'scenario', execution: { kind: 'declared-operation' }, semanticAddress: 'test-capability/scenario/root' },",
  "    { cellId: 'cell:test:1', parentCellId: 'cell:test:0', altitude: 'provider', execution: { kind: 'provider' }, semanticAddress: 'test-capability/provider/one' },",
  "    { cellId: 'cell:test:2', parentCellId: 'cell:test:0', altitude: 'physical', execution: { kind: 'effect' }, semanticAddress: 'test-capability/physical/two' }",
  "  ],",
  "  edges: [{ edgeId: 'edge:test:0-1', kind: 'sequence', from: { cellId: 'cell:test:0' }, to: { cellId: 'cell:test:1' } }],",
  "  padding: 'x'.repeat(20000)",
  "};",
  "console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'execution-graph-captured.v1', ...graph }));",
  "console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'cell-execution-testimony.v1', cellId: 'cell:test:0', disposition: 'completed' }));",
  "console.log(JSON.stringify({ contractId: 'test-output.v1', payload: { ok: true } }));"
].join('\n');

const plainChildScript = "console.log(JSON.stringify({ contractId: 'test-output.v1', payload: { ok: true } }));";

interface LaneEvent {
  cursor: number;
  kind: string;
  payload: unknown;
  truncated?: boolean;
}

interface EventPage {
  events: LaneEvent[];
  terminal: boolean;
}

function buildHost(childScript: string, token: string, scopes: string[]): { host: ReturnType<typeof createHost>; supervisor: RunSupervisor } {
  const estateDir = mkdtempSync(join(tmpdir(), 'sda-graph-'));
  const cli = { estateDir, command: process.execPath, cwd: estateDir, baseArgs: ['-e', childScript] };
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
    eventPayloadByteBound: 4096,
    eventKeyPreservedFields: EVENT_KEY_PRESERVED_FIELDS,
    maxEvents: 1000,
    runTimeoutMs: 30000,
    runRetention: 200,
    auth: { token, grantedScopes: scopes },
    cli
  };
  return { host: createHost(config, supervisor), supervisor };
}

async function waitForTerminal(record: RunRecord, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (record.state === 'completed' || record.state === 'failed') return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`run did not reach a terminal state within ${timeoutMs}ms`);
}

function truncationSample(): unknown {
  const buffer = new RunBuffer({ runId: 'capture', payloadByteBound: 256 });
  const event = buffer.append('cell-execution-testimony.v1', {
    cellId: 'cell:provider:equity',
    cellExecutionId: 'execution:cell:7',
    rootExecutionId: 'execution:graph:equity',
    parentCellExecutionId: 'execution:cell:6',
    edgeId: 'edge:taken',
    destinationCellId: 'cell:scenario:equity',
    sourceCellExecutionId: 'execution:cell:6',
    semanticAddress: 'resolve-equity-market-price-evidence/provider/equity',
    disposition: 'completed',
    outcomeVariant: 'RESOLVED',
    cellAltitude: 'provider',
    logicalOrder: 7,
    selectedEdgeIds: ['edge:taken'],
    graphId: GRAPH_ID,
    canonicalGraphDigest: DIGEST,
    inputShape: { positions: 'i'.repeat(2000) },
    providerEvidence: { request: 'p'.repeat(2000) }
  });
  return {
    payloadByteBound: 256,
    kind: event.kind,
    truncated: event.truncated,
    byteLength: event.byteLength,
    payload: event.payload,
    evidenceRef: event.evidenceRef
  };
}

test('graph endpoint serves the captured projection outside the bounded lane', async () => {
  const token = 'graph-token';
  const { host, supervisor } = buildHost(graphChildScript, token, [...DECLARED_SCOPES]);
  await new Promise<void>((resolve) => host.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(host.server.address() as AddressInfo).port}`;
  const auth = { authorization: `Bearer ${token}` };

  try {
    const { record } = supervisor.admit({ object: 'capability', operation: 'observe', subject: 'test-capability', input: {} });
    await waitForTerminal(record);
    assert.equal(record.state, 'completed', JSON.stringify(record.failure));

    const graphResponse = await fetch(`${base}/v1/runs/${record.runId}/graph`, { headers: auth });
    assert.equal(graphResponse.status, 200);
    assert.equal(graphResponse.headers.get('x-sda-graph-id'), GRAPH_ID);
    assert.equal(graphResponse.headers.get('x-sda-graph-digest'), DIGEST);
    assert.equal(graphResponse.headers.get('etag'), `"${DIGEST}"`);
    const projection = (await graphResponse.json()) as Record<string, unknown>;
    assert.equal(projection.graphId, GRAPH_ID);
    assert.equal(projection.canonicalGraphDigest, DIGEST);
    assert.equal((projection.cells as unknown[]).length, 3);
    assert.equal((projection.edges as unknown[]).length, 1);
    assert.equal((projection.padding as string).length, 20000);

    const unknown = await fetch(`${base}/v1/runs/00000000-0000-0000-0000-000000000000/graph`, { headers: auth });
    assert.equal(unknown.status, 404);
    assert.equal(((await unknown.json()) as { error: { code: string } }).error.code, 'RUN_NOT_FOUND');

    const unscoped = buildHost(graphChildScript, 'narrow-token', ['sda.runs.read']);
    await new Promise<void>((resolve) => unscoped.host.server.listen(0, '127.0.0.1', resolve));
    const unscopedBase = `http://127.0.0.1:${(unscoped.host.server.address() as AddressInfo).port}`;
    const denied = await fetch(`${unscopedBase}/v1/runs/${record.runId}/graph`, {
      headers: { authorization: 'Bearer narrow-token' }
    });
    assert.equal(denied.status, 403);
    unscoped.host.supervisor.close();
    unscoped.host.server.closeAllConnections?.();
    await new Promise<void>((resolve) => unscoped.host.server.close(() => resolve()));

    const eventsResponse = await fetch(`${base}/v1/runs/${record.runId}/events?limit=500`, { headers: auth });
    assert.equal(eventsResponse.status, 200);
    const page = (await eventsResponse.json()) as EventPage;
    const kinds = page.events.map((event) => event.kind);
    assert.equal(kinds.includes('execution-graph-captured.v1'), false, 'the projection never rides the lane');
    assert.equal(page.events.some((event) => event.truncated === true), false, 'the graph is never truncated');
    const markerIndex = page.events.findIndex((event) => event.kind === 'graph.captured');
    assert.ok(markerIndex >= 0, 'graph.captured marker is present on the lane');
    const marker = page.events[markerIndex]!;
    assert.deepEqual(marker.payload, { graphId: GRAPH_ID, canonicalGraphDigest: DIGEST });
    const testimonyIndex = page.events.findIndex((event) => event.kind === 'cell-execution-testimony.v1');
    assert.ok(testimonyIndex >= 0, 'cell testimony is present on the lane');
    assert.ok(markerIndex < testimonyIndex, 'the marker precedes testimony');

    const outputResponse = await fetch(`${base}/v1/runs/${record.runId}/output`, { headers: auth });
    assert.equal(outputResponse.status, 200);
    const outputText = await outputResponse.text();
    assert.equal(outputText.trimEnd(), JSON.stringify({ contractId: 'test-output.v1', payload: { ok: true } }));
    assert.equal(outputText.includes('canonicalGraphDigest'), false);
    assert.equal(outputText.includes('"cells"'), false);

    const captureDir = process.env.SDA_GRAPH_CAPTURE_DIR;
    if (captureDir) {
      mkdirSync(captureDir, { recursive: true });
      writeFileSync(
        join(captureDir, 'graph-endpoint.response.json'),
        `${JSON.stringify(
          {
            runId: record.runId,
            status: graphResponse.status,
            headers: {
              etag: graphResponse.headers.get('etag'),
              graphId: graphResponse.headers.get('x-sda-graph-id'),
              graphDigest: graphResponse.headers.get('x-sda-graph-digest')
            },
            body: projection
          },
          null,
          2
        )}\n`
      );
      writeFileSync(join(captureDir, 'lane-events.json'), `${JSON.stringify(page, null, 2)}\n`);
      writeFileSync(join(captureDir, 'truncation.sample.json'), `${JSON.stringify(truncationSample(), null, 2)}\n`);
    }
  } finally {
    supervisor.close();
    host.server.closeAllConnections?.();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('graph endpoint reports GRAPH_UNAVAILABLE for a run that captured no graph', async () => {
  const token = 'plain-token';
  const { host, supervisor } = buildHost(plainChildScript, token, [...DECLARED_SCOPES]);
  await new Promise<void>((resolve) => host.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(host.server.address() as AddressInfo).port}`;

  try {
    const { record } = supervisor.admit({ object: 'capability', operation: 'observe', subject: 'test-capability', input: {} });
    await waitForTerminal(record);
    assert.equal(record.state, 'completed', JSON.stringify(record.failure));

    const response = await fetch(`${base}/v1/runs/${record.runId}/graph`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(response.status, 409);
    assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'GRAPH_UNAVAILABLE');

    const events = (await (await fetch(`${base}/v1/runs/${record.runId}/events`, {
      headers: { authorization: `Bearer ${token}` }
    })).json()) as EventPage;
    assert.equal(events.events.some((event) => event.kind === 'graph.captured'), false);
  } finally {
    supervisor.close();
    host.server.closeAllConnections?.();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
