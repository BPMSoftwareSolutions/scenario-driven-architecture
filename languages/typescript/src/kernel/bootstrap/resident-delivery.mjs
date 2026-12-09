// The resident delivery's transport: one closed sfx-command-delivery.v1
// envelope per UTF-8 line on standard input, one compact result line on
// standard output per envelope. The pipe is the boundary: no listener, no
// token. An envelope that carries the transport's envelope id is tagged:
// tagged envelopes run at once up to the declared bound, each on its own
// session, and each answer carries its id (resident delivery R2); an untagged
// envelope is served alone, in order. Line framing, the per-envelope timeout
// and the failure envelope are resolver-floor mechanics; a fatal failure
// writes the same closed result the process delivery writes and terminates
// the process, and the host respawns it.
import { DELIVERY_TYPE, ENVELOPE_ID_MEMBER, ENVELOPE_ID_PATTERN, OBSERVATION_MEMBER } from './delivery-transport.mjs';
import { admitDeliveryObservation } from './delivery-observation.mjs';
import { HOST_INVOCATION_REQUEST_SCHEMA, admitBySchema, admitDeliveryCrossings, admitDetachedRequest, deliveryScope }
  from './delivery-scope.mjs';
import { scenarioOutput } from '../../../runtimes/node/scenario-output.mjs';
import { Readable } from 'node:stream';
import { MAXIMUM_RESIDENT_LINE_BYTES, SDA_KERNEL_ROOT } from './runtime-configuration.mjs';

export { MAXIMUM_RESIDENT_LINE_BYTES };

export class ResidentDeliveryError extends Error {
  constructor(code, message, exitCode = 2) {
    super(message);
    this.name = 'ResidentDeliveryError';
    this.code = code;
    this.exitCode = exitCode;
  }
}

const errorRecord = error => ({
  code: error.code ?? 'SIDEFX_FAILURE',
  message: error.message,
  ...(error.details === undefined ? {} : { details: error.details })
});

export function failureEnvelopeLine(error) {
  const errorCode = error?.code ?? /^[A-Z][A-Z0-9_]+(?=:|$)/.exec(error?.message ?? '')?.[0] ?? 'SIDEFX_FAILURE';
  return JSON.stringify({ disposition: 'failed', errorCode, error: { ...errorRecord(error), code: errorCode } });
}

export function parseResidentEnvelope(text) {
  let envelope;
  try { envelope = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch (error) { throw new ResidentDeliveryError('DELIVERY_PROTOCOL_REJECTED', `Envelope must be valid JSON: ${error.message}`); }
  if (envelope === null || typeof envelope !== 'object' || Array.isArray(envelope)
    || envelope.deliveryType !== DELIVERY_TYPE)
    throw new ResidentDeliveryError('DELIVERY_PROTOCOL_REJECTED', `Expected a closed ${DELIVERY_TYPE} envelope.`);
  return envelope;
}

function stripByteOrderMark(line) {
  return line.length >= 3 && line[0] === 0xEF && line[1] === 0xBB && line[2] === 0xBF ? line.subarray(3) : line;
}

export async function* readResidentLines(input, { maximumBytes = MAXIMUM_RESIDENT_LINE_BYTES } = {}) {
  let buffer = Buffer.alloc(0);
  let first = true;
  const take = line => {
    const content = line.length > 0 && line[line.length - 1] === 0x0D ? line.subarray(0, -1) : line;
    const bounded = first ? stripByteOrderMark(content) : content;
    first = false;
    if (bounded.length > maximumBytes)
      throw new ResidentDeliveryError('INPUT_TOO_LARGE', `A resident envelope line exceeds ${maximumBytes} bytes.`, 2);
    return bounded.toString('utf8');
  };
  for await (const chunk of input) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    buffer = buffer.length === 0 ? bytes : Buffer.concat([buffer, bytes]);
    let newline;
    while ((newline = buffer.indexOf(0x0A)) >= 0) {
      const line = buffer.subarray(0, newline);
      buffer = buffer.subarray(newline + 1);
      yield take(line);
    }
    if (buffer.length > maximumBytes)
      throw new ResidentDeliveryError('INPUT_TOO_LARGE', `A resident envelope line exceeds ${maximumBytes} bytes.`, 2);
  }
  if (buffer.length > 0) yield take(buffer);
}

