// Execute-mode resolvers for the lowered execution-pattern catalog. Instances
// carry the frozen ExecutionPattern core plus the declared structured topology:
// `selection.defaultDecisionId`, `join`, `recurrence`, `decomposition`, and
// `forEach`. Selection decisions pair a branch `field` with the routed outcome
// `values` that select it, or are flagged `default: true`; the routing cell is
// `participantCellIds[0]`. A recurrence body is every participant in order; a
// decomposition returns through its exit cells; a fold steps
// `forEach.bodyCellId` per element.
//
// The walker a resolver steps cells through is the context: `step(cellId,
// input, options)`, where options is null unless the resolver declares some (a
// fold's `iterationId`); `stepMany(cellIds, input)`, optional, which a walker
// may overlap; and `cancelled()`, optional, absent meaning never cancelled.

const COMPLETED = "completed";
const DISPOSITIONS = new Set([COMPLETED, "failed", "rejected", "cancelled"]);

function patternOutcome(value, variant, disposition = COMPLETED, routes = []) {
  return Object.freeze({
    value,
    ...(variant === undefined || variant === null ? {} : { variant }),
    disposition,
    routes: Object.freeze([...routes])
  });
}

function isPatternOutcome(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    DISPOSITIONS.has(value.disposition) && Object.hasOwn(value, "value");
}

function withRoutes(outcome, routes) {
  return patternOutcome(outcome.value, outcome.variant, outcome.disposition ?? COMPLETED, routes);
}

function declared(instance, member) {
  const value = instance[member];
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}

function valueAtPath(value, declaredPath) {
  const segments = declaredPath.startsWith("/")
    ? declaredPath.slice(1).split("/").map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"))
    : declaredPath.split(".");
  let current = value;
  for (const segment of segments.filter((item) => item.length > 0)) {
    if (current === null || typeof current !== "object") return undefined;
    current = Array.isArray(current) ? (/^[0-9]+$/.test(segment) ? current[Number(segment)] : undefined) : current[segment];
  }
  return current;
}

function step(context, cellId, input, options = null) {
  return context.step(cellId, input, options);
}

async function stepThrough(cellIds, input, context) {
  let current = input;
  let outcome = patternOutcome(input);
  for (const cellId of cellIds) {
    outcome = await step(context, cellId, current);
    if (outcome.disposition !== COMPLETED) return outcome;
    current = outcome.value;
  }
  return outcome;
}

async function stepMany(context, cellIds, input) {
  if (typeof context.stepMany === "function") return context.stepMany(cellIds, input);
  const outcomes = [];
  for (const cellId of cellIds) outcomes.push(await step(context, cellId, input));
  return outcomes;
}

function cancelled(context) {
  return typeof context.cancelled === "function" && context.cancelled() === true;
}

function selectDecision(instance, variant) {
  const decisions = Array.isArray(instance.decisions) ? instance.decisions : [];
  for (const decision of decisions) {
    if (Array.isArray(decision.values) && decision.values.includes(variant)) return decision;
  }
  const flagged = decisions.find((decision) => decision.default === true);
  if (flagged !== undefined) return flagged;
  const defaultDecisionId = declared(instance, "selection")?.defaultDecisionId;
  return typeof defaultDecisionId === "string"
    ? decisions.find((decision) => decision.field === defaultDecisionId)
    : undefined;
}

// Code-unit order: the join buffer's slot order never follows a host locale.
const byCodeUnits = ([left], [right]) => (left < right ? -1 : left > right ? 1 : 0);

export const executeSequence = Object.freeze({
  patternType: "sequence",
  mode: "execute",
  async execute(instance, input, context) {
    return stepThrough(instance.participantCellIds ?? [], input, context);
  }
});

export const executeSelection = Object.freeze({
  patternType: "selection",
  mode: "execute",
  async execute(instance, input, context) {
    const participants = instance.participantCellIds ?? [];
    const routed = await step(context, participants[0], input);
    if (routed.disposition !== COMPLETED) return routed;
    const decision = selectDecision(instance, routed.variant);
    if (!decision) {
      throw new Error(`SELECTION_BRANCH_UNMATCHED: '${instance.patternId}'.`);
    }
    const branch = participants.includes(decision.field) ? await step(context, decision.field, routed.value) : routed;
    return withRoutes(branch, [decision.field, ...(branch.routes ?? [])]);
  }
});

export const executeBroadcast = Object.freeze({
  patternType: "broadcast",
  mode: "execute",
  async execute(instance, input, context) {
    const outcomes = await stepMany(context, instance.participantCellIds ?? [], input);
    return patternOutcome(outcomes.map((outcome) => outcome.value), undefined, COMPLETED,
      outcomes.flatMap((outcome) => outcome.routes ?? []));
  }
});

