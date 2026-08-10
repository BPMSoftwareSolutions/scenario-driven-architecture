#!/usr/bin/env node
"use strict";

/**
 * Structural projector: canonical kernel schemas + a per-language
 * projection profile -> generated C# record source. Structural
 * (contract-model) projection only. Proves or disproves the projection
 * thesis by generating a second, independent copy of
 * ScenarioKernel.Contracts into a distinct namespace/directory and
 * letting the real compiler and a structural diff (see
 * compares-projected-shape.js) judge it, rather than trusting the
 * projector because it ran.
 *
 * JSON-Schema-pattern detection (nullable-via-oneOf, the
 * reference-or-inline-stub union, required/optional/const partitioning)
 * is shared with the Node and Python projectors via
 * walks-canonical-schemas.js — that part doesn't vary by language. Type
 * mapping and rendering below is C#-specific policy.
 *
 * Every mapping rule below was reverse-derived from, and cross-checked
 * against, the already-admitted hand-written ScenarioKernel.Contracts —
 * not invented independently. Two rules are NOT purely mechanical
 * (nestedTypeOverrides, referenceOrInlineStubFlattening's result naming)
 * and are declared as profile data for exactly that reason: they are
 * genuine naming decisions a schema alone can't determine, not gaps in
 * the projector.
 */

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");
const {
  PRIMITIVE_DEFS,
  createSchemaLoader,
  detectNullableOneOf,
  detectReferenceOrInlineStub,
  partitionProperties
} = require("./walks-canonical-schemas");

const SCHEMAS_DIR = path.join(REPO_ROOT, "kernel", "schemas");
const PROFILE_PATH = path.join(
  REPO_ROOT,
  "languages",
  "csharp",
  "projection",
  "scenario-kernel-csharp.projection.json"
);

const loadSchema = createSchemaLoader(SCHEMAS_DIR);

