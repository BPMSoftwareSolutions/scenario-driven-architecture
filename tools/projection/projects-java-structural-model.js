#!/usr/bin/env node
"use strict";

/**
 * Projects the canonical JSON Schema structural model into idiomatic Java
 * records and enums. Pattern recognition is shared with the already-admitted
 * C#/Node/Python projectors; only Java rendering policy lives here.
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
  "java",
  "projection",
  "scenario-kernel-java.projection.json"
);
const loadSchema = createSchemaLoader(SCHEMAS_DIR);

function screamingSnakeCase(value) {
  return value.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[^A-Za-z0-9]+/g, "_").toUpperCase();
}

function javaLiteral(value) {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  throw new Error(`Cannot render Java literal ${JSON.stringify(value)}`);
}

class Projector {
  constructor(profile) {
    this.profile = profile;
    this.overrides = profile.nestedTypeOverrides || {};
    this.enumOverrides = profile.enumTypeOverrides || {};
    this.reservedWords = new Set(profile.reservedWords || []);
    this.schemaFileToTypeName = new Map();
    for (const object of profile.objects) {
      if (!object.schemaRef.includes("#")) this.schemaFileToTypeName.set(object.schemaRef, object.typeName);
    }
    this.types = new Map();
    this.emissionOrder = [];
  }

  registerType(typeName, definition) {
    if (this.types.has(typeName)) return;
    this.types.set(typeName, definition);
    this.emissionOrder.push(typeName);
  }

  memberName(name) {
    return this.reservedWords.has(name) ? `${name}_` : name;
  }

  mapType(schema, context) {
    if (schema.$ref) return this.mapRef(schema.$ref, context);
    if (schema.oneOf) return this.mapOneOf(schema.oneOf, context);
    if (schema.type === "object") {
      const typeName = this.overrides[context.pointer] ||
        `${context.parentTypeName}${context.fieldName.charAt(0).toUpperCase()}${context.fieldName.slice(1)}`;
      if (!this.types.has(typeName)) {
        const fragmentIndex = context.pointer.indexOf("#");
        const pointerPrefix = fragmentIndex >= 0 ? context.pointer.slice(fragmentIndex) : context.pointer;
        this.deriveObjectType(typeName, schema, context.schemaFileName, pointerPrefix);
      }
      return { type: typeName, deps: new Set([typeName]) };
    }
    if (schema.type === "array") {
      const item = this.mapType(schema.items, { ...context, pointer: `${context.pointer}/items` });
      return { type: `List<${item.type}>`, deps: item.deps, needsList: true };
    }
    if (schema.type === "boolean") return { type: "boolean", deps: new Set() };
    if (schema.type === "integer") return { type: "long", deps: new Set() };
    if (schema.type === "number") return { type: "double", deps: new Set() };
    if (schema.type === "string" && schema.enum) {
      const typeName = this.enumOverrides[context.pointer];
      if (typeName) {
        if (!this.types.has(typeName)) {
          this.registerType(typeName, { kind: "enum", values: schema.enum, source: context.pointer });
        }
        return { type: typeName, deps: new Set([typeName]) };
      }
    }
    if (schema.type === "string") return { type: "String", deps: new Set() };
    if (schema.type === undefined && schema.const === undefined) return { type: "Object", deps: new Set() };
    throw new Error(`Unsupported schema shape at ${context.pointer}: ${JSON.stringify(schema)}`);
  }

  mapRef(ref, context) {
    if (ref.startsWith("#/$defs/")) {
      const defName = ref.slice("#/$defs/".length);
      if (PRIMITIVE_DEFS.has(defName)) return { type: "String", deps: new Set() };
      const pointer = `${context.schemaFileName}#/$defs/${defName}`;
      const typeName = this.overrides[pointer] ||
        `${context.parentTypeName}${defName.charAt(0).toUpperCase()}${defName.slice(1)}`;
      if (!this.types.has(typeName)) {
        this.deriveObjectType(typeName, loadSchema(context.schemaFileName).$defs[defName], context.schemaFileName, `#/$defs/${defName}`);
      }
      return { type: typeName, deps: new Set([typeName]) };
    }

    const [file, fragment] = ref.split("#");
    if (file === "semantic-primitives.schema.json" && fragment) {
      const defName = fragment.replace("/$defs/", "");
      if (PRIMITIVE_DEFS.has(defName)) return { type: "String", deps: new Set() };
      const typeName = defName.charAt(0).toUpperCase() + defName.slice(1);
      return { type: typeName, deps: new Set([typeName]) };
    }
    const typeName = this.schemaFileToTypeName.get(file);
    if (!typeName) throw new Error(`No projected Java type for '${file}' at ${context.pointer}`);
    return { type: typeName, deps: new Set([typeName]) };
  }

  mapOneOf(branches, context) {
    const nullable = detectNullableOneOf(branches);
    if (nullable) return this.mapType(nullable, context);

    const stub = detectReferenceOrInlineStub(branches);
    if (stub) {
      const referenced = this.mapRef(stub.refBranch.$ref, context);
      const typeName = this.overrides[context.pointer] || `${context.parentTypeName}${referenced.type}`;
      if (!this.types.has(typeName)) {
        this.registerType(typeName, {
          kind: "record",
          source: context.pointer,
          fields: [
            { name: this.memberName(stub.idField), type: "String", deps: new Set() },
            { name: referenced.type.charAt(0).toLowerCase() + referenced.type.slice(1), type: referenced.type, deps: new Set([referenced.type]) }
          ],
          consts: []
        });
      }
      return { type: typeName, deps: new Set([typeName]) };
    }
    throw new Error(`Unsupported oneOf at ${context.pointer}`);
  }

  deriveObjectType(typeName, schema, schemaFileName, pointerPrefix) {
    const { requiredEntries, optionalEntries, constEntries } = partitionProperties(schema);
    const mapField = ([name, property], required) => {
      const mapped = this.mapType(property, {
        parentTypeName: typeName,
        fieldName: name,
        schemaFileName,
        pointer: `${schemaFileName}#${pointerPrefix}/properties/${name}`
      });
      const boxed = !required && mapped.type === "boolean" ? "Boolean"
        : !required && mapped.type === "long" ? "Long"
        : !required && mapped.type === "double" ? "Double"
        : mapped.type;
      return {
        name: this.memberName(name),
        type: boxed,
        deps: mapped.deps,
        needsList: mapped.needsList || mapped.type.startsWith("List<")
      };
    };
    this.registerType(typeName, {
      kind: "record",
      source: `${schemaFileName}${pointerPrefix}`,
      fields: [
        ...requiredEntries.map((entry) => mapField(entry, true)),
        ...optionalEntries.map((entry) => mapField(entry, false))
      ],
      consts: constEntries.map(([name, value]) => ({ name: screamingSnakeCase(name), value }))
    });
  }

  project() {
    for (const object of this.profile.objects) {
      const [file, fragment] = object.schemaRef.split("#");
      const schema = loadSchema(file);
      if (fragment) {
        const defName = fragment.replace("/$defs/", "");
        this.deriveObjectType(object.typeName, schema.$defs[defName], file, `#/$defs/${defName}`);
      } else {
        this.deriveObjectType(object.typeName, schema, file, "");
      }
    }
  }
}

function renderEnum(packageName, typeName, definition) {
  const constants = definition.values.map((value) => `    ${screamingSnakeCase(value)}(${javaLiteral(value)})`).join(",\n");
  return `package ${packageName};

/** Projected from kernel/schemas/${definition.source}. */
// GENERATED by tools/projection/projects-java-structural-model.js — do not hand-edit.
public enum ${typeName} {
${constants};

