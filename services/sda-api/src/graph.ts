import { declaredProjectionSchema } from './authority.js';
import { declaredEnvelopeMemberNames } from './execution-facts.js';
import type { RunGraphProjection } from './types.js';

export const GRAPH_CAPTURE_RECORD_KIND = 'execution-graph-captured.v1';
export const GRAPH_CAPTURED_MARKER_KIND = 'graph.captured';

type SchemaNode = Record<string, unknown>;

/**
 * Members the declared contract does not admit, as JSON paths. The walk follows the schema's own
 * properties, items, local $refs and oneOf branches; a closed object (additionalProperties: false)
 * admits only its declared properties. External $refs name scalar primitives and end the walk.
 * No member name lives here: the contract is the only source of what may leave for the browser.
 */
export function undeclaredMembers(value: unknown, node: SchemaNode, root: SchemaNode, path = '$'): string[] {
  const ref = node.$ref;
  if (typeof ref === 'string') {
    if (!ref.startsWith('#/')) return [];
    const target = ref
      .slice(2)
      .split('/')
      .reduce<unknown>((current, key) => (current as Record<string, unknown> | undefined)?.[key], root);
    return target && typeof target === 'object' ? undeclaredMembers(value, target as SchemaNode, root, path) : [path];
  }
  if (Array.isArray(node.oneOf)) {
    const outcomes = (node.oneOf as SchemaNode[]).map((branch) => undeclaredMembers(value, branch, root, path));
    return outcomes.find((violations) => violations.length === 0) ?? outcomes[0] ?? [];
  }
  if (Array.isArray(value)) {
    const items = node.items;
    return items && typeof items === 'object'
      ? value.flatMap((item, index) => undeclaredMembers(item, items as SchemaNode, root, `${path}[${index}]`))
      : [];
  }
  if (value === null || typeof value !== 'object') return [];
  const properties = (node.properties ?? {}) as Record<string, SchemaNode>;
  const closed = node.additionalProperties === false;
  return Object.entries(value as Record<string, unknown>).flatMap(([member, memberValue]) => {
    const memberNode = properties[member];
    if (memberNode) return undeclaredMembers(memberValue, memberNode, root, `${path}.${member}`);
    return closed ? [`${path}.${member}`] : [];
  });
}

export interface GraphProjectionEnvelope {
  occurredAt?: string;
  [member: string]: unknown;
}

export type GraphProjectionParse =
  | { ok: true; projection: RunGraphProjection; envelope: GraphProjectionEnvelope }
  | { ok: false; reason: string };

/**
 * Parse one emitted execution-graph-captured.v1 record. The declared envelope
 * members a producer stamped beside the projection (for example the kind and
 * the producer's occurredAt) are hoisted out before the projection is checked
 * against its own declared contract: they are execution-fact evidence, not
 * projection members, and the projection is stored and served without them.
 * Any other member outside the contract is still rejected.
 */
export function parseGraphProjection(
  payload: unknown,
  schema: SchemaNode = declaredProjectionSchema(),
  envelopeMembers: readonly string[] = declaredEnvelopeMemberNames()
): GraphProjectionParse {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, reason: 'execution-graph-captured.v1 must be an object' };
  }
  const properties = (schema.properties ?? {}) as Record<string, SchemaNode>;
  const record: Record<string, unknown> = {};
  const envelope: GraphProjectionEnvelope = {};
  for (const [member, value] of Object.entries(payload as Record<string, unknown>)) {
    if (!Object.hasOwn(properties, member) && envelopeMembers.includes(member)) {
      envelope[member] = value;
    } else {
      record[member] = value;
    }
  }
  const graphId = record.graphId;
  const canonicalGraphDigest = record.canonicalGraphDigest;
  if (typeof graphId !== 'string' || graphId.length === 0 || typeof canonicalGraphDigest !== 'string' || canonicalGraphDigest.length === 0) {
    return { ok: false, reason: 'execution-graph-captured.v1 requires string graphId and canonicalGraphDigest' };
  }
  const undeclared = undeclaredMembers(record, schema, schema);
  if (undeclared.length > 0) {
    return { ok: false, reason: `members outside the declared projection contract: ${undeclared.slice(0, 10).join(', ')}` };
  }
  return { ok: true, projection: { ...record, graphId, canonicalGraphDigest }, envelope };
}
