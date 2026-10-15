import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The lane rules this host applies, read from the declared interface authority
 * (interfaces/sda-api/sda-api-v1.authority.json) rather than restated in code.
 */
export interface DeclaredLaneRules {
  eventPayloadByteBound: number;
  capabilityGraphByteCap: number;
  keyPreservedFields: readonly string[];
  evidenceMembers: readonly string[];
  evidenceRecordKinds: readonly string[];
}

const REPOSITORY_ROOT_URL = new URL('../../../../', import.meta.url);
const DEFAULT_AUTHORITY_URL = new URL('interfaces/sda-api/sda-api-v1.authority.json', REPOSITORY_ROOT_URL);

/**
 * The declared execution-fact rules: the one shared kind mapping the host
 * classifies by (executionFacts.kindMapping), the declared envelope authority
 * whose member vocabulary the host tolerates on producer records
 * (executionFacts.envelope), and the authorized admit-run ingress surface its
 * execution-ingress.v1 captures name (executionFacts.ingressCapture.surface).
 */
export interface DeclaredExecutionFacts {
  kindMappingPath: string;
  envelopePath: string;
  ingressSurface: string;
}

let cached: DeclaredLaneRules | undefined;
let cachedExecutionFacts: DeclaredExecutionFacts | undefined;
const cachedProjectionSchemas = new Map<string, Record<string, unknown>>();

function readAuthority(env: NodeJS.ProcessEnv): Record<string, unknown> {
  const path = env.SDA_API_AUTHORITY?.trim() || fileURLToPath(DEFAULT_AUTHORITY_URL);
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

/**
 * The declared contract of a public graph projection (schemas.<member>.contract), a
 * repository-relative schema path. The host checks every captured projection against it.
 */
export function declaredProjectionSchema(
  env: NodeJS.ProcessEnv = process.env,
  member = 'runGraphProjection'
): Record<string, unknown> {
  const cachedProjectionSchema = cachedProjectionSchemas.get(member);
  if (cachedProjectionSchema) return cachedProjectionSchema;
  const schemas = readAuthority(env).schemas as Record<string, { contract?: unknown }> | undefined;
  const contract = schemas?.[member]?.contract;
  if (typeof contract !== 'string' || contract.length === 0) {
    throw new Error(`SDA_API_AUTHORITY_INVALID: schemas.${member}.contract must name the projection schema.`);
  }
  const schema = JSON.parse(readFileSync(fileURLToPath(new URL(contract, REPOSITORY_ROOT_URL)), 'utf8')) as Record<
    string,
    unknown
  >;
  cachedProjectionSchemas.set(member, schema);
  return schema;
}

function stringList(value: unknown, member: string): readonly string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`SDA_API_AUTHORITY_INVALID: ${member} must be a string array.`);
  }
  return Object.freeze([...value]);
}

export function declaredExecutionFacts(env: NodeJS.ProcessEnv = process.env): DeclaredExecutionFacts {
  if (cachedExecutionFacts) return cachedExecutionFacts;
  const authority = readAuthority(env) as {
    executionFacts?: { kindMapping?: unknown; envelope?: unknown; ingressCapture?: { surface?: unknown } };
  };
  const kindMappingPath = authority.executionFacts?.kindMapping;
  if (typeof kindMappingPath !== 'string' || kindMappingPath.length === 0) {
    throw new Error('SDA_API_AUTHORITY_INVALID: executionFacts.kindMapping must name the shared execution-fact kind mapping.');
  }
  const envelopePath = authority.executionFacts?.envelope;
  if (typeof envelopePath !== 'string' || envelopePath.length === 0) {
    throw new Error('SDA_API_AUTHORITY_INVALID: executionFacts.envelope must name the declared execution-fact envelope authority.');
  }
  const ingressSurface = authority.executionFacts?.ingressCapture?.surface;
  if (typeof ingressSurface !== 'string' || ingressSurface.length === 0) {
    throw new Error('SDA_API_AUTHORITY_INVALID: executionFacts.ingressCapture.surface must name the authorized admit-run surface.');
  }
  cachedExecutionFacts = Object.freeze({ kindMappingPath, envelopePath, ingressSurface });
  return cachedExecutionFacts;
}

export function declaredLaneRules(env: NodeJS.ProcessEnv = process.env): DeclaredLaneRules {
  if (cached) return cached;
  const authority = readAuthority(env) as {
    limits?: { eventPayloadByteBound?: unknown; capabilityGraphByteCap?: unknown };
    eventKeyPreservation?: { fields?: unknown };
    laneEvidenceSeparation?: { evidenceMembers?: unknown; evidenceRecordKinds?: unknown };
  };
  const bound = authority.limits?.eventPayloadByteBound;
  if (typeof bound !== 'number' || !Number.isInteger(bound) || bound < 1) {
    throw new Error('SDA_API_AUTHORITY_INVALID: limits.eventPayloadByteBound must be a positive integer.');
  }
  const graphCap = authority.limits?.capabilityGraphByteCap;
  if (typeof graphCap !== 'number' || !Number.isInteger(graphCap) || graphCap < 1) {
    throw new Error('SDA_API_AUTHORITY_INVALID: limits.capabilityGraphByteCap must be a positive integer.');
  }
  cached = Object.freeze({
    eventPayloadByteBound: bound,
    capabilityGraphByteCap: graphCap,
    keyPreservedFields: stringList(authority.eventKeyPreservation?.fields, 'eventKeyPreservation.fields'),
    evidenceMembers: stringList(authority.laneEvidenceSeparation?.evidenceMembers, 'laneEvidenceSeparation.evidenceMembers'),
    evidenceRecordKinds: stringList(authority.laneEvidenceSeparation?.evidenceRecordKinds, 'laneEvidenceSeparation.evidenceRecordKinds')
  });
  return cached;
}
