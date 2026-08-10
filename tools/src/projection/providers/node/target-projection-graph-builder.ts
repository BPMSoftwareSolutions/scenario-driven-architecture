// TypeScript port of the walk performed by tools/projection/projects-node-structural-model.js's
// Projector class. Faithfully reproduces its exact rules so the emitted
// graph renders byte-identical output to the legacy generator.

import type { ConstDef, FieldDef, ObjectTypeDef, TargetProjectionGraph, TypeDef } from "../../model/canonical-type-graph.js";
import type { StructuralProjectionProfile } from "../../model/projection-profile.js";
import {
  PRIMITIVE_DEFS,
  detectNullableOneOf,
  detectReferenceOrInlineStub,
  partitionProperties,
  type JsonSchema,
  type SchemaLoader
} from "../../ir/schema-mechanics.js";
import { screamingSnakeCase } from "./naming.js";

interface MapContext {
  readonly parentTypeName: string;
  readonly fieldName: string;
  readonly schemaFileName: string;
  readonly pointer: string;
}

interface TypeMapping {
  readonly type: string;
  readonly deps: ReadonlySet<string>;
}

export class NodeTargetProjectionGraphBuilder {
  private readonly overrides: Record<string, string>;
  private readonly enumOverrides: Record<string, string>;
  private readonly schemaFileToTypeName = new Map<string, string>();
  private readonly types = new Map<string, TypeDef>();
  private readonly emissionOrder: string[] = [];

  constructor(
    private readonly profile: StructuralProjectionProfile,
    private readonly loadSchema: SchemaLoader
  ) {
    this.overrides = profile.nestedTypeOverrides ?? {};
    this.enumOverrides = profile.enumTypeOverrides ?? {};
    for (const obj of profile.objects) {
      if (!obj.schemaRef.includes("#")) {
        this.schemaFileToTypeName.set(obj.schemaRef, obj.typeName);
      }
    }
  }

  build(): TargetProjectionGraph {
    for (const obj of this.profile.objects) {
      const [file, fragment] = obj.schemaRef.split("#") as [string, string | undefined];
      if (fragment) {
        const defName = fragment.replace("/$defs/", "");
        const schema = this.loadSchema(file);
        const defs = schema["$defs"] as Record<string, JsonSchema>;
        this.deriveObjectType(obj.typeName, defs[defName] as JsonSchema, file, `#/$defs/${defName}`);
      } else {
        const schema = this.loadSchema(file);
        this.deriveObjectType(obj.typeName, schema, file, "");
      }
    }
    return { types: this.types, emissionOrder: this.emissionOrder };
  }

  private registerType(typeName: string, definition: TypeDef): void {
    if (this.types.has(typeName)) return;
    this.types.set(typeName, definition);
    this.emissionOrder.push(typeName);
  }

  private mapType(propSchema: JsonSchema, context: MapContext): TypeMapping {
    if (propSchema["$ref"]) return this.mapRef(propSchema["$ref"] as string, context);
    if (propSchema["oneOf"]) return this.mapOneOf(propSchema["oneOf"], context);

    if (propSchema["type"] === "object") {
      const override = this.overrides[context.pointer];
      const typeName = override ||
        `${context.parentTypeName}${context.fieldName.charAt(0).toUpperCase()}${context.fieldName.slice(1)}`;
      if (!this.types.has(typeName)) {
        const fragmentIndex = context.pointer.indexOf("#");
        const pointerPrefix = fragmentIndex >= 0 ? context.pointer.slice(fragmentIndex) : context.pointer;
        this.deriveObjectType(typeName, propSchema, context.schemaFileName, pointerPrefix);
      }
      return { type: typeName, deps: new Set([typeName]) };
    }

    if (propSchema["type"] === "array") {
      const item = this.mapType(propSchema["items"] as JsonSchema, { ...context, pointer: `${context.pointer}/items` });
      return { type: `${item.type}[]`, deps: item.deps };
    }

    if (propSchema["type"] === "boolean") return { type: "boolean", deps: new Set() };

    if (propSchema["type"] === "string" && propSchema["enum"]) {
      const override = this.enumOverrides[context.pointer];
      if (override) {
        if (!this.types.has(override)) {
          this.registerType(override, {
            kind: "enum",
            comment: `Projected from kernel/schemas/${context.schemaFileName}${context.pointer.split("#")[1] || ""}.`,
            values: propSchema["enum"] as readonly (string | number | boolean)[]
          });
        }
        return { type: override, deps: new Set([override]) };
      }
    }

    if (propSchema["type"] === "string") return { type: "string", deps: new Set() };

    if (propSchema["type"] === undefined && propSchema["const"] === undefined) {
      return { type: this.profile.openPayloadType, deps: new Set() };
    }

    throw new Error(`Don't know how to project schema at ${context.pointer}: ${JSON.stringify(propSchema)}`);
  }

