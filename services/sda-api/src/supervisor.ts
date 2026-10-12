import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { RunBuffer } from './buffer.js';
import { buildObservationArgv, buildObservationEnvelope, declaredTraceObservationAltitudes, type EstateCli } from './estate.js';
import { GRAPH_CAPTURED_MARKER_KIND, GRAPH_CAPTURE_RECORD_KIND, parseGraphProjection } from './graph.js';
import { LineSplitter, parseCliErrorRecord, parseObservationLine, TIMING_PREFIX } from './observation.js';
import {
  failureOfResult,
  ResidentDeliveryClient,
  scenarioOutputOfResult,
  type ResidentDelivery
} from './resident-delivery.js';
import type { RunGraphProjection, RunOutputView, RunRequest, RunState } from './types.js';

export interface SupervisorOptions {
  cli: EstateCli;
  outputByteCap: number;
  eventPayloadByteBound: number;
  eventKeyPreservedFields?: readonly string[];
  maxEvents: number;
  runTimeoutMs: number;
  runRetention: number;
  env?: NodeJS.ProcessEnv;
  residentDelivery?: ResidentDelivery;
}

export interface RunRecord {
  runId: string;
  state: RunState;
  request: RunRequest;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  pid?: number;
  exitCode?: number | null;
  failure?: { code: string; message: string };
  output: { chunks: Buffer[]; bytes: number; overflow: boolean; byteCap: number };
  graph?: RunGraphProjection;
  graphs: Map<string, RunGraphProjection>;
  buffer: RunBuffer;
  child?: ChildProcess;
  timeout?: NodeJS.Timeout;
  timedOut?: boolean;
}

export interface AdmitResult {
  record: RunRecord;
  replayed: boolean;
}

export class RunSupervisor {
  private readonly runs = new Map<string, RunRecord>();
  private readonly idempotency = new Map<string, string>();
  private readonly options: SupervisorOptions;
  private readonly resident?: ResidentDelivery;
  private readonly observationAltitudes?: readonly string[];

  constructor(options: SupervisorOptions) {
    this.options = options;
    if (options.cli.deliveryType === 'resident') {
      this.observationAltitudes = declaredTraceObservationAltitudes();
      this.resident =
        options.residentDelivery ??
        new ResidentDeliveryClient({
          command: options.cli.command,
          args: options.cli.deliveryArgs ?? options.cli.baseArgs,
          cwd: options.cli.cwd,
          env: { ...(options.env ?? process.env), SIDEFX_OBSERVE: '1' }
        });
    }
  }

  get residentDelivery(): ResidentDelivery | undefined {
    return this.resident;
  }

  admit(request: RunRequest, idempotencyKey?: string): AdmitResult {
    if (idempotencyKey) {
      const existingId = this.idempotency.get(idempotencyKey);
      const existing = existingId ? this.runs.get(existingId) : undefined;
      if (existing) return { record: existing, replayed: true };
    }
    const runId = randomUUID();
    const record: RunRecord = {
      runId,
      state: 'admitted',
      request,
      createdAt: new Date().toISOString(),
      output: { chunks: [], bytes: 0, overflow: false, byteCap: this.options.outputByteCap },
      graphs: new Map<string, RunGraphProjection>(),
      buffer: new RunBuffer({
        runId,
        maxEvents: this.options.maxEvents,
        payloadByteBound: this.options.eventPayloadByteBound,
        ...(this.options.eventKeyPreservedFields === undefined
          ? {}
          : { keyPreservedFields: this.options.eventKeyPreservedFields }),
        producer: 'sda-api-host'
      })
    };
    this.runs.set(runId, record);
    if (idempotencyKey) this.idempotency.set(idempotencyKey, runId);
    record.buffer.append('run.admitted', {
      object: request.object,
      operation: request.operation,
      subject: request.subject,
      ...(request.namespace ? { namespace: request.namespace } : {})
    });
    this.spawn(record);
    this.pruneRuns();
    return { record, replayed: false };
  }

  get(runId: string): RunRecord | undefined {
    return this.runs.get(runId);
  }

  outputView(record: RunRecord): RunOutputView {
    return {
      available: record.output.bytes > 0 && !record.output.overflow,
      bytes: record.output.bytes,
      byteCap: record.output.byteCap,
      overflow: record.output.overflow
    };
  }

