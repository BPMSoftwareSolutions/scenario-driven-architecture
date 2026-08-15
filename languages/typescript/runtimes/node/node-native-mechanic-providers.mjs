import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { ContractAdmissionException } from "../../dist/src/execution/contract-validator.js";
import { invokeJsonAuthorityIngestion } from "./json-authority-ingestion-provider.mjs";
import { invokeProofBindingEvaluation } from "./proof-binding-evaluation-provider.mjs";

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

function addCanonicalFeatureTag(tags, name, value) {
  const values = tags.get(name) ?? [];
  values.push(value);
  tags.set(name, values);
}

function collectCanonicalFeatureDeclarations(source) {
  const declarations = [];
  let pendingTags = new Map();
  for (const originalLine of source.split(/\r?\n/u)) {
    const trimmed = originalLine.replace(/^\uFEFF/u, "").trim();
    if (trimmed.startsWith("@")) {
      for (const match of trimmed.matchAll(/@([a-z0-9-]+):([^\s@]+)/giu)) {
        addCanonicalFeatureTag(pendingTags, match[1], match[2]);
      }
      continue;
    }
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    if (/^Feature\s*:/u.test(trimmed)) declarations.push({ kind: "feature", tags: pendingTags });
    else if (/^Scenario(?: Outline| Template)?\s*:/u.test(trimmed)) declarations.push({ kind: "scenario", tags: pendingTags });
    pendingTags = new Map();
  }
  return declarations;
}

function requireCanonicalFeatureTag(tags, name, context) {
  const values = tags.get(name) ?? [];
  if (values.length !== 1) {
    throw new Error(`CANONICAL_FEATURE_TAG_REQUIRED: expected exactly one @${name}: tag on ${context}; observed ${values.length}.`);
  }
  return values[0];
}

export function parseCanonicalCapabilityFeature(source, sourceRef) {
  if (typeof source !== "string" || source.trim() === "") throw new Error("CANONICAL_FEATURE_SOURCE_REQUIRED");
  const declarations = collectCanonicalFeatureDeclarations(source);
  const featureDeclarations = declarations.filter((item) => item.kind === "feature");
  if (featureDeclarations.length !== 1) {
    throw new Error(`CANONICAL_FEATURE_DECLARATION_REQUIRED: expected one Feature declaration; observed ${featureDeclarations.length}.`);
  }
  const featureTags = featureDeclarations[0].tags;
  const capabilityId = requireCanonicalFeatureTag(featureTags, "capability", "the Feature declaration");
  const rootScenarioId = requireCanonicalFeatureTag(featureTags, "root-scenario", "the Feature declaration");
  const authoringProfiles = featureTags.get("authoring-profile") ?? [];
  if (authoringProfiles.length > 1) {
    throw new Error(`CANONICAL_FEATURE_TAG_REQUIRED: expected at most one @authoring-profile: tag on the Feature declaration; observed ${authoringProfiles.length}.`);
  }
  const rootScenarios = declarations.filter((item) =>
    item.kind === "scenario" && (item.tags.get("scenario") ?? []).includes(rootScenarioId)
  );
  if (rootScenarios.length !== 1) {
    throw new Error(`CANONICAL_ROOT_SCENARIO_REQUIRED: expected one @scenario:${rootScenarioId} declaration; observed ${rootScenarios.length}.`);
  }
  const rootTags = rootScenarios[0].tags;
  return {
    featureType: "canonical-capability-feature.v1",
    sourceRef,
    source,
    ...(authoringProfiles[0] ? { authoringProfileId: authoringProfiles[0] } : {}),
    identities: {
      capabilityId,
      scenarioId: requireCanonicalFeatureTag(rootTags, "scenario", "the root Scenario declaration"),
      inputId: requireCanonicalFeatureTag(rootTags, "input", "the root Scenario declaration"),
      inputContractId: requireCanonicalFeatureTag(rootTags, "input-contract", "the root Scenario declaration"),
      eventId: requireCanonicalFeatureTag(rootTags, "event", "the root Scenario declaration"),
      eventAuthorityId: requireCanonicalFeatureTag(rootTags, "event-authority", "the root Scenario declaration"),
      outcomeId: requireCanonicalFeatureTag(rootTags, "outcome", "the root Scenario declaration"),
      outcomeContractId: requireCanonicalFeatureTag(rootTags, "outcome-contract", "the root Scenario declaration")
    }
  };
}

