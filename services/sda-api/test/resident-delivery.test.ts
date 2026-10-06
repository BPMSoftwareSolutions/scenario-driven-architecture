import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { AddressInfo } from 'node:net';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { DECLARED_SCOPES } from '../src/auth.js';
import { EVENT_KEY_PRESERVED_FIELDS, type HostConfig } from '../src/config.js';
import {
  buildCapabilityCompileEnvelope,
  buildObservationArgv,
  buildObservationEnvelope,
  COMMAND_DELIVERY_TYPE,
  declaredTraceObservationAltitudes,
  resolveEstateCli,
  type CommandEnvelope,
  type EstateCli
} from '../src/estate.js';
import {
  failureOfResult,
  ResidentDeliveryClient,
  ResidentDeliveryError,
  scenarioOutputOfResult,
  type ResidentDelivery,
  type ResidentEnvelope,
  type ResidentSendOptions
} from '../src/resident-delivery.js';
import { createHost } from '../src/server.js';
import { RunSupervisor, type RunRecord } from '../src/supervisor.js';

class FakeChild extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdin = new PassThrough();
  readonly pid = 4242;
  exitCode: number | null = null;
  killed = false;

  kill(): boolean {
    this.killed = true;
    this.exitCode = 0;
    this.emit('close', 0);
    return true;
  }
}

