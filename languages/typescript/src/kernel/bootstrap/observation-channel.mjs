// The kernel's observation channel (rules S11 and S12 of
// kernel/semantic-authority/execution/delivery-observation-sampling.semantic-authority.json):
// one bounded FIFO queue per process and one independent writer that drains it
// to the channel in order. Recording appends and returns; execution, results
// and the next envelope never wait for the writer. A record the full queue
// cannot take is refused and frames are always admitted. A line counts against
// the bounds from the moment it is queued until it has been written.
import fs from 'node:fs';
import { observationText } from './carried-line-fit.mjs';

const MACHINE_PREFIX = 'SFX_OBSERVATION ';

// A frame's machine line, written as it is.
export const machineLine = value => `${MACHINE_PREFIX}${JSON.stringify(value)}\n`;

// A record's machine line (resident delivery R7): a record another kernel
// could not carry is written as its identifying members, measured without the
// prefix; it then counts against the queue's bounds as written.
export const machineRecordLine = value => `${MACHINE_PREFIX}${observationText(JSON.stringify(value))}\n`;

export const DEFAULT_OBSERVATION_BOUNDS = Object.freeze({ queueEvents: 512, queueBytes: 1048576, drainDeadlineMs: 2000 });

const OBSERVATION_BOUND_RANGES = Object.freeze({
  queueEvents: [1, 100000], queueBytes: [64, 1073741824], drainDeadlineMs: [1, 60000]
});

// The observation channel's queue bounds are host data (rule S12): an absent
// member keeps its default; an unknown member, or one that is not an integer
// within its range, rejects the configuration.
export function observationBounds(declared) {
  if (declared === undefined) return undefined;
  if (declared === null || typeof declared !== 'object' || Array.isArray(declared)
    || !Object.keys(declared).every(key => Object.hasOwn(OBSERVATION_BOUND_RANGES, key)))
    throw new Error('RUNTIME_CONFIGURATION_REJECTED');
  const bounds = { ...DEFAULT_OBSERVATION_BOUNDS };
  for (const [key, [minimum, maximum]] of Object.entries(OBSERVATION_BOUND_RANGES)) {
    if (declared[key] === undefined) continue;
    if (!Number.isInteger(declared[key]) || declared[key] < minimum || declared[key] > maximum)
      throw new Error('RUNTIME_CONFIGURATION_REJECTED');
    bounds[key] = declared[key];
  }
  return Object.freeze(bounds);
}

// A writer on a file descriptor through libuv's threadpool: a full pipe holds
// a worker, never the event loop (process.stderr writes to a pipe synchronously
// on POSIX).
export function descriptorWriter(fd) {
  return line => new Promise(resolve => {
    const buffer = Buffer.from(line, 'utf8');
    const next = offset => fs.write(fd, buffer, offset, buffer.length - offset, null, (error, written) => {
      if (error || offset + written >= buffer.length) resolve();
      else next(offset + written);
    });
    next(0);
  });
}

export function createObservationChannel({ write, bounds = DEFAULT_OBSERVATION_BOUNDS } = {}) {
  const { queueEvents, queueBytes, drainDeadlineMs } = { ...DEFAULT_OBSERVATION_BOUNDS, ...bounds };
  const lines = [];
  const idle = [];
  let queued = 0;
  let queuedBytes = 0;
  let writing = false;
  let ended = false;
  let draining;
  const pump = async () => {
    if (writing) return;
    writing = true;
    while (lines.length > 0) {
      const { line, bytes } = lines[0];
      try { await write(line); }
      catch { /* Observation is not execution authority. */ }
      lines.shift();
      queued -= 1;
      queuedBytes -= bytes;
    }
    writing = false;
    for (const resolve of idle.splice(0)) resolve(true);
  };
  const enqueue = (line, frame) => {
    if (ended) return false;
    const bytes = Buffer.byteLength(line, 'utf8');
    if (!frame && (queued >= queueEvents || queuedBytes + bytes > queueBytes)) return false;
    lines.push({ line, bytes });
    queued += 1;
    queuedBytes += bytes;
    // The writer starts on a later turn, so recording never runs a write.
    if (!writing) setImmediate(pump);
    return true;
  };
  return Object.freeze({
    record: line => enqueue(line, false),
    frame: line => { enqueue(line, true); },
    // Ends the channel at process end: no further line is admitted and the
    // writer drains for at most the drain deadline, once however often it is
    // asked. Resolves false when lines remain.
    drain() {
      ended = true;
      draining ??= queued === 0 ? Promise.resolve(true) : new Promise(resolve => {
        const deadline = setTimeout(() => resolve(false), drainDeadlineMs);
        idle.push(drained => { clearTimeout(deadline); resolve(drained); });
      });
      return draining;
    }
  });
}
