import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020").default;

function readJson(url) {
  return JSON.parse(fs.readFileSync(url, "utf8"));
}

function loadApplication(baseUrl, bindingRef) {
  const bindingUrl = new URL(bindingRef, baseUrl);
  const binding = readJson(bindingUrl);
  const read = (ref) => readJson(new URL(ref, bindingUrl));
  return {
    bindingUrl,
    binding,
    capability: read(binding.capability),
    query: read(binding.query),
    fixtures: read(binding.fixtures),
    mechanicalSterility: read(binding.mechanicalSterility)
  };
}

function valueAt(source, dottedPath = "") {
  return dottedPath.split(".").filter(Boolean).reduce((value, segment) => value?.[segment], source);
}

function canonicalDigest(value) {
  return `sha256:${crypto.createHash("sha256").update(JSON.stringify(canonicalizeValue(value))).digest("hex")}`;
}

function bindValueAt(source, dottedPath, value) {
  const segments = dottedPath.split(".").filter(Boolean);
  if (segments.length === 0) throw new Error("PROJECTED_CAPABILITY_RESULT_PATH_MISSING");
  if (segments.some((segment) => ["__proto__", "prototype", "constructor"].includes(segment))) {
    throw new Error(`PROJECTED_CAPABILITY_RESULT_PATH_INVALID: '${dottedPath}'`);
  }
  const result = structuredClone(source);
  let target = result;
  for (const segment of segments.slice(0, -1)) {
    const current = target[segment];
    if (current === undefined || current === null) target[segment] = {};
    else if (typeof current !== "object" || Array.isArray(current)) {
      throw new Error(`PROJECTED_CAPABILITY_RESULT_PATH_INVALID: '${dottedPath}'`);
    }
    target = target[segment];
  }
  target[segments.at(-1)] = structuredClone(value);
  return result;
}

function evaluateExpression(expression, scope) {
  if (expression === null || typeof expression !== "object" || Array.isArray(expression)) return expression;
  const evaluate = (value, nextScope = scope) => evaluateExpression(value, nextScope);
  switch (expression.op) {
    case "literal": return structuredClone(expression.value);
    case "path": return valueAt(scope[expression.from ?? "input"], expression.path);
    case "object": return Object.fromEntries(Object.entries(expression.fields).map(([key, value]) => [key, evaluate(value)]));
    case "array": return expression.items.map((item) => evaluate(item));
    case "merge": return Object.assign({}, ...expression.values.map((value) => evaluate(value)));
    case "map": return evaluate(expression.from).map((item, index) => evaluate(expression.value, {
      ...scope, [expression.as]: item, [`${expression.as}Index`]: index
    }));
    case "flat-map": return evaluate(expression.from).flatMap((item, index) => evaluate(expression.value, {
      ...scope, [expression.as]: item, [`${expression.as}Index`]: index
    }));
    case "filter": return evaluate(expression.from).filter((item, index) => Boolean(evaluate(expression.where, {
      ...scope, [expression.as]: item, [`${expression.as}Index`]: index
    })));
    case "find": return evaluate(expression.from).find((item) => Boolean(evaluate(expression.where, { ...scope, [expression.as]: item })));
    case "some": return evaluate(expression.from).some((item) => Boolean(evaluate(expression.where, { ...scope, [expression.as]: item })));
    case "every": return evaluate(expression.from).every((item) => Boolean(evaluate(expression.where, { ...scope, [expression.as]: item })));
    case "includes": return evaluate(expression.in).includes(evaluate(expression.value));
    case "intersects": {
      const right = new Set(evaluate(expression.right));
      return evaluate(expression.left).some((value) => right.has(value));
    }
    case "equals": return evaluate(expression.left) === evaluate(expression.right);
    case "length": return evaluate(expression.value).length;
    case "greater-than": return evaluate(expression.left) > evaluate(expression.right);
    case "if": return evaluate(expression.when) ? evaluate(expression.then) : evaluate(expression.else);
    case "unique": return [...new Set(evaluate(expression.value))];
    case "join": return evaluate(expression.value).join(expression.separator ?? "");
    case "format": return Object.entries(expression.values).reduce(
      (text, [key, value]) => text.replaceAll(`{${key}}`, String(evaluate(value))),
      expression.template
    );
    case "escape-html": return String(evaluate(expression.value))
      .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
    case "sha256": return crypto.createHash("sha256").update(String(evaluate(expression.value))).digest("hex");
    case "parse-json": return JSON.parse(evaluate(expression.value));
    case "let": {
      let nextScope = { ...scope };
      for (const [name, value] of Object.entries(expression.bindings)) nextScope = { ...nextScope, [name]: evaluate(value, nextScope) };
      return evaluate(expression.value, nextScope);
    }
    default: throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '${expression.op}'`);
  }
}

function createSchemaAdmission(contractAuthorities) {
  if (!contractAuthorities) throw new Error("MISSING_SDA_PLATFORM_CAPABILITY: contract schema authority is absent.");
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const registered = new Set();
  for (const entry of Object.values(contractAuthorities.contracts)) {
    const observedDigest = crypto.createHash("sha256").update(JSON.stringify(entry.schema)).digest("hex");
    if (observedDigest !== entry.schemaDigest) {
      throw new Error(`CONTRACT_AUTHORITY_DIGEST_MISMATCH: '${entry.schemaId ?? entry.schemaRef}'`);
    }
    const schemaId = entry.schema.$id ?? entry.schemaRef;
    if (!registered.has(schemaId)) {
      ajv.addSchema(entry.schema, schemaId);
      registered.add(schemaId);
    }
  }
  const validators = Object.fromEntries(Object.entries(contractAuthorities.contracts).map(([contractId, entry]) =>
    [contractId, ajv.getSchema(entry.schema.$id) ?? ajv.compile(entry.schema)]));
  return async (contract, value) => {
    const validator = validators[contract.contractId];
    if (!validator) throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: schema '${contract.contractId}' is unavailable.`);
    if (!validator(value)) {
      throw new Error(`CONTRACT_ADMISSION_FAILED: '${contract.contractId}' ${ajv.errorsText(validator.errors)}`);
    }
    return value;
  };
}

