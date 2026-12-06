import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readKernelBootConfiguration } from './runtime-configuration.mjs';
import { createDatabaseConnectBoundary, connectionString, sql } from './database-connect-boundary.mjs';
import { withDatabaseReadSession, digest, hash, normalizeSql, pinModel, stable } from './database-read-session.mjs';
import { assembledAuthorityCount, authoritiesSince, readAuthority } from './authority-read.mjs';
import { readExecutionDelivery } from './delivery-read.mjs';
import { declarationsFor } from './declaration-cache.mjs';
import { outcomeReturnedFact, stampExecutionFact } from './execution-fact-envelope.mjs';
import { createDeclaredApplicationResolver } from './declared-application-resolver.mjs';
import { DECLARED_GRAPH_RUNNER, executeDeclaredCapability } from './declared-operation-carrier.mjs';
import { createDeclaredChangeRunner } from './declared-change-runner.mjs';
import { trustedInvocationRefusal, trustedInvocationRequestDigest, verificationFromEnvironment, verifyTrustedInvocation } from './trusted-invocation-authority.mjs';
import { restrictMemoryProcess } from './process-restriction.mjs';
import { resolveDeclaredReadPort, withDeclaredReadProvider } from './declared-read-port.mjs';
import { executionGraphCapturedRecord } from '../../../runtimes/node/semantic-execution-graph/execution-graph-captured.js';
import { realizedGraphDigest } from '../../../runtimes/node/semantic-execution-graph/normalizer.js';
import { realizeOverlay } from '../../../runtimes/node/semantic-execution-graph-execution-provider.mjs';
import { readNodeMechanicRegistry } from './mechanic-registry.mjs';
import { createSynchronousSchemaAdmission } from '../../../runtimes/node/schema-contract-admission-provider.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// The capability's CLI interface configuration (input mapping, display projection),
// read from its own interface declaration. A capability that declares none keeps the
// canonical input and returns the full outcome unchanged.
export function readCliConfiguration(bundle) {
  const declared = bundle.graphSource?.interfaceAuthority?.interfaces?.find(entry => entry.kind === 'cli');
  if (declared?.configuration) return declared.configuration;
  const records = [...(bundle?.authority?.recordsets?.[1] ?? []), ...(bundle?.authority?.recordsets?.[2] ?? [])];
  for (const record of records) {
    if (typeof record.source_path !== 'string' || !record.source_path.endsWith('interfaces.authority.json')) continue;
    try {
      const document = JSON.parse(Buffer.from(record.content_bytes.base64, 'base64').toString('utf8'));
      const cli = Array.isArray(document.interfaces) ? document.interfaces.find(entry => entry.kind === 'cli') : null;
      if (cli?.configuration) return cli.configuration;
    } catch { /* A malformed interface document is not CLI authority. */ }
  }
  return {};
}

export function deriveReading(readings, observationAltitudes) {
  const selected = Array.isArray(observationAltitudes) ? observationAltitudes : [];
  for (const entry of Array.isArray(readings) ? readings : []) {
    if (typeof entry?.reading !== 'string' || !Array.isArray(entry.altitudes)) continue;
    if (selected.every(altitude => entry.altitudes.includes(altitude))) return entry.reading;
  }
  return 'default';
}

const expressionEvaluators = new Map();
export async function loadExpressionEvaluator(sdaRoot) {
  const url = new URL('languages/typescript/runtimes/node/semantic-transformation-evaluator.mjs',
    pathToFileURL(String(sdaRoot).replace(/\\/g, '/').replace(/\/?$/, '/')));
  if (!expressionEvaluators.has(url.href)) {
    expressionEvaluators.set(url.href, import(url.href).then(module => module.evaluateExpression));
  }
  return expressionEvaluators.get(url.href);
}

function setInputPath(target, path, value) {
  const segments = path.split('.');
  let current = target;
  for (const segment of segments.slice(0, -1)) { if (!object(current[segment])) current[segment] = {}; current = current[segment]; }
  current[segments[segments.length - 1]] = value;
  return target;
}

