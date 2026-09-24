import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { DECLARED_SCOPES } from '../src/auth.js';
import { EVENT_KEY_PRESERVED_FIELDS, type HostConfig } from '../src/config.js';
import { createHost } from '../src/server.js';
import { RunSupervisor } from '../src/supervisor.js';

const DIGEST = `sha256:${'b'.repeat(64)}`;

// The compile-only child: it emits the declared public projection only when the host invokes the
// declared compile verb (`capability compile`), whose operation row declares the compile stop. A
// regression that sends the observing verb instead executes the capability and emits testimony,
// so it fails the endpoint's contract rather than passing on stdout.
const compileChildScript = [
  "const fs = require('node:fs');",
  "const argv = process.argv;",
  "if (process.env.CAPABILITY_GRAPH_ARGV_LOG) fs.appendFileSync(process.env.CAPABILITY_GRAPH_ARGV_LOG, JSON.stringify(argv.slice(1)) + '\\n');",
  "const subject = argv[argv.indexOf('compile') + 1];",
  "if (!argv.includes('compile')) {",
  "  console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'cell-execution-testimony.v1', cellId: 'cell:test:0', disposition: 'completed' }));",
  "  console.log(JSON.stringify({ contractId: 'test-output.v1', payload: { ok: true } }));",
  "  process.exit(0);",
  "}",
  "if (subject === 'unknown-capability') {",
  "  console.error(JSON.stringify({ error: { code: 'CAPABILITY_NOT_FOUND', message: 'CAPABILITY_NOT_FOUND' } }));",
  "  process.exit(4);",
  "}",
  "if (subject === 'uncompiled-capability') {",
  "  console.error(JSON.stringify({ error: { code: 'CAPABILITY_PLAN_NOT_COMPILED', message: 'CAPABILITY_PLAN_NOT_COMPILED' } }));",
  "  process.exit(4);",
  "}",
  "if (subject === 'silent-capability') process.exit(0);",
  "if (subject === 'slow-capability') { setTimeout(() => {}, 60000); } else {",
  "  const ports = (id, variants) => ({ input: { portId: id + ':input', contractId: 'test.v1' }, outcome: { portId: id + ':outcome', contractId: 'test.v1', ...variants } });",
  "  const cells = [",
  "    { cellId: 'cell:test:0', altitude: 'scenario', kind: 'scenario', authorityId: 'say-hello.v1', parentCellId: null, semanticAddress: subject + '/scenario/root', ports: ports('cell:test:0', { variants: ['SUCCESS'] }) },",
  "    { cellId: 'cell:test:1', altitude: 'mechanic', kind: 'mechanic', authorityId: 'operation:sda-authority-transformation-port.v1', parentCellId: 'cell:test:0', semanticAddress: subject + '/scenario/root/operation/0', ports: ports('cell:test:1', { variants: ['SUCCESS', 'FAILURE', 'CANCELLED'], variantClassifications: { SUCCESS: 'success', FAILURE: 'failure' } }) }",
  "  ];",
  "  const edges = [{ edgeId: 'edge:test:0-1', kind: 'sequence', from: { cellId: 'cell:test:0', portId: 'cell:test:0:outcome' }, to: { cellId: 'cell:test:1', portId: 'cell:test:1:input' } }];",
  "  const graph = { observationType: 'execution-graph-captured.v1', graphId: 'graph:' + subject, canonicalGraphDigest: '" + DIGEST + "', cells, edges };",
  "  console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'delivery-phase', phase: 'readAuthority', status: 'completed' }));",
  "  console.error('SFX_OBSERVATION ' + JSON.stringify(graph));",
  "  console.error('SFX_TIMING {\"unit\":\"milliseconds\"}');",
  "  console.log(JSON.stringify(graph));",
  "}"
].join('\n');

interface ErrorBody {
  error: { code: string; message: string; details?: { reason?: string } };
}

function buildHost(token: string, scopes: string[], runTimeoutMs = 30000): ReturnType<typeof createHost> {
  const estateDir = mkdtempSync(join(tmpdir(), 'sda-capability-graph-'));
  const cli = { estateDir, command: process.execPath, cwd: estateDir, baseArgs: ['-e', compileChildScript] };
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
    runTimeoutMs,
    runRetention: 200,
    auth: { token, grantedScopes: scopes },
    cli
  };
  return createHost(config, supervisor);
}

