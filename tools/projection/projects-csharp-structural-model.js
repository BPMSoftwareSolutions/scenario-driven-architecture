#!/usr/bin/env node
"use strict";

/**
 * Prototype structural projector: canonical kernel schemas + a per-language
 * projection profile -> generated C# record source. Deliberately narrow —
 * structural (contract-model) projection only, one language only. Proves
 * or disproves the projection thesis by generating a second, independent
 * copy of ScenarioKernel.Contracts into a distinct namespace/directory and
 * letting the real compiler and a structural diff (see
 * compares-projected-shape.js) judge it, rather than trusting the
 * projector because it ran.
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

const SCHEMAS_DIR = path.join(REPO_ROOT, "kernel", "schemas");
const PROFILE_PATH = path.join(
  REPO_ROOT,
  "languages",
  "csharp",
  "projection",
  "scenario-kernel-csharp.projection.json"
);

const PRIMITIVE_DEFS = new Set(["semanticId", "semanticVersion", "digest"]);

function pascalCase(name) {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function csharpLiteral(value) {
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") return String(value);
  throw new Error(`Don't know how to render a C# literal for ${JSON.stringify(value)}`);
}

const schemaCache = new Map();
function loadSchema(fileName) {
  if (!schemaCache.has(fileName)) {
    schemaCache.set(fileName, JSON.parse(fs.readFileSync(path.join(SCHEMAS_DIR, fileName), "utf8")));
  }
  return schemaCache.get(fileName);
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
        this.deriveObjectType(typeName, propSchema, context.schemaFileName, context.pointer);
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
    const nullBranch = branches.find((b) => b.type === "null");
    if (nullBranch && branches.length === 2) {
      const other = branches.find((b) => b !== nullBranch);
      const otherType = this.mapType(other, context);
      return otherType.endsWith("?") ? otherType : `${otherType}?`;
    }

    if (branches.length === 2) {
      const refBranch = branches.find((b) => b.$ref);
      const inlineBranch = branches.find((b) => b !== refBranch && b.type === "object");
      const isReferenceOrInlineStub =
        refBranch &&
        inlineBranch &&
        Array.isArray(inlineBranch.required) &&
        inlineBranch.required.length === 1 &&
        Object.keys(inlineBranch.properties || {}).length === 1 &&
        Object.keys(inlineBranch.properties)[0] === inlineBranch.required[0];

      if (isReferenceOrInlineStub) {
        const referencedTypeName = this.mapRef(refBranch.$ref, context);
        const idField = inlineBranch.required[0];
        const override = this.overrides[context.pointer];
        const resultTypeName = override || `${context.parentTypeName}${referencedTypeName}`;
        if (!this.types.has(resultTypeName)) {
          this.registerType(resultTypeName, {
            comment: `Flattened reference-or-inline-stub union at ${context.pointer} (see projection profile's referenceOrInlineStubFlattening).`,
            fields: [
              { name: pascalCase(idField), type: "string", required: true },
              { name: referencedTypeName, type: `${referencedTypeName}?`, required: false, defaultLiteral: "null" }
            ],
            consts: []
          });
        }
        return resultTypeName;
      }
    }

    throw new Error(`Unrecognized oneOf shape at ${context.pointer} — not a declared projection pattern.`);
  }

  deriveObjectType(typeName, schema, schemaFileName, pointerPrefix) {
    const required = schema.required || [];
    const requiredSet = new Set(required);
    const properties = schema.properties || {};
    const consts = [];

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

    const requiredFields = [];
    for (const propName of required) {
      const propSchema = properties[propName];
      if (propSchema.const !== undefined) {
        consts.push({ name: pascalCase(propName), value: propSchema.const });
        continue;
      }
      requiredFields.push(mapField(propName, propSchema, true));
    }

    const optionalFields = [];
    for (const [propName, propSchema] of Object.entries(properties)) {
      if (requiredSet.has(propName)) continue;
      if (propSchema.const !== undefined) {
        consts.push({ name: pascalCase(propName), value: propSchema.const });
        continue;
      }
      optionalFields.push(mapField(propName, propSchema, false));
    }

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

function main() {
  const profile = JSON.parse(fs.readFileSync(PROFILE_PATH, "utf8"));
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
