// The resident delivery's transport: one closed sfx-command-delivery.v1
// envelope per UTF-8 line on standard input, one compact result line on
// standard output per envelope, in order. The pipe is the boundary: no
// listener, no token, no parallel envelopes. Line framing, the per-envelope
// timeout and the failure envelope are resolver-floor mechanics; a failure
// writes the same closed result the process delivery writes and terminates
// the process, and the host respawns it.
import { DELIVERY_TYPE } from './delivery-transport.mjs';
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

// observation: { processObservation, processSink, channel } of the process.
// Each envelope's observation is decided once, at admission, before its
// session begins (S1, S2). Its stream closes before every result or failure
// line the loop continues past; an exit leaves it open (S7).
export async function runResidentDelivery({ stdin, stdout, executeEnvelope, timeoutMs, teardown, observation = {} }) {
  let exitCode = 0;
  try {
    for await (const line of readResidentLines(stdin)) {
      if (line.trim().length === 0) continue;
      let result;
      let delivery;
      try {
        const envelope = parseResidentEnvelope(line);
        delivery = admitDeliveryObservation(envelope, observation);
        delivery.open();
        result = await withResidentTimeout(timeoutMs, () => executeEnvelope(envelope, delivery));
      } catch (error) {
        if (error?.code === 'EPIPE') return 0;
        const fatal = error instanceof ResidentDeliveryError || error?.fatal === true;
        if (!fatal) delivery?.close();
        stdout.write(`${failureEnvelopeLine(error)}\n`);
        if (fatal) {
          exitCode = error.exitCode ?? 4;
          break;
        }
        continue;
      }
      delivery.close();
      stdout.write(`${JSON.stringify(result)}\n`);
    }
  } catch (error) {
    if (error?.code === 'EPIPE') return 0;
    stdout.write(`${failureEnvelopeLine(error)}\n`);
    exitCode = error.exitCode ?? 4;
  } finally {
    try { await teardown?.(); }
    catch (error) { if (exitCode === 0) exitCode = error.exitCode ?? 4; }
  }
  return exitCode;
}