function storeArtifact(binding, input, context, bindingUrl) {
  const content = valueAt(input, binding.configuration.contentPath);
  if (typeof content !== "string") throw new Error("ARTIFACT_CONTENT_MISSING");
  const projectedRoot = path.dirname(fileURLToPath(bindingUrl));
  const directory = path.resolve(projectedRoot, binding.configuration.directory);
  if (!(directory + path.sep).startsWith(projectedRoot + path.sep)) {
    throw new Error("MISSING_SDA_PLATFORM_CAPABILITY: artifact directory escapes the projected workspace.");
  }
  fs.mkdirSync(directory, { recursive: true });
  const destination = path.join(directory, binding.configuration.logicalName);
  const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, content, { encoding: binding.configuration.encoding ?? "utf8" });
  fs.renameSync(temporary, destination);
  const result = structuredClone(input);
  const target = valueAt(result, binding.configuration.targetPath);
  if (!target || typeof target !== "object") throw new Error("ARTIFACT_REFERENCE_TARGET_MISSING");
  target.path = destination;
  target.sha256 = crypto.createHash("sha256").update(content).digest("hex");
  target.rootExecutionId = context.rootExecutionId;
  return result;
}

async function observeExternalRepresentation(referenceUrl, { method = "GET", allowedHosts } = {}) {
  const url = new URL(referenceUrl);
  if (url.protocol !== "https:") {
    throw new Error("MISSING_SDA_PLATFORM_CAPABILITY: external observation admits https references only.");
  }
  if (!Array.isArray(allowedHosts) || allowedHosts.length === 0 || !allowedHosts.includes(url.hostname)) {
    throw new Error("MISSING_SDA_PLATFORM_CAPABILITY: external reference host is not admitted by source authority.");
  }
  const response = await fetch(url, { method, redirect: "follow" });
  const content = await response.text();
  return {
    sourceReference: referenceUrl,
    status: response.status,
    mediaType: response.headers.get("content-type"),
    observedAt: new Date().toISOString(),
    content,
    contentSha256: crypto.createHash("sha256").update(content).digest("hex")
  };
}

async function invokeExternalObservation(binding, input, context) {
  const reference = valueAt(input, binding.configuration.referencePath);
  if (!reference || typeof reference.url !== "string" || reference.url.length === 0) {
    throw new Error("EXTERNAL_REFERENCE_MISSING");
  }
  const observed = await observeExternalRepresentation(reference.url, {
    method: binding.configuration.method,
    allowedHosts: binding.configuration.allowedHosts
  });
  const result = structuredClone(input);
  const target = valueAt(result, binding.configuration.targetPath);
  if (!target || typeof target !== "object") throw new Error("EXTERNAL_REPRESENTATION_TARGET_MISSING");
  Object.assign(target, observed, { rootExecutionId: context.rootExecutionId });
  return result;
}