  private mapRef(ref: string, context: MapContext): TypeMapping {
    if (ref.startsWith("#/$defs/")) {
      const defName = ref.slice("#/$defs/".length);
      if (PRIMITIVE_DEFS.has(defName)) return { type: "string", deps: new Set() };
      const pointer = `${context.schemaFileName}#/$defs/${defName}`;
      const override = this.overrides[pointer];
      const typeName = override || `${context.parentTypeName}${defName.charAt(0).toUpperCase()}${defName.slice(1)}`;
      if (!this.types.has(typeName)) {
        const schema = this.loadSchema(context.schemaFileName);
        const defs = schema["$defs"] as Record<string, JsonSchema>;
        this.deriveObjectType(typeName, defs[defName] as JsonSchema, context.schemaFileName, `#/$defs/${defName}`);
      }
      return { type: typeName, deps: new Set([typeName]) };
    }

    const [file, fragment] = ref.split("#") as [string, string | undefined];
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

  private mapOneOf(branches: unknown, context: MapContext): TypeMapping {
    const nullableOther = detectNullableOneOf(branches);
    if (nullableOther) {
      const mapped = this.mapType(nullableOther, context);
      return { type: mapped.type.includes("| null") ? mapped.type : `${mapped.type} | null`, deps: mapped.deps };
    }

    const stub = detectReferenceOrInlineStub(branches);
    if (stub) {
      const referenced = this.mapRef(stub.refBranch["$ref"] as string, context);
      const override = this.overrides[context.pointer];
      const resultTypeName = override || `${context.parentTypeName}${referenced.type}`;
      if (!this.types.has(resultTypeName)) {
        const fields: FieldDef[] = [
          { name: stub.idField, tsType: "string", optional: false, deps: new Set() },
          {
            name: referenced.type.charAt(0).toLowerCase() + referenced.type.slice(1),
            tsType: referenced.type,
            optional: true,
            deps: new Set([referenced.type])
          }
        ];
        this.registerType(resultTypeName, {
          kind: "object",
          comment: `Flattened reference-or-inline-stub union at ${context.pointer} (see projection profile).`,
          fields,
          consts: []
        });
      }
      return { type: resultTypeName, deps: new Set([resultTypeName]) };
    }

    throw new Error(`Unrecognized oneOf shape at ${context.pointer} — not a declared projection pattern.`);
  }

  private deriveObjectType(typeName: string, schema: JsonSchema, schemaFileName: string, pointerPrefix: string): void {
    const { requiredEntries, optionalEntries, constEntries } = partitionProperties(schema);

    const mapField = (propName: string, propSchema: JsonSchema, isRequired: boolean): FieldDef => {
      const context: MapContext = {
        parentTypeName: typeName,
        fieldName: propName,
        schemaFileName,
        pointer: `${schemaFileName}#${pointerPrefix}/properties/${propName}`
      };
      const mapped = this.mapType(propSchema, context);
      return { name: propName, tsType: mapped.type, optional: !isRequired, deps: mapped.deps };
    };

    const requiredFields = requiredEntries.map(([propName, propSchema]) => mapField(propName, propSchema, true));
    const optionalFields = optionalEntries.map(([propName, propSchema]) => mapField(propName, propSchema, false));
    const consts: ConstDef[] = constEntries.map(([propName, value]) => ({
      name: screamingSnakeCase(propName),
      value: value as string | number | boolean
    }));

    const def: ObjectTypeDef = {
      kind: "object",
      comment: `Projected from kernel/schemas/${schemaFileName}${pointerPrefix || ""}.`,
      fields: [...requiredFields, ...optionalFields],
      consts
    };
    this.registerType(typeName, def);
  }
}