export const executeJoin = Object.freeze({
  patternType: "join",
  mode: "execute",
  async execute(instance, input, context) {
    const join = declared(instance, "join");
    if (join === undefined || join.joinCellId === undefined || join.joinCellId === null) {
      throw new Error(`JOIN_INPUT_UNSATISFIED: '${instance.patternId}'.`);
    }
    const joinCellId = String(join.joinCellId);
    const legs = (instance.participantCellIds ?? []).map(String).filter((cellId) => cellId !== joinCellId);
    const slotIds = Array.isArray(join.requiredSlotIds) && join.requiredSlotIds.length > 0
      ? join.requiredSlotIds.map(String)
      : legs.map((_cellId, index) => String(index));
    if (join.policy === "first-admitted") {
      if (legs.length === 0) return step(context, joinCellId, {});
      const winner = await step(context, legs[0], input);
      if (winner.disposition !== COMPLETED) return winner;
      return step(context, joinCellId, { [slotIds[0] ?? "0"]: winner.value });
    }
    const outcomes = await stepMany(context, legs, input);
    const buffer = new Map();
    for (let index = 0; index < outcomes.length; index += 1) {
      const outcome = outcomes[index];
      if (outcome.disposition !== COMPLETED) return outcome;
      if (index < slotIds.length) buffer.set(slotIds[index], outcome.value);
    }
    if (slotIds.some((slotId) => !buffer.has(slotId))) {
      throw new Error(`JOIN_INPUT_UNSATISFIED: '${instance.patternId}'.`);
    }
    return step(context, joinCellId, Object.fromEntries([...buffer.entries()].sort(byCodeUnits)));
  }
});

export const executeRecurrence = Object.freeze({
  patternType: "recurrence",
  mode: "execute",
  async execute(instance, input, context) {
    const recurrence = declared(instance, "recurrence");
    if (recurrence === undefined) throw new Error(`RECURRENCE_BOUND_EXCEEDED: '${instance.patternId}'.`);
    const participants = instance.participantCellIds ?? [];
    const policy = recurrence.cancellationPolicy || "immediate";
    const continuations = Array.isArray(recurrence.continuationVariants) ? recurrence.continuationVariants : [];
    let current = input;
    let iterations = 0;
    for (;;) {
      if (cancelled(context)) {
        if (policy === "complete-current") {
          const completed = await stepThrough(participants, current, context);
          return patternOutcome(completed.value, "CANCELLED", "cancelled");
        }
        return patternOutcome(current, "CANCELLED", "cancelled");
      }
      const outcome = await stepThrough(participants, current, context);
      if (outcome.disposition !== COMPLETED || outcome.variant === recurrence.stopVariant) return outcome;
      if (!continuations.includes(outcome.variant)) return outcome;
      if (!Number.isInteger(recurrence.maximumIterations) || iterations >= recurrence.maximumIterations) {
        throw new Error(`RECURRENCE_BOUND_EXCEEDED: '${instance.patternId}'.`);
      }
      iterations += 1;
      current = outcome.value;
    }
  }
});

export const executeReturn = Object.freeze({
  patternType: "return",
  mode: "execute",
  async execute(instance, input, context) {
    const outcome = isPatternOutcome(input)
      ? input
      : await stepThrough(instance.participantCellIds ?? [], input, context);
    return patternOutcome(outcome.value, outcome.variant, outcome.disposition || COMPLETED, outcome.routes ?? []);
  }
});

export const executeFailure = Object.freeze({
  patternType: "failure",
  mode: "execute",
  async execute(instance, input, context) {
    const source = isPatternOutcome(input)
      ? input
      : await step(context, (instance.participantCellIds ?? [])[0], input);
    return patternOutcome(source.value, source.variant, "failed", source.routes ?? []);
  }
});

export const executeCancellation = Object.freeze({
  patternType: "cancellation",
  mode: "execute",
  async execute(instance, input, context) {
    const source = isPatternOutcome(input)
      ? input
      : await step(context, (instance.participantCellIds ?? [])[0], input);
    return patternOutcome(source.value, "CANCELLED", "cancelled", source.routes ?? []);
  }
});

export const executeDecomposition = Object.freeze({
  patternType: "decomposition",
  mode: "execute",
  async execute(instance, input, context) {
    const decomposition = declared(instance, "decomposition");
    if (decomposition === undefined) throw new Error(`DECOMPOSITION_BINDING_MISSING: '${instance.patternId}'.`);
    const outcome = isPatternOutcome(input)
      ? input
      : await stepThrough(Array.isArray(decomposition.exitCellIds) ? decomposition.exitCellIds : [], input, context);
    return patternOutcome(outcome.value, outcome.variant, outcome.disposition || COMPLETED, outcome.routes ?? []);
  }
});