async function invokeProjectedCapability(binding, input, context, bindingUrl) {
  const bindingRef = binding.configuration?.bindingRef;
  if (typeof bindingRef !== "string" || bindingRef.length === 0) {
    throw new Error("PROJECTED_CAPABILITY_BINDING_MISSING");
  }
  const application = loadApplication(bindingUrl, bindingRef);
  const result = await execute(application, input, {
    rootExecutionId: `${context.rootExecutionId}.${binding.portId}`
  });
  if (result.disposition !== "terminated" && result.disposition !== "completed") {
    throw new Error(`PROJECTED_CAPABILITY_INVOCATION_FAILED: ${result.errorCode ?? result.disposition}`);
  }
  return result.outcome;
}

function nestedExecutionTestimony(binding, application, result) {
  const testimony = {
    testimonyType: "nested-capability-execution-testimony.v1",
    portId: binding.portId,
    capabilityId: application.capability.capabilityId,
    bindingRef: binding.configuration.bindingRef,
    bindingDigest: canonicalDigest(application.binding),
    capabilityAuthorityDigest: canonicalDigest(application.capability),
    rootExecutionId: result.executions[0]?.rootExecutionId ?? null,
    disposition: result.disposition,
    outcomeDigest: result.outcome === null ? null : canonicalDigest(result.outcome),
    executions: result.executions,
    observations: result.observations,
    nestedExecutions: result.nestedExecutions ?? []
  };
  return { ...testimony, nestedExecutionDigest: canonicalDigest(testimony) };
}

async function invokeProjectedCapabilityAndBind(binding, carrier, context, bindingUrl) {
  const configuration = binding.configuration ?? {};
  const required = ["bindingRef", "bindingDigest", "capabilityAuthorityDigest", "requestPath", "resultPath", "lineageMode"];
  const missing = required.filter((property) => typeof configuration[property] !== "string" || configuration[property].length === 0);
  if (missing.length > 0) {
    throw new Error(`PROJECTED_CAPABILITY_V2_CONFIGURATION_MISSING: '${missing.join(",")}'`);
  }
  if (configuration.lineageMode !== "retain-nested-execution") {
    throw new Error(`PROJECTED_CAPABILITY_LINEAGE_MODE_UNSUPPORTED: '${configuration.lineageMode}'`);
  }
  if (carrier === null || typeof carrier !== "object" || Array.isArray(carrier)) {
    throw new Error("PROJECTED_CAPABILITY_PARENT_CARRIER_REQUIRED");
  }
  const request = valueAt(carrier, configuration.requestPath);
  if (request === undefined) {
    throw new Error(`PROJECTED_CAPABILITY_REQUEST_PATH_MISSING: '${configuration.requestPath}'`);
  }
  const application = loadApplication(bindingUrl, configuration.bindingRef);
  const observedBindingDigest = canonicalDigest(application.binding);
  if (observedBindingDigest !== configuration.bindingDigest) {
    throw new Error(`PROJECTED_CAPABILITY_BINDING_DIGEST_MISMATCH: expected '${configuration.bindingDigest}' observed '${observedBindingDigest}'`);
  }
  const observedCapabilityDigest = canonicalDigest(application.capability);
  if (observedCapabilityDigest !== configuration.capabilityAuthorityDigest) {
    throw new Error(`PROJECTED_CAPABILITY_AUTHORITY_DIGEST_MISMATCH: expected '${configuration.capabilityAuthorityDigest}' observed '${observedCapabilityDigest}'`);
  }
  const result = await execute(application, request, {
    rootExecutionId: `${context.rootExecutionId}.${binding.portId}`
  });
  context.nestedExecutions.push(nestedExecutionTestimony(binding, application, result));
  if (result.disposition !== "terminated" && result.disposition !== "completed") {
    throw new Error(`PROJECTED_CAPABILITY_INVOCATION_FAILED: ${result.errorCode ?? result.disposition}`);
  }
  return bindValueAt(carrier, configuration.resultPath, result.outcome);
}

function finding(code, context = {}) {
  return { code, context };
}

