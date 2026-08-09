#!/usr/bin/env node
"use strict";

/**
 * Node/TypeScript counterpart to projects-csharp-structural-model.js — see
 * that file for the overall approach. Written independently rather than
 * sharing a schema-walking core with the C# projector: for a prototype
 * whose whole point is proving the schemas themselves are trustworthy
 * projection input, three independently-written walkers agreeing with
 * their respective hand-written, admitted code is stronger evidence than
 * one shared walker being consistently right (or wrong) three times.
 *
 * One structural choice differs deliberately from the hand-written
 * layout: every type here gets its own file (kebab-case of the type
 * name), including nested ones the hand-written code groups into a
 * parent's file (e.g. ScenarioTransitionFrom lives in
 * scenario-transition.ts by hand, scenario-transition-from.ts here).
 * That keeps cross-file import generation mechanical (every reference is
 * a real import) instead of needing a second grouping policy. It's a
 * file-organization difference, not a member-shape one — the comparison
 * script judges shape, not layout.
 */

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");

const SCHEMAS_DIR = path.join(REPO_ROOT, "kernel", "schemas");
const PROFILE_PATH = path.join(
  REPO_ROOT,
  "languages",
  "node",
  "projection",
  "scenario-kernel-node.projection.json"
);

const PRIMITIVE_DEFS = new Set(["semanticId", "semanticVersion", "digest"]);

function kebabCase(typeName) {
  return typeName
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();
}

function screamingSnakeCase(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();
}

