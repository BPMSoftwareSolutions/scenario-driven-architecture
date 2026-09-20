// Native monotonic spans; activation and text belong to pinned shared SEJ.
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { loadTransformationProgram } from '../../../runtimes/node/semantic-transformation-program.mjs';
import { outputProgram } from './command-output.mjs';

const current = new AsyncLocalStorage();
let loaded;
export function timingProgram() {
  if (!loaded) {
    const root = new URL('../../../../../kernel/semantic-authority/consumer/', import.meta.url);
    const bundle = JSON.parse(fs.readFileSync(new URL('command-timing.sej.bundle.v1.json', root), 'utf8'));
    loaded = loadTransformationProgram(fs.readFileSync(new URL(bundle.authorityRef, root)),
      fs.readFileSync(new URL(bundle.profileRef, root)), bundle);
  }
  return loaded;
}
export function timingEnabled(positionals, trace = false, environment = false, help = false) {
  return timingProgram().execute('enabled', { positionals, trace, environment, help });
}
export function beginSpan(phase) { return current.getStore()?.owner.open(phase); }
export async function timed(phase, work) {
  const parent = current.getStore();
  if (!parent) return work();
  const span = new Span(parent.owner, phase, parent, parent.owner.elapsed());
  return current.run(span, async () => {
    span.owner.emit(span, 'started', 0, 0);
    try { return await work(); }
    catch (error) { span.status = 'failed'; throw error; }
    finally { span.close(); }
  });
}
export class CommandTimeline {
  constructor(writer, json = false, startup = 0, clock = () => performance.now(), { trace = false, environment = false, setting = null, capture = false } = {}) {
    Object.assign(this, { writer, capture, startup, clock, origin: clock(), sequence: 0, records: [], closed: false });
    this.presentation = outputProgram().execute('presentation', { json, trace, environment, setting });
  }
  elapsed() { return this.startup + this.clock() - this.origin; }
  open(phase, includeStartup = false) {
    const span = new Span(this, phase, current.getStore(), includeStartup ? 0 : this.elapsed());
    current.enterWith(span);
    this.emit(span, 'started', 0, 0);
    return span;
  }
  snapshot() { return structuredClone(this.records); }
  recordStartup() {
    const parent = current.getStore();
    this.emit(new Span(this, 'runtime-startup', parent, 0), 'completed', this.startup, this.startup);
    parent?.children.push([0, this.startup]);
  }
  emit(span, status, duration, exclusive) {
    if (this.closed) return;
    const round = n => Math.round(n * 1000) / 1000;
    const record = { observationType: 'command-timing.v1', clockDomain: 'kernel', processId: process.pid, spanId: span.id, parentSpanId: span.parent?.id ?? null,
      phase: span.phase, status, presentation: this.presentation, startedMilliseconds: round(span.start), elapsedMilliseconds: round(this.elapsed()),
      durationMilliseconds: round(duration), selfMilliseconds: round(exclusive) };
    if (status !== 'started') this.records.push(record);
    try {
      if (this.capture || this.presentation === 'machine') this.writer.write('SFX_TIMING ' + JSON.stringify(record) + '\n');
      const text = timingProgram().execute('render-console', record);
      if (text !== null) this.writer.write(text + '\n');
    }
    catch (error) { if (error.code !== 'EPIPE') throw error; }
  }
}
class Span {
  constructor(owner, phase, parent, start) {
    Object.assign(this, { owner, phase, parent, start, id: ++owner.sequence, children: [], closed: false, status: 'ended' });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    const end = this.owner.elapsed();
    let cursor = this.start, covered = 0;
    for (const [start, stop] of this.children.sort((a, b) => a[0] - b[0])) {
      const left = Math.max(cursor, start), right = Math.min(end, stop);
      covered += Math.max(0, right - left); cursor = Math.max(cursor, right);
    }
    this.parent?.children.push([this.start, end]);
    current.enterWith(this.parent);
    this.owner.emit(this, this.status, end - this.start, Math.max(0, end - this.start - covered));
    if (!this.parent) this.owner.closed = true;
  }
}
