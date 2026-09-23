import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The lane rules this host applies, read from the declared interface authority
 * (interfaces/sda-api/sda-api-v1.authority.json) rather than restated in code.
 */
export interface DeclaredLaneRules {
  eventPayloadByteBound: number;
  keyPreservedFields: readonly string[];
  evidenceMembers: readonly string[];
  evidenceRecordKinds: readonly string[];
}

const DEFAULT_AUTHORITY_URL = new URL('../../../../interfaces/sda-api/sda-api-v1.authority.json', import.meta.url);

let cached: DeclaredLaneRules | undefined;

function stringList(value: unknown, member: string): readonly string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`SDA_API_AUTHORITY_INVALID: ${member} must be a string array.`);
  }
  return Object.freeze([...value]);
}

export function declaredLaneRules(env: NodeJS.ProcessEnv = process.env): DeclaredLaneRules {
  if (cached) return cached;
  const path = env.SDA_API_AUTHORITY?.trim() || fileURLToPath(DEFAULT_AUTHORITY_URL);
  const authority = JSON.parse(readFileSync(path, 'utf8')) as {
    limits?: { eventPayloadByteBound?: unknown };
    eventKeyPreservation?: { fields?: unknown };
    laneEvidenceSeparation?: { evidenceMembers?: unknown; evidenceRecordKinds?: unknown };
  };
  const bound = authority.limits?.eventPayloadByteBound;
  if (typeof bound !== 'number' || !Number.isInteger(bound) || bound < 1) {
    throw new Error('SDA_API_AUTHORITY_INVALID: limits.eventPayloadByteBound must be a positive integer.');
  }
  cached = Object.freeze({
    eventPayloadByteBound: bound,
    keyPreservedFields: stringList(authority.eventKeyPreservation?.fields, 'eventKeyPreservation.fields'),
    evidenceMembers: stringList(authority.laneEvidenceSeparation?.evidenceMembers, 'laneEvidenceSeparation.evidenceMembers'),
    evidenceRecordKinds: stringList(authority.laneEvidenceSeparation?.evidenceRecordKinds, 'laneEvidenceSeparation.evidenceRecordKinds')
  });
  return cached;
}
