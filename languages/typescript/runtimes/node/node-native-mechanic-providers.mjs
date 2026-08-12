import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { ContractAdmissionException } from "../../dist/src/execution/contract-validator.js";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020").default;

export function valueAt(source, dottedPath = "") {
  return dottedPath.split(".").filter(Boolean).reduce((value, segment) => value?.[segment], source);
}

export function canonicalizeValue(value) {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalizeValue(value[key])]));
  }
  return value;
}

export function canonicalDigest(value) {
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

export function evaluateExpression(expression, scope) {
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

export function createSchemaAdmission(contractAuthorities) {
  if (!contractAuthorities) throw new Error("MISSING_SDA_PLATFORM_CAPABILITY: contract schema authority is absent.");
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const registered = new Set();
  for (const entry of Object.values(contractAuthorities.contracts)) {
    const observedDigest = crypto.createHash("sha256").update(JSON.stringify(entry.schema)).digest("hex");
    if (observedDigest !== entry.schemaDigest) throw new Error(`CONTRACT_AUTHORITY_DIGEST_MISMATCH: '${entry.schemaId ?? entry.schemaRef}'`);
    const schemaId = entry.schema.$id ?? entry.schemaRef;
    if (!registered.has(schemaId)) { ajv.addSchema(entry.schema, schemaId); registered.add(schemaId); }
  }
  const validators = Object.fromEntries(Object.entries(contractAuthorities.contracts).map(([contractId, entry]) =>
    [contractId, ajv.getSchema(entry.schema.$id) ?? ajv.compile(entry.schema)]));
  return {
    async admit(contract, value) {
      const validator = validators[contract.contractId];
      if (!validator) throw new ContractAdmissionException(`MISSING_SDA_PLATFORM_CAPABILITY: schema '${contract.contractId}' is unavailable.`);
      if (!validator(value)) {
        throw new ContractAdmissionException(`CONTRACT_ADMISSION_FAILED: '${contract.contractId}' ${ajv.errorsText(validator.errors)}`);
      }
      return value;
    }
  };
}

function storeArtifact(configuration, input, context, bindingUrl) {
  const content = valueAt(input, configuration.contentPath);
  if (typeof content !== "string") throw new Error("ARTIFACT_CONTENT_MISSING");
  const projectedRoot = path.dirname(fileURLToPath(bindingUrl));
  const directory = path.resolve(projectedRoot, configuration.directory);
  if (!(directory + path.sep).startsWith(projectedRoot + path.sep)) {
    throw new Error("MISSING_SDA_PLATFORM_CAPABILITY: artifact directory escapes the projected workspace.");
  }
  fs.mkdirSync(directory, { recursive: true });
  const destination = path.join(directory, configuration.logicalName);
  const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, content, { encoding: configuration.encoding ?? "utf8" });
  fs.renameSync(temporary, destination);
  const result = structuredClone(input);
  const target = valueAt(result, configuration.targetPath);
  if (!target || typeof target !== "object") throw new Error("ARTIFACT_REFERENCE_TARGET_MISSING");
  target.path = destination;
  target.sha256 = crypto.createHash("sha256").update(content).digest("hex");
  target.rootExecutionId = context.rootExecutionId;
  return result;
}

function repositoryObservationFinding(code, target, message) {
  return { code, target, message };
}

function resolveGovernedRepositoryRoot(configuration, admittedRoot, bindingUrl) {
  const authority = configuration.observationAuthority;
  if (!authority || authority.authorityType !== "governed-repository-observation-authority.v1" || !Array.isArray(authority.roots)) {
    throw new Error("GOVERNED_REPOSITORY_OBSERVATION_AUTHORITY_MISSING");
  }
  const roots = authority.roots.filter((root) => root.rootId === admittedRoot);
  if (roots.length !== 1 || typeof roots[0].relativePath !== "string") {
    throw new Error(`GOVERNED_REPOSITORY_ROOT_NOT_ADMITTED: '${String(admittedRoot)}'`);
  }
  const projectedRoot = path.dirname(fileURLToPath(bindingUrl));
  const resolvedRoot = path.resolve(projectedRoot, roots[0].relativePath);
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    throw new Error(`GOVERNED_REPOSITORY_ROOT_UNAVAILABLE: '${String(admittedRoot)}'`);
  }
  return { rootId: admittedRoot, resolvedRoot, realRoot: fs.realpathSync(resolvedRoot) };
}

function observesSymbolicLink(root, relativePath) {
  const segments = relativePath.split(/[\\/]/).filter(Boolean);
  let cursor = root;
  for (const segment of segments) {
    cursor = path.join(cursor, segment);
    if (!fs.existsSync(cursor)) return false;
    if (fs.lstatSync(cursor).isSymbolicLink()) return true;
  }
  return false;
}