// Build the canonical input the contract expects from a typed scalar and the
// capability's declared mapping: the contract, the path for the scalar, and any
// declared field defaults the capability states for its CLI surface.
function buildCanonicalInput(declared, type, raw) {
  if (!declared || typeof declared.contract !== 'string' || typeof declared.path !== 'string') throw new Error('CAPABILITY_INPUT_NOT_DECLARED');
  // The declared input types are the contract's, admitted with the request; a
  // typed scalar is coerced by its native primitive, and a type no primitive
  // coerces is refused.
  const value = type === 'number' ? Number(raw) : type === 'boolean' ? raw === true || raw === 'true'
    : type === 'text' ? String(raw) : undefined;
  if (value === undefined) throw new Error('CAPABILITY_INPUT_TYPE_NOT_OFFERED');
  const input = setInputPath({ contractId: declared.contract }, declared.path, value);
  for (const [path, defaultValue] of Object.entries(declared.fields ?? {})) setInputPath(input, path, defaultValue);
  return input;
}

function declaredInputMapping(declared) {
  return object(declared) && typeof declared.contract === 'string' && declared.contract.length > 0
    && typeof declared.path === 'string' && declared.path.length > 0;
}

// The declared contract catalog: the estate graph source carries its contract
// authorities, and a compiled plan carrier carries the same shape as a catalog.
function contractCatalog(graphSource) {
  if (!object(graphSource)) return null;
  for (const key of ['contractCatalog', 'contractAuthorities']) {
    const catalog = graphSource[key];
    if (object(catalog) && object(catalog.contracts)) return catalog;
  }
  return null;
}

// The bound canonical document is admitted against the declared input contract
// by the same scheduler-native schema-contract capability the graph path
// enforces; a value the contract refuses never reaches a cell.
function admitCanonicalInput(graphSource, contractId, value) {
  const catalog = contractCatalog(graphSource) ?? { contracts: {} };
  const admission = createSynchronousSchemaAdmission(catalog);
  if (admission.admits(contractId, value)) return;
  const required = catalog.contracts[contractId]?.schema?.required ?? [];
  const missing = value && typeof value === 'object' && !Array.isArray(value)
    ? required.filter(key => !Object.hasOwn(value, key)) : [];
  const detail = missing.length ? ' missing ' + missing.join(', ') : '';
  throw new Error("CAPABILITY_INPUT_JSON_REJECTED: '" + contractId + "'" + detail);
}

// The host-style JSON input: the declared CLI input mapping (contract, path,
// declared fields) composes the canonical document from the parsed value, and
// the result is admitted against the declared contract. An object already
// carrying the declared contract id is the canonical document and passes
// through unchanged. A capability that declares no input mapping keeps the
// parsed value verbatim.
function bindJsonInput(graphSource, declared, value) {
  const contract = declared.contract;
  const path = declared.path;
  if (object(value) && value.contractId === contract) {
    const canonical = structuredClone(value);
    admitCanonicalInput(graphSource, contract, canonical);
    return canonical;
  }
  let canonical;
  if (object(value)) {
    canonical = { contractId: contract };
    const segments = path.split('.');
    let container = canonical;
    for (const segment of segments.slice(0, -1)) {
      if (!object(container[segment])) container[segment] = {};
      container = container[segment];
    }
    for (const [key, member] of Object.entries(value)) container[key] = structuredClone(member);
    canonical.contractId = contract;
  } else canonical = setInputPath({ contractId: contract }, path, structuredClone(value));
  for (const [fieldPath, defaultValue] of Object.entries(declared.fields ?? {}))
    setInputPath(canonical, fieldPath, structuredClone(defaultValue));
  admitCanonicalInput(graphSource, contract, canonical);
  return canonical;
}

