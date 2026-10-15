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
  // A contract-conformant projection over the 4 KB lane bound: 61 cells, no padding members.
  "const ports = (id) => ({ input: { portId: id + ':input', contractId: 'test.v1' }, outcome: { portId: id + ':outcome', contractId: 'test.v1', variants: ['SUCCESS', 'FAILURE'], variantClassifications: { SUCCESS: 'success', FAILURE: 'failure' } } });",
  "const cell = (id, parent, altitude) => ({ cellId: id, altitude, kind: altitude, authorityId: altitude + ':test-port.v1', parentCellId: parent, semanticAddress: 'test-capability/' + id, ports: ports(id) });",
  "const cells = [cell('cell:test:0', null, 'scenario')];",
  "for (let index = 1; index <= 60; index += 1) cells.push(cell('cell:test:' + index, 'cell:test:0', index % 2 ? 'provider' : 'physical'));",
  "const graph = {",
  "  graphId: 'graph:test-capability',",
  `  canonicalGraphDigest: '${DIGEST}',`,
  "  cells,",
  "  edges: [{ edgeId: 'edge:test:0-1', kind: 'sequence', from: { cellId: 'cell:test:0', portId: 'cell:test:0:outcome' }, to: { cellId: 'cell:test:1', portId: 'cell:test:1:input' } }]",
  "};",
  "console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'execution-graph-captured.v1', ...graph }));",
  "console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'cell-execution-testimony.v1', cellId: 'cell:test:0', disposition: 'completed' }));",
  "console.log(JSON.stringify({ contractId: 'test-output.v1', payload: { ok: true } }));"
].join('\n');

const plainChildScript = "console.log(JSON.stringify({ contractId: 'test-output.v1', payload: { ok: true } }));";

// Emits more lane records than the retention bound used by the partiality test, without a graph.
const observationsChildScript = [
  'for (let index = 1; index <= 8; index += 1) {',
  "  console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'cell-execution-testimony.v1', cellId: 'cell:test:' + index, disposition: 'completed' }));",
  '}',
  "console.log(JSON.stringify({ contractId: 'test-output.v1', payload: { ok: true } }));"
].join('\n');

const nestedGraphChildScript = [
  "const ports = (id) => ({ input: { portId: id + ':input', contractId: 'test.v1' }, outcome: { portId: id + ':outcome', contractId: 'test.v1' } });",
  "const cell = (id, altitude) => ({ cellId: id, altitude, kind: altitude, authorityId: altitude + ':test-port.v1', parentCellId: null, semanticAddress: 'test-capability/' + id, ports: ports(id) });",
  `const parentGraph = { graphId: 'graph:test-capability', canonicalGraphDigest: '${DIGEST}', rootExecutionId: 'execution:graph:test-capability', cells: [cell('cell:test:root', 'scenario')], edges: [] };`,
  "console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'execution-graph-captured.v1', ...parentGraph }));",
  `const childGraph = { graphId: 'graph:child-capability', canonicalGraphDigest: 'sha256:${'b'.repeat(64)}', rootExecutionId: 'nested:execution:graph:test-capability:cell:test:root:1', cells: [cell('cell:child:root', 'scenario')], edges: [] };`,
  "console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'execution-graph-captured.v1', ...childGraph }));",
  "console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'nested-capability-invocation.v1', capabilityId: 'child-capability', rootExecutionId: childGraph.rootExecutionId, parentRootExecutionId: 'execution:graph:test-capability', invokingCellId: 'cell:test:root', invokingCellExecutionId: 'execution:graph:test-capability:cell:test:root:1' }));",
  "console.log(JSON.stringify({ contractId: 'test-output.v1', payload: { ok: true } }));"
].join('\n');

interface LaneEvent {
  cursor: number;
  kind: string;
  payload: unknown;
  truncated?: boolean;
}

interface EventPage {
  events: LaneEvent[];
  terminal: boolean;
  retainedFrom: number;
  evictedCount: number;
  partial: boolean;
  gap?: { requestedAfter: number; oldestCursor: number; reason: string; evictedCount: number };
}

