import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { ScenarioKernel } from "../../dist/src/kernel/scenario-kernel.js";
import { DispositionResolver } from "../../dist/src/kernel/disposition-resolver.js";
import {
  canonicalizeValue,
  createGovernedEffectContext,
  createNodeMechanicRegistry,
  createSchemaAdmission,
  evaluateExpression,
  matchesSchema,
  observeExternalRepresentation,
  valueAt
} from "./node-native-mechanic-providers.mjs";

function readDocument(url) {
  return JSON.parse(fs.readFileSync(url, "utf8"));
}

function loadPlanApplication(baseUrl, bindingRef) {
  const bindingUrl = new URL(bindingRef, baseUrl);
  const binding = readDocument(bindingUrl);
  if (binding.bindingType !== "projected-consumer-application-binding.v2") {
    throw new Error(`CONSUMER_EXECUTION_PLAN_REQUIRED: '${String(binding.bindingType ?? "unversioned")}'.`);
  }
  const planUrl = new URL(binding.executionPlan, bindingUrl);
  const encodedPlan = fs.readFileSync(planUrl, "utf8");
  const observedDigest = `sha256:${crypto.createHash("sha256").update(encodedPlan).digest("hex")}`;
  if (observedDigest !== binding.executionPlanDigest) {
    throw new Error(`CONSUMER_EXECUTION_PLAN_DIGEST_MISMATCH: expected '${binding.executionPlanDigest}' observed '${observedDigest}'.`);
  }
  const plan = JSON.parse(encodedPlan);
  if (![
    "consumer-execution-embodiment-plan.v1",
    "consumer-execution-embodiment-plan.v2"
  ].includes(plan.executionEmbodimentPlanType) || plan.target !== "node") {
    throw new Error("CONSUMER_EXECUTION_PLAN_NOT_ADMITTED");
  }
  return Object.freeze({
    bindingUrl,
    binding: Object.freeze(binding),
    plan: Object.freeze(plan),
    fixtures: readDocument(new URL(binding.fixtures, bindingUrl)),
    mechanicalSterility: readDocument(new URL(binding.mechanicalSterility, bindingUrl))
  });
}