// One canonical input for the invocation. A request that names JSON is bound
// through the capability's declared input mapping; a declared scalar type is
// placed at its declared path; without a declared mapping the parsed JSON value
// (or the typed scalar) passes verbatim. The binding and admission gate
// execution only: a compile-only invocation (`bindDeclaredInput` false) keeps
// the parsed value verbatim through the declared mapping.
export function canonicalInputValue(graphSource, declared, inputType, raw, { bindDeclaredInput = true } = {}) {
  if (raw === undefined) return undefined;
  const resolved = inputType ?? declared?.type ?? 'json';
  if (resolved === 'json') {
    let value = structuredClone(raw);
    if (typeof raw === 'string') {
      try { value = JSON.parse(raw); }
      catch (error) {
        if (!bindDeclaredInput || !declaredInputMapping(declared)) throw new Error('CAPABILITY_INPUT_JSON_REJECTED');
        // An already-parsed JSON string is the scalar value itself, not raw text.
        value = raw;
      }
    }
    if (!bindDeclaredInput || !declaredInputMapping(declared)) return value;
    return bindJsonInput(graphSource, declared, value);
  }
  if (typeof raw !== 'string') return structuredClone(raw);
  return buildCanonicalInput(declared, resolved, raw);
}

// The root invocation's admission capture, emitted once at plan capture just
// before the graph-capture observation - the same seam and record shape the C#
// boot emits at. The process surface holds no authenticated client and
// captures no caller-supplied label, so the execution-ingress.v1 block is
// authored UNKNOWN with its basis and is never inferred from the endpoint or
// upgraded from a caller's claim. Where the invocation verified a trusted
// context, the decision's validated session is captured beside the ingress as
// a grouping-only correlation fact - no causal edge. Root invocations only: a
// nested child carries its own rootExecutionId (or marks itself as a nested
// invocation), and its admission is the nested-capability-invocation.v1
// record, never the process ingress.
export function rootAdmissionFacts(canonicalGraph, { rootExecutionId, trustedDecision } = {}) {
  if (rootExecutionId !== undefined && rootExecutionId !== null) return [];
  const graphId = canonicalGraph?.graphId;
  if (typeof graphId !== 'string' || graphId.length === 0) return [];
  const rootExecution = 'execution:' + graphId;
  const facts = [{
    observationType: 'execution-ingress-capture.v1',
    rootExecutionId: rootExecution,
    surface: 'cli:process-delivery',
    receiptRef: null,
    authenticatedClientRef: null,
    classification: 'UNKNOWN',
    classificationBasis: 'direct process delivery: no authenticated client and no caller-supplied label are captured at this surface',
    callerSuppliedLabel: null
  }];
  const session = trustedDecision?.session;
  if (typeof session === 'string' && session.length > 0) {
    facts.push({ observationType: 'execution-correlation-capture.v1',
      rootExecutionId: rootExecution, correlationRef: session });
  }
  return facts;
}

