import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PassThrough, Readable } from 'node:stream';
import { detachedEnvelope, runResidentDelivery } from '../../src/kernel/bootstrap/resident-delivery.mjs';
import { ENVELOPE_ID_MEMBER } from '../../src/kernel/bootstrap/delivery-transport.mjs';
import { KERNEL_LANGUAGE } from '../../src/kernel/bootstrap/delivery-scope.mjs';
import { readNodeMechanicRegistry, resolveSchedulerProviders } from '../../src/kernel/bootstrap/mechanic-registry.mjs';
import { invokeRequestNamedCapability } from '../../runtimes/node/request-named-capability-invocation-provider.mjs';
import { sealTrustedInvocationContext, trustedInvocationRequestDigest, verifyTrustedInvocation }
  from '../../src/kernel/bootstrap/trusted-invocation-authority.mjs';

// Resident delivery R5 and R6, as every kernel replays them
// (conformance/corpus/resident-delivery/host-invocations.v1.json): a delivery
// has its host execute an invocation on a kernel of another language and waits
// for the answer while the kernel keeps reading its input; the answer is the
// step's value, a failed delivery fails the step with its code, and a declared
// crossing routes the request-named invocation through the host. A stand-in
// host answers each invocation line the kernel writes.

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const corpus = JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, 'conformance/corpus/resident-delivery/host-invocations.v1.json'), 'utf8'));

// $other: a language other than this producer's own (node: csharp).
const OTHER = { csharp: 'python', node: 'csharp', python: 'node' }[KERNEL_LANGUAGE];
const other = value => value === '$other' ? OTHER
  : Array.isArray(value) ? value.map(other)
    : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, other(item)]))
      : value;

const named = name => ({ operation: 'capability invoke', request: { object: 'capability', verb: 'invoke', subject: name } });
const CROSS_CONFIGURATION = { capabilityIdPath: 'capabilityId', requestPath: 'request', resultPath: 'result',
  authoritySource: 'DATABASE', lineageMode: 'retain-nested-execution' };

const detachRequest = action => ({ envelope: named(action.envelope),
  ...(action.continues === undefined ? {} : { continues: action.continues }),
  ...(action.afterMs === undefined ? {} : { afterMs: action.afterMs }),
  ...(action.then === undefined ? {} : { then: named(action.then) }) });

function inputEnvelope(item) {
  const envelope = detachedEnvelope(named(item.name), item.id);
  if (item.crossings !== undefined) envelope.request.crossings = other(item.crossings);
  if (item.observation !== undefined) envelope.observation = structuredClone(item.observation);
  return envelope;
}

function observed(line, member) {
  if (member === 'envelopeId') return line[ENVELOPE_ID_MEMBER] ?? null;
  if (member === 'envelope') return line.outcome?.envelope ?? null;
  return line[member] ?? null;
}

// One line, member for member; an invocation compares its sequence and
// language, its envelope's request subject, input and crossings, and its
// envelope's observation, and its envelope is an sfx-command-delivery.v1.
function lineMatches(expected, actual) {
  for (const [member, value] of Object.entries(expected)) {
    if (member === 'invocation') {
      const invocation = actual.invocation;
      if (invocation === undefined || invocation.envelope?.deliveryType !== 'sfx-command-delivery.v1') return false;
      if (invocation.sequence !== value.sequence || invocation.language !== other(value.language)) return false;
      if (invocation.envelope.request?.subject !== value.subject) return false;
      for (const [part, source] of [['input', invocation.envelope.request?.input], ['crossings', invocation.envelope.request?.crossings],
        ['observation', invocation.envelope.observation]]) {
        if (value[part] === undefined) continue;
        try { assert.deepEqual(source, other(value[part])); } catch { return false; }
      }
      continue;
    }
    try { assert.deepEqual(observed(actual, member), value); } catch { return false; }
  }
  return true;
}

// The stand-in host's answer to one invocation line, or undefined when it is silent.
function hostAnswer(spec, line) {
  if (spec === undefined || spec.silent === true) return undefined;
  const delivery = Object.hasOwn(spec, 'result') ? { disposition: 'terminated', outcome: { result: structuredClone(spec.result) } }
    : spec.failure !== undefined ? { disposition: 'failed', errorCode: spec.failure.code, error: { code: spec.failure.code, message: spec.failure.message } }
      : structuredClone(spec.delivery);
  return { ...(line[ENVELOPE_ID_MEMBER] === undefined ? {} : { [ENVELOPE_ID_MEMBER]: line[ENVELOPE_ID_MEMBER] }),
    invocationAnswer: { sequence: spec.sequence ?? line.invocation.sequence, delivery } };
}

