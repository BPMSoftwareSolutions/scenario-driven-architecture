import { spawn } from 'node:child_process';
import { declaredProjectionSchema } from './authority.js';
import type { EstateCli } from './estate.js';
import { GRAPH_CAPTURE_RECORD_KIND, parseGraphProjection } from './graph.js';
import { LineSplitter, parseCliErrorRecord, parseObservationLine, TIMING_PREFIX } from './observation.js';
import type { RunGraphProjection } from './types.js';

export type CapabilityGraphRead =
  | { ok: true; graph: RunGraphProjection }
  | { ok: false; status: number; code: string; message: string; details?: unknown };

/**
 * A capability's composed execution graph, compiled without executing it. The
 * installed CLI invokes the declared compile verb (`capability compile`): the
 * operation row declares the compile stop (`stopWhen.stateMember`), so the
 * kernel reads the composition and compiles it, then stops at the compiled
 * plan -- no scheduler dispatch, provider call or effect happens. The kernel
 * emits the declared public projection (execution-graph-captured.v1) at plan
 * capture on the observation lane; the host ingests that record exactly as the
 * run lane does. A composition that cannot compile is reported with its cause:
 * no substitute graph is ever fabricated.
 */
export function readCapabilityGraph(
  cli: EstateCli,
  capabilityId: string,
  namespace: string | undefined,
  timeoutMs: number,
  byteCap: number
): Promise<CapabilityGraphRead> {
  const args = [...cli.baseArgs, 'capability', 'compile', capabilityId];
  if (namespace) args.push('--namespace', namespace);
  args.push('--input', '{}', '--input-type', 'json', '--json');
  const schema = declaredProjectionSchema(process.env, 'capabilityGraphProjection');
  return new Promise((resolve) => {
    let graph: RunGraphProjection | undefined;
    let stderrBytes = 0;
    let stdoutBytes = 0;
    let failure: { code: string; message: string } | null = null;
    let settled = false;
    const settle = (result: CapabilityGraphRead) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const child = spawn(cli.command, args, {
      cwd: cli.cwd,
      // The declared projection travels the observation lane, gated by the same environment
      // the run lane uses; the child inherits the host's configured environment.
      env: { ...process.env, SIDEFX_OBSERVE: '1' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const timer = setTimeout(() => {
      child.kill();
      settle({
        ok: false,
        status: 504,
        code: 'GRAPH_TIMEOUT',
        message: `Compiling the execution graph exceeded ${timeoutMs}ms.`
      });
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > byteCap) {
        child.kill();
        settle({
          ok: false,
          status: 409,
          code: 'GRAPH_UNAVAILABLE',
          message: `The compiled graph exceeded ${byteCap} bytes.`
        });
      }
    });
    const splitter = new LineSplitter();
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes > byteCap * 4) {
        child.kill();
        settle({
          ok: false,
          status: 409,
          code: 'GRAPH_UNAVAILABLE',
          message: `The compile lane exceeded ${byteCap * 4} bytes.`
        });
        return;
      }
      for (const line of splitter.push(chunk.toString('utf8'))) consumeLine(line);
    });
    child.on('error', (error) =>
      settle({ ok: false, status: 502, code: 'GRAPH_UNAVAILABLE', message: error.message })
    );
    child.on('close', (exitCode) => {
      for (const line of splitter.flush()) consumeLine(line);
      if (graph !== undefined) {
        if (exitCode === 0) {
          settle({ ok: true, graph });
          return;
        }
        settle({
          ok: false,
          status: 409,
          code: 'GRAPH_UNAVAILABLE',
          message: failure?.message ?? `The compile child exited with code ${exitCode === null ? 'null' : exitCode}.`,
          details: { reason: failure?.code ?? 'CLI_EXIT_NONZERO' }
        });
        return;
      }
      if (exitCode === 0) {
        settle({
          ok: false,
          status: 409,
          code: 'GRAPH_UNAVAILABLE',
          message: `The compile child completed without emitting ${GRAPH_CAPTURE_RECORD_KIND}.`
        });
        return;
      }
      if (failure?.code === 'CAPABILITY_NOT_FOUND') {
        settle({ ok: false, status: 404, code: 'CAPABILITY_NOT_FOUND', message: failure.message });
        return;
      }
      const reason = failure ? `${failure.code}: ${failure.message}` : `the CLI exited with code ${exitCode === null ? 'null' : exitCode}`;
      settle({
        ok: false,
        status: 409,
        code: 'GRAPH_UNAVAILABLE',
        message: `The capability's composition did not compile: ${reason}.`,
        details: { reason }
      });
    });

    function consumeLine(line: string): void {
      if (line.length === 0 || line.startsWith(TIMING_PREFIX)) return;
      const observation = parseObservationLine(line);
      if (observation) {
        if (observation.kind !== GRAPH_CAPTURE_RECORD_KIND) return;
        const parsed = parseGraphProjection(observation.payload, schema);
        if (!parsed.ok) {
          settle({
            ok: false,
            status: 409,
            code: 'GRAPH_UNAVAILABLE',
            message: `The emitted projection is outside its declared contract: ${parsed.reason}.`,
            details: { reason: parsed.reason }
          });
          return;
        }
        graph ??= parsed.projection;
        return;
      }
      // The CLI's declared --json error record names the compile failure's cause.
      const record = parseCliErrorRecord(line);
      if (record) failure ??= record;
    }
  });
}