function withResidentTimeout(timeoutMs, work) {
  const running = work();
  running.catch(() => {});
  let timer;
  return Promise.race([running, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new ResidentDeliveryError('DELIVERY_TIMEOUT',
      `Delivery exceeded ${timeoutMs}ms; external effects may be incomplete.`, 4)), timeoutMs);
  })]).finally(() => clearTimeout(timer));
}

// The transport's envelope id: absent for an untagged envelope; a value that is
// not the transport's id shape is a protocol rejection.
const envelopeIdShape = new RegExp(ENVELOPE_ID_PATTERN);
function envelopeIdOf(envelope) {
  if (!Object.hasOwn(envelope, ENVELOPE_ID_MEMBER)) return undefined;
  const id = envelope[ENVELOPE_ID_MEMBER];
  if (typeof id === 'string' && envelopeIdShape.test(id)) return id;
  throw new ResidentDeliveryError('DELIVERY_PROTOCOL_REJECTED', "The envelope id is not the transport's envelope id.");
}

// A tagged answer carries its envelope id first.
function tagged(envelopeId, line) {
  if (envelopeId === undefined) return line;
  const { [ENVELOPE_ID_MEMBER]: _ignored, ...answer } = JSON.parse(line);
  return JSON.stringify({ [ENVELOPE_ID_MEMBER]: envelopeId, ...answer });
}