for (const vector of corpus.vectors) {
  test(`resident host invocations: ${vector.vectorId}`, async () => {
    const providers = await resolveSchedulerProviders(REPOSITORY_ROOT, {});
    const part = providers['sda-kernel-delivery-part.v1'];
    const detach = providers['sda-kernel-detached-delivery.v1'];
    const invoke = providers['sda-kernel-host-invocation.v1'];
    const stdin = new PassThrough();
    stdin.on('error', () => {});
    const lines = [];
    const ran = [];
    const inputs = {};
    const received = {};
    let pending = '';
    let answering = 0;
    let closed = false;
    const closeAfter = vector.closeInputAfterLines ?? vector.expect.lines.length;
    const maybeClose = () => {
      if (closed || lines.length < closeAfter || answering > 0) return;
      closed = true;
      if (!stdin.destroyed) stdin.end();
    };
    const answer = line => {
      const reply = hostAnswer(vector.host?.[line.invocation.envelope.request.subject], line);
      if (reply === undefined) return;
      answering += 1;
      setTimeout(() => {
        answering -= 1;
        if (!stdin.destroyed && !stdin.writableEnded) stdin.write(JSON.stringify(reply) + '\n');
        maybeClose();
      }, vector.host[line.invocation.envelope.request.subject].afterMs ?? 0);
    };
    const stdout = { write: text => {
      pending += text;
      let end;
      while ((end = pending.indexOf('\n')) >= 0) {
        const line = JSON.parse(pending.slice(0, end));
        pending = pending.slice(end + 1);
        lines.push(line);
        if (line.invocation !== undefined) answer(line);
      }
      maybeClose();
      return true;
    } };
    stdin.write(vector.input.map(item => JSON.stringify(inputEnvelope(item)) + '\n').join(''));
    const exit = await runResidentDelivery({
      stdin,
      stdout,
      timeoutMs: vector.timeoutMs ?? 60000,
      concurrentEnvelopes: vector.concurrentEnvelopes ?? 1,
      detachedDeliveries: vector.detachedDeliveries ?? 0,
      sdaRoot: REPOSITORY_ROOT,
      openSession: () => ({ close: async () => {} }),
      executeEnvelope: async envelope => {
        const name = envelope.request.subject;
        ran.push(name);
        inputs[name] = envelope.request.input;
        received[name] ??= [];
        for (const action of vector.actions[name] ?? []) {
          if (Object.hasOwn(action, 'part')) await part(structuredClone(action.part), {});
          if (action.detach !== undefined) await detach(detachRequest(action.detach), {});
          if (action.invoke !== undefined) {
            const { outcomeValue } = await invoke({ language: other(action.invoke.language), envelope: named(action.invoke.envelope) }, {});
            received[name].push(outcomeValue);
          }
          if (action.invokeRaw !== undefined) received[name].push((await invoke(structuredClone(action.invokeRaw), {})).outcomeValue);
          if (action.cross !== undefined) {
            received[name].push(await invokeRequestNamedCapability(CROSS_CONFIGURATION,
              { capabilityId: action.cross.capability, request: structuredClone(action.cross.input) }, {}));
          }
        }
        return { disposition: 'terminated', outcome: { envelope: name } };
      }
    });

    assert.equal(exit, vector.expect.exit, JSON.stringify(lines));
    assert.equal(lines.length, vector.expect.lines.length, JSON.stringify(lines));
    if (vector.unordered === true) {
      const unmatched = [...lines];
      for (const expected of vector.expect.lines) {
        const index = unmatched.findIndex(actual => lineMatches(expected, actual));
        assert.ok(index >= 0, `no line matches ${JSON.stringify(expected)} in ${JSON.stringify(lines)}`);
        unmatched.splice(index, 1);
      }
    } else {
      vector.expect.lines.forEach((expected, index) =>
        assert.ok(lineMatches(expected, lines[index]), `line ${index}: expected ${JSON.stringify(expected)} observed ${JSON.stringify(lines[index])}`));
    }
    for (const [name, values] of Object.entries(vector.expect.received ?? {})) assert.deepEqual(received[name] ?? [], other(values), name);
    if (vector.expect.ran !== undefined) assert.deepEqual(ran, vector.expect.ran);
    for (const [name, input] of Object.entries(vector.expect.inputs ?? {}))
      for (const [member, value] of Object.entries(input)) assert.deepEqual(observed(inputs[name], member), value, `${name}: ${member}`);
  });
}