function resolveMechanic(registry, binding, expectedType) {
  if (binding.mechanicType !== expectedType) {
    throw new Error(`CONSUMER_EXECUTION_PLAN_MECHANIC_TYPE_DIVERGENCE: '${binding.bindingId}'.`);
  }
  const provider = registry.get(binding.providerCapabilityId);
  if (!provider) throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: '${binding.providerCapabilityId}'`);
  return provider;
}

function resultRecord(execution) {
  return {
    executionId: execution.executionId,
    rootExecutionId: execution.rootExecutionId,
    parentExecutionId: execution.parentExecutionId,
    scenarioId: execution.scenarioId,
    disposition: execution.disposition,
    outcome: execution.outcome
  };
}

function rejectConsumerTestArtifactOverride(options = {}) {
  if (options.testExecution !== undefined || options.testArtifactRoot !== undefined || options.testArtifactRootMarker !== undefined) {
    throw new Error("TEST_ARTIFACT_OVERRIDE_NOT_AVAILABLE_TO_CONSUMERS");
  }
}

async function executePlan(application, input, options = {}) {
  const nativeEffectContext = options.nativeEffectContext ?? createGovernedEffectContext();
  options = { ...options, nativeEffectContext };
  const plan = application.plan;
  const bindings = new Map(plan.mechanicBindings.map((binding) => [binding.bindingId, binding]));
  const invokeBinding = async (bindingRef, nestedInput, nestedOptions = {}, deferred = false) => {
    const nestedApplication = loadPlanApplication(application.bindingUrl, bindingRef);
    const invoke = () => executePlan(nestedApplication, nestedInput, {
      ...nestedOptions,
      signal: nestedOptions.signal ?? options.signal,
      nativeEffectContext,
      ...(options.testExecution === true ? {
        testExecution: true,
        testArtifactRoot: options.testArtifactRoot,
        testArtifactRootMarker: options.testArtifactRootMarker
      } : {})
    });
    return deferred ? { application: nestedApplication, execute: invoke } : { application: nestedApplication, result: await invoke() };
  };
  const mechanics = createNodeMechanicRegistry({
    bindingUrl: application.bindingUrl,
    invokeBinding,
    nativeEffectContext,
    testArtifactContext: options.testExecution === true ? {
      testExecution: true,
      testArtifactRoot: options.testArtifactRoot,
      testArtifactRootMarker: options.testArtifactRootMarker
    } : undefined
  });
  const missingProviders = plan.requiredProviderCapabilityIds.filter((capabilityId) =>
    ![mechanics.contractAdmissions, mechanics.eventPorts, mechanics.stateProjections]
      .some((registry) => registry.has(capabilityId)));
  if (missingProviders.length > 0) throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: '${missingProviders.join(",")}'`);

  const contractBinding = bindings.get("contract-admission");
  if (!contractBinding) throw new Error("CONSUMER_EXECUTION_PLAN_CONTRACT_BINDING_MISSING");
  const createContractValidator = resolveMechanic(mechanics.contractAdmissions, contractBinding, "contract-admission");
  const nativeContractValidator = createContractValidator(contractBinding);
  const nodes = new Map(plan.nodes.map((node) => [node.nodeId, node]));
  const observations = [];
  const executions = [];
  const nestedExecutions = [];
  const nestedObservations = [];
  const rootExecutionId = options.rootExecutionId ?? `${plan.capabilityId}.execution`;
  const rootInput = structuredClone(input);
  const visited = new Set();
  let nodeId = options.startNodeId ?? plan.rootNodeId;
  let admittedInput = input;
  let parentExecutionId = options.parentExecutionId ?? null;

  while (nodeId) {
    if (visited.has(nodeId)) throw new Error(`CONSUMER_EXECUTION_PLAN_CYCLE: '${nodeId}'.`);
    visited.add(nodeId);
    const node = nodes.get(nodeId);
    if (!node) throw new Error(`CONSUMER_EXECUTION_PLAN_NODE_MISSING: '${nodeId}'.`);
    const executionId = parentExecutionId === null ? rootExecutionId : `${rootExecutionId}.${nodeId}`;
    let latestFailure = null;
    const contracts = {
      async admit(contract, value, signal) {
        try { return await nativeContractValidator.admit(contract, value, signal); }
        catch (error) { latestFailure ??= error; throw error; }
      }
    };
    const authorityResolver = {
      async resolve(event) {
        if (event.executionAuthorityId !== node.scenario.event.executionAuthorityId) {
          throw new Error(`CONSUMER_EXECUTION_PLAN_EVENT_DIVERGENCE: '${event.executionAuthorityId}'.`);
        }
        return { executionAuthorityId: event.executionAuthorityId, handler: node.operations };
      }
    };
    const semanticExecutor = {
      async execute(authority, candidate) {
        let produced = candidate;
        try {
          for (const operation of authority.handler) {
            if (operation.kind === "invoke-scenario") {
              if (options.ancestryNodeIds?.includes(operation.scenarioNodeId) || operation.scenarioNodeId === nodeId) {
                throw new Error(`CONSUMER_EXECUTION_PLAN_RECURSIVE_SCENARIO: '${operation.scenarioNodeId}'.`);
              }
              const nested = await executePlan(application, produced, {
                ...options,
                startNodeId: operation.scenarioNodeId,
                parentExecutionId: executionId,
                rootExecutionId,
                ancestryNodeIds: [...(options.ancestryNodeIds ?? []), nodeId]
              });
              nestedExecutions.push(...nested.executions);
              nestedObservations.push(...nested.observations);
              if (nested.disposition === "failed" || nested.disposition === "rejected") {
                throw new Error(nested.errorCode ?? `CONSUMER_EXECUTION_PLAN_NESTED_${nested.disposition.toUpperCase()}`);
              }
              produced = nested.outcome;
              continue;
            }
            const binding = bindings.get(operation.mechanicBindingId);
            if (!binding) throw new Error(`CONSUMER_EXECUTION_PLAN_BINDING_MISSING: '${operation.mechanicBindingId}'.`);
            if (operation.kind === "project-state") {
              const provider = resolveMechanic(mechanics.stateProjections, binding, "state-projection");
              produced = await provider(binding, produced, { rootInput, rootExecutionId, executions, nestedExecutions, signal: options.signal });
              continue;
            }
            const portId = binding.bindingId.replace(/^port:/, "");
            const declaredOutcome = options.portOutcomes?.[portId];
            const carrierOutcome = declaredOutcome?.byCarrierType?.[produced?.carrierType] ?? declaredOutcome;
            if (carrierOutcome !== undefined) {
              if (!carrierOutcome || typeof carrierOutcome !== "object" || Array.isArray(carrierOutcome)) {
                throw new Error(`FIXTURE_PORT_OUTCOME_INVALID: '${portId}'.`);
              }
              if (carrierOutcome.status === "FAILURE") {
                throw new Error(carrierOutcome.error?.code ?? `FIXTURE_PORT_FAILURE: '${portId}'.`);
              }
              if (!("output" in carrierOutcome)) throw new Error(`FIXTURE_PORT_OUTPUT_MISSING: '${portId}'.`);
              produced = structuredClone(carrierOutcome.output);
            } else {
              const provider = resolveMechanic(mechanics.eventPorts, binding, "event-port");
              produced = await provider(binding, produced, { rootInput, rootExecutionId, executions, nestedExecutions, signal: options.signal });
            }
          }
          return produced;
        } catch (error) { latestFailure ??= error; throw error; }
      }
    };
    const observer = { observe(observation) { observations.push(observation); } };
    const kernel = new ScenarioKernel(contracts, authorityResolver, semanticExecutor, new DispositionResolver(), observer, {
      now: () => new Date().toISOString()
    });
    const execution = await kernel.execute(node.scenario, {
      executionId,
      rootExecutionId,
      parentExecutionId,
      input: admittedInput,
      signal: options.signal
    });
    executions.push(resultRecord(execution));
    if (execution.disposition === "failed" || execution.disposition === "rejected") {
      return {
        disposition: execution.disposition,
        outcome: execution.outcome,
        executions,
        observations: [...observations, ...nestedObservations],
        ...(nestedExecutions.length > 0 ? { nestedExecutions } : {}),
        ...(latestFailure ? { errorCode: latestFailure.message } : {})
      };
    }
    if (!node.transition) {
      return {
        disposition: execution.disposition,
        outcome: execution.outcome,
        executions,
        observations: [...observations, ...nestedObservations],
        ...(nestedExecutions.length > 0 ? { nestedExecutions } : {})
      };
    }
    if (node.transition.mechanicBindingId === null) admittedInput = execution.outcome;
    else {
      const binding = bindings.get(node.transition.mechanicBindingId);
      if (!binding) throw new Error(`CONSUMER_EXECUTION_PLAN_BINDING_MISSING: '${node.transition.mechanicBindingId}'.`);
      const provider = resolveMechanic(mechanics.stateProjections, binding, "state-projection");
      admittedInput = await provider(binding, execution.outcome, { rootInput, rootExecutionId, executions, nestedExecutions });
    }
    parentExecutionId = executionId;
    nodeId = node.transition.nextNodeId;
  }
  throw new Error("CONSUMER_EXECUTION_PLAN_TERMINATED_WITHOUT_RESULT");
}

