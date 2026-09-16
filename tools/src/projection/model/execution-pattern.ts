/** The closed pattern set: the transition-v2 topology kinds plus the kernel-native fold. */
export type ExecutionPatternType =
  | "sequence"
  | "selection"
  | "broadcast"
  | "join"
  | "recurrence"
  | "return"
  | "failure"
  | "cancellation"
  | "decomposition"
  | "for-each";

export type CellAltitude = "scenario" | "mechanic" | "provider" | "physical";

/** A field a projection may branch on. Everything not listed here is data. */
export interface ExecutionPatternDecision {
  readonly field: string;
  readonly values?: readonly unknown[];
  readonly default?: unknown;
}

/**
 * One lowered common pattern. The same bytes are the input to every language
 * projection; only the registered resolver differs.
 */
export interface ExecutionPattern {
  readonly patternId: string;
  readonly patternType: ExecutionPatternType;
  readonly mode?: "execute" | "codegen";
  readonly participantCellIds: readonly string[];
  readonly inputContractId: string;
  readonly outputContractId: string;
  readonly decisions: readonly ExecutionPatternDecision[];
  readonly invariants: readonly string[];
  readonly dataRefs: readonly string[];
  readonly selection?: { readonly defaultDecisionId?: string };
  readonly join?: {
    readonly policy: "all-required" | "first-admitted";
    readonly requiredSlotIds: readonly string[];
    readonly joinCellId: string;
  };
  readonly recurrence?: {
    readonly continuationVariants: readonly string[];
    readonly stopVariant: string;
    readonly maximumIterations: number;
    readonly cancellationPolicy: "immediate" | "route-cancelled" | "complete-current";
  };
  readonly decomposition?: {
    readonly entryCellIds: readonly string[];
    readonly exitCellIds: readonly string[];
    readonly returnBindingAuthorityId: string;
    readonly descent?: boolean;
  };
  readonly forEach?: {
    readonly collectionValuePath: string;
    readonly elementContractId: string;
    readonly maximumIterations: number;
    readonly bodyCellId: string;
  };
}

export interface ExecutionPatternCatalog {
  readonly catalogType: "execution-pattern-catalog.v1";
  readonly patterns: readonly ExecutionPattern[];
}

/** The disposition carried by any pattern step, mirroring the kernel testimony. */
export interface PatternOutcome {
  readonly value: unknown;
  readonly variant?: string;
  readonly disposition: "completed" | "failed" | "rejected" | "cancelled";
  readonly routes: readonly string[];
}

/** What a resolver is given: how to run one participant through its compiled operation. */
export interface ExecutionPatternContext {
  readonly step: (
    cellId: string,
    input: unknown,
    options?: { readonly iterationId?: string }
  ) => Promise<PatternOutcome>;
  readonly stepMany: (
    cellIds: readonly string[],
    input: unknown
  ) => Promise<readonly PatternOutcome[]>;
  readonly cancelled?: () => boolean;
}

/** One resolver per pattern type per language, in execute mode. */
export interface ExecutionPatternResolver {
  readonly patternType: ExecutionPatternType;
  readonly mode: "execute";
  execute(
    instance: ExecutionPattern,
    input: unknown,
    context: ExecutionPatternContext
  ): Promise<PatternOutcome>;
}

/** The same registration may instead project the pattern into target control flow. */
export interface CodegenPatternResolver {
  readonly patternType: ExecutionPatternType;
  readonly mode: "codegen";
  emit(
    instance: ExecutionPattern,
    context: { readonly language: string; readonly operationRef: (cellId: string) => string }
  ): string;
}

/** The registration row carried in `{lang}-mechanic-registry.authority.v1.json#executionPatterns`. */
export interface PatternRegistration {
  readonly patternType: ExecutionPatternType;
  readonly providerModule: string;
  readonly providerExport: string;
  readonly mode: "execute" | "codegen";
  readonly effectClassification: "pure" | "effect";
}

/** A compiled operation the carrier code references by name; behavior, never data. */
export interface CompiledOperation {
  readonly operationId: string;
  readonly cellId: string;
  readonly altitude: CellAltitude;
  readonly mechanicId: string;
  readonly providerProfileId?: string;
  readonly providerModule?: string;
  readonly providerExport?: string;
  readonly expression?: unknown;
  readonly configuration?: unknown;
  readonly portId?: string;
  readonly providerSlotId?: string;
  readonly invocation?: string;
  readonly effectClassification?: "pure" | "effect";
  readonly sourceUnit?: string;
  readonly portModule?: string;
  readonly portExport?: string;
  readonly resultVariants?: readonly string[];
}

/** The binder output: carriers + pattern program (data) and compiled operations (code). */
export interface BoundCapabilityExecution {
  readonly carrier: unknown;
  readonly patternCatalog: ExecutionPatternCatalog;
  readonly operations: readonly CompiledOperation[];
}