const closureChecks = {
  "feature-to-scenario": ({ capability }) => capability.scenarios.flatMap((scenario) =>
    scenario.gherkin ? [] : [finding("FEATURE_SCENARIO_GAP", { scenarioId: scenario.scenarioId })]),

  "scenario-to-contract": ({ capability }) => capability.scenarios.flatMap((scenario) => [
    ...(!scenario.input?.contract?.contractId ? [finding("MISSING_INPUT_CONTRACT", { scenarioId: scenario.scenarioId })] : []),
    ...(!scenario.outcome?.contract?.contractId ? [finding("MISSING_OUTCOME_CONTRACT", { scenarioId: scenario.scenarioId })] : [])
  ]),

  "scenario-to-event-authority": ({ capability, query }) => capability.scenarios.flatMap((scenario) => {
    const authority = query.authorityGraph.executionAuthorities.find((item) => item.id === scenario.event.executionAuthorityId);
    if (!authority) return [finding("MISSING_EXECUTION_AUTHORITY", { scenarioId: scenario.scenarioId })];
    return authority.owningScenarioId === scenario.scenarioId
      ? []
      : [finding("EXECUTION_AUTHORITY_OWNERSHIP_MISMATCH", { scenarioId: scenario.scenarioId })];
  }),

  "outcome-to-transition": ({ capability }) => capability.scenarios.flatMap((scenario) => {
    const outgoing = capability.transitions.filter((transition) => transition.from.scenarioId === scenario.scenarioId);
    if (!scenario.outcome.terminal && outgoing.length === 0) return [finding("OPEN_BEHAVIORAL_PATH", { scenarioId: scenario.scenarioId })];
    if (scenario.outcome.terminal && outgoing.length > 0) return [finding("TERMINAL_SCENARIO_HAS_TRANSITION", { scenarioId: scenario.scenarioId })];
    return [];
  }),

  "transition-to-next-input": ({ capability }) => capability.transitions.flatMap((transition) => {
    const from = capability.scenarios.find((scenario) => scenario.scenarioId === transition.from.scenarioId);
    const to = capability.scenarios.find((scenario) => scenario.scenarioId === transition.to.scenarioId);
    if (!from || !to) return [finding("MISSING_TRANSITION_SCENARIO", { transitionId: transition.transitionId })];
    const conforming = from.outcome.outcomeId === transition.from.outcomeId &&
      from.outcome.contract.contractId === transition.from.contractId &&
      to.input.inputId === transition.to.inputId &&
      to.input.contract.contractId === transition.to.contractId;
    return conforming ? [] : [finding("TRANSITION_ENDPOINT_MISMATCH", { transitionId: transition.transitionId })];
  }),

  "scenario-to-interface": ({ capability, query }) => {
    const authority = query.authorityGraph.interfaceAuthority;
    const admitted = new Set(query.authorityGraph.admittedPlatformCapabilities.map((item) => item.capabilityId));
    const findings = authority.interfaces.flatMap((binding) =>
      capability.scenarios.some((scenario) => scenario.scenarioId === binding.rootScenarioId) && admitted.has(binding.platformCapabilityId)
        ? []
        : [finding("INTERFACE_CLOSURE_GAP", { interfaceId: binding.interfaceId })]);
    for (const scenario of capability.scenarios) {
      const execution = query.authorityGraph.executionAuthorities.find((item) => item.id === scenario.event.executionAuthorityId);
      for (const operation of execution?.operations || []) {
        if (operation.kind === "invoke-port" && !authority.portBindings.some((binding) =>
          binding.portId === operation.portId && admitted.has(binding.platformCapabilityId))) {
          findings.push(finding("MISSING_SDA_PLATFORM_CAPABILITY", { portId: operation.portId }));
        }
      }
    }
    return findings;
  },

  "execution-to-telemetry": ({ capability, query }) => capability.scenarios.flatMap((scenario) =>
    query.expectedTelemetry.scenarios.some((trace) => trace.scenarioId === scenario.scenarioId && trace.steps.length > 0)
      ? []
      : [finding("MISSING_EXPECTED_TELEMETRY", { scenarioId: scenario.scenarioId })]),

  "scenario-to-projection": ({ capability, query }) => capability.transitions.flatMap((transition) => {
    if (transition.from.contractId === transition.to.contractId) return [];
    const projection = query.authorityGraph.projectionAuthorities.find((item) => item.id === transition.bindingAuthorityId);
    return projection && projection.inputContract.contractId === transition.from.contractId &&
      projection.outputContract.contractId === transition.to.contractId
      ? []
      : [finding("MISSING_OR_INCOMPATIBLE_PROJECTION", { transitionId: transition.transitionId })];
  }),

  "expected-to-observed-execution": ({ query, observedExecution }) => {
    const observations = observedExecution?.observations || [];
    const executions = observedExecution?.executions || [];
    if (observations.length === 0 || executions.length === 0) return [finding("EXECUTION_NOT_OBSERVED")];
    const findings = [];
    const expectedByScenario = new Map(query.expectedTelemetry.scenarios.map((trace) => [trace.scenarioId, trace]));
    for (const execution of executions) {
      const expected = expectedByScenario.get(execution.scenarioId);
      if (!expected) {
        findings.push(finding("UNAUTHORIZED_EXECUTION", { executionId: execution.executionId }));
        continue;
      }
      const actual = observations.filter((observation) => observation.executionId === execution.executionId);
      const actualSteps = actual.map((observation) => observation.stepId);
      if (actualSteps.join("|") !== expected.steps.join("|")) {
        findings.push(finding("EXECUTION_LINEAGE_GAP", {
          executionId: execution.executionId,
          expectedSteps: expected.steps,
          observedSteps: actualSteps
        }));
      }
      if (actual.some((observation) => observation.rootExecutionId !== execution.rootExecutionId ||
        observation.parentExecutionId !== execution.parentExecutionId || observation.scenarioId !== execution.scenarioId)) {
        findings.push(finding("TELEMETRY_LINEAGE_MISMATCH", { executionId: execution.executionId }));
      }
    }
    const explained = new Set(executions.map((execution) => execution.executionId));
    for (const observation of observations) {
      if (!explained.has(observation.executionId)) findings.push(finding("UNEXPLAINED_TELEMETRY", { executionId: observation.executionId }));
    }
    return findings;
  },

  "root-to-terminal-behavior": ({ capability }) => {
    const reached = new Set();
    const pending = [capability.rootScenarioId];
    while (pending.length > 0) {
      const scenarioId = pending.shift();
      if (reached.has(scenarioId)) continue;
      reached.add(scenarioId);
      for (const transition of capability.transitions.filter((item) => item.from.scenarioId === scenarioId)) pending.push(transition.to.scenarioId);
    }
    const terminals = capability.scenarios.filter((scenario) => scenario.outcome.terminal);
    return reached.size === capability.scenarios.length && terminals.length > 0 && terminals.every((scenario) => reached.has(scenario.scenarioId))
      ? []
      : [finding("BEHAVIORAL_CLOSURE_GAP", { reachedScenarioIds: [...reached] })];
  },

  "required-mechanic-to-platform-capability": ({ query }) =>
    query.mechanicResolution.resolutions.flatMap((resolution) =>
      resolution.status === "AVAILABLE"
        ? []
        : [finding("MISSING_SDA_PLATFORM_CAPABILITY", {
            mechanicId: resolution.mechanicId,
            projectionTarget: query.mechanicResolution.projectionTarget,
            capabilityKind: resolution.capabilityKind,
            requiredBy: resolution.requiredBy,
            requestedCapabilityId: resolution.requestedCapabilityId || null,
            reason: resolution.reason
          })]),

  "dynamic-semantic-execution": ({ query }) => {
    const bindings = query.authorityGraph.interfaceAuthority.portBindings;
    return bindings.some((binding) => binding.platformCapabilityId === "sda-declarative-value-port.v1") ||
      !bindings.some((binding) => binding.platformCapabilityId === "sda-authority-transformation-port.v1")
      ? [finding("MISSING_AUTHORITY_DRIVEN_TRANSFORMATION")]
      : [];
  },

  "domain-contract-admission": ({ capability, query }) => {
    const interfaceAuthority = query.authorityGraph.interfaceAuthority;
    if (interfaceAuthority.contractValidatorCapabilityId !== "sda-schema-contract-admission.v1") {
      return [finding("MISSING_RUNTIME_SCHEMA_CONTRACT_BINDING")];
    }
    const contracts = query.authorityGraph.contractAuthorities?.contracts ?? {};
    const missing = new Set(capability.scenarios.flatMap((scenario) =>
      [scenario.input.contract.contractId, scenario.outcome.contract.contractId]).filter((contractId) => !contracts[contractId]));
    return [...missing].map((contractId) => finding("MISSING_RUNTIME_SCHEMA_CONTRACT_BINDING", { contractId }));
  },

  "artifact-materialization": ({ query, observedExecution }) => {
    const configured = query.authorityGraph.interfaceAuthority.portBindings.some((binding) =>
      binding.platformCapabilityId === "sda-filesystem-artifact-store.v1");
    if (!configured) return [finding("MISSING_DURABLE_ARTIFACT_STORE")];
    if (!observedExecution) return [finding("ARTIFACT_MATERIALIZATION_NOT_OBSERVED")];
    const reference = observedExecution.executions
      .map((execution) => execution.outcome?.resumeArtifact)
      .find((artifact) => artifact?.path && artifact?.sha256);
    return reference && fs.existsSync(reference.path)
      ? []
      : [finding("ARTIFACT_MATERIALIZATION_NOT_OBSERVED")];
  },

  "consumer-executable-origin": ({ query, mechanicalSterility }) => {
    if (query.executableOrigin.disposition !== "PROJECTED_ONLY") {
      return [finding("UNAUTHORIZED_CONSUMER_EXECUTABLE", { files: query.executableOrigin.unauthorizedFiles })];
    }
    return mechanicalSterility.disposition === "PURE_PROJECTION_CONFORMS"
      ? []
      : [finding("PROJECTED_EXECUTION_MECHANIC_VIOLATION", { violations: mechanicalSterility.violations })];
  }
};

