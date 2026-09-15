// Execute-mode resolvers for the lowered execution-pattern catalog. Instances
// carry the frozen ExecutionPattern core plus the topological fields the
// scheduler already names: `exhaustive`, `defaultDecisionId`, `joinCellId`,
// `requiredSlotIds`, `policy`, `continuationVariant`, `continuationVariants`,
// `stopVariant`, `maximumIterations`, `cancellationPolicy`,
// `collectionValuePath`. Selection `decisions` pair a route `field` with the
// `values` that select it and an optional `default: true` route. The fold body
// is `participantCellIds[0]`; a recurrence body is every participant in order.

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
  const flagged = decisions.find((decision) => decision.default === true);
  if (flagged) return flagged;
  if (typeof instance.defaultDecisionId === "string") {
    return decisions.find((decision) => decision.field === instance.defaultDecisionId);
  }
  return undefined;
}

function continuationVariants(instance) {
  const variants = new Set();
  if (instance.continuationVariant !== undefined) variants.add(instance.continuationVariant);
  for (const variant of instance.continuationVariants ?? []) variants.add(variant);
  return variants;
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
      if (instance.exhaustive === true) {
        throw new Error(`SELECTION_BRANCH_UNMATCHED: '${instance.patternId}'.`);
      }
      return routed;
    }
    const branchCellId = decision.branchCellId ?? (participants.includes(decision.field) ? decision.field : undefined);
    const branch = branchCellId === undefined ? routed : await context.step(branchCellId, routed.value);
    const routes = decision.field === undefined ? [] : [decision.field];
    return withRoutes(branch, [...routes, ...(branch.routes ?? [])]);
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
    const joinCellId = instance.joinCellId ?? participants.at(-1);
    const legs = instance.joinCellId === undefined ? participants.slice(0, -1) : participants;
    const slotIds = instance.requiredSlotIds ?? legs.map((_cellId, index) => String(index));
    if (instance.policy === "first-admitted") {
      if (legs.length === 0) return context.step(joinCellId, {});
      const pending = legs.map((cellId, index) =>
        Promise.resolve().then(() => context.step(cellId, input)).then((outcome) => ({ index, outcome })));
      const winner = await Promise.race(pending);
      for (const promise of pending) promise.catch(() => undefined);
      if (winner.outcome.disposition !== COMPLETED) return winner.outcome;
      return context.step(joinCellId, { [slotIds[winner.index]]: winner.outcome.value });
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
    if (slotIds.some((slotId) => !buffer.has(slotId))) {
      throw new Error(`JOIN_INPUT_UNSATISFIED: '${instance.patternId}'.`);
    }
    const joined = Object.fromEntries([...buffer.entries()].sort(([left], [right]) => left.localeCompare(right)));
    return context.step(joinCellId, joined);
  }
});

export const executeRecurrence = Object.freeze({
  patternType: "recurrence",
  mode: "execute",
  async execute(instance, input, context) {
    const participants = instance.participantCellIds ?? [];
    const policy = instance.cancellationPolicy ?? "immediate";
    const continuations = continuationVariants(instance);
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
      if (outcome.disposition !== COMPLETED || outcome.variant === instance.stopVariant) return outcome;
      if (!continuations.has(outcome.variant)) return outcome;
      if (!Number.isInteger(instance.maximumIterations) || iterations >= instance.maximumIterations) {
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

export const executeForEach = Object.freeze({
  patternType: "for-each",
  mode: "execute",
  async execute(instance, input, context) {
    const path = instance.collectionValuePath ?? (instance.dataRefs ?? [])[0] ?? "";
    const collection = valueAtPath(input, path);
    if (!Array.isArray(collection)) {
      return patternOutcome({ code: "FOR_EACH_COLLECTION_REJECTED", path }, "FAILURE", "failed");
    }
    if (!Number.isInteger(instance.maximumIterations) || instance.maximumIterations < 1 ||
        collection.length > instance.maximumIterations) {
      throw new Error(`FOR_EACH_BOUND_EXCEEDED: '${instance.patternId}'.`);
    }
    const bodyCellId = (instance.participantCellIds ?? [])[0];
    const results = [];
    for (let index = 0; index < collection.length; index += 1) {
      const outcome = await context.step(bodyCellId, collection[index], { iterationId: `fold:${index}` });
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
  executeForEach
]);
