#!/usr/bin/env node
"use strict";

/**
 * Python counterpart to projects-csharp-structural-model.js /
 * projects-node-structural-model.js — see the C# file for the overall
 * approach and why these are three independent walkers rather than one
 * shared core. Same one-type-per-file simplification as the Node
 * projector, for the same reason (mechanical, always-real imports).
 */

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");

const SCHEMAS_DIR = path.join(REPO_ROOT, "kernel", "schemas");
const PROFILE_PATH = path.join(
  REPO_ROOT,
  "languages",
  "python",
  "projection",
  "scenario-kernel-python.projection.json"
);

const PRIMITIVE_DEFS = new Set(["semanticId", "semanticVersion", "digest"]);

function snakeCase(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

function screamingSnakeCase(name) {
  return snakeCase(name).toUpperCase();
}

function pyLiteral(value) {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number") return String(value);
  throw new Error(`Don't know how to render a Python literal for ${JSON.stringify(value)}`);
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
    this.reservedWords = new Set(profile.reservedWords || []);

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

  memberName(propName) {
    const base = snakeCase(propName);
    return this.reservedWords.has(base) ? `${base}_` : base;
  }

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
      return { type: `tuple[${item.type}, ...]`, deps: item.deps };
    }

    if (propSchema.type === "boolean") return { type: "bool", deps: new Set() };

    if (propSchema.type === "string" && propSchema.enum) {
      // Same "override present -> hoist, else plain string" policy as the
      // Node projector, verified against the same real exception
      // (language-binding.json's `implements` stays tuple[str, ...]).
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

    if (propSchema.type === "string") return { type: "str", deps: new Set() };

    if (propSchema.type === undefined && propSchema.const === undefined) {
      return { type: this.profile.openPayloadType, deps: new Set() };
    }

    throw new Error(`Don't know how to project schema at ${context.pointer}: ${JSON.stringify(propSchema)}`);
  }

  mapRef(ref, context) {
    if (ref.startsWith("#/$defs/")) {
      const defName = ref.slice("#/$defs/".length);
      if (PRIMITIVE_DEFS.has(defName)) return { type: "str", deps: new Set() };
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
      if (PRIMITIVE_DEFS.has(defName)) return { type: "str", deps: new Set() };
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
      return { type: mapped.type.endsWith(" | None") ? mapped.type : `${mapped.type} | None`, deps: mapped.deps };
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
              { name: this.memberName(idField), type: "str", required: true, deps: new Set() },
              {
                name: snakeCase(referenced.type),
                type: `${referenced.type} | None`,
                required: false,
                defaultLiteral: "None",
                deps: new Set([referenced.type])
              }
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
      const name = this.memberName(propName);
      if (isRequired) {
        return { name, type: mapped.type, required: true, deps: mapped.deps };
      }
      if (this.profile.defaultStrategy === "materialize-in-model" && propSchema.default !== undefined) {
        return { name, type: mapped.type, required: false, defaultLiteral: pyLiteral(propSchema.default), deps: mapped.deps };
      }
      const optionalType = mapped.type.endsWith(" | None") ? mapped.type : `${mapped.type} | None`;
      return { name, type: optionalType, required: false, defaultLiteral: "None", deps: mapped.deps };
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
  const doc = `"""${def.comment}\nGENERATED by tools/projection/projects-python-structural-model.js — do not hand-edit.\n"""\n\n`;
  return `${doc}from __future__ import annotations\n\nfrom typing import Literal\n\n${typeName} = Literal[${def.values.map(pyLiteral).join(", ")}]\n`;
}

function renderObject(typeName, def) {
  const deps = new Set();
  for (const f of def.fields || []) {
    for (const d of f.deps || []) deps.add(d);
  }
  deps.delete(typeName);

  const imports = [...deps]
    .sort()
    .map((dep) => `from .${snakeCase(dep)} import ${dep}`)
    .join("\n");

  const needsLiteralImport = (def.consts || []).length > 0;

  const doc = `"""${def.comment}\nGENERATED by tools/projection/projects-python-structural-model.js — do not hand-edit.\n"""\n\n`;
  const futureImport = "from __future__ import annotations\n\n";
  const typingImport = needsLiteralImport ? "from typing import Literal\n\n" : "";
  const dataclassImport = "from dataclasses import dataclass\n";

  const constLines = (def.consts || []).map(
    (c) => `${c.name}: Literal[${pyLiteral(c.value)}] = ${pyLiteral(c.value)}`
  );

  const fieldLines = (def.fields || []).map(
    (f) => `    ${f.name}: ${f.type}${f.defaultLiteral !== undefined ? ` = ${f.defaultLiteral}` : ""}`
  );

  const parts = [doc, futureImport, typingImport, dataclassImport];
  if (imports) parts.push(`${imports}\n`);
  parts.push("\n");
  if (constLines.length) parts.push(`${constLines.join("\n")}\n\n\n`);
  parts.push(`@dataclass(frozen=True)\nclass ${typeName}:\n${fieldLines.join("\n")}\n`);

  return parts.join("");
}

function main() {
  const profile = JSON.parse(fs.readFileSync(PROFILE_PATH, "utf8"));
  const projector = new Projector(profile);
  projector.project();

  const outDir = path.join(REPO_ROOT, "languages", "python", profile.outputDirectory);
  fs.mkdirSync(outDir, { recursive: true });
  for (const existing of fs.readdirSync(outDir)) {
    if (existing.endsWith(".py")) fs.unlinkSync(path.join(outDir, existing));
  }

  for (const typeName of projector.emissionOrder) {
    const def = projector.types.get(typeName);
    const content = def.kind === "enum" ? renderEnum(typeName, def) : renderObject(typeName, def);
    fs.writeFileSync(path.join(outDir, `${snakeCase(typeName)}.py`), content, "utf8");
    console.log(`  wrote ${snakeCase(typeName)}.py (${typeName}, kind=${def.kind})`);
  }

  const initContent = "\"\"\"GENERATED namespace package marker — do not hand-edit.\"\"\"\n";
  fs.writeFileSync(path.join(outDir, "__init__.py"), initContent, "utf8");

  console.log(`\nProjected ${projector.emissionOrder.length} types into ${path.relative(REPO_ROOT, outDir)}`);
  return projector;
}

if (require.main === module) {
  main();
}

module.exports = { main, Projector, snakeCase };