function evaluateConformance(application, observedExecution = null) {
  const context = { ...application, observedExecution };
  const closures = Object.fromEntries(application.query.requiredClosures.map((closureId) => {
    const check = closureChecks[closureId];
    const findings = check ? check(context) : [finding("PROJECTION_CLOSURE_INCOMPLETE", { closureId })];
    return [closureId, { closureId, disposition: findings.length === 0 ? "PASS" : "FAIL", findings }];
  }));
  const findings = Object.values(closures).flatMap((closure) => closure.findings);
  return {
    queryId: application.query.queryId,
    capabilityId: application.capability.capabilityId,
    closures,
    platformMechanics: {
      disposition: application.query.mechanicResolution.disposition,
      resolutions: application.query.mechanicResolution.resolutions
    },
    executableOrigin: application.query.executableOrigin.disposition,
    admissionDisposition: findings.length === 0 ? "ADMITTED" : "REJECTED",
    findings
  };
}

function createPlatformBindings(query, bindingUrl) {
  const authority = query.authorityGraph.interfaceAuthority;
  const ports = Object.fromEntries(authority.portBindings.map((binding) => {
    if (binding.platformCapabilityId === "sda-declarative-value-port.v1") {
      return [binding.portId, async () => binding.configuration.outcome];
    }
    if (binding.platformCapabilityId === "sda-authority-transformation-port.v1") {
      return [binding.portId, async (input, context) => evaluateExpression(binding.configuration.expression, {
        input,
        root: context.rootInput
      })];
    }
    if (binding.platformCapabilityId === "sda-filesystem-artifact-store.v1") {
      return [binding.portId, async (input, context) => storeArtifact(binding, input, context, bindingUrl)];
    }
    if (binding.platformCapabilityId === "sda-external-observation-port.v1") {
      return [binding.portId, async (input, context) => invokeExternalObservation(binding, input, context)];
    }
    if (binding.platformCapabilityId === "sda-projected-capability-invocation-port.v1") {
      return [binding.portId, async (input, context) => invokeProjectedCapability(binding, input, context, bindingUrl)];
    }
    if (binding.platformCapabilityId === "sda-projected-capability-invocation-port.v2") {
      return [binding.portId, async (input, context) => invokeProjectedCapabilityAndBind(binding, input, context, bindingUrl)];
    }
    throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: '${binding.platformCapabilityId}'`);
  }));
  const projections = Object.fromEntries(authority.projectionBindings.map((binding) => {
    if (binding.platformCapabilityId === "sda-declarative-state-projection.v1") {
      return [binding.projectionId, async () => binding.configuration.output];
    }
    if (binding.platformCapabilityId === "sda-authority-state-projection.v1") {
      return [binding.projectionId, async (input, context) => evaluateExpression(binding.configuration.expression, {
        input,
        root: context.rootInput
      })];
    }
    throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: '${binding.platformCapabilityId}'`);
  }));
  const contractValidator = authority.contractValidatorCapabilityId === "sda-fixture-contract-validator.v1"
    ? async (_contract, value) => value
    : authority.contractValidatorCapabilityId === "sda-schema-contract-admission.v1"
      ? createSchemaAdmission(query.authorityGraph.contractAuthorities)
      : null;
  if (!contractValidator) throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: '${authority.contractValidatorCapabilityId}'`);
  return { ports, projections, contractValidator };
}

async function execute(application, input, options = {}) {
  const { capability, query } = application;
  const adapters = createPlatformBindings(query, application.bindingUrl);
  const stepIds = query.expectedTelemetry.scenarios[0].steps;
  const observations = [];
  const executions = [];
  const nestedExecutions = [];
  const resultWithNestedExecutions = (result) => nestedExecutions.length === 0
    ? result
    : { ...result, nestedExecutions };
  const rootExecutionId = options.rootExecutionId || `${capability.capabilityId}.execution`;
  const rootInput = structuredClone(input);
  let scenarioId = capability.rootScenarioId;
  let admittedInput = input;
  let parentExecutionId = null;
  const visited = new Set();

  while (scenarioId) {
    if (visited.has(scenarioId)) throw new Error(`Consumer execution cycle reached '${scenarioId}'.`);
    visited.add(scenarioId);
    const scenario = capability.scenarios.find((item) => item.scenarioId === scenarioId);
    if (!scenario) throw new Error(`Unknown projected scenario '${scenarioId}'.`);
    const executionId = parentExecutionId === null ? rootExecutionId : `${rootExecutionId}.${scenarioId}`;
    const observe = (stepId, sequence, status = "observed") => observations.push({
      observationType: "scenario-execution-observation.v1",
      executionId,
      rootExecutionId,
      parentExecutionId,
      scenarioId,
      stepId,
      sequence,
      status,
      observedAt: new Date().toISOString()
    });

    try {
      admittedInput = await adapters.contractValidator(scenario.input.contract, admittedInput);
      observe(stepIds[0], 0);
    } catch (error) {
      observe(stepIds[0], 0, "admission-rejected");
      executions.push({ executionId, rootExecutionId, parentExecutionId, scenarioId, disposition: "rejected", outcome: null });
      return resultWithNestedExecutions({ disposition: "rejected", outcome: null, executions, observations, errorCode: error.message });
    }
    const authority = query.authorityGraph.executionAuthorities.find((item) => item.id === scenario.event.executionAuthorityId);
    if (!authority) throw new Error(`MISSING_EXECUTION_AUTHORITY: '${scenario.event.executionAuthorityId}'`);
    observe(stepIds[1], 1);
    let producedOutcome = admittedInput;
    try {
      for (const operation of authority.operations) {
        if (operation.kind !== "invoke-port") throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: '${operation.kind}'`);
        producedOutcome = await adapters.ports[operation.portId](producedOutcome, { rootInput, rootExecutionId, executions, nestedExecutions });
      }
      observe(stepIds[2], 2);
    } catch (error) {
      observe(stepIds[2], 2, "execution-failed");
      executions.push({ executionId, rootExecutionId, parentExecutionId, scenarioId, disposition: "failed", outcome: null });
      return resultWithNestedExecutions({ disposition: "failed", outcome: null, executions, observations, errorCode: error.message });
    }
    let admittedOutcome;
    try {
      admittedOutcome = await adapters.contractValidator(scenario.outcome.contract, producedOutcome);
      observe(stepIds[3], 3);
    } catch (error) {
      observe(stepIds[3], 3, "admission-rejected");
      executions.push({ executionId, rootExecutionId, parentExecutionId, scenarioId, disposition: "rejected", outcome: producedOutcome });
      return resultWithNestedExecutions({ disposition: "rejected", outcome: producedOutcome, executions, observations, errorCode: error.message });
    }
    const transition = capability.transitions.find((item) => item.from.scenarioId === scenarioId) || null;
    const disposition = scenario.outcome.terminal ? "terminated" : "completed";
    observe(stepIds[4], 4);
    executions.push({ executionId, rootExecutionId, parentExecutionId, scenarioId, disposition, outcome: admittedOutcome });
    if (!transition) return resultWithNestedExecutions({ disposition, outcome: admittedOutcome, executions, observations });
    admittedInput = transition.from.contractId === transition.to.contractId
      ? admittedOutcome
      : await adapters.projections[transition.bindingAuthorityId](admittedOutcome, { rootInput, rootExecutionId, executions });
    parentExecutionId = executionId;
    scenarioId = transition.to.scenarioId;
  }
}

