export interface ProjectionProfileObject {
  readonly schemaRef: string;
  readonly typeName: string;
}

export interface StructuralProjectionProfile {
  readonly outputDirectory: string;
  readonly openPayloadType: string;
  readonly nestedTypeOverrides?: Record<string, string>;
  readonly enumTypeOverrides?: Record<string, string>;
  readonly objects: readonly ProjectionProfileObject[];
}
