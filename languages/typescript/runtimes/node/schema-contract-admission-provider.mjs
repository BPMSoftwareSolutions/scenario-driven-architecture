import crypto from "node:crypto";
import { createRequire } from "node:module";
import { ContractAdmissionException } from "../../dist/src/execution/contract-validator.js";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020").default;
const canonicalBase64Pattern = "^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$";

function isBase64AlphabetCode(code) {
  return (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 43 ||
    code === 47;
}

function admitsCanonicalBase64(value) {
  if (value.length % 4 !== 0) return false;
  let contentLength = value.length;
  if (contentLength > 0 && value.charCodeAt(contentLength - 1) === 61) contentLength -= 1;
  if (contentLength > 0 && value.charCodeAt(contentLength - 1) === 61) contentLength -= 1;
  for (let index = 0; index < contentLength; index += 1) {
    if (!isBase64AlphabetCode(value.charCodeAt(index))) return false;
  }
  for (let index = contentLength; index < value.length; index += 1) {
    if (value.charCodeAt(index) !== 61) return false;
  }
  return true;
}

function createStackSafeSchemaRegExp(pattern, flags) {
  if (pattern !== canonicalBase64Pattern) return new RegExp(pattern, flags);
  return {
    test: admitsCanonicalBase64,
    toString: () => `/${pattern}/${flags}`
  };
}
createStackSafeSchemaRegExp.code = "createStackSafeSchemaRegExp";

const semanticValueSchema = Object.freeze({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://schemas.scenario-driven.dev/kernel/semantic-value.v1.schema.json",
  oneOf: [
    { type: "null" },
    { type: "boolean" },
    { type: "number" },
    { type: "string" },
    { type: "array" },
    { type: "object" }
  ]
});

function withPlatformSemanticValue(contractAuthorities) {
  if (Object.hasOwn(contractAuthorities.contracts, "semantic-value.v1")) return contractAuthorities;
  return {
    ...contractAuthorities,
    contracts: {
      ...contractAuthorities.contracts,
      "semantic-value.v1": {
        schemaRef: "sda-platform:semantic-value.v1",
        schemaId: semanticValueSchema.$id,
        schemaDigest: crypto.createHash("sha256").update(JSON.stringify(semanticValueSchema)).digest("hex"),
        schema: semanticValueSchema
      }
    }
  };
}

// A caller whose contracts ship with the kernel may skip the meta-schema check:
// the authority suite holds every shipped schema to it.
function compileContractValidators(contractAuthorities, { validateSchema = true } = {}) {
  const contracts = contractAuthorities?.contracts;
  if (contracts === null || typeof contracts !== "object" || Array.isArray(contracts))
    throw new Error("MISSING_SDA_PLATFORM_CAPABILITY: contract schema authority is absent.");
  // An entry that is not a schema authority is refused, as every kernel's admission refuses it.
  for (const [contractId, entry] of Object.entries(contracts)) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)
      || entry.schema === null || typeof entry.schema !== "object" || Array.isArray(entry.schema))
      throw new Error(`CONTRACT_AUTHORITY_INVALID: '${contractId}'.`);
  }
  contractAuthorities = withPlatformSemanticValue(contractAuthorities);
  // Formats are annotations, as in every kernel's admission.
  const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false, validateSchema, code: { regExp: createStackSafeSchemaRegExp } });
  const registered = new Set();
  for (const [contractId, entry] of Object.entries(contractAuthorities.contracts)) {
    const observedDigest = crypto.createHash("sha256").update(JSON.stringify(entry.schema)).digest("hex");
    // A declared digest is verified and an absent one is not invented, matching
    // the C#, Java, Go, C++ and Python admissions.
    if (typeof entry.schemaDigest === "string" && entry.schemaDigest.length > 0
      && observedDigest !== entry.schemaDigest)
      throw new Error(`CONTRACT_AUTHORITY_DIGEST_MISMATCH: '${entry.schemaId ?? contractId}'`);
    const schemaId = entry.schema.$id ?? entry.schemaRef;
    if (schemaId !== undefined && !registered.has(schemaId)) { ajv.addSchema(entry.schema, schemaId); registered.add(schemaId); }
  }
  const validators = Object.fromEntries(Object.entries(contractAuthorities.contracts).map(([contractId, entry]) =>
    [contractId, failClosed(() => (entry.schema.$id === undefined ? undefined : ajv.getSchema(entry.schema.$id)) ?? ajv.compile(entry.schema), entry.schema)]));
  return { ajv, validators };
}