export function observeGovernedRepository(configuration, input, context, bindingUrl) {
  if (!input || input.carrierType !== "bounded-governed-repository-observation-context.v1") {
    throw new Error("BOUNDED_GOVERNED_REPOSITORY_OBSERVATION_CONTEXT_REQUIRED");
  }
  const { rootId, resolvedRoot, realRoot } = resolveGovernedRepositoryRoot(configuration, input.admittedRoot, bindingUrl);
  const declaredResources = Array.isArray(input.declaredResources) ? input.declaredResources : [];
  const stableOrder = Array.isArray(input.stableIdentityOrder) ? input.stableIdentityOrder : [];
  const byIdentity = new Map(declaredResources.map((resource) => [resource.semanticIdentity, resource]));
  const attributableRejections = [];
  const observedFacts = [];
  const undeclared = stableOrder.filter((semanticIdentity) => !byIdentity.has(semanticIdentity));
  const omitted = declaredResources.filter((resource) => !stableOrder.includes(resource.semanticIdentity));
  const duplicates = stableOrder.filter((semanticIdentity, index) => stableOrder.indexOf(semanticIdentity) !== index);
  for (const semanticIdentity of [...new Set([...undeclared, ...duplicates, ...omitted.map((resource) => resource.semanticIdentity)])].sort()) {
    attributableRejections.push(repositoryObservationFinding(
      "UNDECLARED_RESOURCE",
      String(semanticIdentity),
      `Stable observation order does not name declared resource '${String(semanticIdentity)}' exactly once.`
    ));
  }
  for (const semanticIdentity of stableOrder) {
    const resource = byIdentity.get(semanticIdentity);
    if (!resource) continue;
    const relativePath = resource.relativePath;
    const resolved = path.resolve(resolvedRoot, relativePath);
    if (path.isAbsolute(relativePath) || (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`))) {
      attributableRejections.push(repositoryObservationFinding(
        "OUT_OF_ROOT_TRAVERSAL",
        relativePath,
        `Declared resource '${relativePath}' escapes admitted root '${rootId}'.`
      ));
      continue;
    }
    if (observesSymbolicLink(resolvedRoot, relativePath)) {
      attributableRejections.push(repositoryObservationFinding(
        "SYMBOLIC_LINK_NOT_AUTHORIZED",
        relativePath,
        `Declared resource '${relativePath}' crosses a symbolic link.`
      ));
      continue;
    }
    const requested = new Set(resource.requestedFactForms ?? input.requestedFactForms ?? ["presence"]);
    if (!fs.existsSync(resolved)) {
      observedFacts.push({ semanticIdentity, relativePath, presence: false, factForms: [...requested] });
      continue;
    }
    const observedRealPath = fs.realpathSync(resolved);
    if (observedRealPath !== realRoot && !observedRealPath.startsWith(`${realRoot}${path.sep}`)) {
      attributableRejections.push(repositoryObservationFinding(
        "OUT_OF_ROOT_TRAVERSAL",
        relativePath,
        `Observed resource '${relativePath}' resolves outside admitted root '${rootId}'.`
      ));
      continue;
    }
    if (!fs.statSync(resolved).isFile()) {
      attributableRejections.push(repositoryObservationFinding(
        "RESOURCE_NOT_A_FILE",
        relativePath,
        `Declared resource '${relativePath}' is not a regular file.`
      ));
      continue;
    }
    const bytes = fs.readFileSync(resolved);
    const digest = `sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;
    const fact = { semanticIdentity, relativePath, presence: true, factForms: [...requested] };
    if (requested.has("bytes")) fact.exactBytes = bytes.toString("base64");
    if (requested.has("digest")) fact.sha256 = digest;
    observedFacts.push(fact);
    if (typeof resource.expectedSha256 === "string" && resource.expectedSha256 !== digest) {
      attributableRejections.push(repositoryObservationFinding(
        "DIGEST_MISMATCH",
        relativePath,
        `Declared digest for '${relativePath}' does not match observed bytes.`
      ));
    }
  }
  return {
    carrierType: "governed-repository-observation.v1",
    bounded: !attributableRejections.some((finding) =>
      ["UNDECLARED_RESOURCE", "OUT_OF_ROOT_TRAVERSAL", "SYMBOLIC_LINK_NOT_AUTHORIZED"].includes(finding.code)),
    unchangedRepository: true,
    interpretationMade: false,
    bytesEncoding: "base64",
    observedFacts,
    stableOrder,
    attributableRejections,
    effectLineage: [...(input.requestLineage ?? []), input.observationAuthorityRef, rootId, context.rootExecutionId]
  };
}

export async function observeExternalRepresentation(referenceUrl, { method = "GET", allowedHosts } = {}) {
  const url = new URL(referenceUrl);
  if (url.protocol !== "https:") throw new Error("MISSING_SDA_PLATFORM_CAPABILITY: external observation admits https references only.");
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

function nestedExecutionTestimony(binding, application, result) {
  const testimony = {
    testimonyType: "nested-capability-execution-testimony.v1",
    portId: binding.bindingId.replace(/^port:/, ""),
    capabilityId: application.plan.capabilityId,
    bindingRef: binding.configuration.bindingRef,
    bindingDigest: canonicalDigest(application.binding),
    capabilityAuthorityDigest: application.plan.source.capabilityAuthorityDigest,
    rootExecutionId: result.executions[0]?.rootExecutionId ?? null,
    disposition: result.disposition,
    outcomeDigest: result.outcome === null ? null : canonicalDigest(result.outcome),
    executions: result.executions,
    observations: result.observations,
    nestedExecutions: result.nestedExecutions ?? []
  };
  return { ...testimony, nestedExecutionDigest: canonicalDigest(testimony) };
}

function runtimeFinding(code, context = {}) { return { code, context }; }

export function createNodeMechanicRegistry({ bindingUrl, invokeBinding }) {
  const contractAdmissions = new Map([
    ["sda-fixture-contract-validator.v1", () => ({ admit: async (_contract, value) => value })],
    ["sda-schema-contract-admission.v1", (binding) => createSchemaAdmission(binding.configuration.contractAuthorities)]
  ]);
  const eventPorts = new Map([
    ["sda-declarative-value-port.v1", async (binding) => structuredClone(binding.configuration.outcome)],
    ["sda-authority-transformation-port.v1", async (binding, input, context) => evaluateExpression(binding.configuration.expression, {
      input, root: context.rootInput
    })],
    ["sda-filesystem-artifact-store.v1", async (binding, input, context) => storeArtifact(binding.configuration, input, context, bindingUrl)],
    ["sda-external-observation-port.v1", async (binding, input, context) => {
      const reference = valueAt(input, binding.configuration.referencePath);
      if (!reference || typeof reference.url !== "string" || reference.url.length === 0) throw new Error("EXTERNAL_REFERENCE_MISSING");
      const observed = await observeExternalRepresentation(reference.url, {
        method: binding.configuration.method,
        allowedHosts: binding.configuration.allowedHosts
      });
      const result = structuredClone(input);
      const target = valueAt(result, binding.configuration.targetPath);
      if (!target || typeof target !== "object") throw new Error("EXTERNAL_REPRESENTATION_TARGET_MISSING");
      Object.assign(target, observed, { rootExecutionId: context.rootExecutionId });
      return result;
    }],
    ["sda-governed-repository-observation-port.v1", async (binding, input, context) =>
      observeGovernedRepository(binding.configuration, input, context, bindingUrl)],
    ["sda-projected-capability-invocation-port.v1", async (binding, input, context) => {
      const bindingRef = binding.configuration.bindingRef;
      if (typeof bindingRef !== "string" || bindingRef.length === 0) throw new Error("PROJECTED_CAPABILITY_BINDING_MISSING");
      const { result } = await invokeBinding(bindingRef, input, { rootExecutionId: `${context.rootExecutionId}.${binding.bindingId}` });
      if (!['terminated', 'completed'].includes(result.disposition)) {
        throw new Error(`PROJECTED_CAPABILITY_INVOCATION_FAILED: ${result.errorCode ?? result.disposition}`);
      }
      return result.outcome;
    }],
    ["sda-projected-capability-invocation-port.v2", async (binding, carrier, context) => {
      const configuration = binding.configuration;
      const required = ["bindingRef", "bindingDigest", "capabilityAuthorityDigest", "requestPath", "resultPath", "lineageMode"];
      const missing = required.filter((property) => typeof configuration[property] !== "string" || configuration[property].length === 0);
      if (missing.length > 0) throw new Error(`PROJECTED_CAPABILITY_V2_CONFIGURATION_MISSING: '${missing.join(",")}'`);
      if (configuration.lineageMode !== "retain-nested-execution") {
        throw new Error(`PROJECTED_CAPABILITY_LINEAGE_MODE_UNSUPPORTED: '${configuration.lineageMode}'`);
      }
      if (carrier === null || typeof carrier !== "object" || Array.isArray(carrier)) throw new Error("PROJECTED_CAPABILITY_PARENT_CARRIER_REQUIRED");
      const request = valueAt(carrier, configuration.requestPath);
      if (request === undefined) throw new Error(`PROJECTED_CAPABILITY_REQUEST_PATH_MISSING: '${configuration.requestPath}'`);
      const invocation = await invokeBinding(
        configuration.bindingRef,
        request,
        { rootExecutionId: `${context.rootExecutionId}.${binding.bindingId}` },
        true
      );
      const observedBindingDigest = canonicalDigest(invocation.application.binding);
      if (observedBindingDigest !== configuration.bindingDigest) {
        throw new Error(`PROJECTED_CAPABILITY_BINDING_DIGEST_MISMATCH: expected '${configuration.bindingDigest}' observed '${observedBindingDigest}'`);
      }
      if (invocation.application.plan.source.capabilityAuthorityDigest !== configuration.capabilityAuthorityDigest) {
        throw new Error(`PROJECTED_CAPABILITY_AUTHORITY_DIGEST_MISMATCH: expected '${configuration.capabilityAuthorityDigest}' observed '${invocation.application.plan.source.capabilityAuthorityDigest}'`);
      }
      const result = await invocation.execute();
      context.nestedExecutions.push(nestedExecutionTestimony(binding, invocation.application, result));
      if (!["terminated", "completed"].includes(result.disposition)) {
        throw new Error(`PROJECTED_CAPABILITY_INVOCATION_FAILED: ${result.errorCode ?? result.disposition}`);
      }
      return bindValueAt(carrier, configuration.resultPath, result.outcome);
    }]
  ]);
  const stateProjections = new Map([
    ["sda-declarative-state-projection.v1", async (binding) => structuredClone(binding.configuration.output)],
    ["sda-authority-state-projection.v1", async (binding, input, context) => evaluateExpression(binding.configuration.expression, {
      input, root: context.rootInput
    })]
  ]);
  const evidenceEvaluators = new Map([
    ["expected-execution-trace.v1", (configuration, { observedExecution }) => {
      const observations = observedExecution?.observations ?? [];
      const executions = observedExecution?.executions ?? [];
      if (observations.length === 0 || executions.length === 0) return [runtimeFinding("EXECUTION_NOT_OBSERVED")];
      const expectedByNode = new Map(configuration.expectedTelemetry.scenarios.map((trace) => [trace.scenarioId, trace]));
      const findings = [];
      for (const execution of executions) {
        const expected = expectedByNode.get(execution.scenarioId);
        if (!expected) { findings.push(runtimeFinding("UNAUTHORIZED_EXECUTION", { executionId: execution.executionId })); continue; }
        const actual = observations.filter((observation) => observation.executionId === execution.executionId);
        const actualSteps = actual.map((observation) => observation.stepId);
        if (actualSteps.join("|") !== expected.steps.join("|")) {
          findings.push(runtimeFinding("EXECUTION_LINEAGE_GAP", { executionId: execution.executionId,
            expectedSteps: expected.steps, observedSteps: actualSteps }));
        }
        if (actual.some((observation) => observation.rootExecutionId !== execution.rootExecutionId ||
          observation.parentExecutionId !== execution.parentExecutionId || observation.scenarioId !== execution.scenarioId)) {
          findings.push(runtimeFinding("TELEMETRY_LINEAGE_MISMATCH", { executionId: execution.executionId }));
        }
      }
      const explained = new Set(executions.map((execution) => execution.executionId));
      for (const observation of observations) if (!explained.has(observation.executionId)) {
        findings.push(runtimeFinding("UNEXPLAINED_TELEMETRY", { executionId: observation.executionId }));
      }
      return findings;
    }],
    ["artifact-binding-observation.v1", (configuration, { observedExecution }) => {
      if (!observedExecution) return [runtimeFinding("ARTIFACT_MATERIALIZATION_NOT_OBSERVED")];
      const reference = observedExecution.executions.flatMap((execution) =>
        configuration.targetPaths.map((targetPath) => valueAt(execution.outcome, targetPath)))
        .find((candidate) => candidate?.path && candidate?.sha256);
      return reference && fs.existsSync(reference.path) ? [] : [runtimeFinding("ARTIFACT_MATERIALIZATION_NOT_OBSERVED")];
    }],
    ["projected-origin-observation.v1", (configuration, { mechanicalSterility }) =>
      mechanicalSterility.disposition === configuration.requiredDisposition ? []
        : [runtimeFinding("PROJECTED_EXECUTION_MECHANIC_VIOLATION", { violations: mechanicalSterility.violations })]]
  ]);
  return Object.freeze({ contractAdmissions, eventPorts, stateProjections, evidenceEvaluators });
}

export function matchesSchema(schema, value) {
  const supported = new Set(["type", "required", "properties", "additionalProperties", "minLength"]);
  const unsupported = Object.keys(schema).filter((key) => !supported.has(key));
  if (unsupported.length) throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: unsupported schema mechanics '${unsupported.join(",")}'`);
  const types = {
    object: value !== null && typeof value === "object" && !Array.isArray(value),
    array: Array.isArray(value), string: typeof value === "string", integer: Number.isInteger(value),
    number: typeof value === "number" && Number.isFinite(value), boolean: typeof value === "boolean", null: value === null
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
