import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { authorize } from './auth.js';
import { readCapabilityGraph } from './capability-graph.js';
import type { HostConfig } from './config.js';
import { RequestKeyConflictError, RunSupervisor, type RunRecord } from './supervisor.js';
import type { RunOutputView, RunRequest } from './types.js';

const CAPABILITY_IDENTITY = /^[a-z][a-z0-9.-]*$/;
const KIND_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
const IDEMPOTENCY_KEY_MAX = 128;
const CALLER_LABEL_MAX = 256;
const PAGE_LIMIT_DEFAULT = 100;
const PAGE_LIMIT_MAX = 500;
const STREAM_POLL_MS = 250;
const STREAM_KEEPALIVE_MS = 15000;
const SUBMISSION_MEMBERS = ['object', 'operation', 'subject', 'namespace', 'input', 'idempotencyKey', 'callerSuppliedLabel'] as const;

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface Route {
  method: string;
  pattern: RegExp;
  scopes: string[];
  handler: (
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    params: string[],
    authenticatedClientRef: string
  ) => void | Promise<void>;
}

export interface Host {
  server: Server;
  supervisor: RunSupervisor;
  config: HostConfig;
}

export function createHost(config: HostConfig, existingSupervisor?: RunSupervisor): Host {
  const supervisor =
    existingSupervisor ??
    new RunSupervisor({
      cli: config.cli,
      outputByteCap: config.outputByteCap,
      eventPayloadByteBound: config.eventPayloadByteBound,
      eventKeyPreservedFields: config.eventKeyPreservedFields,
      maxEvents: config.maxEvents,
      runTimeoutMs: config.runTimeoutMs,
      runRetention: config.runRetention
    });

  const routes: Route[] = [
    {
      method: 'POST',
      pattern: /^\/v1\/runs$/,
      scopes: ['sda.runs.submit'],
      handler: (req, res, url, params, authenticatedClientRef) =>
        admitRun(req, res, url, params, authenticatedClientRef)
    },
    {
      method: 'GET',
      pattern: /^\/v1\/runs\/([^/]+)$/,
      scopes: ['sda.runs.read'],
      handler: (req, res, _url, params) => readRun(res, params[0]!)
    },
    {
      method: 'GET',
      pattern: /^\/v1\/runs\/([^/]+)\/events$/,
      scopes: ['sda.runs.events.read'],
      handler: (req, res, url, params) => readEvents(res, url, params[0]!)
    },
    {
      method: 'GET',
      pattern: /^\/v1\/runs\/([^/]+)\/events\/stream$/,
      scopes: ['sda.runs.events.read'],
      handler: (req, res, url, params) => openEventStream(req, res, url, params[0]!)
    },
    {
      method: 'GET',
      pattern: /^\/v1\/runs\/([^/]+)\/graph$/,
      scopes: ['sda.runs.graph.read'],
      handler: (req, res, url, params) => readGraph(res, params[0]!, url)
    },
    {
      method: 'GET',
      pattern: /^\/v1\/capabilities\/([^/]+)\/graph$/,
      scopes: ['sda.capabilities.graph.read'],
      handler: (req, res, url, params) => readCapabilityGraphProjection(res, url, params[0]!)
    },
    {
      method: 'GET',
      pattern: /^\/v1\/runs\/([^/]+)\/output$/,
      scopes: ['sda.runs.output.read'],
      handler: (req, res, _url, params) => readOutput(res, params[0]!)
    },
    {
      method: 'GET',
      pattern: /^\/v1\/runs\/([^/]+)\/evidence$/,
      scopes: ['sda.runs.evidence.read'],
      handler: (req, res, _url, params) => readEvidence(res, params[0]!)
    },
    {
      method: 'GET',
      pattern: /^\/v1\/evidence\/(.+)$/,
      scopes: ['sda.runs.evidence.read'],
      handler: (req, res, _url, params) => resolveEvidence(res, params[0]!)
    }
  ];

  async function admitRun(
    req: IncomingMessage,
    res: ServerResponse,
    _url: URL,
    _params: string[],
    authenticatedClientRef: string
  ): Promise<void> {
    const body = await readBody(req, config.requestByteCap);
    if (body.trim().length === 0) throw new HttpError(400, 'INVALID_REQUEST', 'A run submission document is required.');
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new HttpError(400, 'INVALID_REQUEST', 'The run submission must be valid JSON.');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError(400, 'INVALID_REQUEST', 'The run submission must be a JSON object.');
    }
    const submission = parsed as Record<string, unknown>;
    const undeclared = Object.keys(submission).filter(
      (key) => !(SUBMISSION_MEMBERS as readonly string[]).includes(key)
    );
    if (undeclared.length > 0) {
      throw new HttpError(400, 'INVALID_REQUEST', `Undeclared submission member(s): ${undeclared.join(', ')}.`, {
        allowedMembers: [...SUBMISSION_MEMBERS]
      });
    }
    const object = submission.object;
    const operation = submission.operation;
    const subject = submission.subject;
    const namespace = submission.namespace;
    if (object !== 'capability' || operation !== 'observe') {
      throw new HttpError(400, 'INVALID_REQUEST', 'V1 admits only object=capability, operation=observe.');
    }
    if (typeof subject !== 'string' || !CAPABILITY_IDENTITY.test(subject)) {
      throw new HttpError(400, 'INVALID_REQUEST', 'subject must be a declared capability identity.');
    }
    if (namespace !== undefined && (typeof namespace !== 'string' || !CAPABILITY_IDENTITY.test(namespace))) {
      throw new HttpError(400, 'INVALID_REQUEST', 'namespace must be a capability namespace identity.');
    }
    const headerKeyRaw = req.headers['idempotency-key'];
    if (Array.isArray(headerKeyRaw)) {
      throw new HttpError(400, 'INVALID_REQUEST', 'Idempotency-Key must be a single value.');
    }
    const headerKey = typeof headerKeyRaw === 'string' && headerKeyRaw.length > 0 ? headerKeyRaw : undefined;
    const bodyKeyRaw = submission.idempotencyKey;
    if (bodyKeyRaw !== undefined && typeof bodyKeyRaw !== 'string') {
      throw new HttpError(400, 'INVALID_REQUEST', 'idempotencyKey must be a string when supplied.');
    }
    const bodyKey = typeof bodyKeyRaw === 'string' && bodyKeyRaw.length > 0 ? bodyKeyRaw : undefined;
    if (headerKey && bodyKey && headerKey !== bodyKey) {
      throw new HttpError(400, 'IDEMPOTENCY_KEY_CONFLICT', 'Idempotency-Key header and idempotencyKey member disagree.');
    }
    const idempotencyKey = headerKey ?? bodyKey;
    if (idempotencyKey && idempotencyKey.length > IDEMPOTENCY_KEY_MAX) {
      throw new HttpError(400, 'INVALID_REQUEST', `Idempotency keys are capped at ${IDEMPOTENCY_KEY_MAX} characters.`);
    }
    const labelRaw = submission.callerSuppliedLabel;
    if (labelRaw !== undefined && typeof labelRaw !== 'string') {
      throw new HttpError(400, 'INVALID_REQUEST', 'callerSuppliedLabel must be a string when supplied.');
    }
    if (typeof labelRaw === 'string' && labelRaw.length > CALLER_LABEL_MAX) {
      throw new HttpError(400, 'INVALID_REQUEST', `callerSuppliedLabel is capped at ${CALLER_LABEL_MAX} characters.`);
    }
    const request: RunRequest = {
      object,
      operation,
      subject,
      ...(namespace === undefined ? {} : { namespace }),
      input: submission.input ?? {}
    };
    let admitted: { record: RunRecord; replayed: boolean };
    try {
      admitted = supervisor.admit(request, {
        ...(idempotencyKey === undefined ? {} : { requestKey: idempotencyKey }),
        ingress: {
          authenticatedClientRef,
          ...(typeof labelRaw === 'string' && labelRaw.length > 0 ? { callerSuppliedLabel: labelRaw } : {})
        }
      });
    } catch (error) {
      if (error instanceof RequestKeyConflictError) {
        throw new HttpError(400, 'IDEMPOTENCY_KEY_CONFLICT', error.message);
      }
      throw error;
    }
    sendJson(res, 202, runResource(admitted.record, supervisor.outputView(admitted.record), admitted.replayed));
  }

  function readRun(res: ServerResponse, runId: string): void {
    const record = requireRun(runId);
    sendJson(res, 200, runResource(record, supervisor.outputView(record)));
  }

  function readEvents(res: ServerResponse, url: URL, runId: string): void {
    const record = requireRun(runId);
    const after = parseCursor(url.searchParams.get('after'), 'after');
    const limit = parseLimit(url.searchParams.get('limit'));
    const kinds = parseKinds(url.searchParams.get('kinds'));
    const page = record.buffer.after(after, { ...(kinds === undefined ? {} : { kinds }), limit });
    sendJson(res, 200, {
      runId: record.runId,
      state: record.state,
      terminal: isTerminal(record),
      ...page
    });
  }

  function openEventStream(req: IncomingMessage, res: ServerResponse, url: URL, runId: string): void {
    const record = requireRun(runId);
    const headerCursor = req.headers['last-event-id'];
    if (Array.isArray(headerCursor)) throw new HttpError(400, 'INVALID_CURSOR', 'Last-Event-ID must be a single value.');
    const cursor =
      headerCursor === undefined || headerCursor.trim().length === 0
        ? parseCursor(url.searchParams.get('after'), 'after')
        : parseCursor(headerCursor, 'Last-Event-ID');

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no'
    });
    res.write(': sda-api run event stream\n\n');

    let streamCursor = cursor;
    let closed = false;
    // Stream delivery never blocks the run: a subscriber that stops reading
    // pauses this stream at the socket's write bound and resumes on drain. The
    // paused stream holds at most the last page plus the socket buffer, never an
    // unbounded delivery queue, and retention stays the buffer's event bound.
    let paused = false;
    const tick = (): void => {
      if (closed || res.writableEnded || paused) return;
      const page = record.buffer.after(streamCursor, { limit: PAGE_LIMIT_MAX });
      if (page.gap && !res.write(`event: gap\ndata: ${JSON.stringify(page.gap)}\n\n`)) {
        paused = true;
        return;
      }
      for (const event of page.events) {
        streamCursor = event.cursor;
        if (!res.write(`id: ${event.cursor}\nevent: ${event.kind}\ndata: ${JSON.stringify(event)}\n\n`)) {
          paused = true;
          return;
        }
      }
      if (isTerminal(record) && streamCursor >= record.buffer.latestCursor) {
        res.write(
          `event: end\ndata: ${JSON.stringify({ runId: record.runId, state: record.state, cursor: streamCursor })}\n\n`
        );
        stop();
        res.end();
      }
    };
    const stop = (): void => {
      closed = true;
      clearInterval(poll);
      clearInterval(keepalive);
    };
    const poll = setInterval(tick, STREAM_POLL_MS);
    const keepalive = setInterval(() => {
      if (!closed && !paused && !res.writableEnded) res.write(': keepalive\n\n');
    }, STREAM_KEEPALIVE_MS);
    res.on('drain', () => {
      if (!paused || closed || res.writableEnded) return;
      paused = false;
      tick();
    });
    req.on('close', stop);
    tick();
  }

  async function readCapabilityGraphProjection(res: ServerResponse, url: URL, capabilityId: string): Promise<void> {
    if (!CAPABILITY_IDENTITY.test(capabilityId)) {
      throw new HttpError(400, 'INVALID_REQUEST', 'capabilityId must be a declared capability identity.');
    }
    const namespace = url.searchParams.get('namespace') ?? undefined;
    if (namespace !== undefined && !CAPABILITY_IDENTITY.test(namespace)) {
      throw new HttpError(400, 'INVALID_REQUEST', 'namespace must be a declared capability namespace identity.');
    }
    const read = await readCapabilityGraph(
      config.cli,
      capabilityId,
      namespace,
      config.runTimeoutMs,
      config.capabilityGraphByteCap,
      supervisor.residentDelivery
    );
    if (!read.ok) throw new HttpError(read.status, read.code, read.message, read.details);
    const text = JSON.stringify(read.graph);
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(text, 'utf8'),
      'etag': `"${read.graph.canonicalGraphDigest}"`,
      'x-sda-capability-id': capabilityId,
      'x-sda-graph-id': read.graph.graphId,
      'x-sda-graph-digest': read.graph.canonicalGraphDigest
    });
    res.end(text);
  }

  function readGraph(res: ServerResponse, runId: string, url: URL): void {
    const record = requireRun(runId);
    const rootExecutionId = url.searchParams.get('rootExecutionId') ?? undefined;
    const projection = supervisor.graphFor(record, rootExecutionId);
    if (!projection) {
      throw new HttpError(
        409,
        'GRAPH_UNAVAILABLE',
        rootExecutionId === undefined
          ? 'The run has not captured an execution-graph projection.'
          : `The run has captured no execution-graph projection for root execution '${rootExecutionId}'.`
      );
    }
    const text = JSON.stringify(projection);
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(text, 'utf8'),
      'etag': `"${projection.canonicalGraphDigest}"`,
      'x-sda-run-id': record.runId,
      'x-sda-graph-id': projection.graphId,
      'x-sda-graph-digest': projection.canonicalGraphDigest,
      ...(typeof projection.rootExecutionId === 'string' ? { 'x-sda-root-execution-id': projection.rootExecutionId } : {})
    });
    res.end(text);
  }

  function readOutput(res: ServerResponse, runId: string): void {
    const record = requireRun(runId);
    const view = supervisor.outputView(record);
    if (view.overflow) {
      throw new HttpError(413, 'OUTPUT_TOO_LARGE', `Run output exceeds the ${view.byteCap}-byte cap.`);
    }
    if (record.output.bytes === 0) {
      throw new HttpError(
        409,
        isTerminal(record) ? 'OUTPUT_UNAVAILABLE' : 'RUN_NOT_TERMINAL',
        isTerminal(record) ? 'The run produced no scenario output.' : 'The run has not reached a terminal state.'
      );
    }
    const text = supervisor.outputText(record);
    let contentType = 'text/plain; charset=utf-8';
    try {
      JSON.parse(text);
      contentType = 'application/json; charset=utf-8';
    } catch {
      contentType = 'text/plain; charset=utf-8';
    }
    res.writeHead(200, {
      'content-type': contentType,
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(text, 'utf8'),
      'x-sda-run-id': record.runId,
      'x-sda-run-state': record.state,
      'x-sda-cursor': String(record.buffer.latestCursor),
      'x-sda-output-bytes': String(record.output.bytes)
    });
    res.end(text);
  }

  function readEvidence(res: ServerResponse, runId: string): void {
    const record = requireRun(runId);
    sendJson(res, 200, { runId: record.runId, references: record.buffer.references() });
  }

  function resolveEvidence(res: ServerResponse, ref: string): void {
    throw new HttpError(
      501,
      'EVIDENCE_PROVIDER_NOT_CONFIGURED',
      'V1 emits evidence references only; no evidence storage provider is configured.',
      { ref }
    );
  }

  function requireRun(runId: string): RunRecord {
    const record = supervisor.get(runId);
    if (!record) throw new HttpError(404, 'RUN_NOT_FOUND', `No run '${runId}' is retained by this host.`);
    return record;
  }

  async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      const match = routes.find((route) => route.method === req.method && route.pattern.test(url.pathname));
      if (!match) {
        const pathDeclared = routes.some((route) => route.pattern.test(url.pathname));
        const message = `No declared operation matches ${req.method} ${url.pathname}.`;
        throw pathDeclared
          ? new HttpError(405, 'METHOD_NOT_ALLOWED', message)
          : new HttpError(404, 'ROUTE_NOT_FOUND', message);
      }
      const authResult = authorize(config.auth, req.headers.authorization, match.scopes);
      if (!authResult.ok) {
        throw new HttpError(authResult.status, authResult.code, authResult.message, authResult.details);
      }
      const params = match.pattern
        .exec(url.pathname)!
        .slice(1)
        .map((value) => decodeURIComponent(value));
      await match.handler(req, res, url, params, authResult.authenticatedClientRef);
    } catch (error) {
      if (error instanceof HttpError) {
        if (!res.headersSent) {
          sendJson(res, error.status, {
            error: {
              code: error.code,
              message: error.message,
              ...(error.details === undefined ? {} : { details: error.details })
            }
          });
        } else {
          res.end();
        }
        return;
      }
      if (!res.headersSent) {
        sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: (error as Error).message } });
      } else {
        res.end();
      }
    }
  }

  const server = createServer((req, res) => {
    void handleRequest(req, res);
  });
  return { server, supervisor, config };
}

