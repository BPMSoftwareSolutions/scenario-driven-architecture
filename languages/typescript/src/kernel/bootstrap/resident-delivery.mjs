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
import { DELIVERY_TYPE, ENVELOPE_ID_MEMBER, ENVELOPE_ID_PATTERN } from './delivery-transport.mjs';
import { admitDeliveryObservation } from './delivery-observation.mjs';
import { admitDetachedRequest, deliveryScope } from './delivery-scope.mjs';

export const MAXIMUM_RESIDENT_LINE_BYTES = 8 * 1024 * 1024;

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
      throw new ResidentDeliveryError('INPUT_TOO_LARGE', 'A resident envelope line exceeds 8 MiB.', 2);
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
      throw new ResidentDeliveryError('INPUT_TOO_LARGE', 'A resident envelope line exceeds 8 MiB.', 2);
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

// A delay a closing kernel cancels: true when it elapsed, false when cancelled.
function cancellableDelay(ms, waits) {
  return new Promise(resolve => {
    const cancel = () => { clearTimeout(timer); waits.delete(cancel); resolve(false); };
    const timer = setTimeout(() => { waits.delete(cancel); resolve(true); }, ms);
    waits.add(cancel);
  });
}

export async function runResidentDelivery({ stdin, stdout, executeEnvelope, timeoutMs, teardown, observation = {},
  concurrentEnvelopes = 1, openSession, detachedDeliveries = 0, sdaRoot }) {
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
  let exitCode;

  // One envelope on its own session, pin and transaction (R3, R4). Its parts go
  // to the stream; a detached delivery has none. An untagged envelope's
  // timeout or protocol rejection ends the process, a tagged one's timeout fails
  // it alone, and a detached one's failures are its answer.
  const step = async (envelope, stream, kind) => {
    let delivery;
    let continuation;
    const admitted = [];
    const scope = {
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
      delivery = admitDeliveryObservation(envelope, observation);
      delivery.open();
      const result = await withResidentTimeout(timeoutMs,
        () => deliveryScope.run(scope, () => executeEnvelope(envelope, delivery, session)));
      delivery.close();
      giveBack(session);
      return { line: result, continuation, admitted };
    } catch (error) {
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
    const stream = { write: value => { sequence += 1; write(tagged(envelopeId, JSON.stringify({ sequence, part: value ?? null }))); return sequence; } };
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

  try {
    for await (const line of readResidentLines(stdin)) {
      if (exitCode !== undefined) break;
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