    private final String wireValue;

    ${typeName}(String wireValue) {
        this.wireValue = wireValue;
    }

    public String wireValue() {
        return wireValue;
    }
}
`;
}

function renderRecord(packageName, typeName, definition) {
  const needsList = definition.fields.some((field) => field.needsList || field.type.startsWith("List<"));
  const components = definition.fields.map((field) => `    ${field.type} ${field.name}`).join(",\n");
  const consts = definition.consts.map((constant) =>
    `    public static final String ${constant.name} = ${javaLiteral(constant.value)};`).join("\n");
  const body = consts ? ` {\n${consts}\n}` : " {}";
  return `package ${packageName};
${needsList ? "\nimport java.util.List;\n" : ""}
/** Projected from kernel/schemas/${definition.source}. */
// GENERATED by tools/projection/projects-java-structural-model.js — do not hand-edit.
public record ${typeName}(
${components}
)${body}
`;
}

function main(overrides = {}) {
  const profile = { ...JSON.parse(fs.readFileSync(PROFILE_PATH, "utf8")), ...overrides };
  const projector = new Projector(profile);
  projector.project();
  const outDir = path.join(REPO_ROOT, "languages", "java", profile.outputDirectory);
  fs.mkdirSync(outDir, { recursive: true });
  for (const file of fs.readdirSync(outDir)) {
    if (file.endsWith(".java")) fs.unlinkSync(path.join(outDir, file));
  }
  for (const typeName of projector.emissionOrder) {
    const definition = projector.types.get(typeName);
    const content = definition.kind === "enum"
      ? renderEnum(profile.namespace, typeName, definition)
      : renderRecord(profile.namespace, typeName, definition);
    fs.writeFileSync(path.join(outDir, `${typeName}.java`), content, "utf8");
    console.log(`  wrote ${typeName}.java (${definition.kind})`);
  }
  console.log(`Projected ${projector.emissionOrder.length} Java types into ${path.relative(REPO_ROOT, outDir)}`);
  return projector;
}

if (require.main === module) main();

module.exports = { main, Projector };
