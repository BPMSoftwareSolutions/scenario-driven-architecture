import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { declaredExecutionFacts } from '../src/authority.js';
import { clientReference, DECLARED_SCOPES } from '../src/auth.js';
import { EVENT_KEY_PRESERVED_FIELDS, type HostConfig } from '../src/config.js';
import { createHost } from '../src/server.js';
import { RunSupervisor, type RunRecord } from '../src/supervisor.js';

// The host side of the runtime-facts request: ingress capture at the admit-run
// boundary (R3), request-key reconciliation (R5), the lane envelope members
// (R6) and outcome honesty on the lane (R8). The vectors under
// conformance/corpus/runtime-facts/ are the specification; this suite drives
// the host's own declared surfaces and asserts what they return.

interface LaneEvent {
  eventId: string;
  cursor: number;
  at: string;
  recordedAt: string;
  kind: string;
  payload: unknown;
  occurredAt?: string;
  rootExecutionId?: string;
  admissionRef?: string;
}

interface EventPage {
  events: LaneEvent[];
  terminal: boolean;
  nextCursor: number;
}

interface RunBody {
  runId: string;
  admissionRef: string;
  state: string;
  replayed?: boolean;
  failure?: { code: string; message: string };
}

function buildHost(
  childScript: string,
  token: string,
  scopes: string[] = [...DECLARED_SCOPES],
  runTimeoutMs = 30000
): { host: ReturnType<typeof createHost>; supervisor: RunSupervisor } {
  const estateDir = mkdtempSync(join(tmpdir(), 'sda-runtime-facts-'));
  const cli = { estateDir, command: process.execPath, cwd: estateDir, baseArgs: ['-e', childScript] };
  const supervisor = new RunSupervisor({
    cli,
    outputByteCap: 1048576,
    eventPayloadByteBound: 4096,
    eventKeyPreservedFields: EVENT_KEY_PRESERVED_FIELDS,
    maxEvents: 1000,
    runTimeoutMs,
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
  return { host: createHost(config, supervisor), supervisor };
}

async function listen(host: ReturnType<typeof createHost>): Promise<string> {
  await new Promise<void>((resolve) => host.server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(host.server.address() as AddressInfo).port}`;
}

async function closeHost(host: ReturnType<typeof createHost>): Promise<void> {
  host.supervisor.close();
  host.server.closeAllConnections?.();
  await new Promise<void>((resolve) => host.server.close(() => resolve()));
}

async function waitForTerminal(record: RunRecord, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (record.state === 'completed' || record.state === 'failed') return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`run did not reach a terminal state within ${timeoutMs}ms`);
}

async function postRun(
  base: string,
  token: string,
  body: Record<string, unknown>,
  requestKey?: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${base}/v1/runs`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...(requestKey === undefined ? {} : { 'idempotency-key': requestKey })
    },
    body: JSON.stringify(body)
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function readPage(base: string, token: string, runId: string): Promise<EventPage> {
  const response = await fetch(`${base}/v1/runs/${runId}/events?after=0&limit=500`, {
    headers: { authorization: `Bearer ${token}` }
  });
  assert.equal(response.status, 200);
  return (await response.json()) as EventPage;
}

const plainChildScript = "console.log(JSON.stringify({ contractId: 'facts-output.v1', payload: { ok: true } }));";

function payloadOf(event: LaneEvent): Record<string, unknown> {
  assert.ok(event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload));
  return event.payload as Record<string, unknown>;
}

// The declared execution-ingress.v1 members: they ride flat as top-level
// scalars on the run.admitted payload, never nested under a capture object.
const INGRESS_MEMBERS = [
  'surface',
  'receiptRef',
  'authenticatedClientRef',
  'classification',
  'classificationBasis',
  'callerSuppliedLabel'
] as const;

const INGRESS_AUTHORITATIVE_MEMBERS: readonly string[] = [
  'surface',
  'receiptRef',
  'authenticatedClientRef',
  'classification',
  'classificationBasis'
];

test('admit-run authors the execution-ingress.v1 capture and emits its members flat on the admission payload', async () => {
  const token = 'facts-token';
  const { host, supervisor } = buildHost(plainChildScript, token);
  const base = await listen(host);
  try {
    const label = 'label:trusted-estate-console';
    const submitted = await postRun(base, token, {
      object: 'capability',
      operation: 'observe',
      subject: 'facts-capability',
      input: {},
      callerSuppliedLabel: label
    });
    assert.equal(submitted.status, 202);
    const run = submitted.body as unknown as RunBody;
    assert.equal(typeof run.runId, 'string');
    assert.equal(run.admissionRef, `urn:sda-api:run-event:${run.runId}:1`);

    const page = await readPage(base, token, run.runId);
    const admission = page.events[0]!;
    assert.equal(admission.cursor, 1);
    assert.equal(admission.kind, 'run.admitted');
    assert.equal(admission.eventId, run.admissionRef);
    assert.equal(admission.admissionRef, run.admissionRef);
    const payload = payloadOf(admission);
    assert.equal(payload.kind, 'admission');
    assert.equal(Object.hasOwn(payload, 'capture'), false, 'no nested capture object rides the payload');
    assert.deepEqual(
      Object.keys(payload).sort(),
      [
        'authenticatedClientRef',
        'callerSuppliedLabel',
        'classification',
        'classificationBasis',
        'kind',
        'object',
        'operation',
        'receiptRef',
        'subject',
        'surface'
      ],
      'the payload carries the six declared execution-ingress.v1 members flat and no nested capture object'
    );
    for (const member of INGRESS_MEMBERS) {
      assert.ok(Object.hasOwn(payload, member), `the payload carries ${member} flat`);
    }
    assert.equal(payload.surface, declaredExecutionFacts().ingressSurface);
    assert.equal(payload.classification, 'AUTHORITATIVE_CAPTURE');
    assert.equal(payload.authenticatedClientRef, clientReference(token));
    assert.equal(payload.receiptRef, run.admissionRef, 'an authoritative capture carries the admission receipt');
    assert.equal(payload.callerSuppliedLabel, label);
    assert.equal(typeof payload.classificationBasis, 'string');
    assert.ok((payload.classificationBasis as string).length > 0);
    for (const member of INGRESS_AUTHORITATIVE_MEMBERS) {
      assert.notEqual(payload[member], label, `the caller's label never rides ${member}`);
    }
    assert.ok(!JSON.stringify({ ...payload, callerSuppliedLabel: null }).includes(label));
  } finally {
    await closeHost(host);
  }
});

test('classification is authored from the capture: caller-supplied and uncaptured calls are never upgraded', async () => {
  const { host, supervisor } = buildHost(plainChildScript, 'facts-token');
  try {
    const request = { object: 'capability', operation: 'observe', subject: 'labels-capability', input: {} };
    const captured = supervisor.admit(request, {
      ingress: { authenticatedClientRef: 'client:captured-1', callerSuppliedLabel: 'label:also-supplied' }
    });
    const claimed = supervisor.admit(request, { ingress: { callerSuppliedLabel: 'label:trusted-estate-console' } });
    const uncaptured = supervisor.admit(request);
    const ingressOf = (record: RunRecord): Record<string, unknown> =>
      payloadOf(record.buffer.list()[0]! as unknown as LaneEvent);

    for (const record of [captured.record, claimed.record, uncaptured.record]) {
      const payload = ingressOf(record);
      assert.equal(Object.hasOwn(payload, 'capture'), false, 'no nested capture object rides the admission payload');
      for (const member of INGRESS_MEMBERS) {
        assert.ok(Object.hasOwn(payload, member), `the admission payload carries ${member} flat`);
      }
    }

    const authoritative = ingressOf(captured.record);
    assert.equal(authoritative.classification, 'AUTHORITATIVE_CAPTURE');
    assert.equal(authoritative.authenticatedClientRef, 'client:captured-1');
    assert.equal(authoritative.receiptRef, captured.record.admissionRef);
    assert.equal(authoritative.callerSuppliedLabel, 'label:also-supplied', 'the label stays in its own member');
    assert.equal(authoritative.surface, declaredExecutionFacts().ingressSurface);

    const callerSupplied = ingressOf(claimed.record);
    assert.equal(callerSupplied.classification, 'CALLER_SUPPLIED');
    assert.equal(callerSupplied.authenticatedClientRef, null);
    assert.equal(callerSupplied.receiptRef, null, 'no authoritative capture, no authoritative receipt');
    assert.equal(callerSupplied.callerSuppliedLabel, 'label:trusted-estate-console');
    assert.equal(callerSupplied.surface, declaredExecutionFacts().ingressSurface);
    for (const member of INGRESS_AUTHORITATIVE_MEMBERS) {
      assert.notEqual(
        callerSupplied[member],
        'label:trusted-estate-console',
        `the caller's label never rides ${member}`
      );
    }
    assert.ok(!JSON.stringify({ ...callerSupplied, callerSuppliedLabel: null }).includes('label:trusted-estate-console'));

    const unknown = ingressOf(uncaptured.record);
    assert.equal(unknown.classification, 'UNKNOWN');
    assert.equal(unknown.authenticatedClientRef, null);
    assert.equal(unknown.receiptRef, null);
    assert.equal(unknown.callerSuppliedLabel, null);
    assert.ok((unknown.classificationBasis as string).length > 0);
  } finally {
    await closeHost(host);
  }
});

test('request-key reconciliation: a lost response reconciles to one execution, never two', async () => {
  const token = 'key-token';
  const { host, supervisor } = buildHost(plainChildScript, token);
  const base = await listen(host);
  try {
    const body = { object: 'capability', operation: 'observe', subject: 'reconcile-capability', input: { ask: 'now' } };
    const lost = await postRun(base, token, body, 'request-key:reconcile-1');
    assert.equal(lost.status, 202);
    const runId = lost.body.runId as string;
    assert.equal(supervisor.runCount, 1);

    // The explicit same-key retry replays the earlier admitted run.
    const retry = await postRun(base, token, body, 'request-key:reconcile-1');
    assert.equal(retry.status, 202);
    assert.equal(retry.body.runId, runId);
    assert.equal(retry.body.replayed, true);
    assert.equal(supervisor.runCount, 1, 'the replay admits no second execution');

    // The run resource answers the request-key reconciliation with the admission receipt.
    const runResponse = await fetch(`${base}/v1/runs/${runId}`, { headers: { authorization: `Bearer ${token}` } });
    const run = (await runResponse.json()) as RunBody;
    assert.equal(run.admissionRef, `urn:sda-api:run-event:${runId}:1`);

    const page = await readPage(base, token, runId);
    assert.equal(page.events.filter((event) => event.kind === 'run.admitted').length, 1, 'exactly one admission fact');

    // A divergent same-key retry is refused and admits nothing.
    const divergent = await postRun(
      base,
      token,
      { ...body, input: { ask: 'different' } },
      'request-key:reconcile-1'
    );
    assert.equal(divergent.status, 400);
    assert.equal((divergent.body.error as { code: string }).code, 'IDEMPOTENCY_KEY_CONFLICT');
    assert.equal(supervisor.runCount, 1, 'the divergent retry never resubmits automatically');

    // A fresh key is a fresh execution.
    const fresh = await postRun(base, token, body, 'request-key:reconcile-2');
    assert.equal(fresh.body.replayed, undefined);
    assert.notEqual(fresh.body.runId, runId);
    assert.equal(supervisor.runCount, 2);
  } finally {
    await closeHost(host);
  }
});

test('lane facts carry recordedAt, the passed-through occurredAt, rootExecutionId and admissionRef', async () => {
  const token = 'envelope-token';
  const digest = `sha256:${'a'.repeat(64)}`;
  const root = 'execution:graph:facts';
  const child = 'nested:execution:graph:facts:cell:invoke:1';
  const script = [
    "const root = 'execution:graph:facts';",
    "const child = 'nested:execution:graph:facts:cell:invoke:1';",
    // The kernel producer stamps the envelope members beside the projection (kind, occurredAt).
    `const graph = { observationType: 'execution-graph-captured.v1', kind: 'activity', occurredAt: '2026-10-14T12:00:00.500Z', graphId: 'graph:facts', canonicalGraphDigest: '${digest}', rootExecutionId: root, cells: [], edges: [] };`,
    "console.error('SFX_OBSERVATION ' + JSON.stringify(graph));",
    "console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'cell-execution-testimony.v1', cellId: 'cell:root', rootExecutionId: root, observedAt: '2026-10-14T12:00:01.000Z', disposition: 'completed' }));",
    "console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'nested-capability-invocation.v1', capabilityId: 'child-capability', rootExecutionId: child, parentRootExecutionId: root, invokingCellId: 'cell:invoke', invokingCellExecutionId: 'execution:graph:facts:cell:invoke:1', observedAt: '2026-10-14T12:00:02.000Z' }));",
    "console.error('SFX_OBSERVATION ' + JSON.stringify({ observationType: 'cell-execution-testimony.v1', cellId: 'cell:child', rootExecutionId: child, occurredAt: '2026-10-14T12:00:03.000Z', disposition: 'completed' }));",
    "console.log(JSON.stringify({ contractId: 'facts-output.v1', payload: { ok: true } }));"
  ].join('\n');
  const { host, supervisor } = buildHost(script, token);
  try {
    const { record } = supervisor.admit({ object: 'capability', operation: 'observe', subject: 'facts-capability', input: {} });
    await waitForTerminal(record);
    assert.equal(record.state, 'completed', JSON.stringify(record.failure));
    const events = record.buffer.list();
    for (const event of events) {
      assert.equal(event.recordedAt, event.at, 'recordedAt is the host receipt instant');
      assert.match(event.recordedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    }

    const admission = events.find((event) => event.kind === 'run.admitted')!;
    assert.equal(admission.admissionRef, record.admissionRef);

    const marker = events.find((event) => event.kind === 'graph.captured')!;
    assert.equal(marker.rootExecutionId, root, 'the captured default root rides the marker');
    assert.equal(marker.admissionRef, record.admissionRef, "the run's admission is the default instance's admission");
    assert.equal(payloadOf(marker as unknown as LaneEvent).kind, 'activity');
    assert.equal(marker.occurredAt, '2026-10-14T12:00:00.500Z', "the producer's occurredAt is hoisted and passed through");
    assert.ok(record.graph, 'the capture is retained');
    assert.equal(Object.hasOwn(record.graph!, 'kind'), false, 'envelope members never enter the stored projection');
    assert.equal(Object.hasOwn(record.graph!, 'occurredAt'), false);
    assert.equal(record.graph!.graphId, 'graph:facts');

    const rootTestimony = events.find(
      (event) => event.kind === 'cell-execution-testimony.v1' && event.rootExecutionId === root
    )!;
    assert.equal(rootTestimony.occurredAt, '2026-10-14T12:00:01.000Z', 'observedAt passes through as occurredAt');
    assert.equal(rootTestimony.admissionRef, record.admissionRef);
    assert.equal(rootTestimony.recordedAt, rootTestimony.at);

    const nestedAdmission = events.find((event) => event.kind === 'nested-capability-invocation.v1')!;
    assert.equal(payloadOf(nestedAdmission as unknown as LaneEvent).kind, 'admission', 'the shared mapping names the record type');
    assert.equal(nestedAdmission.rootExecutionId, child);
    assert.equal(nestedAdmission.admissionRef, nestedAdmission.eventId, 'the admission fact carries its own identity');

    const childTestimony = events.find(
      (event) => event.kind === 'cell-execution-testimony.v1' && event.rootExecutionId === child
    )!;
    assert.equal(childTestimony.occurredAt, '2026-10-14T12:00:03.000Z', "the record's own occurredAt is preferred");
    assert.equal(childTestimony.admissionRef, nestedAdmission.eventId, 'the child fact resolves to its own admission');
    assert.equal(payloadOf(childTestimony as unknown as LaneEvent).kind, 'testimony');

    const exited = events.find((event) => event.kind === 'run.exited')!;
    assert.equal(payloadOf(exited as unknown as LaneEvent).kind, 'activity');
    assert.equal(exited.rootExecutionId, root);
    assert.equal(exited.admissionRef, record.admissionRef);
  } finally {
    await closeHost(host);
  }
});

test('run.exited classifies per the shared mapping: process mechanics are never outcomes', async () => {
  // A non-zero exit without a declared error record is not a failure fact.
  const exitOnly = buildHost('process.exit(3);', 'exit-token');
  try {
    const { record } = exitOnly.supervisor.admit({ object: 'capability', operation: 'observe', subject: 'c', input: {} });
    await waitForTerminal(record);
    assert.equal(record.state, 'failed');
    assert.equal(record.failure?.code, 'RUN_FAILED', 'the transport carries the exit condition');
    const exited = record.buffer.list().find((event) => event.kind === 'run.exited')!;
    assert.equal(payloadOf(exited as unknown as LaneEvent).kind, 'activity');
    assert.equal(Object.hasOwn(payloadOf(exited as unknown as LaneEvent), 'failure'), false);
    assert.equal(record.buffer.list().some((event) => payloadOf(event as unknown as LaneEvent).kind === 'failure'), false);
  } finally {
    await closeHost(exitOnly.host);
  }

  // The CLI's declared --json error record is declared failure evidence.
  const declaredScript =
    "console.error(JSON.stringify({ error: { code: 'SIDEFX_FAILURE', message: 'declared cause' } })); process.exit(1);";
  const declared = buildHost(declaredScript, 'declared-token');
  try {
    const { record } = declared.supervisor.admit({ object: 'capability', operation: 'observe', subject: 'c', input: {} });
    await waitForTerminal(record);
    assert.equal(record.state, 'failed');
    assert.deepEqual(record.failure, { code: 'SIDEFX_FAILURE', message: 'declared cause' });
    const exited = record.buffer.list().find((event) => event.kind === 'run.exited')!;
    assert.equal(payloadOf(exited as unknown as LaneEvent).kind, 'failure');
    assert.deepEqual(payloadOf(exited as unknown as LaneEvent).failure, { code: 'SIDEFX_FAILURE', message: 'declared cause' });
  } finally {
    await closeHost(declared.host);
  }

  // A missing return (exit 0, no declared result) emits no return and no failure fact.
  const missing = buildHost('', 'missing-token');
  try {
    const { record } = missing.supervisor.admit({ object: 'capability', operation: 'observe', subject: 'c', input: {} });
    await waitForTerminal(record);
    assert.equal(record.state, 'completed', 'the transport terminal state is unchanged');
    assert.equal(missing.supervisor.outputView(record).available, false, 'no declared result was captured');
    const kinds = record.buffer
      .list()
      .map((event) => payloadOf(event as unknown as LaneEvent).kind)
      .filter((kind): kind is string => typeof kind === 'string');
    assert.equal(kinds.includes('return'), false, 'a missing return is never a return fact');
    assert.equal(kinds.includes('failure'), false, 'a missing return establishes nothing about failure');
    const exited = record.buffer.list().find((event) => event.kind === 'run.exited')!;
    assert.equal(payloadOf(exited as unknown as LaneEvent).kind, 'activity');
  } finally {
    await closeHost(missing.host);
  }

  // A timeout is never an outcome: the transport reports RUN_TIMEOUT, the lane does not fail.
  const timed = buildHost('setInterval(() => {}, 1000);', 'timeout-token', [...DECLARED_SCOPES], 400);
  try {
    const { record } = timed.supervisor.admit({ object: 'capability', operation: 'observe', subject: 'c', input: {} });
    await waitForTerminal(record, 10000);
    assert.equal(record.state, 'failed');
    assert.equal(record.failure?.code, 'RUN_TIMEOUT');
    const exited = record.buffer.list().find((event) => event.kind === 'run.exited')!;
    assert.equal(payloadOf(exited as unknown as LaneEvent).kind, 'activity');
    assert.equal(Object.hasOwn(payloadOf(exited as unknown as LaneEvent), 'failure'), false);
    assert.equal(payloadOf(exited as unknown as LaneEvent).timedOut, true, 'the mechanic stays visible as a mechanic');
  } finally {
    await closeHost(timed.host);
  }
});
