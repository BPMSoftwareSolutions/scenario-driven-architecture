// The canonical entity order is the root collation, pinned by name: with no
// locale, or with "und", localeCompare resolves to the host default locale,
// which follows LANG/LC_ALL on POSIX hosts and would move every digest.
const COLLATION = "en";

// Execute-mode resolvers for the lowered execution-pattern catalog. Instances
// carry the frozen ExecutionPattern core plus the declared structured topology:
// `selection.defaultDecisionId`, `join`, `recurrence`, `decomposition`, and
// `forEach`. Selection decisions pair a branch `field` with the routed outcome
// `values` that select it; the routing cell is `participantCellIds[0]`. A
// recurrence body is every participant in order; a decomposition returns
// through its exit cells; a fold steps `forEach.bodyCellId` per element.

const COMPLETED = "completed";
const DISPOSITIONS = new Set([COMPLETED, "failed", "rejected", "cancelled"]);

function patternOutcome(value, variant, disposition = COMPLETED, routes = []) {
  return Object.freeze({
    value,
    ...(variant === undefined ? {} : { variant }),
    disposition,
    routes: Object.freeze([...routes])
  });
}

function isPatternOutcome(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    DISPOSITIONS.has(value.disposition) && Object.hasOwn(value, "value");
}

function withRoutes(outcome, routes) {
  return patternOutcome(outcome.value, outcome.variant, outcome.disposition, routes);
}

function valueAtPath(value, declaredPath) {
  const segments = declaredPath.startsWith("/")
    ? declaredPath.slice(1).split("/").map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"))
    : declaredPath.split(".");
  let current = value;
  for (const segment of segments.filter((item) => item.length > 0)) {
    if (current === null || typeof current !== "object") return undefined;
    current = Array.isArray(current) ? current[Number(segment)] : current[segment];
  }
  return current;
}

function semanticVariant(value) {
  if (typeof value !== "string") return value;
  const normalized = value.toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, ".")
    .replace(/^[._:-]+/, "")
    .replace(/[._:-]+$/, "");
  return normalized.length > 0 ? normalized : undefined;
}

async function stepThrough(cellIds, input, context) {
  let current = input;
  let outcome = patternOutcome(input);
  for (const cellId of cellIds) {
    outcome = await context.step(cellId, current);
    if (outcome.disposition !== COMPLETED) return outcome;
    current = outcome.value;
  }
  return outcome;
}

function selectDecision(instance, variant) {
  const decisions = instance.decisions ?? [];
  for (const decision of decisions) {
    if (Array.isArray(decision.values) && decision.values.includes(variant)) return decision;
  }
  const defaultDecisionId = instance.selection?.defaultDecisionId;
  if (typeof defaultDecisionId === "string") {
    return decisions.find((decision) => decision.field === defaultDecisionId);
  }
  return decisions.find((decision) => decision.default === true);
}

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
    const routed = await context.step(participants[0], input);
    if (routed.disposition !== COMPLETED) return routed;
    const decision = selectDecision(instance, routed.variant);
    if (!decision) {
      throw new Error(`SELECTION_BRANCH_UNMATCHED: '${instance.patternId}'.`);
    }
    const branchCellId = participants.includes(decision.field) ? decision.field : undefined;
    const branch = branchCellId === undefined ? routed : await context.step(branchCellId, routed.value);
    return withRoutes(branch, [decision.field, ...(branch.routes ?? [])]);
  }
});

export const executeBroadcast = Object.freeze({
  patternType: "broadcast",
  mode: "execute",
  async execute(instance, input, context) {
    const outcomes = await context.stepMany(instance.participantCellIds ?? [], input);
    return patternOutcome(outcomes.map((outcome) => outcome.value), undefined, COMPLETED,
      outcomes.flatMap((outcome) => outcome.routes ?? []));
  }
});

export const executeJoin = Object.freeze({
  patternType: "join",
  mode: "execute",
  async execute(instance, input, context) {
    const participants = instance.participantCellIds ?? [];
    const join = instance.join ?? {};
    const declaredJoin = typeof join.joinCellId === "string" ? join.joinCellId : undefined;
    const joinCellId = declaredJoin ?? participants.at(-1);
    const legs = (declaredJoin === undefined ? participants.slice(0, -1) : participants)
      .filter((cellId) => cellId !== joinCellId);
    const slotIds = Array.isArray(join.requiredSlotIds)
      ? join.requiredSlotIds
      : legs.map((_cellId, index) => String(index));
    if (join.policy === "first-admitted") {
      for (let index = 0; index < legs.length; index += 1) {
        const winner = await context.step(legs[index], input);
        if (winner.disposition !== COMPLETED) return winner;
        if (joinCellId === undefined) return winner;
        return context.step(joinCellId, { [slotIds[index] ?? String(index)]: winner.value });
      }
      return joinCellId === undefined ? patternOutcome(input) : context.step(joinCellId, {});
    }
    const outcomes = typeof context.stepMany === "function"
      ? await context.stepMany(legs, input)
      : await Promise.all(legs.map((cellId) => context.step(cellId, input)));
    const buffer = new Map();
    for (let index = 0; index < legs.length; index += 1) {
      const outcome = outcomes[index];
      if (outcome.disposition !== COMPLETED) return outcome;
      if (slotIds[index] !== undefined) buffer.set(slotIds[index], outcome.value);
    }
    if (joinCellId === undefined || slotIds.some((slotId) => !buffer.has(slotId))) {
      throw new Error(`JOIN_INPUT_UNSATISFIED: '${instance.patternId}'.`);
    }
    const joined = Object.fromEntries([...buffer.entries()].sort(([left], [right]) => left.localeCompare(right, COLLATION)));
    return context.step(joinCellId, joined);
  }
});

