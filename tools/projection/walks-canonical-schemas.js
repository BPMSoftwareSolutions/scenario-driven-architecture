"use strict";

/**
 * The genuinely mechanical part of structural projection, shared by all
 * three language projectors: schema loading, and detection of the two
 * JSON Schema patterns that need special handling before a language's own
 * rendering rules ever get involved. Deliberately does NOT decide how a
 * detected pattern is rendered — that's language policy, not schema
 * mechanics, and stays in each language's own projector (see
 * projects-csharp/node/python-structural-model.js).
 *
 * Extracted from three already-independently-verified, byte-identical (in
 * these specific spots) implementations — not a fresh design. Each
 * language projector's own comparison script (compares-*-projected-
 * shape.js) is what actually re-proves correctness after this refactor;
 * this module carries no authority of its own.
 */

const fs = require("node:fs");
const path = require("node:path");

const PRIMITIVE_DEFS = new Set(["semanticId", "semanticVersion", "digest"]);

function createSchemaLoader(schemasDir) {
  const cache = new Map();
  return function loadSchema(fileName) {
    if (!cache.has(fileName)) {
      cache.set(fileName, JSON.parse(fs.readFileSync(path.join(schemasDir, fileName), "utf8")));
    }
    return cache.get(fileName);
  };
}

/**
 * oneOf[X, {type:"null"}] — X is nullable regardless of whether the
 * property itself is required. Returns the non-null branch, or null if
 * `branches` isn't this pattern.
 */
function detectNullableOneOf(branches) {
  if (!Array.isArray(branches) || branches.length !== 2) return null;
  const nullBranch = branches.find((b) => b.type === "null");
  if (!nullBranch) return null;
  return branches.find((b) => b !== nullBranch);
}

/**
 * oneOf[ $ref to a full object schema, inline object requiring exactly
 * one identifier property ] — a reference-or-inline-stub union, always
 * flattened to one record (identifier field + optional referenced-type
 * field) rather than a discriminated union, per every admitted embodiment
 * observed so far. Returns { refBranch, idField }, or null if `branches`
 * isn't this pattern. The result TYPE NAME is never derivable from this
 * detection alone — every profile must declare it via nestedTypeOverrides.
 */
function detectReferenceOrInlineStub(branches) {
  if (!Array.isArray(branches) || branches.length !== 2) return null;
  const refBranch = branches.find((b) => b.$ref);
  const inlineBranch = branches.find((b) => b !== refBranch && b.type === "object");
  if (!refBranch || !inlineBranch) return null;
  const required = inlineBranch.required;
  const properties = inlineBranch.properties || {};
  const propertyNames = Object.keys(properties);
  if (!Array.isArray(required) || required.length !== 1) return null;
  if (propertyNames.length !== 1 || propertyNames[0] !== required[0]) return null;
  return { refBranch, idField: required[0] };
}

/**
 * Splits a schema's properties into three ordered lists — required
 * (non-const), optional (non-const), and const — WITHOUT deciding how any
 * of them render. Order is preserved: required entries in the schema's
 * own `required` array order, optional entries in `properties`
 * declaration order (excluding whatever is required or const) — verified
 * to match every admitted hand-written file's member order across all
 * three languages before this was extracted.
 */
function partitionProperties(schema) {
  const required = schema.required || [];
  const requiredSet = new Set(required);
  const properties = schema.properties || {};

  const requiredEntries = [];
  const constEntries = [];
  for (const propName of required) {
    const propSchema = properties[propName];
    if (propSchema.const !== undefined) {
      constEntries.push([propName, propSchema.const]);
      continue;
    }
    requiredEntries.push([propName, propSchema]);
  }

  const optionalEntries = [];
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

module.exports = {
  PRIMITIVE_DEFS,
  createSchemaLoader,
  detectNullableOneOf,
  detectReferenceOrInlineStub,
  partitionProperties
};