// One invocation after the ground has opened its pinned read session: the
// declared authority reads, the declared graph execution and the declared
// display projection. The session's read query is injected by the caller that
// owns the connection, so a lifecycle preflight can run the same production
// reads against an uncommitted transaction. The declared meaning lives in rows;
// this function chooses none of it. A caller that runs an inner invocation -
// never a process root - marks itself with `nestedInvocation`, so the process
// admission capture stays with the root that owns the surface.
export async function invokeDeclaredCapabilityInSession({ request, onObservation, onTestimony, sdaRoot, credentialVault, readQuery, sessionEvidence, processEvidence, effectContextOverrides, invocationChain, declaredChangeRunner, bootConfiguration, rootExecutionId, nestedInvocation }) {
  const authoritiesFrom = assembledAuthorityCount(readQuery);
  const timings = { unit: 'milliseconds', queries: {} };
  const observations = [];
  // Every fact this invocation emits rides the observation channel with the
  // declared execution-fact envelope stamped on it: kind from the shared
  // record-type mapping and occurredAt from the fact's own observed-at instant
  // (or the emission instant where it stamps none). The host's stamps and the
  // members the runtime does not hold stay absent.
  const observe = value => {
    const fact = stampExecutionFact(value);
    observations.push(fact);
    try { onObservation?.(fact); } catch { /* Observation is not execution authority. */ }
  };
  const measure = async (name, work) => {
    const start = performance.now();
    observe({ observationType: 'delivery-phase', phase: name, status: 'started', observedAt: new Date().toISOString() });
    try {
      const value = await work();
      observe({ observationType: 'delivery-phase', phase: name, status: 'completed', observedAt: new Date().toISOString() });
      return value;
    } catch (error) {
      observe({ observationType: 'delivery-phase', phase: name, status: 'failed', observedAt: new Date().toISOString() });
      throw error;
    } finally { timings[name] = performance.now() - start; }
  };
  // Reuse declarations within this invocation; callers receive independent
  // values. Across envelopes only the resolver's declaration cache, keyed by
  // the declared generation, serves an authority read (declaration-cache.mjs).
  // Coherence is each capability's own (D10): a capability of this invocation
  // may come from another source than the one before it.
  const declarations = new Map();
  let mechanics;
  const readSelectedAuthority = async (selection, options = {}) => {
    const key = JSON.stringify([selection]);
    if (declarations.has(key)) return structuredClone(declarations.get(key));
    const bundle = await readAuthority(selection, { ...options, query: readQuery, mechanics });
    mechanics ??= bundle.mechanics;
    declarations.set(key, bundle);
    return structuredClone(bundle);
  };
  const delivery = await measure('readExecutionDelivery', () => readExecutionDelivery({ readQuery }));
  const requestScenarioId = request.scenarioId ?? request.scenario;
  const selection = { capabilityId: request.subject,
    ...(requestScenarioId === undefined ? {} : { scenarioId: requestScenarioId }),
    ...(request.namespace === undefined ? {} : { namespaceId: request.namespace }), target: delivery.defaultTarget };
  let plan = null;
  let capturedRecordFailure = null;
  // The instance's own root as the invocation will stamp it on its facts: the
  // carried root for a request-named nested child, otherwise the captured
  // canonical graph's run default root. It stays null while the runtime holds
  // no root; a root is never synthesized from declared sources.
  let instanceRootExecutionId = rootExecutionId ?? null;
  // The declared public circuit record travels the observation channel once,
  // at plan capture: after compile and before execution. A canonical graph the
  // record cannot be built from is kept and fails the invocation once the
  // carrier returns (the carrier's state seam does not propagate), so it is
  // never dropped silently.
  let executionConfiguration = null;
  const capturePlan = (value, operation, binding) => {
    if (executionConfiguration === null && Array.isArray(binding?.configuration?.overlayBindings))
      executionConfiguration = binding.configuration;
    if (plan !== null || !object(value) || !object(value.canonicalGraph)) return;
    plan = value;
    if (instanceRootExecutionId === null) instanceRootExecutionId = 'execution:' + value.canonicalGraph.graphId;
    // The root invocation's admission capture rides immediately before the
    // graph-capture observation: the process-ingress admission and, only
    // where a trusted context verified, the grouping-only correlation
    // capture. A nested child's boot holds no process-ingress evidence.
    if (nestedInvocation !== true) {
      try {
        for (const fact of rootAdmissionFacts(value.canonicalGraph,
          { rootExecutionId, trustedDecision: executionContext.trustedDecision })) observe(fact);
      } catch { /* Admission observation is not execution authority. */ }
    }
    try { observe(executionGraphCapturedRecord(value.canonicalGraph, value.canonicalGraphDigest,
      rootExecutionId ?? ('execution:' + value.canonicalGraph.graphId))); }
    catch (error) { capturedRecordFailure = error; }
  };
  const executionContext = { sdaRoot, credentialVault,
    ...(bootConfiguration?.providerAuthorityPath ? { providerAuthorityPath: bootConfiguration.providerAuthorityPath } : {}),
    deliveryTarget: delivery.defaultTarget,
    resolveDeclaredApplication: createDeclaredApplicationResolver({ readQuery }),
    spawnDeclared: processEvidence?.spawnDeclared, readQuery, readAuthority: readSelectedAuthority, onObservation: observe,
    onState: capturePlan, sessionEvidence,
    // The governed write execution class: a declared change resolves, admits
    // and executes through the host runner (its own writer-identity
    // transaction); the circuit observes the receipt, not a promise.
    executeDeclaredChange: declaredChangeRunner ?? createDeclaredChangeRunner({ bootConfiguration }),
    // The invocation's own capability heads the request-named chain, so a
    // direct self-invocation is refused as the composition cycle it is even
    // before its request is read. A nested request-named invocation extends the
    // chain its caller handed in.
    invocationChain: invocationChain ?? [request.subject],
    // A nested request-named admission mints its child invocation identity and
    // hands it in; the graph execution under this root carries it on every
    // testimony record, so the child joins back to the invoking parent cell.
    ...(rootExecutionId === undefined ? {} : { rootExecutionId }),
    // The host's vault locator bindings ride the effect context to the
    // realization, so the boot compiles the declared graph exactly as declared.
    effectContextOverrides: {
      ...(credentialVault?.locatorBindings === undefined ? {} : { vaultLocatorBindings: credentialVault.locatorBindings }),
      ...(effectContextOverrides ?? {}) },
    ...(typeof onTestimony === 'function' ? { onTestimony } : {}) };
  const bundle = await measure('readAuthority', () => readSelectedAuthority(selection,
    { retainObjects: false, documents: false, timings: timings.queries }));
  const cli = readCliConfiguration(bundle);
  const selected = bundle.authority.recordsets[0][0];
  // The invocation's trusted context, when the request carries one, is
  // verified against the resolved framing before any operation runs: a deny is
  // a non-execution outcome refused with the declared reason, and no channel
  // material configured fails closed. The verified context and its decision
  // ride the execution context the declared providers receive, so a
  // request-named nested invocation inherits a narrowed reference; a request
  // that carries none is unchanged.
  if (request.trustedContext !== undefined && request.trustedContext !== null) {
    const decision = verifyTrustedInvocation({
      trustedContext: request.trustedContext,
      framing: { namespace: selected.namespace_id, capabilityId: request.subject,
        scenarioId: selected.scenario_id, operation: request.verb },
      authority: { generation: bundle.authority.snapshotId, requestDigest: trustedInvocationRequestDigest(request) },
      verification: verificationFromEnvironment()
    });
    if (decision.disposition !== 'allow') throw trustedInvocationRefusal(decision);
    executionContext.trustedContext = request.trustedContext;
    executionContext.trustedDecision = decision;
  }
  const input = canonicalInputValue(bundle.graphSource, cli.input, request.inputType, request.input);
  // The canonical graph carries declared configuration exactly as declared:
  // a host-rooted vault locator (`%LOCALAPPDATA%\sfx\vault`) resolves only
  // when a provider realizes it, never before compile.
  const graphSource = structuredClone(bundle.graphSource);
  graphSource.input = input;
  const display = graphSource?.interfaceAuthority?.interfaces?.find(entry => entry.kind === 'cli')?.configuration?.display
    ?? cli.display ?? null;
  const outcome = await measure('executeDeclaredGraph', () => executeDeclaredCapability({ capabilityId: DECLARED_GRAPH_RUNNER }, graphSource, executionContext));
  if (capturedRecordFailure !== null) throw capturedRecordFailure;
  let displayProjection = null;
  if (display?.transformationId && request.display === true) {
    const transformation = (graphSource.semanticTransformations ?? []).find(entry => entry?.id === display.transformationId);
    if (transformation) {
      const evaluateExpression = await loadExpressionEvaluator(sdaRoot);
      const reading = deriveReading(cli.readings, request.observationAltitudes);
      displayProjection = { document: evaluateExpression(transformation.expression, {
        selection, selected, scenarioInput: input, authority: graphSource, plan, execution: outcome, reading }), as: display.as ?? 'json' };
    }
  }
  // The invocation's declared outcome is resolved and assembled: the delivery
  // result below is what the caller receives. The return fact rides the
  // observation channel once, at this resolution and nowhere else. Every
  // failure path above threw and every later failure throws before this seam
  // is reached, so an invocation that never resolved its outcome emits none;
  // process exit, idle time and disconnection have no path to this fact, and
  // a missing fact establishes nothing about completion, failure or
  // inactivity. The fact carries only the members this instance genuinely
  // holds; its absence members stay absent, never synthesized.
  const returnFact = outcomeReturnedFact(outcome, instanceRootExecutionId);
  if (returnFact !== null) observe(returnFact);
  return { disposition: 'terminated',
    outcome: { capabilityId: selection.capabilityId, scenarioId: selected.scenario_id, result: outcome, executions: [], observations: [],
      ...(displayProjection ? { display: displayProjection } : display ? { display } : {}),
      evidence: { timings, authoritySource: 'DATABASE', bodyStorage: 'NOT_REQUESTED', managedAdmission: 'NOT_REQUESTED',
        snapshotId: bundle.authority.snapshotId, projectionDigest: bundle.authority.projectionDigest,
        viewDefinitionDigest: bundle.authority.viewDefinitionDigest, authorities: authoritiesSince(readQuery, authoritiesFrom),
        readSession: sessionEvidence,
        ...(await graphIdentity(plan, executionConfiguration, sdaRoot, bootConfiguration?.providerAuthorityPath)) } } };
}