async function withHost(
  token: string,
  scopes: string[],
  run: (base: string, auth: { authorization: string }) => Promise<void>,
  runTimeoutMs = 30000
): Promise<void> {
  const host = buildHost(token, scopes, runTimeoutMs);
  await new Promise<void>((resolve) => host.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(host.server.address() as AddressInfo).port}`;
  try {
    await run(base, { authorization: `Bearer ${token}` });
  } finally {
    host.supervisor.close();
    host.server.closeAllConnections?.();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
}

test('capability graph: compile-only read serves the declared public projection', async () => {
  const argvLog = join(mkdtempSync(join(tmpdir(), 'sda-capability-graph-argv-')), 'argv.jsonl');
  process.env.CAPABILITY_GRAPH_ARGV_LOG = argvLog;
  try {
    await withHost('graph-token', [...DECLARED_SCOPES], async (base, auth) => {
      const response = await fetch(`${base}/v1/capabilities/hello-world/graph?namespace=sidefx`, { headers: auth });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
      assert.equal(response.headers.get('x-sda-graph-id'), 'graph:hello-world');
      assert.equal(response.headers.get('x-sda-graph-digest'), DIGEST);
      assert.equal(response.headers.get('etag'), `"${DIGEST}"`);
      const body = (await response.json()) as Record<string, unknown>;
      assert.equal(body.observationType, 'execution-graph-captured.v1');
      assert.equal(body.graphId, 'graph:hello-world');
      assert.equal(body.canonicalGraphDigest, DIGEST);
      assert.equal((body.cells as unknown[]).length, 2);
      assert.equal((body.edges as unknown[]).length, 1);
      const [scenarioCell, operationCell] = body.cells as Array<Record<string, any>>;
      assert.equal(scenarioCell!.authorityId, 'say-hello.v1');
      assert.equal(operationCell!.authorityId, 'operation:sda-authority-transformation-port.v1');
      assert.deepEqual(scenarioCell!.ports.outcome, { portId: 'cell:test:0:outcome', contractId: 'test.v1', variants: ['SUCCESS'] });
      assert.deepEqual(operationCell!.ports.outcome.variants, ['SUCCESS', 'FAILURE', 'CANCELLED']);
      assert.deepEqual(operationCell!.ports.outcome.variantClassifications, { SUCCESS: 'success', FAILURE: 'failure' });

      const argv = JSON.parse(readFileSync(argvLog, 'utf8').trim().split('\n')[0]!) as string[];
      assert.deepEqual(
        argv.slice(0, 2),
        ['capability', 'compile'],
        'the endpoint invokes the declared compile-only operation'
      );
      assert.ok(argv.includes('hello-world'), 'the subject is the requested capability');
      assert.equal(argv.includes('--plan-only'), false, 'no retired plan-only flag is sent');
      assert.equal(argv.includes('observe'), false, 'the compile-only read is not an observation run');
      assert.ok(argv.includes('--namespace') && argv.includes('sidefx'), 'the namespace selects the declared capability');
      assert.equal(argv.includes('--trace'), false, 'the compile-only read is not an observation run');
    });
  } finally {
    delete process.env.CAPABILITY_GRAPH_ARGV_LOG;
  }
});

test('capability graph: unknown capability is 404 CAPABILITY_NOT_FOUND', async () => {
  await withHost('graph-token', [...DECLARED_SCOPES], async (base, auth) => {
    const response = await fetch(`${base}/v1/capabilities/unknown-capability/graph`, { headers: auth });
    assert.equal(response.status, 404);
    assert.equal(((await response.json()) as ErrorBody).error.code, 'CAPABILITY_NOT_FOUND');
  });
});

test('capability graph: a composition that cannot compile is 409 GRAPH_UNAVAILABLE with the declared cause', async () => {
  await withHost('graph-token', [...DECLARED_SCOPES], async (base, auth) => {
    const response = await fetch(`${base}/v1/capabilities/uncompiled-capability/graph`, { headers: auth });
    assert.equal(response.status, 409);
    const body = (await response.json()) as ErrorBody;
    assert.equal(body.error.code, 'GRAPH_UNAVAILABLE');
    assert.match(body.error.message, /did not compile/);
    assert.match(body.error.details?.reason ?? '', /CAPABILITY_PLAN_NOT_COMPILED/);
  });
});

test('capability graph: a silent compile is 409, never a fabricated or empty graph', async () => {
  await withHost('graph-token', [...DECLARED_SCOPES], async (base, auth) => {
    const response = await fetch(`${base}/v1/capabilities/silent-capability/graph`, { headers: auth });
    assert.equal(response.status, 409);
    const body = (await response.json()) as ErrorBody;
    assert.equal(body.error.code, 'GRAPH_UNAVAILABLE');
    assert.match(body.error.message, /execution-graph-captured\.v1/);
  });
});

test('capability graph: an invalid capability identity is rejected before any child spawns', async () => {
  await withHost('graph-token', [...DECLARED_SCOPES], async (base, auth) => {
    const response = await fetch(`${base}/v1/capabilities/NotACapability/graph`, { headers: auth });
    assert.equal(response.status, 400);
    assert.equal(((await response.json()) as ErrorBody).error.code, 'INVALID_REQUEST');
  });
});

test('capability graph: the capability graph scope is required', async () => {
  await withHost('narrow-token', ['sda.runs.read'], async (base) => {
    const response = await fetch(`${base}/v1/capabilities/hello-world/graph`, {
      headers: { authorization: 'Bearer narrow-token' }
    });
    assert.equal(response.status, 403);
    assert.equal(((await response.json()) as ErrorBody).error.code, 'SCOPE_REQUIRED');
  });
});

test('capability graph: a compile that exceeds its bound is 504 GRAPH_TIMEOUT', async () => {
  await withHost(
    'graph-token',
    [...DECLARED_SCOPES],
    async (base, auth) => {
      const response = await fetch(`${base}/v1/capabilities/slow-capability/graph`, { headers: auth });
      assert.equal(response.status, 504);
      assert.equal(((await response.json()) as ErrorBody).error.code, 'GRAPH_TIMEOUT');
    },
    1000
  );
});