function buildHost(
  childScript: string,
  token: string,
  scopes: string[],
  maxEvents = 1000
): { host: ReturnType<typeof createHost>; supervisor: RunSupervisor } {
  const estateDir = mkdtempSync(join(tmpdir(), 'sda-graph-'));
  const cli = { estateDir, command: process.execPath, cwd: estateDir, baseArgs: ['-e', childScript] };
  const supervisor = new RunSupervisor({
    cli,
    outputByteCap: 1048576,
    eventPayloadByteBound: 4096,
    eventKeyPreservedFields: EVENT_KEY_PRESERVED_FIELDS,
    maxEvents,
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
    maxEvents,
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
    assert.equal((projection.cells as unknown[]).length, 61);
    assert.equal((projection.edges as unknown[]).length, 1);
    const servedCell = (projection.cells as Array<Record<string, any>>)[1]!;
    assert.equal(servedCell.authorityId, 'provider:test-port.v1', 'the declared authorityId is served');
    assert.deepEqual(servedCell.ports.outcome.variants, ['SUCCESS', 'FAILURE'], 'the declared outcome variants are served in order');
    assert.deepEqual(servedCell.ports.outcome.variantClassifications, { SUCCESS: 'success', FAILURE: 'failure' });
    assert.deepEqual(Object.keys(servedCell.ports.input).sort(), ['contractId', 'portId'], 'the input port is unchanged');
    assert.ok(JSON.stringify(projection).length > 4096, 'the projection is larger than the lane bound and served whole');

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
    assert.equal(page.retainedFrom, 1, 'an un-evicted run retains from its first event');
    assert.equal(page.evictedCount, 0);
    assert.equal(page.partial, false);
    assert.equal(page.gap, undefined);
    const kinds = page.events.map((event) => event.kind);
    assert.equal(kinds.includes('execution-graph-captured.v1'), false, 'the projection never rides the lane');
    assert.equal(page.events.some((event) => event.truncated === true), false, 'the graph is never truncated');
    const markerIndex = page.events.findIndex((event) => event.kind === 'graph.captured');
    assert.ok(markerIndex >= 0, 'graph.captured marker is present on the lane');
    const marker = page.events[markerIndex]!;
    assert.deepEqual(marker.payload, { kind: 'activity', graphId: GRAPH_ID, canonicalGraphDigest: DIGEST });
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

test('one graph per root execution: the parent and its nested child graph are retained side by side', async () => {
  const token = 'nested-graph-token';
  const { host, supervisor } = buildHost(nestedGraphChildScript, token, [...DECLARED_SCOPES]);
  await new Promise<void>((resolve) => host.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(host.server.address() as AddressInfo).port}`;
  const auth = { authorization: `Bearer ${token}` };

  try {
    const { record } = supervisor.admit({ object: 'capability', operation: 'observe', subject: 'test-capability', input: {} });
    await waitForTerminal(record);
    assert.equal(record.state, 'completed', JSON.stringify(record.failure));

    const parent = (await (await fetch(`${base}/v1/runs/${record.runId}/graph`, { headers: auth })).json()) as Record<string, unknown>;
    assert.equal(parent.graphId, 'graph:test-capability');
    assert.equal(parent.rootExecutionId, 'execution:graph:test-capability');

    const childRoot = 'nested:execution:graph:test-capability:cell:test:root:1';
    const childResponse = await fetch(
      `${base}/v1/runs/${record.runId}/graph?rootExecutionId=${encodeURIComponent(childRoot)}`, { headers: auth });
    assert.equal(childResponse.status, 200);
    const child = (await childResponse.json()) as Record<string, unknown>;
    assert.equal(child.graphId, 'graph:child-capability');
    assert.equal(child.rootExecutionId, childRoot);

    const missing = await fetch(`${base}/v1/runs/${record.runId}/graph?rootExecutionId=nested:absent`, { headers: auth });
    assert.equal(missing.status, 409);
    assert.equal(((await missing.json()) as { error: { code: string } }).error.code, 'GRAPH_UNAVAILABLE');

    const run = (await (await fetch(`${base}/v1/runs/${record.runId}`, { headers: auth })).json()) as {
      graphs: Array<Record<string, unknown>>;
    };
    assert.deepEqual(
      run.graphs.map((graph) => graph.rootExecutionId).sort(),
      [childRoot, 'execution:graph:test-capability'].sort()
    );

    const page = (await (await fetch(`${base}/v1/runs/${record.runId}/events?limit=500`, { headers: auth })).json()) as EventPage;
    const markers = page.events
      .filter((event) => event.kind === 'graph.captured')
      .map((event) => event.payload as Record<string, unknown>);
    assert.equal(markers.length, 2);
    assert.equal(markers[0]!.rootExecutionId, 'execution:graph:test-capability');
    assert.equal(markers[1]!.rootExecutionId, childRoot);
    assert.ok(
      page.events.some((event) => event.kind === 'nested-capability-invocation.v1'),
      'the nested admission event rides the lane'
    );
  } finally {
    supervisor.close();
    host.server.closeAllConnections?.();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('retention partiality: the run resource, every event page and the SSE gap disclose eviction', async () => {
  const token = 'retention-token';
  const { host, supervisor } = buildHost(observationsChildScript, token, [...DECLARED_SCOPES], 3);
  await new Promise<void>((resolve) => host.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(host.server.address() as AddressInfo).port}`;
  const auth = { authorization: `Bearer ${token}` };

  try {
    const { record } = supervisor.admit({ object: 'capability', operation: 'observe', subject: 'test-capability', input: {} });
    await waitForTerminal(record);
    assert.equal(record.state, 'completed', JSON.stringify(record.failure));

    // 8 observations + run.admitted + run.started + run.exited = 11 appended; 3 retained, 8 evicted.
    const runResponse = await fetch(`${base}/v1/runs/${record.runId}`, { headers: auth });
    assert.equal(runResponse.status, 200);
    const run = (await runResponse.json()) as Record<string, unknown>;
    assert.equal(run.cursor, 11);
    assert.equal(run.retainedFrom, 9);
    assert.equal(run.evictedCount, 8);
    assert.equal(run.partial, true);

    const pageResponse = await fetch(`${base}/v1/runs/${record.runId}/events?after=0&limit=500`, { headers: auth });
    assert.equal(pageResponse.status, 200);
    const page = (await pageResponse.json()) as EventPage;
    assert.deepEqual(page.gap, { requestedAfter: 0, oldestCursor: 9, reason: 'retention', evictedCount: 8 });
    assert.deepEqual(
      page.events.map((event) => event.cursor),
      [9, 10, 11]
    );
    assert.equal(page.retainedFrom, 9);
    assert.equal(page.evictedCount, 8);
    assert.equal(page.partial, true);

    const insideResponse = await fetch(`${base}/v1/runs/${record.runId}/events?after=8`, { headers: auth });
    const inside = (await insideResponse.json()) as EventPage;
    assert.equal(inside.gap, undefined, 'a cursor inside the retained window raises no gap');
    assert.equal(inside.partial, true, 'the page still discloses that earlier records were evicted');
    assert.equal(inside.retainedFrom, 9);

    const controller = new AbortController();
    const streamResponse = await fetch(`${base}/v1/runs/${record.runId}/events/stream?after=0`, {
      headers: auth,
      signal: controller.signal
    });
    assert.equal(streamResponse.status, 200);
    assert.ok(streamResponse.body);
    const reader = streamResponse.body!.getReader();
    const decoder = new TextDecoder();
    let streamText = '';
    for (let reads = 0; reads < 50 && !streamText.includes('event: end'); reads += 1) {
      const chunk = await reader.read();
      if (chunk.done) break;
      streamText += decoder.decode(chunk.value, { stream: true });
    }
    controller.abort();
    assert.match(
      streamText,
      /event: gap\ndata: \{"requestedAfter":0,"oldestCursor":9,"reason":"retention","evictedCount":8\}\n\n/
    );
    assert.match(streamText, /event: end\n/);
  } finally {
    supervisor.close();
    host.server.closeAllConnections?.();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('a projection is admitted only within its declared contract', async () => {
  const { parseGraphProjection } = await import('../src/graph.js');
  const cell = {
    cellId: 'cell:scenario:s',
    altitude: 'scenario',
    kind: 'scenario',
    authorityId: 'scenario-authority:s.v1',
    parentCellId: null,
    semanticAddress: 'cap/scenario/s',
    ports: {
      input: { portId: 'cell:scenario:s:input', contractId: 'in.v1' },
      outcome: {
        portId: 'cell:scenario:s:outcome',
        contractId: 'out.v1',
        variants: ['RESOLVED', 'UNRESOLVED'],
        variantClassifications: { RESOLVED: 'success', UNRESOLVED: 'failure' }
      }
    }
  };
  const projection = {
    observationType: 'execution-graph-captured.v1',
    graphId: 'graph:cap',
    canonicalGraphDigest: 'sha256:' + 'a'.repeat(64),
    cells: [cell],
    edges: [{ edgeId: 'edge:e', kind: 'sequence', from: { cellId: 'cell:scenario:s', portId: 'p' }, to: { cellId: 'cell:scenario:s', portId: 'q' } }]
  };
  assert.equal(parseGraphProjection(projection).ok, true);
  const leaking = { ...projection, cells: [{ ...cell, configuration: { storeLocator: 'C:\\Users\\x\\vault' } }] };
  const rejected = parseGraphProjection(leaking);
  assert.equal(rejected.ok, false);
  assert.match(rejected.ok ? '' : rejected.reason, /\$\.cells\[0\]\.configuration/);
  const nested = { ...projection, cells: [{ ...cell, ports: { ...cell.ports, input: { ...cell.ports.input, binding: {} } } }] };
  assert.equal(parseGraphProjection(nested).ok, false);
  // The outcome port admits its declared variants and classifications only; the input port is unchanged.
  const outcomeBinding = { ...projection, cells: [{ ...cell, ports: { ...cell.ports, outcome: { ...cell.ports.outcome, binding: {} } } }] };
  const outcomeRejected = parseGraphProjection(outcomeBinding);
  assert.equal(outcomeRejected.ok, false);
  assert.match(outcomeRejected.ok ? '' : outcomeRejected.reason, /\$\.cells\[0\]\.ports\.outcome\.binding/);
  const inputVariants = { ...projection, cells: [{ ...cell, ports: { ...cell.ports, input: { ...cell.ports.input, variants: ['SUCCESS'] } } }] };
  assert.equal(parseGraphProjection(inputVariants).ok, false);
  const providerSlot = { ...projection, cells: [{ ...cell, providerSlotId: 'slot:cell:scenario:s' }] };
  assert.equal(parseGraphProjection(providerSlot).ok, false);
  assert.equal(parseGraphProjection({ ...projection, input: { symbol: 'AAPL' } }).ok, false);
});