function evaluatePlanConformance(application, observedExecution = null) {
  const mechanics = createNodeMechanicRegistry({
    bindingUrl: application.bindingUrl,
    invokeBinding: () => { throw new Error("Nested invocation is unavailable during evidence evaluation."); }
  });
  const closures = Object.fromEntries(application.plan.conformance.closures.map((closure) => {
    let findings;
    if (closure.evaluation === "compiled") findings = closure.findings;
    else {
      const evaluator = mechanics.evidenceEvaluators.get(closure.evaluatorId);
      findings = evaluator ? evaluator(closure.configuration, {
        observedExecution,
        mechanicalSterility: application.mechanicalSterility
      }) : [{ code: "PROJECTION_CLOSURE_INCOMPLETE", context: { closureId: closure.closureId } }];
    }
    return [closure.closureId, {
      closureId: closure.closureId,
      disposition: findings.length === 0 ? "PASS" : "FAIL",
      findings
    }];
  }));
  const findings = Object.values(closures).flatMap((closure) => closure.findings);
  return {
    queryId: application.plan.conformance.queryId,
    capabilityId: application.plan.capabilityId,
    closures,
    platformMechanics: {
      disposition: application.plan.conformance.platformMechanics.disposition,
      resolutions: application.plan.conformance.platformMechanics.resolutions
    },
    executableOrigin: application.plan.conformance.executableOrigin.disposition,
    admissionDisposition: findings.length === 0 ? "ADMITTED" : "REJECTED",
    findings
  };
}

function bind(baseUrl, bindingRef) {
  const application = loadPlanApplication(baseUrl, bindingRef);
  return (input, options = {}) => {
    rejectConsumerTestArtifactOverride(options);
    return executePlan(application, input, options);
  };
}

bind.conformance = (baseUrl, bindingRef) => {
  const application = loadPlanApplication(baseUrl, bindingRef);
  return (observedExecution) => evaluatePlanConformance(application, observedExecution);
};

export function projectedCliExitCode(result) {
  if (result.disposition !== "terminated") return 1;
  return result.outcome?.interfaceExitDisposition === "NONZERO" ? 1 : 0;
}