export const executeRecurrence = Object.freeze({
  patternType: "recurrence",
  mode: "execute",
  async execute(instance, input, context) {
    const participants = instance.participantCellIds ?? [];
    const recurrence = instance.recurrence ?? {};
    const policy = recurrence.cancellationPolicy ?? "immediate";
    const continuations = new Set(Array.isArray(recurrence.continuationVariants) ? recurrence.continuationVariants : []);
    let current = input;
    let iterations = 0;
    for (;;) {
      if (typeof context.cancelled === "function" && context.cancelled() === true) {
        if (policy === "complete-current") {
          const completed = await stepThrough(participants, current, context);
          return patternOutcome(completed.value, "CANCELLED", "cancelled");
        }
        return patternOutcome(current, "CANCELLED", "cancelled");
      }
      const outcome = await stepThrough(participants, current, context);
      const variant = semanticVariant(outcome.variant);
      if (outcome.disposition !== COMPLETED || variant === recurrence.stopVariant) return outcome;
      if (!continuations.has(variant)) return outcome;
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
    return patternOutcome(outcome.value, outcome.variant, outcome.disposition, outcome.routes ?? []);
  }
});

export const executeFailure = Object.freeze({
  patternType: "failure",
  mode: "execute",
  async execute(instance, input, context) {
    const source = isPatternOutcome(input)
      ? input
      : await context.step((instance.participantCellIds ?? [])[0], input);
    return patternOutcome(source.value, source.variant, "failed", source.routes ?? []);
  }
});

export const executeCancellation = Object.freeze({
  patternType: "cancellation",
  mode: "execute",
  async execute(instance, input, context) {
    const source = isPatternOutcome(input)
      ? input
      : await context.step((instance.participantCellIds ?? [])[0], input);
    return patternOutcome(source.value, "CANCELLED", "cancelled", source.routes ?? []);
  }
});

export const executeDecomposition = Object.freeze({
  patternType: "decomposition",
  mode: "execute",
  async execute(instance, input, context) {
    const exitCellIds = Array.isArray(instance.decomposition?.exitCellIds)
      ? instance.decomposition.exitCellIds
      : instance.participantCellIds ?? [];
    const outcome = isPatternOutcome(input)
      ? input
      : await stepThrough(exitCellIds, input, context);
    return patternOutcome(outcome.value, outcome.variant, outcome.disposition, outcome.routes ?? []);
  }
});

export const executeForEach = Object.freeze({
  patternType: "for-each",
  mode: "execute",
  async execute(instance, input, context) {
    const forEach = instance.forEach ?? {};
    const path = forEach.collectionValuePath ?? "";
    const collection = valueAtPath(input, path);
    if (!Array.isArray(collection)) {
      return patternOutcome({ code: "FOR_EACH_COLLECTION_REJECTED", path }, "FAILURE", "failed");
    }
    if (!Number.isInteger(forEach.maximumIterations) || forEach.maximumIterations < 1 ||
        collection.length > forEach.maximumIterations) {
      throw new Error(`FOR_EACH_BOUND_EXCEEDED: '${instance.patternId}'.`);
    }
    const results = [];
    for (let index = 0; index < collection.length; index += 1) {
      const outcome = await context.step(forEach.bodyCellId, collection[index], { iterationId: `fold:${index}` });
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
  const defaultDecision = typeof defaultDecisionId === "string"
    ? decisions.find((decision) => decision.field === defaultDecisionId)
    : decisions.find((decision) => decision.default === true);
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
    "  const normalizeVariant = (value) => {",
    "    if (typeof value !== \"string\") return value;",
    "    const normalized = value.toLowerCase()",
    "      .replace(/[^a-z0-9._:-]+/g, \".\")",
    "      .replace(/^[._:-]+/, \"\")",
    "      .replace(/[._:-]+$/, \"\");",
    "    return normalized.length > 0 ? normalized : undefined;",
    "  };",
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
    "    const variant = normalizeVariant(outcome.variant);",
    "    if (outcome.disposition !== \"completed\" || variant === stopVariant) return outcome;",
    "    if (!continuations.has(variant)) return outcome;",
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