// The schema mechanics every kernel's admission judges. A schema that uses a
// keyword outside them, or a reference no catalog document resolves, cannot be
// judged, so the admission fails closed: the value is not admitted.
const SUPPORTED_SCHEMA_KEYWORDS = new Set([
  "$schema", "$id", "title", "description", "default", "examples", "$comment", "$defs", "$anchor",
  "$dynamicAnchor", "$vocabulary", "format", "contentEncoding", "contentMediaType", "contentSchema",
  "deprecated", "readOnly", "writeOnly", "type", "const", "enum", "minLength", "maxLength", "pattern",
  "minimum", "maximum", "minItems", "maxItems", "uniqueItems", "items", "contains", "required",
  "properties", "additionalProperties", "minProperties", "maxProperties", "allOf", "anyOf", "oneOf",
  "not", "if", "then", "else", "$ref"
]);
const SUBSCHEMA_KEYWORDS = ["items", "contains", "additionalProperties", "not", "if", "then", "else", "contentSchema"];
const SUBSCHEMA_LIST_KEYWORDS = ["allOf", "anyOf", "oneOf"];
const SUBSCHEMA_MAP_KEYWORDS = ["properties", "$defs"];

function usesOnlySupportedMechanics(schema) {
  if (typeof schema === "boolean") return true;
  if (schema === null || typeof schema !== "object" || Array.isArray(schema)) return false;
  if (Object.keys(schema).some((key) => !SUPPORTED_SCHEMA_KEYWORDS.has(key))) return false;
  return SUBSCHEMA_KEYWORDS.every((key) => !Object.hasOwn(schema, key) || usesOnlySupportedMechanics(schema[key]))
    && SUBSCHEMA_LIST_KEYWORDS.every((key) => !Array.isArray(schema[key]) || schema[key].every(usesOnlySupportedMechanics))
    && SUBSCHEMA_MAP_KEYWORDS.every((key) => schema[key] === null || typeof schema[key] !== "object"
      || Object.values(schema[key]).every(usesOnlySupportedMechanics));
}

function failClosed(compile, schema) {
  if (!usesOnlySupportedMechanics(schema)) return () => false;
  try {
    return compile();
  } catch {
    return () => false;
  }
}

export function createSchemaAdmission(contractAuthorities) {
  const { ajv, validators } = compileContractValidators(contractAuthorities);
  return {
    async admit(contract, value) {
      const validator = validators[contract.contractId];
      if (!validator) throw new ContractAdmissionException(`MISSING_SDA_PLATFORM_CAPABILITY: schema '${contract.contractId}' is unavailable.`);
      if (!validator(value)) {
        throw new ContractAdmissionException(`CONTRACT_ADMISSION_FAILED: '${contract.contractId}' ${ajv.errorsText(validator.errors)}`);
      }
      return value;
    }
  };
}

export function createSynchronousSchemaAdmission(contractAuthorities, options) {
  const { validators } = compileContractValidators(contractAuthorities, options);
  return {
    admits(contractId, value) {
      const validator = validators[contractId];
      if (!validator) throw new ContractAdmissionException(`MISSING_SDA_PLATFORM_CAPABILITY: schema '${contractId}' is unavailable.`);
      return validator(value) === true;
    }
  };
}

export function matchesSchema(schema, value) {
  const supported = new Set(["type", "required", "properties", "additionalProperties", "minLength"]);
  const unsupported = Object.keys(schema).filter((key) => !supported.has(key));
  if (unsupported.length) throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: unsupported schema mechanics '${unsupported.join(",")}'`);
  const types = {
    object: value !== null && typeof value === "object" && !Array.isArray(value),
    array: Array.isArray(value), string: typeof value === "string", integer: Number.isInteger(value),
    number: typeof value === "number" && Number.isFinite(value), boolean: typeof value === "boolean", null: value === null
  };
  if (schema.type && !types[schema.type]) return false;
  if (typeof value === "string" && schema.minLength !== undefined && value.length < schema.minLength) return false;
  if (types.object) {
    if ((schema.required ?? []).some((key) => !Object.hasOwn(value, key))) return false;
    const properties = schema.properties ?? {};
    if (schema.additionalProperties === false && Object.keys(value).some((key) => !Object.hasOwn(properties, key))) return false;
    if (Object.entries(properties).some(([key, child]) => Object.hasOwn(value, key) && !matchesSchema(child, value[key]))) return false;
  }
  return true;
}
