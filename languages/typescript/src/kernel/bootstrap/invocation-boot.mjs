import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readKernelBootConfiguration } from './runtime-configuration.mjs';
import { createDatabaseConnectBoundary, connectionString, sql } from './database-connect-boundary.mjs';
import { withDatabaseReadSession, digest, hash, normalizeSql, pinModel, stable } from './database-read-session.mjs';
import { readAuthority } from './authority-read.mjs';
import { readExecutionDelivery } from './delivery-read.mjs';
import { executeDeclaredCapability } from './declared-operation-carrier.mjs';
import { restrictMemoryProcess } from './process-restriction.mjs';
import { executionGraphCapturedRecord } from '../../../runtimes/node/semantic-execution-graph/execution-graph-captured.js';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// The capability's CLI interface configuration (input mapping, display projection),
// read from its own interface declaration. A capability that declares none keeps the
// canonical input and returns the full outcome unchanged.
function readCliConfiguration(bundle) {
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

function deriveReading(readings, observationAltitudes) {
  const selected = Array.isArray(observationAltitudes) ? observationAltitudes : [];
  for (const entry of Array.isArray(readings) ? readings : []) {
    if (typeof entry?.reading !== 'string' || !Array.isArray(entry.altitudes)) continue;
    if (selected.every(altitude => entry.altitudes.includes(altitude))) return entry.reading;
  }
  return 'default';
}

const expressionEvaluators = new Map();
async function loadExpressionEvaluator(sdaRoot) {
  const url = new URL('languages/typescript/runtimes/node/semantic-transformation-evaluator.mjs',
    pathToFileURL(String(sdaRoot).replace(/\\/g, '/').replace(/\/?$/, '/')));
  if (!expressionEvaluators.has(url.href)) {
    expressionEvaluators.set(url.href, import(url.href).then(module => module.evaluateExpression));
  }
  return expressionEvaluators.get(url.href);
}

const INPUT_TYPES = new Set(['json', 'text', 'number', 'boolean']);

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
  if (!INPUT_TYPES.has(type) || type === 'json') throw new Error('CAPABILITY_INPUT_TYPE_NOT_OFFERED');
  const value = type === 'number' ? Number(raw) : type === 'boolean' ? raw === true || raw === 'true' : String(raw);
  const input = setInputPath({ contractId: declared.contract }, declared.path, value);
  for (const [path, defaultValue] of Object.entries(declared.fields ?? {})) setInputPath(input, path, defaultValue);
  return input;
}

// One invocation after the ground has opened its pinned read session: the
// declared authority reads, the declared graph execution and the declared
// display projection. The session's read query is injected by the caller that
// owns the connection, so a lifecycle preflight can run the same production
// reads against an uncommitted transaction. The declared meaning lives in rows;
// this function chooses none of it.
export async function invokeDeclaredCapabilityInSession({ request, onObservation, onTestimony, sdaRoot, credentialVault, readQuery, sessionEvidence, processEvidence, effectContextOverrides }) {
  const timings = { unit: 'milliseconds', queries: {} };
  const observations = [];
  const observe = value => { observations.push(value); try { onObservation?.(value); } catch { /* Observation is not execution authority. */ } };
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
  // Reuse declarations only within this invocation. No retained body or
  // declaration cache is consulted, and callers receive independent values.
  const declarations = new Map();
  let authorityIdentity, mechanics;
  const readSelectedAuthority = async (selection, options = {}) => {
    const key = JSON.stringify([selection]);
    if (declarations.has(key)) return structuredClone(declarations.get(key));
    const bundle = await readAuthority(selection, { ...options, query: readQuery, mechanics });
    authorityIdentity ??= bundle.authority;
    if (bundle.authority.truncated || ['snapshotId', 'projectionDigest', 'viewDefinitionDigest'].some(
      field => bundle.authority[field] !== authorityIdentity[field])) throw new Error('DATABASE_AUTHORITY_NOT_COHERENT');
    mechanics ??= bundle.mechanics;
    declarations.set(key, bundle);
    return structuredClone(bundle);
  };
  const delivery = await measure('readExecutionDelivery', () => readExecutionDelivery({ readQuery }));
  authorityIdentity = delivery;
  const selection = { capabilityId: request.subject,
    ...(request.scenarioId === undefined ? {} : { scenarioId: request.scenarioId }),
    ...(request.namespace === undefined ? {} : { namespaceId: request.namespace }), target: delivery.defaultTarget };
  let plan = null;
  let capturedRecordFailure = null;
  // The declared public circuit record travels the observation channel once,
  // at plan capture: after compile and before execution. A canonical graph the
  // record cannot be built from is kept and fails the invocation once the
  // carrier returns (the carrier's state seam does not propagate), so it is
  // never dropped silently.
  const capturePlan = value => {
    if (plan !== null || !object(value) || !object(value.canonicalGraph)) return;
    plan = value;
    try { observe(executionGraphCapturedRecord(value.canonicalGraph, value.canonicalGraphDigest)); }
    catch (error) { capturedRecordFailure = error; }
  };
  const executionContext = { sdaRoot, credentialVault, deliveryTarget: delivery.defaultTarget,
    spawnDeclared: processEvidence?.spawnDeclared, readQuery, readAuthority: readSelectedAuthority, onObservation: observe,
    onState: capturePlan,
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
  let input;
  if (typeof request.input !== 'string') input = structuredClone(request.input);
  else {
    const inputType = request.inputType ?? cli.input?.type ?? 'json';
    if (inputType === 'json') {
      try { input = JSON.parse(request.input); }
      catch { throw new Error('CAPABILITY_INPUT_JSON_REJECTED'); }
    } else input = buildCanonicalInput(cli.input, inputType, request.input);
  }
  // The canonical graph carries declared configuration exactly as declared:
  // a host-rooted vault locator (`%LOCALAPPDATA%\sfx\vault`) resolves only
  // when a provider realizes it, never before compile.
  const graphSource = structuredClone(bundle.graphSource);
  graphSource.input = input;
  const display = graphSource?.interfaceAuthority?.interfaces?.find(entry => entry.kind === 'cli')?.configuration?.display
    ?? cli.display ?? null;
  const outcome = await measure('executeDeclaredGraph', () => executeDeclaredCapability({ capabilityId: 'run-declared-graph' }, graphSource, executionContext));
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
  return { disposition: 'terminated',
    outcome: { capabilityId: selection.capabilityId, scenarioId: selected.scenario_id, result: outcome, executions: [], observations: [],
      ...(displayProjection ? { display: displayProjection } : display ? { display } : {}),
      evidence: { timings, authoritySource: 'DATABASE', bodyStorage: 'NOT_REQUESTED', managedAdmission: 'NOT_REQUESTED',
        snapshotId: bundle.authority.snapshotId, projectionDigest: bundle.authority.projectionDigest,
        viewDefinitionDigest: bundle.authority.viewDefinitionDigest, readSession: sessionEvidence } } };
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
  const result = await withDatabaseReadSession({ connect, sql, pinModel, normalizeSql, stable, hash, digest, queryRowLimit },
    (readQuery, sessionEvidence) => invokeDeclaredCapabilityInSession({ request, onObservation, sdaRoot, credentialVault, readQuery, sessionEvidence, processEvidence }));
  if (result.outcome?.evidence) {
    result.outcome.evidence.timings.processSetup = setupTime;
    result.outcome.evidence.timings.processTotal = performance.now();
    result.outcome.evidence.process = processEvidence;
  }
  return result;
}
