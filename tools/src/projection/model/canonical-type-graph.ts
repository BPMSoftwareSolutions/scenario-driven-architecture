export interface FieldDef {
  readonly name: string;
  readonly tsType: string;
  readonly optional: boolean;
  readonly deps: ReadonlySet<string>;
}

export interface ConstDef {
  readonly name: string;
  readonly value: string | number | boolean;
}

export interface ObjectTypeDef {
  readonly kind: "object";
  readonly comment: string;
  readonly fields: readonly FieldDef[];
  readonly consts: readonly ConstDef[];
}

export interface EnumTypeDef {
  readonly kind: "enum";
  readonly comment: string;
  readonly values: readonly (string | number | boolean)[];
}

export type TypeDef = ObjectTypeDef | EnumTypeDef;

export interface TargetProjectionGraph {
  readonly types: ReadonlyMap<string, TypeDef>;
  readonly emissionOrder: readonly string[];
}
