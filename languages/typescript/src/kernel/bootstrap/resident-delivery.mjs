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
export async function runResidentDelivery({ stdin, stdout, executeEnvelope, timeoutMs, teardown, observation = {},
  concurrentEnvelopes = 1, openSession }) {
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

  const serve = async (envelope, envelopeId) => {
    let delivery;
    const session = rent();
    try {
      delivery = admitDeliveryObservation(envelope, observation);
      delivery.open();
      const result = await withResidentTimeout(timeoutMs, () => executeEnvelope(envelope, delivery, session));
      delivery.close();
      giveBack(session);
      write(tagged(envelopeId, JSON.stringify(result)));
      return undefined;
    } catch (error) {
      if (error?.code === 'EPIPE') return 0;
      const fatal = error instanceof ResidentDeliveryError || error?.fatal === true;
      if (!fatal) delivery?.close();
      if (fatal) discard(session); else giveBack(session);
      write(tagged(envelopeId, failureEnvelopeLine(error)));
      // A tagged envelope's timeout fails it alone: its session is abandoned and
      // its slot serves the next envelope.
      if (error?.code === 'DELIVERY_TIMEOUT' && envelopeId !== undefined) return undefined;
      return fatal ? error.exitCode ?? 4 : undefined;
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
    for (const session of open) discard(session);
    try { await teardown?.(); }
    catch (error) { if ((exitCode ?? 0) === 0) exitCode = error.exitCode ?? 4; }
  }
  return exitCode ?? 0;
}