test('resident host invocations: outside a resident delivery the port refuses', async () => {
  const providers = await resolveSchedulerProviders(REPOSITORY_ROOT, {});
  await assert.rejects(providers['sda-kernel-host-invocation.v1']({ language: 'python', envelope: named('x') }, {}),
    error => error.message === 'HOST_INVOCATION_NOT_BOUND');
});

test('resident host invocations: the built-in registry binds the port by its overlay rule', async () => {
  const registry = await readNodeMechanicRegistry(REPOSITORY_ROOT);
  assert.ok(registry.overlayBindings.some(rule => rule.mechanicId === 'sda-kernel-host-invocation.v1'
    && rule.providerProfileId === 'sda-kernel-host-invocation.v1'));
});

test('resident host invocations: a crossing to this kernel\'s own language executes in-process', async () => {
  // R6: a crossing names a language other than the executing kernel's own; one
  // that names this kernel's own language is not a crossing. The carrier here
  // holds no session, so the in-process route reads authority through its own
  // reader, which this fixture carrier declares; no invocation line is written.
  const lines = [];
  let reads = 0;
  const exit = await runResidentDelivery({
    stdin: Readable.from([JSON.stringify({ ...detachedEnvelope(named('s'), 's'),
      request: { ...named('s').request, crossings: [{ capabilityId: 'x', language: KERNEL_LANGUAGE }] } }) + '\n']),
    stdout: { write: text => { lines.push(...text.trim().split('\n').map(line => JSON.parse(line))); return true; } },
    timeoutMs: 60000,
    sdaRoot: REPOSITORY_ROOT,
    openSession: () => ({ close: async () => {} }),
    executeEnvelope: async () => {
      await assert.rejects(invokeRequestNamedCapability(CROSS_CONFIGURATION, { capabilityId: 'x', request: {} },
        { readAuthority: async () => { reads += 1; throw new Error('IN_PROCESS_ROUTE'); } }),
      error => error.message === 'IN_PROCESS_ROUTE');
      return { disposition: 'terminated', outcome: { envelope: 's' } };
    }
  });
  assert.equal(exit, 0);
  assert.equal(reads, 1);
  assert.deepEqual(lines.map(line => line.invocation === undefined), [true]);
});

test('resident host invocations: a one-shot delivery that declares crossings is refused at entry', async () => {
  // R6: a declared crossing never falls back to executing in-process; a one-shot
  // delivery has no host to execute it.
  const { runKernelEntry } = await import('../../src/kernel/bootstrap/entry.mjs');
  let out = '';
  const exit = await runKernelEntry(['--stdin-envelope'], {
    stdin: Readable.from([JSON.stringify({ ...detachedEnvelope(named('x')),
      request: { ...named('x').request, crossings: [{ capabilityId: 'y', language: 'python' }] } })]),
    stdout: { write: text => { out += text; return true; } }, stderr: { write: () => true } });
  assert.equal(exit, 4);
  assert.equal(JSON.parse(out).errorCode, 'HOST_INVOCATION_NOT_BOUND');
});