function isTerminal(record: RunRecord): boolean {
  return record.state === 'completed' || record.state === 'failed';
}

function runResource(record: RunRecord, output: RunOutputView, replayed = false): Record<string, unknown> {
  return {
    runId: record.runId,
    admissionRef: record.admissionRef,
    state: record.state,
    capability: {
      object: record.request.object,
      operation: record.request.operation,
      subject: record.request.subject,
      ...(record.request.namespace ? { namespace: record.request.namespace } : {})
    },
    createdAt: record.createdAt,
    ...(record.startedAt ? { startedAt: record.startedAt } : {}),
    ...(record.endedAt ? { endedAt: record.endedAt } : {}),
    ...(record.pid === undefined ? {} : { pid: record.pid }),
    ...(record.exitCode === undefined ? {} : { exitCode: record.exitCode }),
    ...(record.failure ? { failure: record.failure } : {}),
    cursor: record.buffer.latestCursor,
    retainedFrom: record.buffer.oldestCursor,
    evictedCount: record.buffer.evictedCount,
    partial: record.buffer.partial,
    output,
    ...(record.graphs.size === 0
      ? {}
      : {
          graphs: [...record.graphs.entries()].map(([rootExecutionId, projection]) => ({
            rootExecutionId,
            graphId: projection.graphId,
            canonicalGraphDigest: projection.canonicalGraphDigest
          }))
        }),
    ...(replayed ? { replayed: true } : {})
  };
}