function bind(baseUrl, bindingRef) {
  const application = loadApplication(baseUrl, bindingRef);
  return (input, options) => execute(application, input, options);
}

bind.conformance = (baseUrl, bindingRef) => {
  const application = loadApplication(baseUrl, bindingRef);
  return (observedExecution) => evaluateConformance(application, observedExecution);
};

bind.cli = async (baseUrl, bindingRef) => {
  const application = loadApplication(baseUrl, bindingRef);
  const encodedInput = process.argv[2] ?? (!process.stdin.isTTY ? fs.readFileSync(0, "utf8").trim() : "");
  if (!encodedInput) throw new Error("Expected canonical JSON input as one argument or on stdin.");
  const result = await execute(application, JSON.parse(encodedInput));
  process.stdout.write(JSON.stringify(result) + "\n");
};

bind.tests = (baseUrl, bindingRef) => {
  const application = loadApplication(baseUrl, bindingRef);
  test("projected conformance requires observed execution", () => {
    const result = evaluateConformance(application);
    assert.equal(result.admissionDisposition, "REJECTED");
    assert.ok(result.findings.some((item) => item.code === "EXECUTION_NOT_OBSERVED"));
  });
  for (const fixture of application.fixtures.fixtures) {
    test(`projected consumer circuit: ${fixture.fixtureId}`, async () => {
      const result = await execute(application, fixture.input);
      assert.equal(result.disposition, fixture.expected.disposition);
      assert.deepEqual(result.executions.map((item) => item.scenarioId), fixture.expected.scenarioSequence);
      for (const expectation of fixture.expected.outcomeAssertions ?? []) {
        const actual = valueAt(result.outcome, expectation.path);
        if (expectation.operator === "equals") assert.deepEqual(actual, expectation.value);
        else if (expectation.operator === "contains") assert.ok(actual.includes(expectation.value));
        else if (expectation.operator === "not-contains") assert.ok(!actual.includes(expectation.value));
      }
      const conformance = evaluateConformance(application, result);
      assert.equal(conformance.admissionDisposition, "ADMITTED", JSON.stringify(conformance.findings));
      assert.equal(conformance.platformMechanics.disposition, "RESOLVED");
      assert.ok(conformance.platformMechanics.resolutions.every((item) => item.status === "AVAILABLE"));
      assert.equal(conformance.executableOrigin, "PROJECTED_ONLY");
    });
  }
};

