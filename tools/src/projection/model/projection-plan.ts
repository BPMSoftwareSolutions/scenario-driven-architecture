export interface ProjectionPlanFile {
  readonly relativePath: string;
  readonly content: string;
}

export interface ProjectionPlan {
  readonly outputDirectory: string;
  readonly files: readonly ProjectionPlanFile[];
}