test('resident host invocations: a crossing under a verified trusted context carries it narrowed to the crossed framing', async () => {
  // R6: the crossed request inherits the context exactly as an in-process nested
  // request does, its digest over every other member, crossings included, so the
  // executing kernel verifies it again. The stand-in host verifies it as that
  // kernel would.
  const channel = { channelKey: 'conformance-crossing-channel-key', keyId: 'conformance-crossing-channel', now: '2026-11-30T00:30:00.000Z' };
  const generation = 'snapshot:crossing-narrowing';
  const parentRequest = { subject: 's', input: {} };
  const claim = { contextRef: 'context:conformance:crossing', version: 'sda-trusted-invocation-authority.v1',
    subject: 'subject:conformance', session: 'session:conformance:crossing', issuer: 'https://identity.example.test',
    audience: 'sda-public-api', issuedAt: '2026-11-30T00:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z',
    scope: { namespace: null, capabilityId: 's', scenarioId: null, operation: 'invoke' },
    authority: { generation, requestDigest: trustedInvocationRequestDigest(parentRequest) },
    budgets: { effects: 2, steps: 10, timeMs: 60000 }, policy: { policyId: 'policy:conformance', revision: '1' },
    delegation: { scope: { namespace: null, capabilityId: ['s', 'x'], scenarioId: null, operation: 'invoke' },
      budgets: { effects: 1, steps: 5, timeMs: 30000 } } };
  const trustedContext = sealTrustedInvocationContext(claim, channel.channelKey, { keyId: channel.keyId });
  const trustedDecision = verifyTrustedInvocation({ trustedContext,
    framing: { namespace: null, capabilityId: 's', scenarioId: null, operation: 'invoke' },
    authority: { generation, requestDigest: claim.authority.requestDigest }, verification: channel });
  assert.equal(trustedDecision.disposition, 'allow');

  const crossings = [{ capabilityId: 'x', language: OTHER }];
  const stdin = new PassThrough();
  stdin.on('error', () => {});
  const lines = [];
  let carried;
  let received;
  let pending = '';
  stdin.write(JSON.stringify({ ...detachedEnvelope(named('s'), 's'), request: { ...named('s').request, crossings } }) + '\n');
  const exit = await runResidentDelivery({
    stdin,
    stdout: { write: text => {
      pending += text;
      let end;
      while ((end = pending.indexOf('\n')) >= 0) {
        const line = JSON.parse(pending.slice(0, end));
        pending = pending.slice(end + 1);
        lines.push(line);
        if (line.invocation !== undefined) {
          carried = structuredClone(line.invocation.envelope.request);
          stdin.write(JSON.stringify({ [ENVELOPE_ID_MEMBER]: 's', invocationAnswer: { sequence: line.invocation.sequence,
            delivery: { disposition: 'terminated', outcome: { result: 'crossed' } } } }) + '\n');
        } else stdin.end();
      }
      return true;
    } },
    timeoutMs: 60000,
    sdaRoot: REPOSITORY_ROOT,
    openSession: () => ({ close: async () => {} }),
    executeEnvelope: async () => {
      received = await invokeRequestNamedCapability(CROSS_CONFIGURATION, { capabilityId: 'x', request: { q: 1 } },
        { trustedContext, trustedDecision });
      return { disposition: 'terminated', outcome: { envelope: 's' } };
    }
  });

  assert.equal(exit, 0, JSON.stringify(lines));
  assert.deepEqual(received, { capabilityId: 'x', disposition: 'terminated', result: 'crossed' });
  const { trustedContext: inherited, ...crossedRequest } = carried;
  assert.deepEqual(crossedRequest, { object: 'capability', verb: 'invoke', subject: 'x', input: { q: 1 }, crossings });
  assert.equal(inherited.inheritedFrom, claim.contextRef);
  assert.deepEqual(inherited.scope, { namespace: null, capabilityId: 'x', scenarioId: null, operation: 'invoke' });
  assert.equal(inherited.authority.requestDigest, trustedInvocationRequestDigest(carried));
  // The executing kernel's gate admits the inherited context for the crossed framing.
  const executing = verifyTrustedInvocation({ trustedContext: inherited,
    framing: { namespace: null, capabilityId: 'x', scenarioId: null, operation: 'invoke' },
    authority: { generation, requestDigest: trustedInvocationRequestDigest(carried) }, verification: channel });
  assert.equal(executing.disposition, 'allow', JSON.stringify(executing));
  // The raw parent context would not admit the crossed framing.
  const raw = verifyTrustedInvocation({ trustedContext,
    framing: { namespace: null, capabilityId: 'x', scenarioId: null, operation: 'invoke' },
    authority: { generation, requestDigest: trustedInvocationRequestDigest(carried) }, verification: channel });
  assert.notEqual(raw.disposition, 'allow');
});

test('resident host invocations: an invocation asked for after the input ended fails at once and writes no line', async () => {
  // R5: the input has ended before the step asks, so no answer can arrive; the
  // invocation fails HOST_INVOCATION_ABANDONED at once and no invocation line is
  // written. A protocol rejection sets the same state.
  const stdin = new PassThrough();
  const lines = [];
  stdin.end(JSON.stringify(detachedEnvelope(named('s'), 's')) + '\n');
  const providers = await resolveSchedulerProviders(REPOSITORY_ROOT, {});
  const exit = await runResidentDelivery({
    stdin,
    stdout: { write: text => { lines.push(...text.trim().split('\n').map(line => JSON.parse(line))); return true; } },
    timeoutMs: 60000,
    sdaRoot: REPOSITORY_ROOT,
    openSession: () => ({ close: async () => {} }),
    executeEnvelope: async () => {
      await new Promise(done => setTimeout(done, 100));
      await providers['sda-kernel-host-invocation.v1']({ language: OTHER, envelope: named('x') }, {});
      return { disposition: 'terminated', outcome: { envelope: 's' } };
    }
  });
  assert.equal(exit, 0);
  assert.equal(lines.length, 1, JSON.stringify(lines));
  assert.equal(lines[0].invocation, undefined);
  assert.equal(lines[0].errorCode, 'HOST_INVOCATION_ABANDONED');
});