export const executeForEach = Object.freeze({
  patternType: "for-each",
  mode: "execute",
  async execute(instance, input, context) {
    const forEach = declared(instance, "forEach");
    if (forEach === undefined) throw new Error(`FOR_EACH_BOUND_EXCEEDED: '${instance.patternId}'.`);
    const path = String(forEach.collectionValuePath ?? "");
    const collection = valueAtPath(input, path);
    if (!Array.isArray(collection)) {
      return patternOutcome({ code: "FOR_EACH_COLLECTION_REJECTED", path }, "FAILURE", "failed");
    }
    if (!Number.isInteger(forEach.maximumIterations) || forEach.maximumIterations < 1 ||
        collection.length > forEach.maximumIterations) {
      throw new Error(`FOR_EACH_BOUND_EXCEEDED: '${instance.patternId}'.`);
    }
    const bodyCellId = String(forEach.bodyCellId ?? "");
    const results = [];
    for (let index = 0; index < collection.length; index += 1) {
      const outcome = await step(context, bodyCellId, collection[index], { iterationId: `fold:${index}` });
      results.push(outcome.value);
    }
    return patternOutcome(results, "SUCCESS", COMPLETED);
  }
});

export const executionPatternResolvers = Object.freeze([
  executeSequence,
  executeSelection,
  executeBroadcast,
  executeJoin,
  executeRecurrence,
  executeReturn,
  executeFailure,
  executeCancellation,
  executeDecomposition,
  executeForEach
]);

const EXECUTION_PATTERN_RESOLVERS = new Map(executionPatternResolvers.map((resolver) => [resolver.patternType, resolver]));

// Dispatches an instance to its declared pattern type's execute-mode resolver.
export async function executePattern(instance, input, context) {
  const resolver = EXECUTION_PATTERN_RESOLVERS.get(String(instance?.patternType ?? ""));
  if (resolver === undefined) throw new Error(`UNDECLARED_EXECUTION_PATTERN: '${instance?.patternType}'.`);
  return resolver.execute(instance, input, context);
}

function codegenReference(context, cellId) {
  if (context === null || typeof context !== "object" || typeof context.operationRef !== "function") {
    throw new Error("CODEGEN_OPERATION_REFERENCE_MISSING");
  }
  const reference = context.operationRef(cellId);
  if (typeof reference !== "string" || reference.length === 0) {
    throw new Error(`CODEGEN_OPERATION_REFERENCE_MISSING: '${cellId}'.`);
  }
  return reference;
}

function codegenOutcomeLines() {
  return [
    "  const patternOutcome = (value, variant, disposition = \"completed\", routes = []) => ({",
    "    value,",
    "    ...(variant === undefined ? {} : { variant }),",
    "    disposition,",
    "    routes: [...routes]",
    "  });"
  ];
}

function codegenBranchLines(participants, decision, context, indent) {
  const field = typeof decision.field === "string" ? decision.field : String(decision.field);
  const lines = [`${indent}branchField = ${JSON.stringify(field)};`];
  lines.push(participants.includes(decision.field)
    ? `${indent}branch = await ${codegenReference(context, field)}(routed.value);`
    : `${indent}branch = routed;`);
  return lines;
}

function emitSequenceCode(instance, context) {
  const lines = [
    "async function (input, operations, cancelled) {",
    ...codegenOutcomeLines(),
    "  let current = input;",
    "  let outcome = patternOutcome(input);"
  ];
  for (const cellId of instance.participantCellIds ?? []) {
    lines.push(
      `  outcome = await ${codegenReference(context, cellId)}(current);`,
      "  if (outcome.disposition !== \"completed\") return outcome;",
      "  current = outcome.value;"
    );
  }
  lines.push("  return outcome;", "}");
  return lines.join("\n");
}