function tsLiteral(value) {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  throw new Error(`Don't know how to render a TS literal for ${JSON.stringify(value)}`);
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
    this.enumOverrides = profile.enumTypeOverrides || {};

    this.schemaFileToTypeName = new Map();
    for (const obj of profile.objects) {
      if (!obj.schemaRef.includes("#")) {
        this.schemaFileToTypeName.set(obj.schemaRef, obj.typeName);
      }
    }

    this.types = new Map(); // typeName -> { kind: "object"|"enum", ... }
    this.emissionOrder = [];
  }

  registerType(typeName, definition) {
    if (this.types.has(typeName)) return;
    this.types.set(typeName, definition);
    this.emissionOrder.push(typeName);
  }

  // Returns { type, deps } — deps is every other generated type name this
  // mapped type references (for import generation).
  mapType(propSchema, context) {
    if (propSchema.$ref) return this.mapRef(propSchema.$ref, context);
    if (propSchema.oneOf) return this.mapOneOf(propSchema.oneOf, context);

    if (propSchema.type === "object") {
      const override = this.overrides[context.pointer];
      const typeName = override || `${context.parentTypeName}${context.fieldName.charAt(0).toUpperCase()}${context.fieldName.slice(1)}`;
      if (!this.types.has(typeName)) {
        this.deriveObjectType(typeName, propSchema, context.schemaFileName, context.pointer);
      }
      return { type: typeName, deps: new Set([typeName]) };
    }

    if (propSchema.type === "array") {
      const item = this.mapType(propSchema.items, { ...context, pointer: `${context.pointer}/items` });
      return { type: `${item.type}[]`, deps: item.deps };
    }

    if (propSchema.type === "boolean") return { type: "boolean", deps: new Set() };

    if (propSchema.type === "string" && propSchema.enum) {
      // Whether a closed enum is worth its own named type alias is a
      // judgment call, not something the schema's `enum` keyword alone
      // settles — language-binding.json's `implements` is just as closed
      // as `status` or `kind`, but stays plain `string[]` by hand (likely
      // because it's an open-ended, growing list of schema versions
      // rather than a small fixed category). Only enums with an explicit
      // override get hoisted; everything else falls through to "string",
      // same as an enum-less string property.
      const override = this.enumOverrides[context.pointer];
      if (override) {
        if (!this.types.has(override)) {
          this.registerType(override, {
            kind: "enum",
            comment: `Projected from kernel/schemas/${context.schemaFileName}${context.pointer.split("#")[1] || ""}.`,
            values: propSchema.enum
          });
        }
        return { type: override, deps: new Set([override]) };
      }
    }

    if (propSchema.type === "string") return { type: "string", deps: new Set() };

    if (propSchema.type === undefined && propSchema.const === undefined) {
      return { type: this.profile.openPayloadType, deps: new Set() };
    }

    throw new Error(`Don't know how to project schema at ${context.pointer}: ${JSON.stringify(propSchema)}`);
  }

  mapRef(ref, context) {
    if (ref.startsWith("#/$defs/")) {
      const defName = ref.slice("#/$defs/".length);
      if (PRIMITIVE_DEFS.has(defName)) return { type: "string", deps: new Set() };
      const pointer = `${context.schemaFileName}#/$defs/${defName}`;
      const override = this.overrides[pointer];
      const typeName = override || `${context.parentTypeName}${defName.charAt(0).toUpperCase()}${defName.slice(1)}`;
      if (!this.types.has(typeName)) {
        const schema = loadSchema(context.schemaFileName);
        this.deriveObjectType(typeName, schema.$defs[defName], context.schemaFileName, `#/$defs/${defName}`);
      }
      return { type: typeName, deps: new Set([typeName]) };
    }

    const [file, fragment] = ref.split("#");
    if (file === "semantic-primitives.schema.json" && fragment) {
      const defName = fragment.replace("/$defs/", "");
      if (PRIMITIVE_DEFS.has(defName)) return { type: "string", deps: new Set() };
      const typeName = defName.charAt(0).toUpperCase() + defName.slice(1);
      return { type: typeName, deps: new Set([typeName]) };
    }

    const typeName = this.schemaFileToTypeName.get(file);
    if (!typeName) throw new Error(`No projected type registered for schema file '${file}' (from ${context.pointer})`);
    return { type: typeName, deps: new Set([typeName]) };
  }

  mapOneOf(branches, context) {
    const nullBranch = branches.find((b) => b.type === "null");
    if (nullBranch && branches.length === 2) {
      const other = branches.find((b) => b !== nullBranch);
      const mapped = this.mapType(other, context);
      return { type: mapped.type.includes("| null") ? mapped.type : `${mapped.type} | null`, deps: mapped.deps };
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
        const referenced = this.mapRef(refBranch.$ref, context);
        const idField = inlineBranch.required[0];
        const override = this.overrides[context.pointer];
        const resultTypeName = override || `${context.parentTypeName}${referenced.type}`;
        if (!this.types.has(resultTypeName)) {
          this.registerType(resultTypeName, {
            kind: "object",
            comment: `Flattened reference-or-inline-stub union at ${context.pointer} (see projection profile).`,
            fields: [
              { name: idField, tsType: "string", optional: false, deps: new Set() },
              { name: referenced.type.charAt(0).toLowerCase() + referenced.type.slice(1), tsType: referenced.type, optional: true, deps: new Set([referenced.type]) }
            ]
          });
        }
        return { type: resultTypeName, deps: new Set([resultTypeName]) };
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
      const mapped = this.mapType(propSchema, context);
      // TS `interface` members have no default-value construct at all —
      // unlike a C# record constructor or Python dataclass field, there is
      // nowhere to "materialize" a schema default even if defaultStrategy
      // said to. profile.defaultStrategy is expected to be
      // "preserve-optional" for any typeStrategy: "interface" profile;
      // this projector doesn't branch on it because there is no other
      // value it could honor.
      return { name: propName, tsType: mapped.type, optional: !isRequired, deps: mapped.deps };
    };

    const requiredFields = [];
    for (const propName of required) {
      const propSchema = properties[propName];
      if (propSchema.const !== undefined) {
        consts.push({ name: screamingSnakeCase(propName), value: propSchema.const });
        continue;
      }
      requiredFields.push(mapField(propName, propSchema, true));
    }

    const optionalFields = [];
    for (const [propName, propSchema] of Object.entries(properties)) {
      if (requiredSet.has(propName)) continue;
      if (propSchema.const !== undefined) {
        consts.push({ name: screamingSnakeCase(propName), value: propSchema.const });
        continue;
      }
      optionalFields.push(mapField(propName, propSchema, false));
    }

    this.registerType(typeName, {
      kind: "object",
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

function renderEnum(typeName, def) {
  return `// ${def.comment}\n// GENERATED by tools/projection/projects-node-structural-model.js — do not hand-edit.\nexport type ${typeName} = ${def.values.map(tsLiteral).join(" | ")};\n`;
}

function renderObject(typeName, def, allTypes) {
  const deps = new Set();
  for (const f of def.fields || []) {
    for (const d of f.deps || []) deps.add(d);
  }
  deps.delete(typeName);

  const imports = [...deps]
    .sort()
    .map((dep) => `import type { ${dep} } from "./${kebabCase(dep)}.js";`)
    .join("\n");

  const constLines = (def.consts || []).map((c) => `export const ${c.name} = ${tsLiteral(c.value)} as const;`);

  const fieldLines = (def.fields || []).map((f) => `  ${f.name}${f.optional ? "?" : ""}: ${f.tsType};`);

  const header = `// ${def.comment}\n// GENERATED by tools/projection/projects-node-structural-model.js — do not hand-edit.\n`;
  const body = `export interface ${typeName} {\n${fieldLines.join("\n")}\n}\n`;

  return [imports, imports ? "\n" : "", constLines.length ? constLines.join("\n") + "\n\n" : "", header, body]
    .filter(Boolean)
    .join(imports ? "" : "");
}

function main() {
  const profile = JSON.parse(fs.readFileSync(PROFILE_PATH, "utf8"));
  const projector = new Projector(profile);
  projector.project();

  const outDir = path.join(REPO_ROOT, "languages", "node", profile.outputDirectory);
  fs.mkdirSync(outDir, { recursive: true });
  for (const existing of fs.readdirSync(outDir)) {
    if (existing.endsWith(".ts")) fs.unlinkSync(path.join(outDir, existing));
  }

  for (const typeName of projector.emissionOrder) {
    const def = projector.types.get(typeName);
    const content = def.kind === "enum" ? renderEnum(typeName, def) : renderObject(typeName, def, projector.types);
    fs.writeFileSync(path.join(outDir, `${kebabCase(typeName)}.ts`), content, "utf8");
    console.log(`  wrote ${kebabCase(typeName)}.ts (${typeName}, kind=${def.kind})`);
  }

  console.log(`\nProjected ${projector.emissionOrder.length} types into ${path.relative(REPO_ROOT, outDir)}`);
  return projector;
}

if (require.main === module) {
  main();
}

module.exports = { main, Projector, kebabCase };