  outputText(record: RunRecord): string {
    return Buffer.concat(record.output.chunks).toString('utf8');
  }

  close(): void {
    for (const record of this.runs.values()) {
      if (record.timeout) clearTimeout(record.timeout);
      if (record.child && !record.endedAt) {
        try {
          record.child.kill();
        } catch {
          /* the child is already gone */
        }
      }
    }
    this.resident?.close();
  }

  private spawn(record: RunRecord): void {
    if (this.options.cli.deliveryType === 'resident') {
      this.spawnResident(record);
      return;
    }
    const { cli, runTimeoutMs, env } = this.options;
    const args = buildObservationArgv(cli, record.request);
    let child: ChildProcess;
    try {
      child = spawn(cli.command, args, {
        cwd: cli.cwd,
        env: { ...(env ?? process.env), SIDEFX_OBSERVE: '1' },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (error) {
      this.finish(record, null, (error as Error).message);
      return;
    }
    record.child = child;
    record.state = 'executing';
    record.startedAt = new Date().toISOString();
    record.pid = child.pid;
    record.buffer.append('run.started', { pid: child.pid ?? null });

    const splitter = new LineSplitter();
    child.stdout?.on('data', (chunk: Buffer) => this.consumeStdout(record, chunk));
    child.stderr?.on('data', (chunk: Buffer) => {
      for (const line of splitter.push(chunk.toString('utf8'))) this.consumeStderrLine(record, line);
    });
    child.on('error', (error) => this.finish(record, null, error.message));
    child.on('close', (code, signal) => {
      for (const line of splitter.flush()) this.consumeStderrLine(record, line);
      this.finish(record, code, undefined, signal ?? undefined);
    });

    record.timeout = setTimeout(() => {
      if (record.endedAt) return;
      record.timedOut = true;
      record.failure = { code: 'RUN_TIMEOUT', message: `Run exceeded ${runTimeoutMs}ms.` };
      try {
        record.child?.kill();
      } catch {
        /* the child is already gone */
      }
      setTimeout(() => this.finish(record, null), 2000).unref();
    }, runTimeoutMs);
  }

  private spawnResident(record: RunRecord): void {
    const resident = this.resident;
    const observationAltitudes = this.observationAltitudes;
    if (!resident || !observationAltitudes) {
      this.finish(record, null, 'The resident kernel delivery is not configured.');
      return;
    }
    let pending: Promise<unknown>;
    try {
      pending = resident.send(buildObservationEnvelope(record.request, observationAltitudes), {
        timeoutMs: this.options.runTimeoutMs,
        onStderrLine: (line) => this.consumeStderrLine(record, line)
      });
    } catch (error) {
      this.finish(record, null, (error as Error).message);
      return;
    }
    record.state = 'executing';
    record.startedAt = new Date().toISOString();
    record.pid = resident.pid;
    record.buffer.append('run.started', { pid: resident.pid ?? null });
    pending.then(
      (result) => this.finishResidentResult(record, result),
      (error: Error) => this.finishResidentFailure(record, error)
    );
  }

  private finishResidentResult(record: RunRecord, result: unknown): void {
    if (record.endedAt) return;
    const failure = failureOfResult(result);
    if (failure) {
      record.failure = failure;
      this.finish(record, null);
      return;
    }
    const output = scenarioOutputOfResult(result);
    this.consumeStdout(record, Buffer.from(`${output === undefined ? 'null' : JSON.stringify(output)}\n`, 'utf8'));
    this.finish(record, 0);
  }

  private finishResidentFailure(record: RunRecord, error: Error): void {
    if (record.endedAt) return;
    const code = (error as { code?: unknown }).code;
    if (code === 'RUN_TIMEOUT') {
      record.timedOut = true;
      record.failure = { code: 'RUN_TIMEOUT', message: error.message };
    } else {
      record.failure = {
        code: typeof code === 'string' && code.length > 0 ? code : 'RUN_FAILED',
        message: error.message
      };
    }
    this.finish(record, null);
  }

  private consumeStdout(record: RunRecord, chunk: Buffer): void {
    record.output.bytes += chunk.length;
    if (record.output.overflow) return;
    if (record.output.bytes <= record.output.byteCap) {
      record.output.chunks.push(chunk);
      return;
    }
    record.output.overflow = true;
    record.output.chunks = [];
  }

  private consumeStderrLine(record: RunRecord, line: string): void {
    if (line.length === 0) return;
    if (line.startsWith(TIMING_PREFIX)) return;
    const observation = parseObservationLine(line);
    if (observation) {
      if (observation.kind === GRAPH_CAPTURE_RECORD_KIND) {
        this.captureGraph(record, observation.payload);
        return;
      }
      record.buffer.append(observation.kind, observation.payload);
      return;
    }
    // The CLI's declared --json error record is the run's failure cause: it reaches the
    // experience through run state and run.exited. Every other native diagnostic is not an
    // event (authority hostScope.cliInvocation.streams.stderr) and stays in the host log.
    const failure = parseCliErrorRecord(line);
    if (failure) {
      record.failure ??= failure;
      return;
    }
    process.stderr.write(`[sda-api run ${record.runId}] ${line}\n`);
  }

  private captureGraph(record: RunRecord, payload: unknown): void {
    const parsed = parseGraphProjection(payload);
    if (!parsed.ok) {
      // A projection outside its declared contract never reaches the browser.
      record.buffer.append('observation.malformed', { kind: GRAPH_CAPTURE_RECORD_KIND, reason: parsed.reason });
      return;
    }
    const projection = parsed.projection;
    // One graph per root execution, immutable once captured: the run's parent
    // graph and each request-named nested child graph are retained side by
    // side, keyed by the declared rootExecutionId the kernel stamped. A
    // capture the record does not stamp (legacy) keys by graphId.
    const rootExecutionId = typeof projection.rootExecutionId === 'string' && projection.rootExecutionId.length > 0
      ? projection.rootExecutionId
      : projection.graphId;
    if (record.graphs.has(rootExecutionId)) return;
    record.graphs.set(rootExecutionId, projection);
    record.graph ??= projection;
    record.buffer.append(GRAPH_CAPTURED_MARKER_KIND, {
      graphId: projection.graphId,
      canonicalGraphDigest: projection.canonicalGraphDigest,
      ...(typeof projection.rootExecutionId === 'string' && projection.rootExecutionId.length > 0
        ? { rootExecutionId: projection.rootExecutionId }
        : {})
    });
  }

  graphFor(record: RunRecord, rootExecutionId?: string): RunGraphProjection | undefined {
    if (rootExecutionId === undefined) return record.graph;
    const byRoot = record.graphs.get(rootExecutionId);
    if (byRoot) return byRoot;
    return record.graph && (record.graph.rootExecutionId === rootExecutionId || record.graph.graphId === rootExecutionId)
      ? record.graph
      : undefined;
  }

  private finish(record: RunRecord, exitCode: number | null, spawnError?: string, signal?: string): void {
    if (record.endedAt) return;
    if (record.timeout) {
      clearTimeout(record.timeout);
      record.timeout = undefined;
    }
    record.endedAt = new Date().toISOString();
    record.exitCode = exitCode;
    if (spawnError) {
      record.state = 'failed';
      record.failure = { code: 'RUN_SPAWN_FAILED', message: spawnError };
    } else if (record.failure?.code === 'RUN_TIMEOUT') {
      record.state = 'failed';
    } else if (exitCode === 0) {
      record.state = 'completed';
    } else {
      record.state = 'failed';
      record.failure ??= {
        code: 'RUN_FAILED',
        message: `CLI child exited with code ${exitCode === null ? 'null' : exitCode}.`
      };
    }
    const startedAt = record.startedAt ? Date.parse(record.startedAt) : Date.now();
    record.buffer.append('run.exited', {
      exitCode,
      ...(signal ? { signal } : {}),
      ...(record.timedOut ? { timedOut: true } : {}),
      durationMs: Date.now() - startedAt,
      ...(record.failure ? { failure: record.failure } : {})
    });
  }

  private pruneRuns(): void {
    while (this.runs.size > this.options.runRetention) {
      let evicted: RunRecord | undefined;
      for (const record of this.runs.values()) {
        if (record.state === 'completed' || record.state === 'failed') {
          evicted = record;
          break;
        }
      }
      if (!evicted) return;
      this.runs.delete(evicted.runId);
      for (const [key, runId] of this.idempotency) {
        if (runId === evicted.runId) this.idempotency.delete(key);
      }
    }
  }
}