function emitSelectionCode(instance, context) {
  const participants = instance.participantCellIds ?? [];
  if (participants.length === 0) {
    throw new Error(`SELECTION_BRANCH_UNMATCHED: '${instance.patternId}'.`);
  }
  const decisions = Array.isArray(instance.decisions) ? instance.decisions : [];
  const lines = [
    "async function (input, operations, cancelled) {",
    ...codegenOutcomeLines(),
    `  const routed = await ${codegenReference(context, participants[0])}(input);`,
    "  if (routed.disposition !== \"completed\") return routed;",
    "  let branch;",
    "  let branchField;",
    "  switch (routed.variant) {"
  ];
  const claimed = new Set();
  for (const decision of decisions) {
    const values = Array.isArray(decision.values) ? decision.values : [];
    const unclaimed = values.filter((value) => !claimed.has(JSON.stringify(value)));
    if (unclaimed.length === 0) continue;
    for (const value of unclaimed) claimed.add(JSON.stringify(value));
    for (const value of unclaimed) {
      lines.push(`    case ${JSON.stringify(value)}:`);
      lines.push(...codegenBranchLines(participants, decision, context, "      "));
      lines.push("      break;");
    }
  }
  const defaultDecisionId = instance.selection?.defaultDecisionId;
  const defaultDecision = decisions.find((decision) => decision.default === true)
    ?? (typeof defaultDecisionId === "string" ? decisions.find((decision) => decision.field === defaultDecisionId) : undefined);
  lines.push("    default:");
  if (defaultDecision === undefined) {
    lines.push(`      throw new Error(${JSON.stringify(`SELECTION_BRANCH_UNMATCHED: '${instance.patternId}'.`)});`);
  } else {
    lines.push(...codegenBranchLines(participants, defaultDecision, context, "      "));
    lines.push("      break;");
  }
  lines.push(
    "  }",
    "  return patternOutcome(branch.value, branch.variant, branch.disposition, [branchField, ...(branch.routes ?? [])]);",
    "}"
  );
  return lines.join("\n");
}

function emitRecurrenceCode(instance, context) {
  const recurrence = instance.recurrence;
  const continuations = Array.isArray(recurrence?.continuationVariants) ? recurrence.continuationVariants : [];
  if (recurrence === null || typeof recurrence !== "object" || continuations.length === 0 ||
      typeof recurrence.stopVariant !== "string" ||
      !Number.isInteger(recurrence.maximumIterations) || recurrence.maximumIterations < 1 ||
      !["immediate", "route-cancelled", "complete-current"].includes(recurrence.cancellationPolicy)) {
    throw new Error(`RECURRENCE_BOUND_EXCEEDED: '${instance.patternId}'.`);
  }
  const participantOperations = (instance.participantCellIds ?? [])
    .map((cellId) => codegenReference(context, cellId));
  const lines = [
    "async function (input, operations, cancelled) {",
    ...codegenOutcomeLines(),
    `  const participantOperations = [${participantOperations.join(", ")}];`,
    "  const stepThrough = async (start) => {",
    "    let value = start;",
    "    let result = patternOutcome(start);",
    "    for (const operation of participantOperations) {",
    "      result = await operation(value);",
    "      if (result.disposition !== \"completed\") return result;",
    "      value = result.value;",
    "    }",
    "    return result;",
    "  };",
    `  const continuations = new Set(${JSON.stringify(continuations)});`,
    `  const stopVariant = ${JSON.stringify(recurrence.stopVariant)};`,
    `  const maximumIterations = ${recurrence.maximumIterations};`,
    `  const cancellationPolicy = ${JSON.stringify(recurrence.cancellationPolicy)};`,
    "  let current = input;",
    "  for (let iterations = 0; ; iterations += 1) {",
    "    if (typeof cancelled === \"function\" && cancelled() === true) {",
    "      if (cancellationPolicy === \"complete-current\") {",
    "        const completed = await stepThrough(current);",
    "        return patternOutcome(completed.value, \"CANCELLED\", \"cancelled\");",
    "      }",
    "      return patternOutcome(current, \"CANCELLED\", \"cancelled\");",
    "    }",
    "    const outcome = await stepThrough(current);",
    "    if (outcome.disposition !== \"completed\" || outcome.variant === stopVariant) return outcome;",
    "    if (!continuations.has(outcome.variant)) return outcome;",
    "    if (iterations >= maximumIterations) {",
    `      throw new Error(${JSON.stringify(`RECURRENCE_BOUND_EXCEEDED: '${instance.patternId}'.`)});`,
    "    }",
    "    current = outcome.value;",
    "  }",
    "}"
  ];
  return lines.join("\n");
}

export const codegenSequence = Object.freeze({
  patternType: "sequence",
  mode: "codegen",
  emit: emitSequenceCode
});

export const codegenSelection = Object.freeze({
  patternType: "selection",
  mode: "codegen",
  emit: emitSelectionCode
});

export const codegenRecurrence = Object.freeze({
  patternType: "recurrence",
  mode: "codegen",
  emit: emitRecurrenceCode
});

export const codegenExecutionPatternResolvers = Object.freeze([
  codegenSequence,
  codegenSelection,
  codegenRecurrence
]);

const CODEGEN_PATTERN_RESOLVERS = new Map(codegenExecutionPatternResolvers.map((resolver) => [resolver.patternType, resolver]));

// Dispatches an instance to its declared pattern type's codegen-mode resolver.
export function emitPattern(instance, context) {
  const resolver = CODEGEN_PATTERN_RESOLVERS.get(String(instance?.patternType ?? ""));
  if (resolver === undefined) throw new Error(`CODEGEN_PATTERN_UNSUPPORTED: '${instance?.patternType}'.`);
  return resolver.emit(instance, context);
}