// observation: { processObservation, processSink, channel } of the process.
// Each envelope's observation is decided once, at admission, before its
// session begins (S1, S2). Its stream closes before every result or failure
// line the loop continues past; an exit leaves it open (S7). openSession
// creates one session per envelope in flight; executeEnvelope receives it.
// The envelope a detached delivery or a stream continuation runs as: the
// declared operation and request, with the transport's delivery type, and a
// stream continuation's envelope id (R4).
export function detachedEnvelope(declared, envelopeId) {
  return { deliveryType: DELIVERY_TYPE, operation: declared.operation, request: structuredClone(declared.request),
    ...(envelopeId === undefined ? {} : { [ENVELOPE_ID_MEMBER]: envelopeId }) };
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const coded = (code, message = code) => Object.assign(new Error(message), { code });

// The key of one host invocation (R5): the delivery's envelope id, none for an
// untagged delivery, and the invocation's sequence within the delivery.
const invocationKey = (envelopeId, sequence) => `${envelopeId === undefined ? '-' : `#${envelopeId}`}:${sequence}`;

// A host-invocation-answer.v1 line (R5): undefined for any other line; null
// when the line answers but names no invocation a well-formed answer could.
function invocationAnswerOf(line) {
  if (!line.includes('invocationAnswer')) return undefined;
  let value;
  try { value = JSON.parse(line.replace(/^\uFEFF/, '')); } catch { return undefined; }
  if (!object(value) || !Object.hasOwn(value, 'invocationAnswer')) return undefined;
  const answer = value.invocationAnswer;
  const envelopeId = value[ENVELOPE_ID_MEMBER];
  if (!object(answer) || !Number.isInteger(answer.sequence) || answer.sequence < 1 || !Object.hasOwn(answer, 'delivery')
    || (envelopeId !== undefined && typeof envelopeId !== 'string')
    || Object.keys(value).some(member => member !== 'invocationAnswer' && member !== ENVELOPE_ID_MEMBER)
    || Object.keys(answer).some(member => member !== 'sequence' && member !== 'delivery')) return null;
  return { key: invocationKey(envelopeId, answer.sequence), delivery: answer.delivery };
}

// The value a host invocation answers (R5): an answered delivery's declared
// scenario output, as an in-process nested delivery's; a failed delivery's code
// and message, unchanged; anything else is not a delivery.
function invocationValue(delivery) {
  if (object(delivery) && Object.hasOwn(delivery, 'outcome')) return scenarioOutput(delivery.outcome);
  if (object(delivery) && delivery.disposition === 'failed') {
    const code = typeof delivery.errorCode === 'string' && delivery.errorCode.length > 0 ? delivery.errorCode
      : object(delivery.error) && typeof delivery.error.code === 'string' && delivery.error.code.length > 0 ? delivery.error.code
        : undefined;
    if (code !== undefined) {
      const failure = coded(code, object(delivery.error) && typeof delivery.error.message === 'string' ? delivery.error.message : code);
      if (object(delivery.error) && delivery.error.details !== undefined) failure.details = delivery.error.details;
      throw failure;
    }
  }
  throw coded('HOST_INVOCATION_ANSWER_INVALID');
}

// The invocations that wait for their host's answer (R5). An answer resolves
// the one it names; one that ended with its delivery's bound is dropped. Once
// abandoned, at the end of the input or on a protocol rejection, every waiting
// invocation fails and no new one waits.
function hostInvocations() {
  const waiting = new Map();
  const ended = new Set();
  let abandoned = false;
  return {
    get abandoned() { return abandoned; },
    wait(key, owner) {
      return new Promise((resolve, reject) => {
        waiting.set(key, { resolve, reject, owner });
        owner.add(key);
      });
    },
    answer(key, delivery) {
      const held = waiting.get(key);
      if (held !== undefined) {
        waiting.delete(key);
        held.owner.delete(key);
        held.resolve(delivery);
        return 'answered';
      }
      return ended.has(key) ? 'dropped' : 'unknown';
    },
    end(owner, error) {
      for (const key of owner) {
        const held = waiting.get(key);
        if (held === undefined) continue;
        waiting.delete(key);
        ended.add(key);
        held.reject(error);
      }
      owner.clear();
    },
    abandon() {
      abandoned = true;
      for (const [key, held] of [...waiting]) {
        waiting.delete(key);
        held.owner.delete(key);
        held.reject(coded('HOST_INVOCATION_ABANDONED',
          'HOST_INVOCATION_ABANDONED: the invocation can no longer be answered.'));
      }
    }
  };
}

// The input lines in arrival order, read on their own so that a delivery that
// waits for its host's answer never stops the input being read (R5): an answer
// line is routed to the invocation it names at once; every other line queues for
// the loop, which serves envelopes exactly as before.
function inputQueue() {
  const items = [];
  let wake;
  return {
    push(item) { items.push(item); wake?.(); wake = undefined; },
    async next() {
      while (items.length === 0) await new Promise(resolve => { wake = resolve; });
      return items.shift();
    }
  };
}

// A delay a closing kernel cancels: true when it elapsed, false when cancelled.
function cancellableDelay(ms, waits) {
  return new Promise(resolve => {
    const cancel = () => { clearTimeout(timer); waits.delete(cancel); resolve(false); };
    const timer = setTimeout(() => { waits.delete(cancel); resolve(true); }, ms);
    waits.add(cancel);
  });
}

export async function runResidentDelivery({ stdin, stdout, executeEnvelope, timeoutMs, teardown, observation = {},
  concurrentEnvelopes = 1, openSession, detachedDeliveries = 0, sdaRoot,
  maximumEnvelopeLineBytes = MAXIMUM_RESIDENT_LINE_BYTES }) {
  const bound = Math.max(1, concurrentEnvelopes);
  const idle = [];
  const open = new Set();
  const rent = () => {
    if (idle.length > 0) return idle.pop();
    const session = openSession ? openSession() : undefined;
    if (session !== undefined) open.add(session);
    return session;
  };
  const giveBack = session => { if (session !== undefined) idle.push(session); };
  // An abandoned session is closed and never served again; its teardown waits
  // for nothing the loop still needs.
  const discard = session => {
    if (session === undefined) return;
    open.delete(session);
    Promise.resolve().then(() => session.close?.()).catch(() => {});
  };
  const write = line => stdout.write(`${line}\n`);
  const inFlight = new Map();
  const invocations = hostInvocations();
  let exitCode;

  // One envelope on its own session, pin and transaction (R3, R4). Its parts go
  // to the stream; a detached delivery has none. An untagged envelope's
  // timeout or protocol rejection ends the process, a tagged one's timeout fails
  // it alone, and a detached one's failures are its answer.
  const step = async (envelope, stream, kind) => {
    let delivery;
    let continuation;
    const admitted = [];
    const waiting = new Set();
    let crossings = [];
    const scope = {
      get crossings() { return crossings; },
      invoke: async declared => {
        admitBySchema(sdaRoot, HOST_INVOCATION_REQUEST_SCHEMA, declared, 'HOST_INVOCATION_REQUEST_INVALID');
        if (stream === undefined) throw new Error('HOST_INVOCATION_NOT_STREAMED');
        return invocationValue(await stream.invoke(declared, envelope, waiting));
      },
      writePart: value => {
        if (stream === undefined) throw new Error('DELIVERY_PART_NOT_STREAMED');
        return stream.write(value);
      },
      detach: declared => {
        admitDetachedRequest(sdaRoot, declared);
        if (declared.continues === 'stream') {
          if (stream === undefined) throw new Error('DETACHED_STREAM_NOT_OPEN');
          if (continuation !== undefined) throw new Error('DETACHED_STREAM_ALREADY_CONTINUED');
          continuation = declared;
          return { admitted: true, continues: 'stream' };
        }
        detached.admit();
        admitted.push(declared);
        return { admitted: true, continues: 'none' };
      }
    };
    const session = rent();
    try {
      // The delivery's declared crossings are admitted before any step runs (R6).
      crossings = admitDeliveryCrossings(sdaRoot, envelope.request);
      delivery = admitDeliveryObservation(envelope, observation);
      delivery.open();
      const result = await withResidentTimeout(timeoutMs,
        () => deliveryScope.run(scope, () => executeEnvelope(envelope, delivery, session)));
      delivery.close();
      giveBack(session);
      return { line: result, continuation, admitted };
    } catch (error) {
      // An invocation ends with its delivery: an answer that arrives later is dropped (R5).
      invocations.end(waiting, error);
      if (error?.code === 'EPIPE') return { exit: 0, admitted };
      const fatal = error instanceof ResidentDeliveryError || error?.fatal === true;
      if (!fatal) delivery?.close();
      if (fatal) discard(session); else giveBack(session);
      const timedOut = error?.code === 'DELIVERY_TIMEOUT';
      const ends = timedOut ? kind === 'untagged' : fatal && (kind !== 'detached' || error?.fatal === true);
      return { line: JSON.parse(failureEnvelopeLine(error)), admitted, exit: ends ? error.exitCode ?? 4 : undefined };
    }
  };

  // The detached deliveries held (R4): each runs as its own envelope after the
  // envelope that admitted it ended, optionally after its declared delay with
  // no session held. Its answer is the request input of its then delivery,
  // which runs in its place; it is never written to the host. Once closed, no
  // new delivery is admitted, waiting ones are dropped, and running ones answer.
  const detached = (() => {
    let held = 0;
    let closed = false;
    const running = new Set();
    const waits = new Set();
    const run = async declared => {
      try {
        if (declared.afterMs > 0 && !await cancellableDelay(declared.afterMs, waits)) return;
        let envelope = declared.envelope;
        let then = declared.then;
        while (true) {
          const outcome = await step(detachedEnvelope(envelope, undefined), undefined, 'detached');
          start(outcome.admitted);
          if (outcome.exit !== undefined) { exitCode ??= outcome.exit; return; }
          if (then === undefined || outcome.line === undefined) return;
          // The then delivery runs in this one's place, with its answer as input.
          envelope = { ...then, request: { ...structuredClone(then.request), input: outcome.line } };
          then = undefined;
        }
      } finally { held -= 1; }
    };
    const start = admitted => {
      for (const declared of admitted) {
        const task = run(declared).catch(() => {}).finally(() => running.delete(task));
        running.add(task);
      }
    };
    return {
      admit() {
        if (detachedDeliveries <= 0) throw new Error('DETACHED_DELIVERY_NOT_OFFERED');
        if (closed) throw new Error('DETACHED_DELIVERY_CLOSED');
        if (held >= detachedDeliveries) throw new Error('DETACHED_DELIVERY_BOUND_EXCEEDED');
        held += 1;
      },
      start,
      close() { closed = true; for (const cancel of [...waits]) cancel(); },
      async drain() { while (running.size > 0) await Promise.allSettled([...running]); }
    };
  })();

  // One delivery: its envelope, and every envelope its stream continues as. A
  // step that continues the stream withholds its own answer; the last step's
  // answer is the delivery's. A step's admitted deliveries start once its line
  // is written, so they run after it answered.
  const serve = async (envelope, envelopeId) => {
    let sequence = 0;
    let invocationSequence = 0;
    const stream = {
      write: value => { sequence += 1; write(tagged(envelopeId, JSON.stringify({ sequence, part: value ?? null }))); return sequence; },
      // One host invocation (R5): it waits before its line is written, so no
      // answer can precede it; its sequence counts across the stream's envelopes.
      invoke: (declared, current, owner) => {
        if (invocations.abandoned) throw coded('HOST_INVOCATION_ABANDONED',
          'HOST_INVOCATION_ABANDONED: the input has ended, so no answer can arrive.');
        invocationSequence += 1;
        const answered = invocations.wait(invocationKey(envelopeId, invocationSequence), owner);
        const invocationEnvelope = { deliveryType: DELIVERY_TYPE, operation: declared.envelope.operation,
          request: structuredClone(declared.envelope.request),
          ...(object(current) && Object.hasOwn(current, OBSERVATION_MEMBER)
            ? { [OBSERVATION_MEMBER]: structuredClone(current[OBSERVATION_MEMBER]) } : {}) };
        write(tagged(envelopeId, JSON.stringify({ invocation: { sequence: invocationSequence, language: declared.language,
          envelope: invocationEnvelope } })));
        return answered;
      }
    };
    let current = envelope;
    while (true) {
      const outcome = await step(current, stream, envelopeId === undefined ? 'untagged' : 'tagged');
      if (outcome.line === undefined) return outcome.exit;
      const continuation = outcome.line.disposition !== 'failed' ? outcome.continuation : undefined;
      if (continuation === undefined) write(tagged(envelopeId, JSON.stringify(outcome.line)));
      detached.start(outcome.admitted);
      if (outcome.exit !== undefined || continuation === undefined) return outcome.exit;
      if (continuation.afterMs > 0) await new Promise(done => setTimeout(done, continuation.afterMs));
      current = detachedEnvelope(continuation.envelope, envelopeId);
    }
  };
  const drain = async () => { await Promise.allSettled([...inFlight.values()]); return exitCode; };

  // The input is read on its own (R5): answer lines are routed at once, and the
  // end of the input, or an answer that names no invocation, abandons every
  // invocation that waits.
  const input = inputQueue();
  let reading = true;
  let stopped = false;
  (async () => {
    try {
      // A host that declares no line bound (null) bounds its requests by its own declarations.
      for await (const line of readResidentLines(stdin,
        { maximumBytes: maximumEnvelopeLineBytes === null ? Infinity : maximumEnvelopeLineBytes })) {
        if (stopped) return;
        const answer = invocationAnswerOf(line);
        if (answer === undefined) { input.push({ line }); continue; }
        if ((answer === null ? 'unknown' : invocations.answer(answer.key, answer.delivery)) === 'unknown') {
          invocations.abandon();
          input.push({ error: new ResidentDeliveryError('DELIVERY_PROTOCOL_REJECTED',
            'The invocation answer names no invocation that waits.') });
          return;
        }
      }
      invocations.abandon();
      input.push({ end: true });
    } catch (error) {
      invocations.abandon();
      input.push({ error });
    } finally { reading = false; }
  })();

  try {
    while (exitCode === undefined) {
      const item = await input.next();
      if (item.end === true) break;
      if (item.error !== undefined) throw item.error;
      const line = item.line;
      if (line.trim().length === 0) continue;
      let envelope;
      let envelopeId;
      try {
        envelope = parseResidentEnvelope(line);
        envelopeId = envelopeIdOf(envelope);
        if (envelopeId !== undefined && inFlight.has(envelopeId))
          throw new ResidentDeliveryError('DELIVERY_PROTOCOL_REJECTED', 'The envelope id names an envelope still in flight.');
      } catch (error) {
        await drain();
        write(failureEnvelopeLine(error));
        exitCode ??= error.exitCode ?? 2;
        break;
      }
      if (envelopeId === undefined) {
        if (await drain() !== undefined) break;
        exitCode ??= await serve(envelope, undefined);
        continue;
      }
      while (inFlight.size >= bound && exitCode === undefined) await Promise.race(inFlight.values());
      if (exitCode !== undefined) break;
      const id = envelopeId;
      inFlight.set(id, serve(envelope, id)
        .catch(error => { write(tagged(id, failureEnvelopeLine(error))); return 4; })
        .then(exit => { inFlight.delete(id); exitCode ??= exit; }));
    }
    await drain();
  } catch (error) {
    await drain();
    if (error?.code === 'EPIPE') return 0;
    write(failureEnvelopeLine(error));
    exitCode ??= error.exitCode ?? 4;
  } finally {
    // The loop serves no more input: no answer can arrive, and the input is
    // released, as leaving its reader released it before (R5).
    stopped = true;
    invocations.abandon();
    if (reading && typeof stdin?.destroy === 'function') stdin.destroy();
    // At the end of the input no new detached delivery is admitted; the ones
    // running answer, and the ones still waiting are dropped (R4).
    detached.close();
    await detached.drain();
    for (const session of open) discard(session);
    try { await teardown?.(); }
    catch (error) { if ((exitCode ?? 0) === 0) exitCode = error.exitCode ?? 4; }
  }
  return exitCode ?? 0;
}

// The resident loop over a host session (S5, S6): the loop owns the framing, the
// admission and the refusal envelopes; each envelope's work runs on its own
// session opened and settled around it, and the loop's end releases the
// provider. A refusal that carries an exit code ends the loop with it, after its
// failed line (the host marks it fatal by the code); any other refusal fails
// that envelope alone. `executor` is the delivery's work on the opened session.
export function serveResidentSession({ stdin, stdout, timeoutMs = 600000, executor, session, ...bounds }) {
  const executeEnvelope = async envelope => {
    const handle = await session.open();
    try { return await executor(envelope, handle); }
    catch (error) {
      if (Number.isInteger(error?.exitCode)) error.fatal = true;
      throw error;
    } finally { await session.settle(handle); }
  };
  return runResidentDelivery({ stdin, stdout, timeoutMs, executeEnvelope, teardown: () => session.close(),
    sdaRoot: SDA_KERNEL_ROOT, ...bounds });
}

// The loop's receipt at the JSON boundary: its exit, everything it wrote, and
// each written line parsed.
export async function residentSessionReceipt(stdinText, timeoutMs, executor, open, settle, close) {
  const session = { open, settle, close };
  const written = [];
  const exit = await serveResidentSession({ stdin: Readable.from([Buffer.from(stdinText ?? '', 'utf8')]),
    stdout: { write: text => { written.push(text); return true; } }, timeoutMs: timeoutMs ?? undefined, executor, session });
  const stdout = written.join('');
  return { exit, stdout, lines: stdout.split('\n').filter(line => line.length > 0).map(line => JSON.parse(line)) };
}