async function readBody(req: IncomingMessage, cap: number): Promise<string> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    bytes += buffer.length;
    if (bytes > cap) throw new HttpError(413, 'REQUEST_TOO_LARGE', `Request body exceeds the ${cap}-byte cap.`);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseCursor(raw: string | null | undefined, wireName: string): number {
  if (raw === null || raw === undefined || raw.trim().length === 0) return 0;
  const text = raw.trim();
  if (!/^\d+$/.test(text)) {
    throw new HttpError(400, 'INVALID_CURSOR', `${wireName} must be a non-negative integer cursor.`);
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value)) {
    throw new HttpError(400, 'INVALID_CURSOR', `${wireName} exceeds the supported cursor range.`);
  }
  return value;
}

function parseLimit(raw: string | null): number {
  if (raw === null || raw.trim().length === 0) return PAGE_LIMIT_DEFAULT;
  const text = raw.trim();
  if (!/^\d+$/.test(text)) throw new HttpError(400, 'INVALID_LIMIT', 'limit must be a positive integer.');
  const value = Number(text);
  if (value < 1 || value > PAGE_LIMIT_MAX) {
    throw new HttpError(400, 'INVALID_LIMIT', `limit must be in [1, ${PAGE_LIMIT_MAX}].`);
  }
  return value;
}

function parseKinds(raw: string | null): string[] | undefined {
  if (raw === null || raw.trim().length === 0) return undefined;
  const kinds = raw
    .split(',')
    .map((kind) => kind.trim())
    .filter((kind) => kind.length > 0);
  if (kinds.length === 0 || kinds.length > 20 || kinds.some((kind) => !KIND_PATTERN.test(kind))) {
    throw new HttpError(400, 'INVALID_KINDS', 'kinds must be up to 20 comma-separated event kind names.');
  }
  return kinds;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text, 'utf8')
  });
  res.end(text);
}
