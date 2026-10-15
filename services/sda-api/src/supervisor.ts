import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { declaredExecutionFacts } from './authority.js';
import { RunBuffer } from './buffer.js';
import { buildObservationArgv, buildObservationEnvelope, declaredTraceObservationAltitudes, type EstateCli } from './estate.js';
import { laneLifecycleKind, occurredAtOfPayload, payloadWithKind, recordKindOf } from './execution-facts.js';
import { GRAPH_CAPTURED_MARKER_KIND, GRAPH_CAPTURE_RECORD_KIND, parseGraphProjection } from './graph.js';
import { authorIngressCapture, type IngressEvidence } from './ingress.js';
import { LineSplitter, parseCliErrorRecord, parseObservationLine, TIMING_PREFIX } from './observation.js';
import {
  failureOfResult,
  ResidentDeliveryClient,
  scenarioOutputOfResult,
  type ResidentDelivery
} from './resident-delivery.js';
import type { LaneFactMembers, RunGraphProjection, RunOutputView, RunRequest, RunState } from './types.js';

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
  admissionRef: string;
  state: RunState;
  request: RunRequest;
  requestKey?: string;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  pid?: number;
  exitCode?: number | null;
  failure?: { code: string; message: string };
  declaredFailure?: { code: string; message: string };
  defaultRootExecutionId?: string;
  admissions: Map<string, string>;
  output: { chunks: Buffer[]; bytes: number; overflow: boolean; byteCap: number };
  graph?: RunGraphProjection;
  graphs: Map<string, RunGraphProjection>;
  buffer: RunBuffer;
  child?: ChildProcess;
  timeout?: NodeJS.Timeout;
  timedOut?: boolean;
}

export interface AdmitOptions {
  requestKey?: string;
  ingress?: IngressEvidence;
}

export interface AdmitResult {
  record: RunRecord;
  replayed: boolean;
}

/**
 * A same-key retry whose content diverges from the earlier admitted run. The
 * earlier admission is retained and no second execution is admitted; the
 * caller must reconcile against the known request key instead of resubmitting.
 */
export class RequestKeyConflictError extends Error {
  readonly requestKey: string;

  constructor(requestKey: string) {
    super(`Request key '${requestKey}' was already admitted with different content; no second execution is admitted.`);
    this.name = 'RequestKeyConflictError';
    this.requestKey = requestKey;
  }
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0
  );
  return `{${entries.map(([member, memberValue]) => `${JSON.stringify(member)}:${canonicalJson(memberValue)}`).join(',')}}`;
}