interface FakeSpawner {
  children: FakeChild[];
  requests: string[];
  factory: (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
}

function fakeSpawner(): FakeSpawner {
  const children: FakeChild[] = [];
  const requests: string[] = [];
  const factory = (): ChildProcess => {
    const child = new FakeChild();
    let carry = '';
    child.stdin.on('data', (chunk: Buffer) => {
      carry += chunk.toString('utf8');
      const lines = carry.split('\n');
      carry = lines.pop() ?? '';
      for (const line of lines) if (line.length > 0) requests.push(line);
    });
    children.push(child);
    return child as unknown as ChildProcess;
  };
  return { children, requests, factory };
}

function envelope(subject: string): ResidentEnvelope {
  return {
    deliveryType: COMMAND_DELIVERY_TYPE,
    operation: 'observe',
    request: { object: 'capability', verb: 'observe', subject }
  };
}

function clientFor(spawner: FakeSpawner): ResidentDeliveryClient {
  return new ResidentDeliveryClient({
    command: 'resident-kernel',
    args: ['--resident-envelopes', '--config', 'kernel-host.json'],
    cwd: process.cwd(),
    env: {},
    childFactory: spawner.factory
  });
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function residentCli(): EstateCli {
  const estateDir = mkdtempSync(join(tmpdir(), 'sda-resident-'));
  return {
    estateDir,
    command: 'resident-kernel',
    cwd: estateDir,
    deliveryType: 'resident',
    baseArgs: ['--config', 'kernel-host.json'],
    deliveryArgs: ['--resident-envelopes', '--config', 'kernel-host.json']
  };
}

class FakeResidentDelivery implements ResidentDelivery {
  readonly sends: Array<{ envelope: ResidentEnvelope; options: ResidentSendOptions }> = [];
  closed = false;
  readonly pid = 99;
  responder: (envelope: ResidentEnvelope, options: ResidentSendOptions) => Promise<unknown> = () =>
    Promise.resolve({ disposition: 'terminated', outcome: {} });

  send(envelope: ResidentEnvelope, options: ResidentSendOptions): Promise<unknown> {
    this.sends.push({ envelope, options });
    return this.responder(envelope, options);
  }

  close(): void {
    this.closed = true;
  }
}

function supervisorFor(cli: EstateCli, residentDelivery?: ResidentDelivery): RunSupervisor {
  return new RunSupervisor({
    cli,
    outputByteCap: 1048576,
    eventPayloadByteBound: 4096,
    eventKeyPreservedFields: EVENT_KEY_PRESERVED_FIELDS,
    maxEvents: 1000,
    runTimeoutMs: 30000,
    runRetention: 200,
    ...(residentDelivery === undefined ? {} : { residentDelivery })
  });
}

async function waitForTerminal(record: RunRecord, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (record.state === 'completed' || record.state === 'failed') return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`run did not reach a terminal state within ${timeoutMs}ms`);
}

test('resident client: two sequential requests receive two ordered responses from one process', async () => {
  const spawner = fakeSpawner();
  const client = clientFor(spawner);
  const first = client.send(envelope('first'), { timeoutMs: 1000 });
  const second = client.send(envelope('second'), { timeoutMs: 1000 });
  await tick();
  assert.equal(spawner.children.length, 1, 'the process is spawned lazily, once');
  assert.deepEqual(spawner.requests, [JSON.stringify(envelope('first'))], 'one request is in flight at a time');
  const child = spawner.children[0]!;
  child.stdout.write('\n');
  child.stdout.write(`${JSON.stringify({ disposition: 'terminated', outcome: { step: 'first' } })}\n`);
  assert.deepEqual(await first, { disposition: 'terminated', outcome: { step: 'first' } });
  await tick();
  assert.deepEqual(spawner.requests, [JSON.stringify(envelope('first')), JSON.stringify(envelope('second'))]);
  child.stdout.write(`${JSON.stringify({ disposition: 'terminated', outcome: { step: 'second' } })}\n`);
  assert.deepEqual(await second, { disposition: 'terminated', outcome: { step: 'second' } });
  assert.equal(spawner.children.length, 1, 'the resident process serves every envelope');
  client.close();
});

test('resident client: a request timeout kills the child and rejects with RUN_TIMEOUT', async () => {
  const spawner = fakeSpawner();
  const client = clientFor(spawner);
  const pending = client.send(envelope('slow'), { timeoutMs: 20 });
  await assert.rejects(
    pending,
    (error: unknown) =>
      error instanceof ResidentDeliveryError && error.code === 'RUN_TIMEOUT' && error.message === 'Run exceeded 20ms.'
  );
  assert.equal(spawner.children[0]!.killed, true, 'the timed-out child is killed');
  const next = client.send(envelope('next'), { timeoutMs: 1000 });
  await tick();
  assert.equal(spawner.children.length, 2, 'the next request respawns the killed process');
  spawner.children[1]!.stdout.write(`${JSON.stringify({ disposition: 'terminated', outcome: { ok: true } })}\n`);
  assert.deepEqual(await next, { disposition: 'terminated', outcome: { ok: true } });
  client.close();
});

test('resident client: a child exit rejects the in-flight request and the next request respawns', async () => {
  const spawner = fakeSpawner();
  const client = clientFor(spawner);
  const pending = client.send(envelope('first'), { timeoutMs: 1000 });
  await tick();
  const child = spawner.children[0]!;
  child.exitCode = 3;
  child.emit('close', 3);
  await assert.rejects(
    pending,
    (error: unknown) =>
      error instanceof ResidentDeliveryError && error.code === 'RUN_FAILED' && /exited with code 3/.test(error.message)
  );
  const next = client.send(envelope('second'), { timeoutMs: 1000 });
  await tick();
  assert.equal(spawner.children.length, 2, 'an exited process is respawned');
  spawner.children[1]!.stdout.write(`${JSON.stringify({ disposition: 'terminated', outcome: { ok: true } })}\n`);
  assert.deepEqual(await next, { disposition: 'terminated', outcome: { ok: true } });
  client.close();
});

test('resident client: stderr lines reach the active observation handling in order', async () => {
  const spawner = fakeSpawner();
  const client = clientFor(spawner);
  const lines: string[] = [];
  const pending = client.send(envelope('observed'), { timeoutMs: 1000, onStderrLine: (line) => lines.push(line) });
  await tick();
  spawner.children[0]!.stderr.write('SFX_OBSERVATION {"observationType":"delivery-phase"}\nSFX_TIMING {"phase":"native"}\n');
  spawner.children[0]!.stdout.write(`${JSON.stringify({ disposition: 'terminated', outcome: {} })}\n`);
  await pending;
  assert.deepEqual(lines, ['SFX_OBSERVATION {"observationType":"delivery-phase"}', 'SFX_TIMING {"phase":"native"}']);
  client.close();
});

test('resident client: close rejects the in-flight request and kills the process', async () => {
  const spawner = fakeSpawner();
  const client = clientFor(spawner);
  const pending = client.send(envelope('open'), { timeoutMs: 1000 });
  await tick();
  client.close();
  await assert.rejects(
    pending,
    (error: unknown) => error instanceof ResidentDeliveryError && error.code === 'RUN_FAILED'
  );
  assert.equal(spawner.children[0]!.killed, true);
});

test('resident client: a real spawned child serves ordered envelopes over the pipe', async () => {
  const script = [
    "const readline = require('node:readline');",
    "const rl = readline.createInterface({ input: process.stdin });",
    "rl.on('line', (line) => {",
    "  if (line.trim().length === 0) return;",
    "  const envelope = JSON.parse(line);",
    "  process.stderr.write('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'delivery-phase', subject: envelope.request.subject }) + '\\n');",
    "  process.stdout.write(JSON.stringify({ disposition: 'terminated', outcome: { subject: envelope.request.subject } }) + '\\n');",
    "});"
  ].join('\n');
  const client = new ResidentDeliveryClient({
    command: process.execPath,
    args: ['-e', script],
    cwd: process.cwd(),
    env: {}
  });
  try {
    const first = await client.send(envelope('first'), { timeoutMs: 10000 });
    assert.deepEqual(first, { disposition: 'terminated', outcome: { subject: 'first' } });
    assert.ok(typeof client.pid === 'number', 'the spawned resident process is observable');
    const second = await client.send(envelope('second'), { timeoutMs: 10000 });
    assert.deepEqual(second, { disposition: 'terminated', outcome: { subject: 'second' } });
  } finally {
    client.close();
  }
});

test('the resident result line maps to the declared scenario output and failure', () => {
  assert.deepEqual(
    scenarioOutputOfResult({
      disposition: 'terminated',
      outcome: { result: { cellTestimony: [{ cellId: 'cell:0' }], outcome: { contractId: 'hello.v1' } } }
    }),
    { contractId: 'hello.v1' }
  );
  assert.deepEqual(
    scenarioOutputOfResult({ disposition: 'terminated', outcome: { result: { graphId: 'graph:x', cells: [] } } }),
    { graphId: 'graph:x', cells: [] }
  );
  assert.deepEqual(
    failureOfResult({
      disposition: 'failed',
      errorCode: 'CAPABILITY_NOT_FOUND',
      error: { code: 'CAPABILITY_NOT_FOUND', message: 'no such capability' }
    }),
    { code: 'CAPABILITY_NOT_FOUND', message: 'no such capability' }
  );
  assert.equal(failureOfResult({ disposition: 'terminated', outcome: {} }), null);
});

const SAMPLE_CLI: EstateCli = {
  estateDir: process.cwd(),
  command: 'kernel',
  cwd: process.cwd(),
  deliveryType: 'process',
  baseArgs: ['--config', 'kernel-host.json'],
  deliveryArgs: ['--stdin-envelope', '--config', 'kernel-host.json']
};

test('the resident observe envelope carries every member the argv path carries', () => {
  const request = {
    object: 'capability',
    operation: 'observe',
    subject: 'say-hello-world',
    namespace: 'sidefx',
    input: { contractId: 'hello-world-request.v1', payload: { name: 'Sidney' } }
  };
  const argv = buildObservationArgv(SAMPLE_CLI, request);
  const envelope = buildObservationEnvelope(request, declaredTraceObservationAltitudes());
  const offset = SAMPLE_CLI.baseArgs.length;
  const [object, operation, subject] = argv.slice(offset, offset + 3);
  assert.equal(object, 'capability');
  assert.equal(operation, 'observe');
  assert.equal(subject, 'say-hello-world');
  assert.equal(argv[argv.indexOf('--namespace') + 1], 'sidefx');
  assert.equal(argv[argv.indexOf('--input-type') + 1], 'json');
  assert.equal(argv.includes('--json'), true);
  assert.equal(argv.includes('--trace'), true);
  assert.deepEqual(envelope, {
    deliveryType: COMMAND_DELIVERY_TYPE,
    operation,
    request: {
      object,
      verb: operation,
      subject,
      namespace: 'sidefx',
      input: JSON.parse(argv[argv.indexOf('--input') + 1]!),
      inputType: 'json',
      observationAltitudes: [...declaredTraceObservationAltitudes()]
    }
  });
});

test('the resident compile envelope carries every member the compile argv path carries', () => {
  const argv = [
    ...SAMPLE_CLI.baseArgs,
    'capability',
    'compile',
    'say-hello-world',
    '--namespace',
    'sidefx',
    '--input',
    '{}',
    '--input-type',
    'json',
    '--json'
  ];
  assert.equal(argv.includes('--json'), true);
  assert.equal(argv.includes('--trace'), false);
  assert.deepEqual(buildCapabilityCompileEnvelope('say-hello-world', 'sidefx'), {
    deliveryType: COMMAND_DELIVERY_TYPE,
    operation: 'compile',
    request: {
      object: 'capability',
      verb: 'compile',
      subject: 'say-hello-world',
      namespace: 'sidefx',
      input: {},
      inputType: 'json'
    }
  });
});

test('SDA_DELIVERY_ID selects the declared delivery; the default is database-memory', () => {
  const estateDir = mkdtempSync(join(tmpdir(), 'sda-delivery-'));
  writeFileSync(
    join(estateDir, 'sfx.config.json'),
    JSON.stringify({
      deliveries: {
        'database-memory': { type: 'process', command: 'kernel', cwd: '.', args: ['--stdin-envelope', '--config', 'kernel-host.json'] },
        'database-resident': { type: 'resident', command: 'kernel', cwd: '.', args: ['--resident-envelopes', '--config', 'kernel-host.json'] },
        untyped: { command: 'kernel', cwd: '.', args: ['--config', 'kernel-host.json'] }
      }
    })
  );
  const byDefault = resolveEstateCli({ SDA_ESTATE_DIR: estateDir });
  assert.equal(byDefault.deliveryType, 'process');
  assert.deepEqual(byDefault.baseArgs, ['--config', 'kernel-host.json']);
  const resident = resolveEstateCli({ SDA_ESTATE_DIR: estateDir, SDA_DELIVERY_ID: 'database-resident' });
  assert.equal(resident.deliveryType, 'resident');
  assert.deepEqual(resident.deliveryArgs, ['--resident-envelopes', '--config', 'kernel-host.json']);
  assert.deepEqual(resident.baseArgs, ['--config', 'kernel-host.json']);
  const untyped = resolveEstateCli({ SDA_ESTATE_DIR: estateDir, SDA_DELIVERY_ID: 'untyped' });
  assert.equal(untyped.deliveryType, 'process', 'a delivery without a declared type keeps the process path');
});

test('a resident run builds the observe envelope and maps the result line to state, output and lane events', async () => {
  const fake = new FakeResidentDelivery();
  fake.responder = (_envelope, options) => {
    options.onStderrLine?.(
      'SFX_OBSERVATION {"observationType":"cell-execution-testimony.v1","cellId":"cell:0","disposition":"completed"}'
    );
    return Promise.resolve({
      disposition: 'terminated',
      outcome: {
        capabilityId: 'say-hello-world',
        scenarioId: 'scenario',
        result: {
          cellTestimony: [{ cellId: 'cell:0' }],
          outcome: { contractId: 'hello-world-greeting.v1', payload: { message: 'Hello, World!' } }
        }
      }
    });
  };
  const supervisor = supervisorFor(residentCli(), fake);
  const request = { object: 'capability', operation: 'observe', subject: 'say-hello-world', input: {} };
  const { record } = supervisor.admit(request);
  await waitForTerminal(record);
  assert.equal(record.state, 'completed');
  assert.deepEqual(fake.sends[0]!.envelope, buildObservationEnvelope(request, declaredTraceObservationAltitudes()));
  assert.equal(
    supervisor.outputText(record).trimEnd(),
    JSON.stringify({ contractId: 'hello-world-greeting.v1', payload: { message: 'Hello, World!' } })
  );
  const kinds = record.buffer.list().map((event) => event.kind);
  assert.ok(kinds.includes('cell-execution-testimony.v1'), 'the observation lane carries the forwarded testimony');
  assert.ok(kinds.includes('run.exited'), 'the resident run reaches the declared run.exited terminal event');
  supervisor.close();
});

test('a resident result line that declares failure fails the run with the declared code', async () => {
  const fake = new FakeResidentDelivery();
  fake.responder = () =>
    Promise.resolve({
      disposition: 'failed',
      errorCode: 'CAPABILITY_INPUT_REQUIRED',
      error: { code: 'CAPABILITY_INPUT_REQUIRED', message: 'input required' }
    });
  const supervisor = supervisorFor(residentCli(), fake);
  const { record } = supervisor.admit({ object: 'capability', operation: 'observe', subject: 'say-hello-world', input: {} });
  await waitForTerminal(record);
  assert.equal(record.state, 'failed');
  assert.deepEqual(record.failure, { code: 'CAPABILITY_INPUT_REQUIRED', message: 'input required' });
  assert.equal(supervisor.outputView(record).bytes, 0);
  supervisor.close();
});

test('a resident request timeout fails the run with RUN_TIMEOUT', async () => {
  const fake = new FakeResidentDelivery();
  fake.responder = () => Promise.reject(new ResidentDeliveryError('RUN_TIMEOUT', 'Run exceeded 5ms.'));
  const supervisor = supervisorFor(residentCli(), fake);
  const { record } = supervisor.admit({ object: 'capability', operation: 'observe', subject: 'say-hello-world', input: {} });
  await waitForTerminal(record);
  assert.equal(record.state, 'failed');
  assert.equal(record.timedOut, true);
  assert.deepEqual(record.failure, { code: 'RUN_TIMEOUT', message: 'Run exceeded 5ms.' });
  supervisor.close();
});

test('a delivery with no type keeps the process argv path and leaves a resident delivery unused', async () => {
  const script = "console.log(JSON.stringify({ contractId: 'test-output.v1', payload: { ok: true } }));";
  const estateDir = mkdtempSync(join(tmpdir(), 'sda-process-unchanged-'));
  const cli: EstateCli = { estateDir, command: process.execPath, cwd: estateDir, baseArgs: ['-e', script] };
  const fake = new FakeResidentDelivery();
  const supervisor = supervisorFor(cli, fake);
  const { record } = supervisor.admit({ object: 'capability', operation: 'observe', subject: 'test-capability', input: {} });
  await waitForTerminal(record);
  assert.equal(record.state, 'completed');
  assert.equal(supervisor.outputText(record).trimEnd(), JSON.stringify({ contractId: 'test-output.v1', payload: { ok: true } }));
  assert.equal(fake.sends.length, 0, 'the resident delivery is never used when the type is absent');
  assert.equal(supervisor.residentDelivery, undefined, 'a process delivery does not adopt the injected resident client');
  supervisor.close();
});

test('the capability graph endpoint serves a resident compile result through the shared delivery', async () => {
  const digest = `sha256:${'c'.repeat(64)}`;
  const projection = {
    observationType: 'execution-graph-captured.v1',
    graphId: 'graph:hello-world',
    canonicalGraphDigest: digest,
    cells: [],
    edges: []
  };
  const fake = new FakeResidentDelivery();
  fake.responder = (envelope) => {
    if (envelope.request.subject === 'unknown-capability') {
      return Promise.resolve({
        disposition: 'failed',
        errorCode: 'CAPABILITY_NOT_FOUND',
        error: { code: 'CAPABILITY_NOT_FOUND', message: 'CAPABILITY_NOT_FOUND' }
      });
    }
    return Promise.resolve({
      disposition: 'terminated',
      outcome: { capabilityId: envelope.request.subject, scenarioId: 'scenario', result: projection }
    });
  };
  const cli = residentCli();
  const supervisor = supervisorFor(cli, fake);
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
    auth: { token: 'resident-token', grantedScopes: [...DECLARED_SCOPES] },
    cli
  };
  const host = createHost(config, supervisor);
  await new Promise<void>((resolve) => host.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(host.server.address() as AddressInfo).port}`;
  const auth = { authorization: 'Bearer resident-token' };
  try {
    const response = await fetch(`${base}/v1/capabilities/hello-world/graph?namespace=sidefx`, { headers: auth });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(response.headers.get('x-sda-graph-id'), 'graph:hello-world');
    assert.equal(response.headers.get('x-sda-graph-digest'), digest);
    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(body.graphId, 'graph:hello-world');
    assert.equal(body.canonicalGraphDigest, digest);
    assert.deepEqual(fake.sends[0]!.envelope, buildCapabilityCompileEnvelope('hello-world', 'sidefx'));
    assert.equal(fake.sends[0]!.envelope.operation, 'compile');

    const unknown = await fetch(`${base}/v1/capabilities/unknown-capability/graph`, { headers: auth });
    assert.equal(unknown.status, 404);
    assert.equal(((await unknown.json()) as { error: { code: string } }).error.code, 'CAPABILITY_NOT_FOUND');
    assert.deepEqual(fake.sends[1]!.envelope, buildCapabilityCompileEnvelope('unknown-capability', undefined));
    assert.equal(fake.closed, false, 'the host keeps the resident process between reads');
  } finally {
    host.supervisor.close();
    host.server.closeAllConnections?.();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
