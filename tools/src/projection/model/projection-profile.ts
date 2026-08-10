export type ProjectionTarget = "csharp" | "go" | "java" | "node" | "python";

export interface ProjectionProfileObject {
  readonly schemaRef: string;
  readonly typeName: string;
}

export interface StructuralProjectionProfile {
  readonly projectionType: "scenario-kernel-language-projection.v1";
  readonly language: ProjectionTarget;
  readonly implementationId: string;
  readonly outputDirectory: string;
  readonly openPayloadType: string;
  readonly typeStrategy: string;
  readonly memberNaming: "pascal-case" | "preserve" | "snake_case";
  readonly arrayStrategy: string;
  readonly defaultStrategy: "materialize-in-model" | "preserve-optional";
  readonly namespace?: string;
  readonly reservedWordSuffix?: string;
  readonly reservedWords?: readonly string[];
  readonly nestedTypeOverrides?: Readonly<Record<string, string>>;
  readonly enumTypeOverrides?: Readonly<Record<string, string>>;
  readonly executionMechanics?: Readonly<Record<string, unknown>>;
  readonly objects: readonly ProjectionProfileObject[];
}
