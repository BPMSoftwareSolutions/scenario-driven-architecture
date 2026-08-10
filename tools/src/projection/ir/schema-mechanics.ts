// Direct TypeScript port of tools/projection/walks-canonical-schemas.js —
// the genuinely target-neutral JSON-Schema mechanics (schema loading and
// detection of the two recurring patterns) shared by every language
// projector. Deliberately does not decide how a detected pattern renders —
// that stays target policy, in each target's own graph builder.

export type JsonSchema = Record<string, unknown>;

export const PRIMITIVE_DEFS = new Set(["semanticId", "semanticVersion", "digest"]);

export interface SchemaLoader {
  (fileName: string): JsonSchema;
}

export function createSchemaLoader(schemas: Readonly<Record<string, JsonSchema>>): SchemaLoader {
  return function loadSchema(fileName: string): JsonSchema {
    const schema = schemas[fileName];
    if (!schema) throw new Error(`Unknown schema file: ${fileName}`);
    return schema;
  };
}

/**
 * oneOf[X, {type:"null"}] — X is nullable regardless of whether the
 * property itself is required. Returns the non-null branch, or null if
 * `branches` isn't this pattern.
 */
export function detectNullableOneOf(branches: unknown): JsonSchema | null {
  if (!Array.isArray(branches) || branches.length !== 2) return null;
  const nullBranch = branches.find((b) => b && b.type === "null");
  if (!nullBranch) return null;
  return branches.find((b) => b !== nullBranch) ?? null;
}

export interface ReferenceOrInlineStub {
  readonly refBranch: JsonSchema;
  readonly idField: string;
}

/**
 * oneOf[ $ref to a full object schema, inline object requiring exactly one
 * identifier property ] — a reference-or-inline-stub union, always
 * flattened to one record. Returns { refBranch, idField }, or null if
 * `branches` isn't this pattern.
 */
export function detectReferenceOrInlineStub(branches: unknown): ReferenceOrInlineStub | null {
  if (!Array.isArray(branches) || branches.length !== 2) return null;
  const refBranch = branches.find((b) => b && b.$ref);
  const inlineBranch = branches.find((b) => b !== refBranch && b && b.type === "object");
  if (!refBranch || !inlineBranch) return null;
  const required = inlineBranch.required as unknown;
  const properties = (inlineBranch.properties as JsonSchema | undefined) ?? {};
  const propertyNames = Object.keys(properties);
  if (!Array.isArray(required) || required.length !== 1) return null;
  if (propertyNames.length !== 1 || propertyNames[0] !== required[0]) return null;
  return { refBranch, idField: required[0] as string };
}

export interface PropertyPartition {
  readonly requiredEntries: readonly (readonly [string, JsonSchema])[];
  readonly optionalEntries: readonly (readonly [string, JsonSchema])[];
  readonly constEntries: readonly (readonly [string, unknown])[];
}

/**
 * Splits a schema's properties into three ordered lists — required
 * (non-const), optional (non-const), and const — without deciding how any
 * of them render. Order is preserved: required entries in the schema's own
 * `required` array order, optional entries in `properties` declaration
 * order (excluding whatever is required or const).
 */
export function partitionProperties(schema: JsonSchema): PropertyPartition {
  const required = (schema.required as string[] | undefined) ?? [];
  const requiredSet = new Set(required);
  const properties = (schema.properties as Record<string, JsonSchema> | undefined) ?? {};

  const requiredEntries: [string, JsonSchema][] = [];
  const constEntries: [string, unknown][] = [];
  for (const propName of required) {
    const propSchema = properties[propName];
    if (!propSchema) continue;
    if (propSchema.const !== undefined) {
      constEntries.push([propName, propSchema.const]);
      continue;
    }
    requiredEntries.push([propName, propSchema]);
  }

  const optionalEntries: [string, JsonSchema][] = [];
  for (const [propName, propSchema] of Object.entries(properties)) {
    if (requiredSet.has(propName)) continue;
    if (propSchema.const !== undefined) {
      constEntries.push([propName, propSchema.const]);
      continue;
    }
    optionalEntries.push([propName, propSchema]);
  }

  return { requiredEntries, optionalEntries, constEntries };
}