function canonicalizeValue(value) {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalizeValue(value[key])]));
  }
  return value;
}

function matchesSchema(schema, value) {
  const supported = new Set(["type", "required", "properties", "additionalProperties", "minLength"]);
  const unsupported = Object.keys(schema).filter((key) => !supported.has(key));
  if (unsupported.length) {
    throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: unsupported schema mechanics '${unsupported.join(",")}'`);
  }
  const types = {
    object: value !== null && typeof value === "object" && !Array.isArray(value),
    array: Array.isArray(value),
    string: typeof value === "string",
    integer: Number.isInteger(value),
    number: typeof value === "number" && Number.isFinite(value),
    boolean: typeof value === "boolean",
    null: value === null
  };
  if (schema.type && !types[schema.type]) return false;
  if (typeof value === "string" && schema.minLength !== undefined && value.length < schema.minLength) return false;
  if (types.object) {
    if ((schema.required ?? []).some((key) => !Object.hasOwn(value, key))) return false;
    const properties = schema.properties ?? {};
    if (schema.additionalProperties === false && Object.keys(value).some((key) => !Object.hasOwn(properties, key))) return false;
    if (Object.entries(properties).some(([key, child]) => Object.hasOwn(value, key) && !matchesSchema(child, value[key]))) return false;
  }
  return true;
}

export const platformMechanics = Object.freeze({
  readDocument(url) {
    return readJson(url);
  },
  canonicalize(value) {
    return JSON.stringify(canonicalizeValue(value));
  },
  admitSchema(schema, value) {
    if (!matchesSchema(schema, value)) throw new Error("Canonical value rejected by schema authority.");
    return value;
  },
  createContractAdmission(contractAuthorities) {
    return createSchemaAdmission(contractAuthorities);
  },
  invokeScenario(application, input, options) {
    return execute(application, input, options);
  },
  observeExternalRepresentation(referenceUrl, options) {
    return observeExternalRepresentation(referenceUrl, options);
  },
  async invokeProjectedCapability(bindingRef, input, options = {}) {
    const application = loadApplication(options.baseUrl ?? import.meta.url, bindingRef);
    return execute(application, input, { rootExecutionId: options.rootExecutionId });
  },
  evaluateTransformation(expression, scope) {
    return evaluateExpression(expression, scope);
  },
  projectTransition(bindingAuthority, _outcome) {
    if (!Object.hasOwn(bindingAuthority, "output")) {
      throw new Error("MISSING_SDA_PLATFORM_CAPABILITY: transition binding has no output authority.");
    }
    return bindingAuthority.output;
  },
  projectRuntime(canonicalAuthority) {
    return structuredClone(canonicalAuthority);
  },
  async deliverInterface(encodedInput, invoker) {
    return JSON.stringify(await invoker(JSON.parse(encodedInput)));
  },
  deliverArtifact(outcome, destination = process.stdout) {
    destination.write(JSON.stringify(outcome) + "\n");
  }
});

export default bind;