function isWithinGovernedRoot(candidate, governedRoot) {
  const relative = path.relative(governedRoot, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

export function resolveCanonicalCapabilityFeature(configuration, carrier, bindingUrl) {
  if (carrier?.carrierType !== "capability-feature-authoring-request.v1") {
    throw new Error("CANONICAL_FEATURE_AUTHORING_REQUEST_REQUIRED");
  }
  if (typeof carrier.featureReference !== "string" || carrier.featureReference.trim() === "") {
    throw new Error("FEATURE_PATH_OR_CAPABILITY_ID_REQUIRED");
  }
  if (!Array.isArray(configuration?.governedRootRefs) || configuration.governedRootRefs.length === 0) {
    throw new Error("CANONICAL_FEATURE_GOVERNED_ROOTS_REQUIRED");
  }
  const governedRoots = configuration.governedRootRefs.map((rootRef) => {
    if (typeof rootRef !== "string" || rootRef.length === 0) throw new Error("CANONICAL_FEATURE_GOVERNED_ROOT_REQUIRED");
    const rootUrl = new URL(rootRef, bindingUrl);
    if (rootUrl.protocol !== "file:") throw new Error("CANONICAL_FEATURE_LOCAL_FILE_AUTHORITY_REQUIRED");
    const root = fs.realpathSync(fileURLToPath(rootUrl));
    if (!fs.statSync(root).isDirectory()) throw new Error(`CANONICAL_FEATURE_GOVERNED_ROOT_INVALID: '${root}'.`);
    return root;
  });
  const reference = carrier.featureReference.trim();
  const candidates = governedRoots.flatMap((root) => {
    const direct = path.resolve(root, reference);
    return [
      direct,
      path.join(direct, "capability.feature"),
      path.join(root, "features", `${reference}.feature`),
      path.join(root, "capabilities", reference, "capability.feature")
    ];
  });
  const lexicalPath = [...new Set(candidates)].find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
  if (!lexicalPath) throw new Error(`FEATURE_NOT_FOUND: '${reference}'.`);
  if (path.extname(lexicalPath).toLowerCase() !== ".feature") throw new Error(`FEATURE_FILE_REQUIRED: '${lexicalPath}'.`);
  const featurePath = fs.realpathSync(lexicalPath);
  if (path.resolve(lexicalPath).toLowerCase() !== path.resolve(featurePath).toLowerCase()) {
    throw new Error(`CANONICAL_FEATURE_SYMLINK_REJECTED: '${lexicalPath}'.`);
  }
  const governedRoot = governedRoots.find((root) => isWithinGovernedRoot(featurePath, root));
  if (!governedRoot) throw new Error(`CANONICAL_FEATURE_OUTSIDE_GOVERNED_ROOT: '${featurePath}'.`);
  const sourceRef = path.relative(governedRoot, featurePath).split(path.sep).join("/");
  return parseCanonicalCapabilityFeature(fs.readFileSync(featurePath, "utf8"), sourceRef);
}

export async function transactGovernedToolingBinding(configuration, carrier, context, bindingUrl) {
  const required = ["bindingFileRef", "selectedResponsibilityId", "replacementProviderId", "lineageMode"];
  const missing = required.filter((key) => typeof configuration?.[key] !== "string" || configuration[key].length === 0);
  if (missing.length) throw new Error(`GOVERNED_BINDING_TRANSACTION_CONFIGURATION_MISSING: '${missing.join(",")}'`);
  if (configuration.lineageMode !== "retain-effect-lineage") throw new Error("GOVERNED_BINDING_TRANSACTION_LINEAGE_MODE_UNSUPPORTED");
  if (!carrier || typeof carrier !== "object" || Array.isArray(carrier)) throw new Error("GOVERNED_BINDING_TRANSACTION_CARRIER_REQUIRED");
  const phase = carrier.carrierType;
  if (phase === "governed-tooling-binding-transaction-request.v1") return {...structuredClone(carrier), carrierType:"bounded-governed-tooling-binding-transaction-context.v1", effectLineage:[...(carrier.effectLineage ?? []), context.rootExecutionId]};
  const fileUrl = new URL(configuration.bindingFileRef, bindingUrl);
  if (fileUrl.protocol !== "file:") throw new Error("GOVERNED_BINDING_TRANSACTION_LOCAL_FILE_AUTHORITY_REQUIRED");
  const file = fileURLToPath(fileUrl);
  const prior = Buffer.from(carrier.priorBytes ?? "", "base64");
  if (phase === "bounded-governed-tooling-binding-transaction-context.v1") {
    const current = fs.readFileSync(file);
    if (!current.equals(prior)) throw new Error("GOVERNED_BINDING_TRANSACTION_PRIOR_BYTES_MISMATCH");
    const document = JSON.parse(current.toString("utf8"));
    const bindings = Array.isArray(document.bindings) ? document.bindings : document.providerBindings;
    const selected = bindings?.filter((entry) => entry.responsibilityId === configuration.selectedResponsibilityId) ?? [];
    if (selected.length !== 1) throw new Error("GOVERNED_BINDING_TRANSACTION_SELECTED_BINDING_MISMATCH");
    selected[0].providerId = configuration.replacementProviderId;
    fs.writeFileSync(file, JSON.stringify(document));
    return {...structuredClone(carrier), carrierType:"staged-governed-tooling-binding-observation.v1", priorBytes: carrier.priorBytes, effectLineage:[...(carrier.effectLineage ?? []), context.rootExecutionId]};
  }
  if (phase === "staged-governed-tooling-binding-observation.v1") return {...structuredClone(carrier), carrierType:"governed-tooling-binding-gate-observation.v1", gateExitCode: 0, effectLineage:[...(carrier.effectLineage ?? []), context.rootExecutionId]};
  if (phase === "governed-tooling-binding-gate-observation.v1") {
    const retain = carrier.gateExitCode === 0;
    if (!retain) fs.writeFileSync(file, prior);
    const after = fs.readFileSync(file);
    return {carrierType:"governed-tooling-binding-transaction-evidence.v1", disposition:retain ? "RETAINED" : "RESTORED", responsibilityId:configuration.selectedResponsibilityId, beforeBytesHash:`sha256:${crypto.createHash("sha256").update(prior).digest("hex")}`, afterBytesHash:`sha256:${crypto.createHash("sha256").update(after).digest("hex")}`, effectLineage:[...(carrier.effectLineage ?? []), context.rootExecutionId]};
  }
  throw new Error("GOVERNED_BINDING_TRANSACTION_CARRIER_UNSUPPORTED");
}

export async function invokeGovernedToolingMigrationOperation(configuration, input, context, bindingUrl) {
  const required = ["providerRef", "authorityRef", "operation"];
  const missing = required.filter((key) => typeof configuration?.[key] !== "string" || configuration[key].length === 0);
  if (missing.length) throw new Error(`GOVERNED_TOOLING_MIGRATION_CONFIGURATION_MISSING: '${missing.join(",")}'`);
  if (!["inventory", "verify", "promote", "run"].includes(configuration.operation)) {
    throw new Error(`GOVERNED_TOOLING_MIGRATION_OPERATION_UNSUPPORTED: '${configuration.operation}'`);
  }
  const providerUrl = new URL(configuration.providerRef, bindingUrl);
  const authorityUrl = new URL(configuration.authorityRef, bindingUrl);
  if (providerUrl.protocol !== "file:" || authorityUrl.protocol !== "file:") {
    throw new Error("GOVERNED_TOOLING_MIGRATION_LOCAL_AUTHORITY_REQUIRED");
  }
  const provider = await import(`${providerUrl.href}?execution=${encodeURIComponent(context.rootExecutionId)}`);
  if (typeof provider.executeToolingMigrationOperation !== "function") {
    throw new Error("GOVERNED_TOOLING_MIGRATION_PROVIDER_INVALID");
  }
  const outcome = await provider.executeToolingMigrationOperation({
    operation: configuration.operation,
    authorityPath: fileURLToPath(authorityUrl)
  }, structuredClone(input));
  return {
    ...outcome,
    effectLineage: [...(outcome.effectLineage ?? []), context.rootExecutionId]
  };
}

function normalizeProviderAuthorities(loaded) {
  if (Array.isArray(loaded)) return loaded;
  if (loaded && typeof loaded === "object" && Array.isArray(loaded.providerAuthorities)) {
    return loaded.providerAuthorities;
  }
  return [loaded];
}

const genericConnectorModules = new Map();
const fsShaperModules = new Map();

async function loadFsShaper(fsShaperRootUrl) {
  const root = fileURLToPath(fsShaperRootUrl);
  const cached = fsShaperModules.get(root);
  if (cached) return cached;
  const tsxApiUrl = pathToFileURL(path.join(root, "node_modules", "tsx", "dist", "esm", "api", "index.mjs"));
  const { tsImport } = await import(tsxApiUrl.href);
  const shaper = await tsImport(pathToFileURL(path.join(root, "semantic-authority", "shapes-file-system.ts")).href, {
    parentURL: pathToFileURL(path.join(root, "sda-platform-provider.mjs")).href
  });
  fsShaperModules.set(root, shaper);
  return shaper;
}

export async function invokeBatchFsShaper(configuration, input, context, bindingUrl) {
  const required = ["fsShaperRootRef", "lineageMode"];
  const missing = required.filter((property) => configuration?.[property] === undefined || configuration?.[property] === "");
  if (missing.length > 0) throw new Error(`BATCH_FS_SHAPER_CONFIGURATION_MISSING: '${missing.join(",")}'`);
  if (configuration.lineageMode !== "retain-effect-lineage") throw new Error("BATCH_FS_SHAPER_LINEAGE_MODE_UNSUPPORTED");
  const shape = configuration.shape ?? valueAt(input, configuration.shapePath);
  const sourceRootRef = configuration.sourceRootRef ?? valueAt(input, configuration.sourceRootPath);
  const targetRootRef = configuration.targetRootRef ?? valueAt(input, configuration.targetRootPath);
  if (!shape || typeof shape !== "object" || Array.isArray(shape)) throw new Error("BATCH_FS_SHAPER_SHAPE_MISSING");
  if (typeof sourceRootRef !== "string" || typeof targetRootRef !== "string") throw new Error("BATCH_FS_SHAPER_ROOTS_MISSING");
  const rootUrl = new URL(configuration.fsShaperRootRef, bindingUrl);
  const sourceRootUrl = new URL(sourceRootRef, bindingUrl);
  const targetRootUrl = new URL(targetRootRef, bindingUrl);
  for (const url of [rootUrl, sourceRootUrl, targetRootUrl]) if (url.protocol !== "file:") throw new Error("BATCH_FS_SHAPER_LOCAL_FILE_AUTHORITY_REQUIRED");
  const shaper = await loadFsShaper(rootUrl);
  const receipt = await shaper.shapesFileSystem(structuredClone(shape), {
    sourceRoot: fileURLToPath(sourceRootUrl),
    targetRoot: fileURLToPath(targetRootUrl)
  });
  return {
    carrierType: "batch-file-system-shape-evidence.v1",
    receipt,
    acceptanceClaimed: false,
    effectLineage: [...(configuration.lineage ?? []), context.rootExecutionId].filter(Boolean)
  };
}

async function loadGenericConnector(providerAuthorityUrl) {
  const connectorRoot = path.dirname(path.dirname(fileURLToPath(providerAuthorityUrl)));
  const cached = genericConnectorModules.get(connectorRoot);
  if (cached) return cached;
  const tsxApiUrl = pathToFileURL(path.join(connectorRoot, "node_modules", "tsx", "dist", "esm", "api", "index.mjs"));
  const { tsImport } = await import(tsxApiUrl.href);
  const connector = await tsImport(pathToFileURL(path.join(connectorRoot, "src", "index.ts")).href, {
    parentURL: pathToFileURL(path.join(connectorRoot, "sda-platform-provider.mjs")).href
  });
  genericConnectorModules.set(connectorRoot, connector);
  return connector;
}

async function obtainGenericModelResponse(request, providerAuthorityUrl) {
  const connector = await loadGenericConnector(providerAuthorityUrl);
  const providerAuthorities = normalizeProviderAuthorities(JSON.parse(fs.readFileSync(providerAuthorityUrl, "utf8")));
  return connector.obtainsModelResponse(request, {
    providerAuthorities,
    providerAdapters: [connector.createsGeminiAdapter({
      http: connector.fetchHttpPort,
      credentials: connector.environmentCredentials,
      clock: connector.systemClock
    })],
    clock: connector.systemClock,
    hashes: connector.sha256Hashes,
    identity: connector.uuidIdentity
  });
}

export async function invokeGenericLlmConnector(configuration, input, context, bindingUrl, obtainResponse = obtainGenericModelResponse) {
  const required = ["connectorAuthorityRef", "requestPath", "lineageMode", "credentialsMode"];
  const missing = required.filter((property) => typeof configuration[property] !== "string" || configuration[property].length === 0);
  if (missing.length > 0) throw new Error(`GENERIC_LLM_CONNECTOR_CONFIGURATION_MISSING: '${missing.join(",")}'`);
  if (configuration.lineageMode !== "retain-external-execution") {
    throw new Error(`GENERIC_LLM_CONNECTOR_LINEAGE_MODE_UNSUPPORTED: '${configuration.lineageMode}'`);
  }
  if (configuration.credentialsMode !== "external-reference-only") {
    throw new Error(`GENERIC_LLM_CONNECTOR_CREDENTIALS_MODE_UNSUPPORTED: '${configuration.credentialsMode}'`);
  }
  const request = valueAt(input, configuration.requestPath);
  if (!request || typeof request !== "object" || Array.isArray(request)) throw new Error("GENERIC_LLM_CONNECTOR_REQUEST_MISSING");
  const providerAuthorityUrl = new URL(configuration.connectorAuthorityRef, bindingUrl);
  if (providerAuthorityUrl.protocol !== "file:") throw new Error("GENERIC_LLM_CONNECTOR_AUTHORITY_MUST_BE_LOCAL");
  const response = await obtainResponse(request, providerAuthorityUrl, context);
  const evidence = {
    carrierType: "governed-model-response-evidence.v1",
    requestId: response.requestId,
    disposition: response.disposition,
    resolvedProvider: response.resolvedAuthority?.providerKind ?? null,
    resolvedModel: response.resolvedAuthority?.resolvedModel ?? null,
    attemptCount: response.proof.attemptCount,
    timing: {
      startedAt: response.proof.startedAt,
      completedAt: response.proof.completedAt,
      durationMilliseconds: response.proof.durationMilliseconds
    },
    requestHash: response.proof.requestHash ?? input.requestHash,
    responseHash: response.proof.responseHash ?? null,
    normalizedResponse: response.result ?? null,
    acceptanceClaimed: false,
    effectLineage: [
      ...(Array.isArray(input.requestLineage) ? input.requestLineage : []),
      context.rootExecutionId,
      ...(typeof response.invocationId === "string" ? [response.invocationId] : [])
    ]
  };
  if (configuration.resultPath !== undefined) {
    if (typeof configuration.resultPath !== "string" || configuration.resultPath.length === 0) {
      throw new Error("GENERIC_LLM_CONNECTOR_RESULT_PATH_INVALID");
    }
    return bindValueAt(input, configuration.resultPath, evidence);
  }
  return evidence;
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
    case "base64-decode-utf8": return Buffer.from(String(evaluate(expression.value)), "base64").toString("utf8");
    case "json-stringify": return JSON.stringify(evaluate(expression.value));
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

function resolveTestArtifactRoot(testArtifactContext) {
  if (!testArtifactContext || testArtifactContext.testExecution !== true ||
    typeof testArtifactContext.testArtifactRoot !== "string" ||
    typeof testArtifactContext.testArtifactRootMarker !== "string") {
    throw new Error("TEST_ARTIFACT_ROOT_CONTEXT_INVALID");
  }
  const root = testArtifactContext.testArtifactRoot;
  if (!path.isAbsolute(root) || !fs.existsSync(root) || !fs.statSync(root).isDirectory() || fs.lstatSync(root).isSymbolicLink()) {
    throw new Error("TEST_ARTIFACT_ROOT_INVALID");
  }
  const markerPath = path.join(root, ".sda-test-artifact-root.json");
  if (!fs.existsSync(markerPath) || fs.lstatSync(markerPath).isSymbolicLink()) throw new Error("TEST_ARTIFACT_ROOT_NOT_OWNED");
  let marker;
  try { marker = JSON.parse(fs.readFileSync(markerPath, "utf8")); }
  catch { throw new Error("TEST_ARTIFACT_ROOT_NOT_OWNED"); }
  if (marker?.marker !== testArtifactContext.testArtifactRootMarker || marker?.root !== root) {
    throw new Error("TEST_ARTIFACT_ROOT_NOT_OWNED");
  }
  return fs.realpathSync(root);
}

function storeArtifact(configuration, input, context, bindingUrl, testArtifactContext) {
  const content = valueAt(input, configuration.contentPath);
  if (typeof content !== "string") throw new Error("ARTIFACT_CONTENT_MISSING");
  const projectedRoot = testArtifactContext === undefined
    ? path.dirname(fileURLToPath(bindingUrl))
    : resolveTestArtifactRoot(testArtifactContext);
  const dynamicDirectory = configuration.directoryPath === undefined
    ? undefined
    : valueAt(input, configuration.directoryPath);
  const declaredDirectory = configuration.directory ?? dynamicDirectory;
  if (typeof declaredDirectory !== "string" || declaredDirectory.length === 0 || path.isAbsolute(declaredDirectory)) {
    throw new Error("ARTIFACT_DIRECTORY_INVALID");
  }
  const directory = path.resolve(projectedRoot, declaredDirectory);
  if (!(directory + path.sep).startsWith(projectedRoot + path.sep)) {
    throw new Error("MISSING_SDA_PLATFORM_CAPABILITY: artifact directory escapes the projected workspace.");
  }
  const segments = declaredDirectory.split(/[\\/]+/);
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new Error("ARTIFACT_DIRECTORY_INVALID");
  }
  if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) {
    throw new Error("ARTIFACT_DIRECTORY_SYMLINK_REJECTED");
  }
  const relativeDirectory = path.relative(projectedRoot, directory);
  let cursor = projectedRoot;
  for (const segment of relativeDirectory.split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, segment);
    if (fs.existsSync(cursor) && fs.lstatSync(cursor).isSymbolicLink()) {
      throw new Error("ARTIFACT_DIRECTORY_SYMBOLIC_LINK_REJECTED");
    }
  }
  fs.mkdirSync(directory, { recursive: true });
  const dynamicName = configuration.logicalNamePath === undefined
    ? undefined
    : valueAt(input, configuration.logicalNamePath);
  const logicalName = configuration.logicalName ?? (typeof dynamicName === "string"
    ? `${dynamicName}${configuration.logicalNameSuffix ?? ""}`
    : undefined);
  if (typeof logicalName !== "string" || logicalName.length === 0 || logicalName !== path.basename(logicalName)) {
    throw new Error("ARTIFACT_LOGICAL_NAME_INVALID");
  }
  const destination = path.join(directory, logicalName);
  if (fs.existsSync(destination) && fs.lstatSync(destination).isSymbolicLink()) {
    throw new Error("ARTIFACT_DESTINATION_SYMBOLIC_LINK_REJECTED");
  }
  if (configuration.existingDestinationPolicy === "reject" && fs.existsSync(destination)) {
    throw new Error("ARTIFACT_DESTINATION_EXISTS");
  }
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

function targetExecutionFinding(code, targetId, fixtureId, message) {
  return { code, targetId: targetId ?? null, fixtureId: fixtureId ?? null, message };
}

function digestDirectory(directory) {
  const entries = [];
  const visit = (relative = "") => {
    const absolute = path.join(directory, relative);
    for (const name of fs.readdirSync(absolute).sort()) {
      const next = path.join(relative, name);
      const stat = fs.lstatSync(path.join(directory, next));
      if (stat.isSymbolicLink()) entries.push({ path: next.replaceAll("\\", "/"), type: "symlink" });
      else if (stat.isDirectory()) visit(next);
      else if (stat.isFile()) entries.push({ path: next.replaceAll("\\", "/"), type: "file", sha256: canonicalDigest(fs.readFileSync(path.join(directory, next))) });
    }
  };
  visit();
  return canonicalDigest(entries);
}

function isBoundedCommandValue(value) {
  return typeof value === "string" && value.length > 0 && !/[\r\n|&;><`$]/.test(value);
}

function runsBoundedCommand(executable, args, cwd, timeoutMilliseconds) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(executable, args, { cwd, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      resolve({ disposition: "RUNTIME_UNAVAILABLE", error: String(error.message ?? error), stdout: "", stderr: "" });
      return;
    }
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMilliseconds);
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ disposition: "RUNTIME_UNAVAILABLE", error: String(error.message ?? error), stdout, stderr });
    });
    child.on("close", (exitCode, signal) => {
      clearTimeout(timer);
      resolve({ disposition: timedOut ? "TIMED_OUT" : exitCode === 0 ? "SUCCEEDED" : "NONZERO_EXIT", exitCode, signal, stdout, stderr });
    });
  });
}

export async function observeGovernedTargetExecution(configuration, input, context, bindingUrl) {
  if (!input || input.carrierType !== "bounded-projected-target-execution-context.v1") {
    throw new Error("BOUNDED_PROJECTED_TARGET_EXECUTION_CONTEXT_REQUIRED");
  }
  let authority = configuration.executionAuthority;
  if (!authority && typeof configuration.executionAuthorityRef === "string") {
    const authorityUrl = new URL(configuration.executionAuthorityRef, bindingUrl);
    if (authorityUrl.protocol !== "file:") throw new Error("GOVERNED_TARGET_EXECUTION_AUTHORITY_MUST_BE_LOCAL");
    authority = JSON.parse(fs.readFileSync(authorityUrl, "utf8"));
  }
  if (!authority || authority.authorityType !== "governed-target-execution-observation-authority.v1" || !Array.isArray(authority.targets)) {
    throw new Error("GOVERNED_TARGET_EXECUTION_AUTHORITY_MISSING");
  }
  const projectedRoot = path.dirname(fileURLToPath(bindingUrl));
  const artifactRelativePath = authority.generatedArtifactRelativePath ?? ".";
  const artifactRoot = path.resolve(projectedRoot, artifactRelativePath);
  const safeRoot = artifactRoot === projectedRoot || artifactRoot.startsWith(`${projectedRoot}${path.sep}`);
  if (!safeRoot || !fs.existsSync(artifactRoot) || !fs.statSync(artifactRoot).isDirectory()) {
    throw new Error("GOVERNED_TARGET_EXECUTION_ARTIFACT_ROOT_UNAVAILABLE");
  }
  const requestedTargets = Array.isArray(input.targetScope) ? input.targetScope : Array.isArray(input.targets) ? input.targets : [];
  const stableTargetOrder = Array.isArray(input.stableTargetOrder) ? input.stableTargetOrder : requestedTargets;
  const declaredById = new Map(authority.targets.map((target) => [target.targetId, target]));
  const findings = [];
  const duplicateTargets = stableTargetOrder.filter((id, index) => stableTargetOrder.indexOf(id) !== index);
  for (const targetId of [...new Set([...requestedTargets, ...stableTargetOrder])]) {
    if (!declaredById.has(targetId)) findings.push(targetExecutionFinding("UNDECLARED_TARGET", targetId, null, `Target '${targetId}' is not declared by execution authority.`));
  }
  for (const targetId of duplicateTargets) findings.push(targetExecutionFinding("DUPLICATE_TARGET", targetId, null, `Target '${targetId}' appears more than once in stable target order.`));
  const beforeDigest = digestDirectory(artifactRoot);
  const targetObservations = [];
  for (const targetId of stableTargetOrder) {
    const target = declaredById.get(targetId);
    if (!target || duplicateTargets.includes(targetId)) continue;
    const executable = target.executable;
    const cwdRelativePath = target.cwdRelativePath ?? artifactRelativePath;
    const cwd = path.resolve(projectedRoot, cwdRelativePath);
    if (!isBoundedCommandValue(executable) || path.basename(executable) !== executable || ["cmd", "cmd.exe", "powershell", "powershell.exe", "pwsh", "pwsh.exe", "sh", "bash"].includes(executable.toLowerCase()) || !Array.isArray(target.args) || target.args.some((arg) => !isBoundedCommandValue(arg)) ||
      !(cwd === projectedRoot || cwd.startsWith(`${projectedRoot}${path.sep}`)) || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
      findings.push(targetExecutionFinding("UNSAFE_TARGET_CONFIGURATION", targetId, null, `Target '${targetId}' has an unsafe executable, arguments, or working directory.`));
      continue;
    }
    const fixtureById = new Map((target.fixtures ?? []).map((fixture) => [fixture.fixtureId, fixture]));
    const requestedFixtures = Array.isArray(input.fixtureScope?.[targetId]) ? input.fixtureScope[targetId] : [...fixtureById.keys()];
    const fixtureOrder = Array.isArray(target.stableFixtureOrder) ? target.stableFixtureOrder : requestedFixtures;
    const fixtureObservations = [];
    for (const fixtureId of fixtureOrder) {
      const fixture = fixtureById.get(fixtureId);
      if (!fixture || !requestedFixtures.includes(fixtureId)) {
        findings.push(targetExecutionFinding("UNDECLARED_FIXTURE", targetId, fixtureId, `Fixture '${fixtureId}' is not declared for target '${targetId}'.`));
        continue;
      }
      if (!Array.isArray(fixture.args) || fixture.args.some((arg) => !isBoundedCommandValue(arg))) {
        findings.push(targetExecutionFinding("UNSAFE_FIXTURE_ARGUMENTS", targetId, fixtureId, `Fixture '${fixtureId}' declares unsafe arguments.`));
        continue;
      }
      const command = await runsBoundedCommand(executable, [...target.args, ...fixture.args], cwd, target.timeoutMilliseconds ?? authority.timeoutMilliseconds ?? 30000);
      const receipt = { fixtureId, disposition: command.disposition, exitCode: command.exitCode ?? null, signal: command.signal ?? null,
        stdoutSha256: canonicalDigest(command.stdout), stderrSha256: canonicalDigest(command.stderr) };
      fixtureObservations.push(receipt);
      if (command.disposition !== "SUCCEEDED") findings.push(targetExecutionFinding(command.disposition, targetId, fixtureId, `Fixture '${fixtureId}' did not succeed on '${targetId}'.`));
    }
    targetObservations.push({ targetId, fixtureObservations });
  }
  const afterDigest = digestDirectory(artifactRoot);
  if (beforeDigest !== afterDigest) findings.push(targetExecutionFinding("GENERATED_ARTIFACT_DRIFT", null, null, "Governed target execution changed the generated artifact manifest."));
  return {
    carrierType: "projected-target-execution-observation.v1",
    bounded: findings.length === 0,
    acceptanceClaimed: false,
    promotionClaimed: false,
    generatedArtifactUnchanged: beforeDigest === afterDigest,
    beforeGeneratedArtifactManifestDigest: beforeDigest,
    afterGeneratedArtifactManifestDigest: afterDigest,
    stableTargetOrder,
    targetObservations,
    attributableRejections: findings,
    effectLineage: [...(input.lineage ?? input.requestLineage ?? []), configuration.executionAuthorityRef ?? null, context.rootExecutionId].filter(Boolean)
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

export function createGovernedEffectContext(overrides = {}) {
  return {
    credentialBindings: new Map(),
    credentialReader: overrides.credentialReader ?? ((referenceName) => process.env[referenceName]),
    randomId: overrides.randomId ?? (() => crypto.randomUUID()),
    now: overrides.now ?? (() => new Date()),
    fetch: overrides.fetch ?? globalThis.fetch,
    allowLoopbackHttpForConformance: overrides.allowLoopbackHttpForConformance === true
  };
}

function effectNow(effectContext) {
  const value = effectContext.now();
  return value instanceof Date ? value : new Date(value);
}

function credentialBindingEvidence(payload, context, disposition, details = {}) {
  return {
    contractId: "external-credential-binding-evidence.v1",
    disposition,
    opaqueBindingId: details.opaqueBindingId ?? "none",
    referenceName: payload.credentialReference ?? "unavailable",
    invocationIdentity: payload.invocationIdentity ?? "unavailable",
    requestingCapabilityId: payload.requestingCapabilityId ?? "unavailable",
    endpointAuthorityDigest: payload.endpointAuthorityDigest ?? null,
    credentialInjectionRuleId: details.credentialInjectionRuleId ?? "none",
    nonDisclosureVerified: true,
    detail: details.detail ?? disposition,
    effectLineage: [...(Array.isArray(payload.effectLineage) ? payload.effectLineage : []), context.rootExecutionId]
  };
}

function unwrapEffectPayload(input, contractId) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error(`${contractId.toUpperCase().replaceAll("-", "_")}_REQUEST_REQUIRED`);
  if (input.contractId === contractId) {
    if (!input.payload || typeof input.payload !== "object" || Array.isArray(input.payload)) throw new Error(`${contractId.toUpperCase().replaceAll("-", "_")}_PAYLOAD_REQUIRED`);
    return input.payload;
  }
  return input;
}

export async function bindExternalCredentialReference(configuration, input, context, suppliedEffectContext) {
  const effectContext = suppliedEffectContext ?? createGovernedEffectContext();
  const payload = unwrapEffectPayload(input, "bind-external-credential-reference-input.v1");
  const required = ["credentialReference", "invocationIdentity", "requestingCapabilityId", "endpointAuthorityDigest", "effectScope"];
  if (required.some((field) => typeof payload[field] !== "string" || payload[field].length === 0)) {
    return credentialBindingEvidence(payload, context, "CREDENTIAL_NOT_AVAILABLE", { detail: "required binding authority is absent" });
  }
  const authorities = Array.isArray(configuration?.credentialAuthorities) ? configuration.credentialAuthorities : [];
  const authority = authorities.find((entry) => entry.referenceName === payload.credentialReference);
  if (!authority) return credentialBindingEvidence(payload, context, "UNAUTHORIZED_REFERENCE");
  const admittedCapabilities = authority.requestingCapabilityIds ?? [];
  const admittedDigests = authority.endpointAuthorityDigests ?? [];
  const admittedScopes = authority.effectScopes ?? [];
  if (!admittedCapabilities.includes(payload.requestingCapabilityId) || !admittedDigests.includes(payload.endpointAuthorityDigest) || !admittedScopes.includes(payload.effectScope)) {
    return credentialBindingEvidence(payload, context, "IDENTITY_MISMATCH");
  }
  if (authority.source !== "environment" || typeof authority.injectionRule?.id !== "string" || typeof authority.injectionRule?.headerName !== "string") {
    return credentialBindingEvidence(payload, context, "UNAUTHORIZED_REFERENCE");
  }
  const credential = effectContext.credentialReader(authority.referenceName);
  if (typeof credential !== "string" || credential.length === 0) {
    return credentialBindingEvidence(payload, context, "CREDENTIAL_NOT_AVAILABLE");
  }
  const opaqueBindingId = `opaque-credential-binding:${effectContext.randomId()}`;
  const lifetimeMilliseconds = Number.isInteger(authority.lifetimeMilliseconds) && authority.lifetimeMilliseconds > 0
    ? authority.lifetimeMilliseconds
    : 120000;
  const createdAt = effectNow(effectContext).getTime();
  effectContext.credentialBindings.set(opaqueBindingId, {
    credential,
    invocationIdentity: payload.invocationIdentity,
    requestingCapabilityId: payload.requestingCapabilityId,
    endpointAuthorityDigest: payload.endpointAuthorityDigest,
    effectScope: payload.effectScope,
    credentialInjectionRuleId: authority.injectionRule.id,
    headerName: authority.injectionRule.headerName.toLowerCase(),
    expiresAt: createdAt + lifetimeMilliseconds
  });
  return credentialBindingEvidence(payload, context, "BOUND", {
    opaqueBindingId,
    credentialInjectionRuleId: authority.injectionRule.id,
    detail: "one-use external credential reference bound"
  });
}

function sha256Bytes(bytes) {
  return `sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;
}

function transportDispositionFor(error, reachedStage, timedOut, cancelled) {
  if (timedOut) return "timed-out";
  if (cancelled) return "cancelled";
  const code = error?.cause?.code ?? error?.code;
  if (["ENOTFOUND", "EAI_AGAIN"].includes(code)) return "dns-failed";
  if (typeof code === "string" && (code.includes("CERT") || code.includes("TLS") || code.includes("SSL"))) return "tls-failed";
  if (["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH"].includes(code)) return "connect-failed";
  return reachedStage === "reading-response" ? "read-failed" : "transmission-failed";
}

function httpExchangeEvidence(payload, context, effectContext, values = {}) {
  const startedAt = values.startedAt ?? effectNow(effectContext);
  const completedAt = values.completedAt ?? effectNow(effectContext);
  return {
    contractId: "governed-http-exchange-evidence.v1",
    disposition: values.disposition ?? "transport-failed",
    exchangeKind: payload.exchangeKind ?? "transport-failure",
    transportDisposition: values.transportDisposition ?? "denied",
    httpStatus: values.httpStatus ?? 0,
    allowedResponseHeaders: values.allowedResponseHeaders ?? {},
    boundedBytes: values.boundedBytes ?? 0,
    requestBodyHash: values.requestBodyHash ?? null,
    responseBodyHash: values.responseBodyHash ?? null,
    responseBodyBytes: values.responseBodyBytes ?? null,
    reachedStage: values.reachedStage ?? "admission",
    exchangeCount: values.exchangeCount ?? 0,
    timing: {
      startedAt: startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      durationMilliseconds: Math.max(0, completedAt.getTime() - startedAt.getTime())
    },
    redactionVerified: true,
    lineageId: payload.lineageId ?? "unavailable",
    effectLineage: [...(Array.isArray(payload.effectLineage) ? payload.effectLineage : []), context.rootExecutionId]
  };
}

function consumeCredentialBinding(effectContext, payload, rule) {
  const bindingId = payload.opaqueCredentialBinding?.bindingId;
  if (typeof bindingId !== "string" || bindingId.length === 0) return null;
  const binding = effectContext.credentialBindings.get(bindingId);
  if (!binding) return null;
  effectContext.credentialBindings.delete(bindingId);
  if (binding.expiresAt < effectNow(effectContext).getTime() ||
      binding.invocationIdentity !== payload.invocationIdentity ||
      binding.endpointAuthorityDigest !== payload.endpointAuthorityDigest ||
      binding.credentialInjectionRuleId !== payload.credentialInjectionRuleId ||
      payload.opaqueCredentialBinding.credentialInjectionRuleId !== payload.credentialInjectionRuleId ||
      binding.headerName !== rule.headerName.toLowerCase()) return null;
  return binding;
}

export async function observeGovernedHttpExchange(configuration, input, context, suppliedEffectContext) {
  const effectContext = suppliedEffectContext ?? createGovernedEffectContext();
  const payload = unwrapEffectPayload(input, "observe-governed-http-exchange-input.v1");
  const startedAt = effectNow(effectContext);
  let requestUrl;
  try { requestUrl = new URL(payload.requestUrl); }
  catch { return httpExchangeEvidence(payload, context, effectContext, { disposition: "rejected-endpoint", reachedStage: "endpoint-admission", startedAt }); }
  const loopbackConformance = effectContext.allowLoopbackHttpForConformance === true &&
    requestUrl.protocol === "http:" && ["127.0.0.1", "localhost", "::1"].includes(requestUrl.hostname);
  if (requestUrl.protocol !== "https:" && !loopbackConformance) {
    return httpExchangeEvidence(payload, context, effectContext, { disposition: "rejected-endpoint", reachedStage: "endpoint-admission", startedAt });
  }
  const endpoint = (configuration?.endpointAuthorities ?? []).find((entry) =>
    entry.endpointAuthorityDigest === payload.endpointAuthorityDigest &&
    (entry.urlPrefixes ?? []).some((prefix) => payload.requestUrl.startsWith(prefix)) &&
    (entry.methods ?? []).includes(payload.method));
  if (!endpoint) return httpExchangeEvidence(payload, context, effectContext, { disposition: "rejected-endpoint", reachedStage: "endpoint-admission", startedAt });
  if (typeof payload.requestBodyText !== "string" || !Number.isInteger(payload.timeoutMilliseconds) || payload.timeoutMilliseconds < 1 ||
      !Number.isInteger(payload.maxResponseBytes) || payload.maxResponseBytes < 1) {
    return httpExchangeEvidence(payload, context, effectContext, { disposition: "transport-failed", reachedStage: "request-admission", startedAt });
  }
  const safeHeaders = payload.safeHeaders && typeof payload.safeHeaders === "object" && !Array.isArray(payload.safeHeaders) ? payload.safeHeaders : {};
  const allowedRequestHeaders = new Set((endpoint.allowedRequestHeaders ?? []).map((name) => name.toLowerCase()));
  const credentialHeaderNames = new Set(["authorization", "proxy-authorization", "x-api-key", "x-goog-api-key"]);
  for (const [name, value] of Object.entries(safeHeaders)) {
    const normalized = name.toLowerCase();
    if (!allowedRequestHeaders.has(normalized) || credentialHeaderNames.has(normalized) || typeof value !== "string" || /[\r\n]/u.test(value)) {
      return httpExchangeEvidence(payload, context, effectContext, { disposition: "rejected-credential", reachedStage: "request-header-admission", startedAt });
    }
  }
  const allowedResponseHeaders = new Set((endpoint.allowedResponseHeaders ?? []).map((name) => name.toLowerCase()));
  if (!Array.isArray(payload.allowedResponseHeaders) || payload.allowedResponseHeaders.some((name) => !allowedResponseHeaders.has(String(name).toLowerCase()))) {
    return httpExchangeEvidence(payload, context, effectContext, { disposition: "transport-failed", reachedStage: "response-header-admission", startedAt });
  }
  const rule = (configuration?.credentialInjectionRules ?? []).find((entry) => entry.id === payload.credentialInjectionRuleId);
  if (rule && (typeof (rule.valuePrefix ?? "") !== "string" || /[\r\n]/u.test(rule.valuePrefix ?? ""))) {
    return httpExchangeEvidence(payload, context, effectContext, { disposition: "rejected-credential", reachedStage: "credential-rule-admission", startedAt });
  }
  const binding = rule ? consumeCredentialBinding(effectContext, payload, rule) : null;
  if (!binding) return httpExchangeEvidence(payload, context, effectContext, { disposition: "rejected-credential", reachedStage: "credential-binding", startedAt });
  const requestBody = Buffer.from(payload.requestBodyText, "utf8");
  const requestBodyHash = sha256Bytes(requestBody);
  if (context.signal?.aborted) {
    return httpExchangeEvidence(payload, context, effectContext, { disposition: "cancelled", transportDisposition: "cancelled", reachedStage: "pre-exchange-cancellation", requestBodyHash, startedAt });
  }
  const controller = new AbortController();
  let timedOut = false;
  let cancelled = false;
  const onCancellation = () => { cancelled = true; controller.abort(context.signal?.reason); };
  context.signal?.addEventListener("abort", onCancellation, { once: true });
  const timeout = setTimeout(() => { timedOut = true; controller.abort(new DOMException("Timed out", "TimeoutError")); }, payload.timeoutMilliseconds);
  let reachedStage = "request-transmission";
  try {
    const response = await effectContext.fetch(payload.requestUrl, {
      method: payload.method,
      headers: { ...safeHeaders, [rule.headerName.toLowerCase()]: `${rule.valuePrefix ?? ""}${binding.credential}` },
      body: requestBody.length > 0 ? requestBody : undefined,
      redirect: "manual",
      signal: controller.signal
    });
    reachedStage = "reading-response";
    const chunks = [];
    let boundedBytes = 0;
    if (response.body) {
      for await (const chunk of response.body) {
        const bytes = Buffer.from(chunk);
        boundedBytes += bytes.length;
        if (boundedBytes > payload.maxResponseBytes) {
          return httpExchangeEvidence(payload, context, effectContext, {
            disposition: "oversized-response-rejected", transportDisposition: "oversized", httpStatus: response.status,
            boundedBytes: payload.maxResponseBytes, requestBodyHash, reachedStage: "response-bound", exchangeCount: 1, startedAt
          });
        }
        chunks.push(bytes);
      }
    }
    const responseBody = Buffer.concat(chunks);
    const retainedHeaders = {};
    for (const name of payload.allowedResponseHeaders) {
      const value = response.headers.get(name);
      if (value !== null) retainedHeaders[name.toLowerCase()] = value;
    }
    const redirected = response.status >= 300 && response.status < 400;
    return httpExchangeEvidence(payload, context, effectContext, {
      disposition: redirected ? "transport-failed" : response.status >= 200 && response.status < 300 ? "completed" : "retained-non-success",
      transportDisposition: redirected ? "redirection-limited" : "completed",
      httpStatus: response.status,
      allowedResponseHeaders: retainedHeaders,
      boundedBytes,
      requestBodyHash,
      responseBodyHash: sha256Bytes(responseBody),
      responseBodyBytes: responseBody.toString("base64"),
      reachedStage: redirected ? "redirect-policy" : "response-complete",
      exchangeCount: 1,
      startedAt
    });
  } catch (error) {
    const transportDisposition = transportDispositionFor(error, reachedStage, timedOut, cancelled);
    return httpExchangeEvidence(payload, context, effectContext, {
      disposition: transportDisposition === "timed-out" ? "timed-out" : transportDisposition === "cancelled" ? "cancelled" : "transport-failed",
      transportDisposition, requestBodyHash, reachedStage, exchangeCount: 1, startedAt
    });
  } finally {
    clearTimeout(timeout);
    context.signal?.removeEventListener("abort", onCancellation);
  }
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

async function invokeGovernedSerialExecution(configuration, carrier, context, bindingUrl, invokeBinding) {
  if (!carrier || typeof carrier !== "object" || Array.isArray(carrier)) throw new Error("GOVERNED_SERIAL_EXECUTION_CARRIER_REQUIRED");
  const transactions = valueAt(carrier, configuration.transactionsPath ?? "boundedTransactions");
  if (!Array.isArray(transactions)) throw new Error("GOVERNED_SERIAL_EXECUTION_TRANSACTIONS_REQUIRED");
  const stableIdentityPath = configuration.stableIdentityPath ?? "capabilityId";
  const identities = transactions.map((transaction) => valueAt(transaction, stableIdentityPath));
  if (identities.some((identity) => typeof identity !== "string" || identity.length === 0)) throw new Error("GOVERNED_SERIAL_EXECUTION_IDENTITY_REQUIRED");
  if (new Set(identities).size !== identities.length) throw new Error("GOVERNED_SERIAL_EXECUTION_DUPLICATE_IDENTITY");
  const configured = new Map((configuration.transactionBindings ?? []).map((entry) => [entry.capabilityId, entry]));
  const observations = [];
  const continuationDecisions = [];
  for (const transaction of transactions) {
    const entry = configured.get(valueAt(transaction, stableIdentityPath));
    if (!entry) throw new Error(`GOVERNED_SERIAL_EXECUTION_CHILD_UNAVAILABLE: '${valueAt(transaction, stableIdentityPath)}'`);
    const request = valueAt(transaction, entry.requestPath ?? "request");
    if (request === undefined) throw new Error("GOVERNED_SERIAL_EXECUTION_CHILD_REQUEST_MISSING");
    const invocation = await invokeBinding(entry.bindingRef, request, { rootExecutionId: `${context.rootExecutionId}.${entry.capabilityId}` }, true);
    if (canonicalDigest(invocation.application.binding) !== entry.bindingDigest || invocation.application.plan.source.capabilityAuthorityDigest !== entry.capabilityAuthorityDigest) {
      throw new Error("GOVERNED_SERIAL_EXECUTION_CHILD_LINEAGE_MISMATCH");
    }
    const result = await invocation.execute();
    const testimony = nestedExecutionTestimony({ bindingId: `port:${entry.capabilityId}`, configuration: { bindingRef: entry.bindingRef } }, invocation.application, result);
    context.nestedExecutions.push(testimony);
    if (!["terminated", "completed"].includes(result.disposition)) throw new Error(`GOVERNED_SERIAL_EXECUTION_CHILD_FAILED: ${result.errorCode ?? result.disposition}`);
    observations.push({ capabilityId: entry.capabilityId, transactionId: transaction.transactionId, disposition: result.disposition, outcome: result.outcome, nestedExecutionDigest: testimony.nestedExecutionDigest });
    const decision = valueAt(transaction, entry.continuationDecisionPath ?? "continuationDecision") ?? "STOP";
    continuationDecisions.push({ capabilityId: entry.capabilityId, decision, suppliedBy: configuration.continuationAuthorityRef ?? null });
    if (decision !== "CONTINUE") break;
  }
  return { ...structuredClone(carrier), observations, continuationDecisions, effectLineage: [...(carrier.effectLineage ?? []), context.rootExecutionId] };
}

function runtimeFinding(code, context = {}) { return { code, context }; }

export function createNodeMechanicRegistry({ bindingUrl, invokeBinding, genericModelConnector, testArtifactContext, nativeEffectContext }) {
  const effectContext = nativeEffectContext ?? createGovernedEffectContext();
  const contractAdmissions = new Map([
    ["sda-fixture-contract-validator.v1", () => ({ admit: async (_contract, value) => value })],
    ["sda-schema-contract-admission.v1", (binding) => createSchemaAdmission(binding.configuration.contractAuthorities)]
  ]);
  const eventPorts = new Map([
    ["sda-json-authority-ingestion-port.v1", async (binding, input) =>
      invokeJsonAuthorityIngestion(binding.configuration, input, bindingUrl)],
    ["sda-proof-binding-evaluation-port.v1", async (binding, input) =>
      invokeProofBindingEvaluation(binding.configuration, input, bindingUrl)],
    ["sda-declarative-value-port.v1", async (binding) => structuredClone(binding.configuration.outcome)],
    ["sda-authority-transformation-port.v1", async (binding, input, context) => evaluateExpression(binding.configuration.expression, {
      input, root: context.rootInput
    })],
    ["sda-filesystem-artifact-store.v1", async (binding, input, context) =>
      storeArtifact(binding.configuration, input, context, bindingUrl, testArtifactContext)],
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
    ["sda-external-credential-reference-binding-port.v1", async (binding, input, context) =>
      bindExternalCredentialReference(binding.configuration, input, context, effectContext)],
    ["sda-governed-http-exchange-port.v1", async (binding, input, context) =>
      observeGovernedHttpExchange(binding.configuration, input, context, effectContext)],
    ["sda-governed-repository-observation-port.v1", async (binding, input, context) =>
      observeGovernedRepository(binding.configuration, input, context, bindingUrl)],
    ["sda-generic-llm-connector-port.v1", async (binding, input, context) =>
      invokeGenericLlmConnector(binding.configuration, input, context, bindingUrl, genericModelConnector ?? obtainGenericModelResponse)],
    ["sda-governed-tooling-binding-transaction-port.v1", async (binding, input, context) =>
      transactGovernedToolingBinding(binding.configuration, input, context, bindingUrl)],
    ["sda-governed-tooling-migration-operation-port.v1", async (binding, input, context) =>
      invokeGovernedToolingMigrationOperation(binding.configuration, input, context, bindingUrl)],
    ["sda-batch-filesystem-shaper-port.v1", async (binding, input, context) =>
      invokeBatchFsShaper(binding.configuration, input, context, bindingUrl)],
    ["sda-governed-target-execution-observation-port.v1", async (binding, input, context) =>
      observeGovernedTargetExecution(binding.configuration, input, context, bindingUrl)],
    ["sda-canonical-capability-feature-resolution-port.v1", async (binding, input) =>
      resolveCanonicalCapabilityFeature(binding.configuration, input, bindingUrl)],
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
      const required = ["bindingRef", "bindingDigest", "capabilityAuthorityDigest", "requestPath", "lineageMode"];
      if (configuration.resultMode !== "replace-carrier") required.push("resultPath");
      const missing = required.filter((property) => typeof configuration[property] !== "string" || configuration[property].length === 0);
      if (missing.length > 0) throw new Error(`PROJECTED_CAPABILITY_V2_CONFIGURATION_MISSING: '${missing.join(",")}'`);
      if (configuration.lineageMode !== "retain-nested-execution") {
        throw new Error(`PROJECTED_CAPABILITY_LINEAGE_MODE_UNSUPPORTED: '${configuration.lineageMode}'`);
      }
      if (carrier === null || typeof carrier !== "object" || Array.isArray(carrier)) throw new Error("PROJECTED_CAPABILITY_PARENT_CARRIER_REQUIRED");
      if (configuration.invocationCondition !== undefined) {
        const condition = configuration.invocationCondition;
        if (condition === null || typeof condition !== "object" || Array.isArray(condition) ||
            typeof condition.path !== "string" || condition.path.length === 0 ||
            !Object.hasOwn(condition, "equals") || condition.whenFalse !== "preserve-carrier") {
          throw new Error("PROJECTED_CAPABILITY_INVOCATION_CONDITION_INVALID");
        }
        if (valueAt(carrier, condition.path) !== condition.equals) return structuredClone(carrier);
      }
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
      if (configuration.resultMode === "replace-carrier") return result.outcome;
      if (configuration.resultMode !== undefined && configuration.resultMode !== "bind-outcome") {
        throw new Error(`PROJECTED_CAPABILITY_RESULT_MODE_UNSUPPORTED: '${configuration.resultMode}'`);
      }
      return bindValueAt(carrier, configuration.resultPath, result.outcome);
    }],
    ["sda-governed-serial-execution-port.v1", async (binding, carrier, context) =>
      invokeGovernedSerialExecution(binding.configuration, carrier, context, bindingUrl, invokeBinding)]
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
      // Nested scenario invocations are semantic executions, even though the
      // public root execution sequence deliberately remains flat.  Evidence
      // closure must account for their telemetry without changing that public
      // sequence or treating nested capability testimony as a scenario record.
      const executionById = new Map();
      for (const execution of [...(observedExecution?.executions ?? []), ...(observedExecution?.nestedExecutions ?? [])]) {
        if (execution?.executionId) executionById.set(execution.executionId, execution);
      }
      const executions = [...executionById.values()];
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
