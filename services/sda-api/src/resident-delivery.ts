import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { LineSplitter } from './observation.js';

/**
 * The resident delivery transport: one long-lived kernel process serving one
 * compact `sfx-command-delivery.v1` envelope per UTF-8 line on stdin and one
 * compact result line on stdout per envelope, in order. The pipe is the
 * boundary. The client serializes requests, matches responses FIFO, forwards
 * stderr lines to the caller's observation handling, kills the child on a
 * per-request timeout (RUN_TIMEOUT) and respawns it on the next request after
 * an exit.
 */
export interface ResidentEnvelope {
  deliveryType: string;
  operation: string;
  request: Record<string, unknown>;
}

export interface ResidentSendOptions {
  timeoutMs: number;
  onStderrLine?: (line: string) => void;
}

export interface ResidentDelivery {
  readonly pid: number | undefined;
  send(envelope: ResidentEnvelope, options: ResidentSendOptions): Promise<unknown>;
  close(): void;
}

export type ResidentChildFactory = (
  command: string,
  args: readonly string[],
  options: SpawnOptions
) => ChildProcess;

export interface ResidentDeliveryOptions {
  command: string;
  args: readonly string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  childFactory?: ResidentChildFactory;
}

export class ResidentDeliveryError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ResidentDeliveryError';
    this.code = code;
  }
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export class ResidentDeliveryClient implements ResidentDelivery {
  private readonly options: ResidentDeliveryOptions;
  private child?: ChildProcess;
  private stdoutSplitter = new LineSplitter();
  private stderrSplitter = new LineSplitter();
  private pending?: PendingRequest;
  private stderrHandler?: (line: string) => void;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: ResidentDeliveryOptions) {
    this.options = options;
  }

  get pid(): number | undefined {
    return this.child?.pid ?? undefined;
  }

  send(envelope: ResidentEnvelope, options: ResidentSendOptions): Promise<unknown> {
    const exchange = (): Promise<unknown> => this.exchange(envelope, options);
    const result = this.queue.then(exchange, exchange);
    // The chain survives a failed request so the next request still runs.
    this.queue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  close(): void {
    const pending = this.pending;
    this.pending = undefined;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(new ResidentDeliveryError('RUN_FAILED', 'The resident kernel delivery was closed.'));
    }
    this.stderrHandler = undefined;
    this.stopChild();
  }

  private exchange(envelope: ResidentEnvelope, options: ResidentSendOptions): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      if (this.pending) {
        reject(new ResidentDeliveryError('RESIDENT_BUSY', 'The resident kernel is already serving an envelope.'));
        return;
      }
      const child = this.child ?? this.startChild();
      if (child === undefined) {
        reject(new ResidentDeliveryError('RUN_SPAWN_FAILED', 'The resident kernel process could not be started.'));
        return;
      }
      this.stderrHandler = options.onStderrLine;
      const timer = setTimeout(() => {
        const pending = this.pending;
        this.pending = undefined;
        if (pending) {
          clearTimeout(pending.timer);
          pending.reject(new ResidentDeliveryError('RUN_TIMEOUT', `Run exceeded ${options.timeoutMs}ms.`));
        }
        this.stopChild();
      }, options.timeoutMs);
      this.pending = { resolve, reject, timer };
      child.stdin?.write(`${JSON.stringify(envelope)}\n`, (error) => {
        if (error) this.fail(new ResidentDeliveryError('RUN_SPAWN_FAILED', error.message));
      });
    });
  }

  private startChild(): ChildProcess | undefined {
    let child: ChildProcess;
    try {
      child = this.options.childFactory
        ? this.options.childFactory(this.options.command, [...this.options.args], this.spawnOptions())
        : spawn(this.options.command, [...this.options.args], this.spawnOptions());
    } catch {
      return undefined;
    }
    this.child = child;
    this.stdoutSplitter = new LineSplitter();
    this.stderrSplitter = new LineSplitter();
    child.stdout?.on('data', (chunk: Buffer) => {
      for (const line of this.stdoutSplitter.push(chunk.toString('utf8'))) this.consumeStdoutLine(line);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      for (const line of this.stderrSplitter.push(chunk.toString('utf8'))) this.stderrHandler?.(line);
    });
    child.stdin?.on('error', () => {
      /* A killed child's write pipe is expected to break. */
    });
    child.on('error', (error) => this.fail(new ResidentDeliveryError('RUN_SPAWN_FAILED', error.message)));
    child.on('close', (code) => this.closed(child, code));
    return child;
  }

  private consumeStdoutLine(line: string): void {
    if (line.length === 0) return;
    const pending = this.pending;
    if (!pending) return;
    this.pending = undefined;
    clearTimeout(pending.timer);
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      pending.reject(
        new ResidentDeliveryError('DELIVERY_PROTOCOL_REJECTED', 'The resident kernel wrote a result line that is not valid JSON.')
      );
      return;
    }
    pending.resolve(parsed);
  }

  private closed(child: ChildProcess, code: number | null): void {
    for (const line of this.stderrSplitter.flush()) this.stderrHandler?.(line);
    if (this.child === child) {
      this.child = undefined;
      this.stdoutSplitter = new LineSplitter();
      this.stderrSplitter = new LineSplitter();
    }
    const pending = this.pending;
    if (pending) {
      this.pending = undefined;
      clearTimeout(pending.timer);
      pending.reject(
        new ResidentDeliveryError('RUN_FAILED', `The resident kernel exited with code ${code === null ? 'null' : code}.`)
      );
    }
  }

  private fail(error: ResidentDeliveryError): void {
    const pending = this.pending;
    this.pending = undefined;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.stopChild();
  }

  private stopChild(): void {
    const child = this.child;
    this.child = undefined;
    if (!child) return;
    try {
      if (child.exitCode === null) child.kill();
    } catch {
      /* the child is already gone */
    }
  }

  private spawnOptions(): SpawnOptions {
    return {
      cwd: this.options.cwd,
      env: this.options.env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    };
  }
}

/**
 * The declared scenario output document of one resident result line. The
 * installed entry prints this document on stdout for the one-shot delivery; the
 * resident line wraps it in `{disposition, outcome}`. The mapping is the entry's
 * declared stdout policy: `outcome.result`, or the scheduler result's own
 * `outcome` member when the result carries cell or edge testimony.
 */
export function scenarioOutputOfResult(result: unknown): unknown {
  if (!isObject(result)) return undefined;
  const outcome = result.outcome;
  if (!isObject(outcome)) return outcome;
  const inner = outcome.result;
  if (!isObject(inner)) return inner;
  return Object.hasOwn(inner, 'cellTestimony') || Object.hasOwn(inner, 'edgeTestimony') ? inner.outcome : inner;
}

/**
 * The declared failure of one resident result line, or null when the line
 * carries a terminated delivery. The one-shot lane reports this failure on
 * stderr; the resident lane reports it on the result line.
 */
export function failureOfResult(result: unknown): { code: string; message: string } | null {
  if (!isObject(result)) return null;
  const error = isObject(result.error) ? result.error : undefined;
  const code =
    typeof result.errorCode === 'string' && result.errorCode.length > 0
      ? result.errorCode
      : typeof error?.code === 'string' && error.code.length > 0
        ? error.code
        : undefined;
  if (result.disposition !== 'failed' && code === undefined) return null;
  const message =
    typeof error?.message === 'string' && error.message.length > 0
      ? error.message
      : `The resident kernel failed with ${code ?? 'an undeclared failure'}.`;
  return { code: code ?? 'SIDEFX_FAILURE', message };
}