function pascalCase(name) {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function csharpLiteral(value) {
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") return String(value);
  throw new Error(`Don't know how to render a C# literal for ${JSON.stringify(value)}`);
}

class Projector {
  constructor(profile) {
    this.profile = profile;
    this.overrides = profile.nestedTypeOverrides || {};

    // "scenario.schema.json" -> "Scenario", for whole-file $ref resolution.
    this.schemaFileToTypeName = new Map();
    for (const obj of profile.objects) {
      if (!obj.schemaRef.includes("#")) {
        this.schemaFileToTypeName.set(obj.schemaRef, obj.typeName);
      }
    }

    this.types = new Map(); // typeName -> { comment, fields: [...], consts: [...] }
    this.emissionOrder = [];
  }

  registerType(typeName, definition) {
    if (this.types.has(typeName)) return;
    this.types.set(typeName, definition);
    this.emissionOrder.push(typeName);
  }

  mapType(propSchema, context) {
    if (propSchema.$ref) {
      return this.mapRef(propSchema.$ref, context);
    }

    if (propSchema.oneOf) {
      return this.mapOneOf(propSchema.oneOf, context);
    }

    if (propSchema.type === "object") {
      const override = this.overrides[context.pointer];
      const typeName = override || `${context.parentTypeName}${pascalCase(context.fieldName)}`;
      if (!this.types.has(typeName)) {
        const fragmentIndex = context.pointer.indexOf("#");
        const pointerPrefix = fragmentIndex >= 0 ? context.pointer.slice(fragmentIndex) : context.pointer;
        this.deriveObjectType(typeName, propSchema, context.schemaFileName, pointerPrefix);
      }
      return typeName;
    }

    if (propSchema.type === "array") {
      const itemType = this.mapType(propSchema.items, {
        ...context,
        pointer: `${context.pointer}/items`
      });
      return `IReadOnlyList<${itemType}>`;
    }

    if (propSchema.type === "boolean") return "bool";

    // "closedVocabularyStrategy": "string" — a closed enum is still a plain
    // string in this profile, matching every hand-written file's choice.
    if (propSchema.type === "string") return "string";

    if (propSchema.type === undefined && propSchema.const === undefined) {
      // {} — a fully open schema (scenario-execution.json's input/outcome).
      // Returned WITH its own nullability (openPayloadType is "object?"),
      // not stripped: JSON Schema's {} permits null as a value regardless
      // of whether the *key* is required, so "required" here means
      // "must be present," not "must be non-null" — required-ness and
      // nullability are independent for an open payload, unlike every
      // other mapped type in this projector.
      return this.profile.openPayloadType;
    }

    throw new Error(`Don't know how to project schema at ${context.pointer}: ${JSON.stringify(propSchema)}`);
  }

  mapRef(ref, context) {
    if (ref.startsWith("#/$defs/")) {
      const defName = ref.slice("#/$defs/".length);
      if (PRIMITIVE_DEFS.has(defName)) return "string";
      const pointer = `${context.schemaFileName}#/$defs/${defName}`;
      const override = this.overrides[pointer];
      const typeName = override || `${context.parentTypeName}${pascalCase(defName)}`;
      if (!this.types.has(typeName)) {
        const schema = loadSchema(context.schemaFileName);
        this.deriveObjectType(typeName, schema.$defs[defName], context.schemaFileName, `#/$defs/${defName}`);
      }
      return typeName;
    }

    const [file, fragment] = ref.split("#");
    if (file === "semantic-primitives.schema.json" && fragment) {
      const defName = fragment.replace("/$defs/", "");
      if (PRIMITIVE_DEFS.has(defName)) return "string";
      return pascalCase(defName);
    }

    const typeName = this.schemaFileToTypeName.get(file);
    if (!typeName) {
      throw new Error(`No projected type registered for schema file '${file}' (referenced from ${context.pointer})`);
    }
    return typeName;
  }

  mapOneOf(branches, context) {
    const nullableOther = detectNullableOneOf(branches);
    if (nullableOther) {
      const otherType = this.mapType(nullableOther, context);
      return otherType.endsWith("?") ? otherType : `${otherType}?`;
    }

    const stub = detectReferenceOrInlineStub(branches);
    if (stub) {
      const referencedTypeName = this.mapRef(stub.refBranch.$ref, context);
      const override = this.overrides[context.pointer];
      const resultTypeName = override || `${context.parentTypeName}${referencedTypeName}`;
      if (!this.types.has(resultTypeName)) {
        this.registerType(resultTypeName, {
          comment: `Flattened reference-or-inline-stub union at ${context.pointer} (see projection profile's referenceOrInlineStubFlattening).`,
          fields: [
            { name: pascalCase(stub.idField), type: "string", required: true },
            { name: referencedTypeName, type: `${referencedTypeName}?`, required: false, defaultLiteral: "null" }
          ],
          consts: []
        });
      }
      return resultTypeName;
    }

    throw new Error(`Unrecognized oneOf shape at ${context.pointer} — not a declared projection pattern.`);
  }

  deriveObjectType(typeName, schema, schemaFileName, pointerPrefix) {
    const { requiredEntries, optionalEntries, constEntries } = partitionProperties(schema);

    const mapField = (propName, propSchema, isRequired) => {
      const context = {
        parentTypeName: typeName,
        fieldName: propName,
        schemaFileName,
        pointer: `${schemaFileName}#${pointerPrefix}/properties/${propName}`
      };
      const mappedType = this.mapType(propSchema, context);
      const memberName = pascalCase(propName);

      if (isRequired) {
        return { name: memberName, type: mappedType, required: true };
      }
      if (this.profile.defaultStrategy === "materialize-in-model" && propSchema.default !== undefined) {
        return {
          name: memberName,
          type: mappedType,
          required: false,
          defaultLiteral: csharpLiteral(propSchema.default)
        };
      }
      const nullableType = mappedType.endsWith("?") ? mappedType : `${mappedType}?`;
      return { name: memberName, type: nullableType, required: false, defaultLiteral: "null" };
    };

    const requiredFields = requiredEntries.map(([propName, propSchema]) => mapField(propName, propSchema, true));
    const optionalFields = optionalEntries.map(([propName, propSchema]) => mapField(propName, propSchema, false));
    const consts = constEntries.map(([propName, value]) => ({ name: pascalCase(propName), value }));

    this.registerType(typeName, {
      comment: `Projected from kernel/schemas/${schemaFileName}${pointerPrefix || ""}.`,
      fields: [...requiredFields, ...optionalFields],
      consts
    });
  }

  project() {
    for (const obj of this.profile.objects) {
      const [file, fragment] = obj.schemaRef.split("#");
      if (fragment) {
        const defName = fragment.replace("/$defs/", "");
        const schema = loadSchema(file);
        this.deriveObjectType(obj.typeName, schema.$defs[defName], file, `#/$defs/${defName}`);
      } else {
        const schema = loadSchema(file);
        this.deriveObjectType(obj.typeName, schema, file, "");
      }
    }
  }
}

function renderType(typeName, def) {
  const header =
    `// ${def.comment}\n` +
    `// GENERATED by tools/projection/projects-csharp-structural-model.js — do not hand-edit.\n`;

  const constLines = def.consts.map((c) => `    public const string ${c.name} = ${csharpLiteral(c.value)};`);

  const params = def.fields
    .map((f) => `${f.type} ${f.name}${f.defaultLiteral !== undefined ? ` = ${f.defaultLiteral}` : ""}`)
    .join(",\n    ");

  if (constLines.length === 0) {
    return `${header}public sealed record ${typeName}(\n    ${params});\n`;
  }
  return `${header}public sealed record ${typeName}(\n    ${params})\n{\n${constLines.join("\n")}\n}\n`;
}

// overrides lets promotion tooling (promotes-structural-implementation.js)
// regenerate directly into the real namespace/directory instead of the
// sandboxed .Generated one used everywhere else — every existing call
// site calls main() with no arguments and is completely unaffected.
function main(overrides = {}) {
  const profile = { ...JSON.parse(fs.readFileSync(PROFILE_PATH, "utf8")), ...overrides };
  const projector = new Projector(profile);
  projector.project();

  const outDir = path.join(REPO_ROOT, "languages", "csharp", profile.outputDirectory);
  fs.mkdirSync(outDir, { recursive: true });
  for (const existing of fs.readdirSync(outDir)) {
    if (existing.endsWith(".cs")) fs.unlinkSync(path.join(outDir, existing));
  }

  for (const typeName of projector.emissionOrder) {
    const def = projector.types.get(typeName);
    const content = `namespace ${profile.namespace};\n\n${renderType(typeName, def)}`;
    fs.writeFileSync(path.join(outDir, `${typeName}.cs`), content, "utf8");
    console.log(`  wrote ${typeName}.cs (${def.fields.length} fields, ${def.consts.length} consts)`);
  }

  console.log(`\nProjected ${projector.emissionOrder.length} types into ${path.relative(REPO_ROOT, outDir)}`);
  return projector;
}

if (require.main === module) {
  main();
}

module.exports = { main, Projector, pascalCase };
