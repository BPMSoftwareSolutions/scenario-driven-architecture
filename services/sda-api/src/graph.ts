import type { RunGraphProjection } from './types.js';

export const GRAPH_CAPTURE_RECORD_KIND = 'execution-graph-captured.v1';
export const GRAPH_CAPTURED_MARKER_KIND = 'graph.captured';

export function parseGraphProjection(payload: unknown): RunGraphProjection | null {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const record = payload as Record<string, unknown>;
  const graphId = record.graphId;
  const canonicalGraphDigest = record.canonicalGraphDigest;
  if (typeof graphId !== 'string' || graphId.length === 0) return null;
  if (typeof canonicalGraphDigest !== 'string' || canonicalGraphDigest.length === 0) return null;
  return { ...record, graphId, canonicalGraphDigest };
}