// The evidence names the plan the graph runner realized: the same rules, the
// runner's and the registry's, through the same realization.
async function graphIdentity(plan, executionConfiguration, sdaRoot, providerAuthorityPath) {
  if (!object(plan) || !object(plan.canonicalGraph) || typeof plan.canonicalGraphDigest !== 'string') return {};
  const graph = { graphId: plan.canonicalGraph.graphId, canonicalGraphDigest: plan.canonicalGraphDigest };
  let overlay = object(plan.realizationOverlay) ? plan.realizationOverlay : null;
  if (overlay === null && object(executionConfiguration)) {
    const registry = await readNodeMechanicRegistry(sdaRoot, providerAuthorityPath ?? null);
    overlay = realizeOverlay(plan.canonicalGraph, plan.canonicalGraphDigest, executionConfiguration,
      Array.isArray(registry.overlayBindings) ? { declaredOverlayBindings: registry.overlayBindings } : {});
  }
  if (overlay !== null) graph.realizedGraphDigest = realizedGraphDigest(plan.canonicalGraph, overlay);
  return { graph };
}

// The Node bootstrap entry: one end-to-end invocation of a declared capability.
// It owns the boot's irreducible mechanics -- runtime configuration read,
// database connection, one pinned read session, the declared authority reads,
// and the carrier that resolves the declared operations to platform mechanics.
// The declared meaning lives in rows; this function chooses none of it.
export async function invokeDeclaredCapability({ request, onObservation, bootConfiguration }) {
  const config = bootConfiguration ?? readKernelBootConfiguration();
  const { connectionCredentialReference, queryRowLimit, requestTimeoutMs, sdaRoot, credentialVault } = config;
  const connect = createDatabaseConnectBoundary({ sql,
    connectionString: await connectionString(config),
    connectionName: connectionCredentialReference, requestTimeoutMs });
  const processEvidence = restrictMemoryProcess({ sdaRoot, credentialVault });
  const setupTime = performance.now();
  // The provider the host binds to the declared-read port serves the
  // invocation's declared reads (D1); its lifetime ends with the work (D18).
  const declaredRead = await resolveDeclaredReadPort(config);
  const result = await withDatabaseReadSession({ connect, sql, pinModel, normalizeSql, stable, hash, digest, queryRowLimit },
    withDeclaredReadProvider(declaredRead, async (readQuery, sessionEvidence) => {
      const invoked = await invokeDeclaredCapabilityInSession({ request, onObservation, sdaRoot, credentialVault, readQuery, sessionEvidence, processEvidence, bootConfiguration: config });
      if (invoked.outcome?.evidence) invoked.outcome.evidence.declarations = declarationsFor(readQuery).evidence();
      return invoked;
    }));
  if (result.outcome?.evidence) {
    result.outcome.evidence.timings.processSetup = setupTime;
    result.outcome.evidence.timings.processTotal = performance.now();
    result.outcome.evidence.process = processEvidence;
  }
  return result;
}