function stringMember(payload: unknown, member: string): string | undefined {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const value = (payload as Record<string, unknown>)[member];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export class RunSupervisor {
  private readonly runs = new Map<string, RunRecord>();
  private readonly requestKeys = new Map<string, string>();
  private readonly options: SupervisorOptions;
  private readonly resident?: ResidentDelivery;
  private readonly observationAltitudes?: readonly string[];
  private readonly ingressSurface: string;

  constructor(options: SupervisorOptions) {
    this.options = options;
    this.ingressSurface = declaredExecutionFacts().ingressSurface;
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

  get runCount(): number {
    return this.runs.size;
  }

  /**
   * Admit one explicit invocation. The request key (the client-known
   * reconciliation key) is retained mapped to the run's admissionRef: a replay
   * with the same content returns the earlier admitted run, a divergent
   * same-key retry is refused, and no path resubmits automatically. The
   * execution-ingress.v1 capture is authored from the evidence the ingress
   * actually holds and its members are emitted flat on the admission payload.
   */
  admit(request: RunRequest, options: AdmitOptions = {}): AdmitResult {
    const requestKey = options.requestKey;
    if (requestKey) {
      const existingId = this.requestKeys.get(requestKey);
      const existing = existingId ? this.runs.get(existingId) : undefined;
      if (existing) {
        if (canonicalJson(existing.request) === canonicalJson(request)) return { record: existing, replayed: true };
        throw new RequestKeyConflictError(requestKey);
      }
      if (existingId) this.requestKeys.delete(requestKey);
    }
    const runId = randomUUID();
    const buffer = new RunBuffer({
      runId,
      maxEvents: this.options.maxEvents,
      payloadByteBound: this.options.eventPayloadByteBound,
      ...(this.options.eventKeyPreservedFields === undefined
        ? {}
        : { keyPreservedFields: this.options.eventKeyPreservedFields }),
      producer: 'sda-api-host'
    });
    const admissionRef = buffer.nextEventId();
    const record: RunRecord = {
      runId,
      admissionRef,
      state: 'admitted',
      request,
      ...(requestKey === undefined ? {} : { requestKey }),
      createdAt: new Date().toISOString(),
      admissions: new Map<string, string>(),
      output: { chunks: [], bytes: 0, overflow: false, byteCap: this.options.outputByteCap },
      graphs: new Map<string, RunGraphProjection>(),
      buffer
    };
    this.runs.set(runId, record);
    if (requestKey) this.requestKeys.set(requestKey, runId);
    const capture = authorIngressCapture({ surface: this.ingressSurface, ...(options.ingress ?? {}) });
    // The admission fact is the authoritative capture's receipt: an
    // authoritative capture carries its own immutable lane identity; a
    // capture that attributed no client has no authoritative receipt.
    if (capture.classification === 'AUTHORITATIVE_CAPTURE') capture.receiptRef = admissionRef;
    const kind = laneLifecycleKind('run.admitted', { declaredFailure: false });
    // The execution-ingress.v1 members ride flat on the admission payload: the
    // kernel observation filter admits top-level scalars and declared shapes
    // only, so a block nested under `capture` would be dropped at the emission
    // seam, and declaring `capture` as a shape would classify it as an evidence
    // member under laneEvidenceSeparation and strip it from the lane anyway.
    // Each member is copied from the authored capture as its own scalar - null
    // where the contract allows null - never nested, never merged into any
    // other member.
    record.buffer.append(
      'run.admitted',
      {
        ...(kind === undefined ? {} : { kind }),
        object: request.object,
        operation: request.operation,
        subject: request.subject,
        ...(request.namespace ? { namespace: request.namespace } : {}),
        surface: capture.surface,
        receiptRef: capture.receiptRef,
        authenticatedClientRef: capture.authenticatedClientRef,
        classification: capture.classification,
        classificationBasis: capture.classificationBasis,
        callerSuppliedLabel: capture.callerSuppliedLabel
      },
      { admissionRef }
    );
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
    record.buffer.append('run.started', this.lifecyclePayload('run.started', { pid: child.pid ?? null }), {
      admissionRef: record.admissionRef
    });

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
    record.buffer.append('run.started', this.lifecyclePayload('run.started', { pid: resident.pid ?? null }), {
      admissionRef: record.admissionRef
    });
    pending.then(
      (result) => this.finishResidentResult(record, result),
      (error: Error) => this.finishResidentFailure(record, error)
    );
  }

  private finishResidentResult(record: RunRecord, result: unknown): void {
    if (record.endedAt) return;
    const failure = failureOfResult(result);
    if (failure) {
      // The resident result's declared failure is declared evidence: it is
      // the run's failure and classifies the lifecycle end as a failure fact.
      record.declaredFailure ??= failure;
      record.failure ??= failure;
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
      // Classify by the one shared mapping: the execution-fact kind rides as the payload's
      // `kind` member beside the record's own observationType. A record type the mapping does
      // not name stays unclassified (a mapping gap, never a guessed kind).
      const kind = recordKindOf(observation.kind);
      const payload = kind === undefined ? observation.payload : payloadWithKind(observation.payload, kind);
      const members = this.laneMembers(record, payload);
      if (kind === 'admission') {
        // The fact that admits the instance carries the instance's admissionRef and registers
        // it, so every later fact of that root resolves to its own admission.
        const admissionRef = record.buffer.nextEventId();
        const event = record.buffer.append(observation.kind, payload, { ...members, admissionRef });
        const rootExecutionId = stringMember(payload, 'rootExecutionId');
        if (rootExecutionId !== undefined) record.admissions.set(rootExecutionId, event.eventId);
        return;
      }
      record.buffer.append(observation.kind, payload, members);
      return;
    }
    // The CLI's declared --json error record is the run's declared failure cause: it reaches
    // the experience through run state and run.exited. Every other native diagnostic is not an
    // event (authority hostScope.cliInvocation.streams.stderr) and stays in the host log.
    const failure = parseCliErrorRecord(line);
    if (failure) {
      record.declaredFailure ??= failure;
      record.failure ??= failure;
      return;
    }
    process.stderr.write(`[sda-api run ${record.runId}] ${line}\n`);
  }

  /**
   * The envelope members the host holds for one lane fact: the producer's
   * occurredAt passed through, the record's own rootExecutionId where it
   * stamps one, and the admissionRef the host retained for that root. A member
   * the host does not hold stays absent and is read as a gap.
   */
  private laneMembers(record: RunRecord, payload: unknown): LaneFactMembers {
    const occurredAt = occurredAtOfPayload(payload);
    const rootExecutionId = stringMember(payload, 'rootExecutionId');
    const admissionRef = rootExecutionId === undefined ? undefined : record.admissions.get(rootExecutionId);
    return {
      ...(occurredAt === undefined ? {} : { occurredAt }),
      ...(rootExecutionId === undefined ? {} : { rootExecutionId }),
      ...(admissionRef === undefined ? {} : { admissionRef })
    };
  }

  private lifecyclePayload(event: string, members: Record<string, unknown>): Record<string, unknown> {
    const kind = laneLifecycleKind(event, { declaredFailure: false });
    return { ...(kind === undefined ? {} : { kind }), ...members };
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
    const stampedRoot =
      typeof projection.rootExecutionId === 'string' && projection.rootExecutionId.length > 0
        ? projection.rootExecutionId
        : undefined;
    const rootExecutionId = stampedRoot ?? projection.graphId;
    if (record.graphs.has(rootExecutionId)) return;
    const isParentGraph = record.graph === undefined;
    record.graphs.set(rootExecutionId, projection);
    record.graph ??= projection;
    if (stampedRoot !== undefined) {
      if (isParentGraph) record.defaultRootExecutionId ??= stampedRoot;
      if (!record.admissions.has(stampedRoot)) record.admissions.set(stampedRoot, record.admissionRef);
    }
    const admissionRef = stampedRoot === undefined ? undefined : record.admissions.get(stampedRoot);
    const occurredAt =
      typeof parsed.envelope.occurredAt === 'string' && parsed.envelope.occurredAt.length > 0
        ? parsed.envelope.occurredAt
        : undefined;
    record.buffer.append(
      GRAPH_CAPTURED_MARKER_KIND,
      {
        ...this.lifecyclePayload('graph.captured', {}),
        graphId: projection.graphId,
        canonicalGraphDigest: projection.canonicalGraphDigest,
        ...(stampedRoot === undefined ? {} : { rootExecutionId: stampedRoot })
      },
      {
        ...(occurredAt === undefined ? {} : { occurredAt }),
        ...(stampedRoot === undefined ? {} : { rootExecutionId: stampedRoot }),
        ...(admissionRef === undefined ? {} : { admissionRef })
      }
    );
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
    } else if (record.declaredFailure) {
      // Declared failure evidence is the run's failure, whatever the exit code.
      record.state = 'failed';
      record.failure ??= record.declaredFailure;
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
    // Classify the lifecycle end by the one shared mapping: a declared failure is the failure
    // fact; process exit, signal, timeout and disconnection are never outcomes, so without
    // declared failure evidence the end is activity - never a return and never a failure.
    const kind = laneLifecycleKind('run.exited', { declaredFailure: record.declaredFailure !== undefined });
    record.buffer.append(
      'run.exited',
      {
        ...(kind === undefined ? {} : { kind }),
        exitCode,
        ...(signal ? { signal } : {}),
        ...(record.timedOut ? { timedOut: true } : {}),
        durationMs: Date.now() - startedAt,
        ...(record.declaredFailure ? { failure: record.declaredFailure } : {})
      },
      {
        admissionRef: record.admissionRef,
        ...(record.defaultRootExecutionId === undefined ? {} : { rootExecutionId: record.defaultRootExecutionId })
      }
    );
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
      for (const [key, runId] of this.requestKeys) {
        if (runId === evicted.runId) this.requestKeys.delete(key);
      }
    }
  }
}