bind.cli = async (baseUrl, bindingRef) => {
  const application = loadPlanApplication(baseUrl, bindingRef);
  const encodedInput = process.argv[2] ?? (!process.stdin.isTTY ? fs.readFileSync(0, "utf8").trim() : "");
  if (!encodedInput) throw new Error("Expected canonical JSON input as one argument or on stdin.");
  let input;
  try {
    input = JSON.parse(encodedInput);
  } catch (error) {
    if (encodedInput.startsWith("{") || encodedInput.startsWith("[") || encodedInput.startsWith('"')) throw error;
    input = encodedInput;
  }
  const result = await executePlan(application, input);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exitCode = projectedCliExitCode(result);
};

bind.tests = (baseUrl, bindingRef) => {
  const application = loadPlanApplication(baseUrl, bindingRef);
  test("projected conformance requires observed execution", () => {
    const result = evaluatePlanConformance(application);
    assert.equal(result.admissionDisposition, "REJECTED");
    assert.ok(result.findings.some((item) => item.code === "EXECUTION_NOT_OBSERVED"));
  });
  for (const fixture of application.fixtures.fixtures) {
    test(`projected consumer circuit: ${fixture.fixtureId}`, async (t) => {
      const testArtifactRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sda-projected-fixture-"));
      const testArtifactRootMarker = crypto.randomUUID();
      fs.writeFileSync(path.join(testArtifactRoot, ".sda-test-artifact-root.json"), JSON.stringify({
        marker: testArtifactRootMarker,
        root: testArtifactRoot
      }), "utf8");
      t.after(() => fs.rmSync(testArtifactRoot, { recursive: true, force: true }));
      const result = await executePlan(application, fixture.input, {
        portOutcomes: fixture.portOutcomes,
        testExecution: true,
        testArtifactRoot,
        testArtifactRootMarker
      });
      console.log(JSON.stringify(result, null, 2));
      assert.equal(result.disposition, fixture.expected.disposition);
      assert.deepEqual(result.executions.map((item) => item.scenarioId), fixture.expected.scenarioSequence);
      for (const expectation of fixture.expected.outcomeAssertions ?? []) {
        const actual = valueAt(result.outcome, expectation.path);
        if (expectation.operator === "equals") assert.deepEqual(actual, expectation.value);
        else if (expectation.operator === "contains") assert.ok(actual.includes(expectation.value));
        else if (expectation.operator === "not-contains") assert.ok(!actual.includes(expectation.value));
      }
      const conformance = evaluatePlanConformance(application, result);
      assert.equal(conformance.admissionDisposition, "ADMITTED", JSON.stringify(conformance.findings));
      assert.equal(conformance.platformMechanics.disposition, "RESOLVED");
      assert.ok(conformance.platformMechanics.resolutions.every((item) => item.status === "AVAILABLE"));
      assert.equal(conformance.executableOrigin, "PROJECTED_ONLY");
    });
  }
};

export const platformMechanics = Object.freeze({
  readDocument,
  canonicalize(value) { return JSON.stringify(canonicalizeValue(value)); },
  admitSchema(schema, value) {
    if (!matchesSchema(schema, value)) throw new Error("Canonical value rejected by schema authority.");
    return value;
  },
  createContractAdmission(contractAuthorities) {
    const admission = createSchemaAdmission(contractAuthorities);
    return (contract, value, signal) => admission.admit(contract, value, signal);
  },
  invokeScenario(application, input, options = {}) {
    rejectConsumerTestArtifactOverride(options);
    return executePlan(application, input, options);
  },
  observeExternalRepresentation,
  async invokeProjectedCapability(bindingRef, input, options = {}) {
    rejectConsumerTestArtifactOverride(options);
    const application = loadPlanApplication(options.baseUrl ?? import.meta.url, bindingRef);
    return executePlan(application, input, { rootExecutionId: options.rootExecutionId });
  },
  evaluateTransformation(expression, scope) { return evaluateExpression(expression, scope); },
  projectTransition(bindingAuthority) {
    if (!Object.hasOwn(bindingAuthority, "output")) throw new Error("MISSING_SDA_PLATFORM_CAPABILITY: transition binding has no output authority.");
    return bindingAuthority.output;
  },
  projectRuntime(canonicalAuthority) { return structuredClone(canonicalAuthority); },
  async deliverInterface(encodedInput, invoker) { return JSON.stringify(await invoker(JSON.parse(encodedInput))); },
  deliverArtifact(outcome, destination = process.stdout) { destination.write(`${JSON.stringify(outcome)}\n`); }
});

export default bind;
