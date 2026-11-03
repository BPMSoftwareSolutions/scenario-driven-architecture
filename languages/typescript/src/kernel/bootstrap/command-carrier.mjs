import { CommandTimeline, timingEnabled, beginSpan, timed } from './command-timeline.mjs';
import { resolveOutput } from './command-output.mjs';
import { outcomeReturnedFact, stampExecutionFact } from './execution-fact-envelope.mjs';
import { createHash } from 'node:crypto';
import { DECLARED_GRAPH_RUNNER, executeDeclaredCapability } from './declared-operation-carrier.mjs';
import { createDeclaredChangeRunner } from './declared-change-runner.mjs';
import { canonicalInputValue, deriveReading, invokeDeclaredCapabilityInSession, loadExpressionEvaluator, readCliConfiguration, rootAdmissionFacts } from './invocation-boot.mjs';
import { trustedInvocationRefusal, trustedInvocationRequestDigest, verificationFromEnvironment, verifyTrustedInvocation } from './trusted-invocation-authority.mjs';
import { readExecutionDelivery } from './delivery-read.mjs';
import { contentBytes, createDataAccess } from './data-access.mjs';
import { declarationsFor } from './declaration-cache.mjs';
import { assembledAuthorityCount, authoritiesSince } from './authority-read.mjs';
import { createDeclaredApplicationResolver } from './declared-application-resolver.mjs';
import { EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE, executionGraphCapturedRecord }
  from '../../../runtimes/node/semantic-execution-graph/execution-graph-captured.js';
import { admitCliDeliveryObservation, admitCliInvocationRequest, admitCommandOperations, loadCliInvocationContract,
  resolveDeclaredOperation } from './cli-invocation-contract.mjs';
import { DELIVERY_OBSERVATION_MEMBER } from './delivery-observation.mjs';

// The kernel carrier's declared operation vocabulary. The verbs, the entity each
// addresses, the input contract, the reader capability and the presentation
// options are one admitted authority row in the database; this module holds no
// operation table of its own. A new operation is a row there, not a dispatch
// rule here. The authority is resolved at runtime through the kernel's declared
// `provider-authority` read, which serves the exact retained row content.
export const COMMAND_OPERATIONS_AUTHORITY_ID = 'sda-kernel-command-operations.v1';
export const COMMAND_OPERATIONS_READ_ID = 'provider-authority';

function commandOperationsDocument(authority) {
  if (!object(authority) || !object(authority.operations) || Object.keys(authority.operations).length === 0)
    throw new Error('COMMAND_OPERATIONS_AUTHORITY_MALFORMED:' + COMMAND_OPERATIONS_AUTHORITY_ID);
  return Object.freeze({ operations: Object.freeze(authority.operations),
    defaultView: typeof authority.defaultView === 'string' ? authority.defaultView : 'meaning',
    defaultFormat: typeof authority.defaultFormat === 'string' ? authority.defaultFormat : 'text' });
}

async function readCommandOperations(dataAccess) {
  const result = await dataAccess.read(COMMAND_OPERATIONS_READ_ID, { authorityId: COMMAND_OPERATIONS_AUTHORITY_ID },
    { retainObjects: false, rowLimit: 10 });
  const record = result?.recordsets?.[0]?.[0];
  if (record === undefined) throw new Error('COMMAND_OPERATIONS_AUTHORITY_NOT_DECLARED:' + COMMAND_OPERATIONS_AUTHORITY_ID);
  let document;
  try { document = JSON.parse(contentBytes(record.content_bytes).toString('utf8')); }
  catch { throw new Error('COMMAND_OPERATIONS_AUTHORITY_MALFORMED:' + COMMAND_OPERATIONS_AUTHORITY_ID); }
  return commandOperationsDocument(document);
}

// Resolve the declared operation vocabulary from the database. A caller that
// owns the pinned read session supplies `readQuery` (or an already created
// `dataAccess` surface). The vocabulary is a declaration like any other: it
// resolves through the envelope's declaration cache, so a resident kernel reads
// it once per generation and pin. The preflight and conformance hosts may
// supply `commandOperations` directly.
export async function loadCommandOperations(context = {}) {
  if (context.commandOperations !== undefined) return context.commandOperations;
  const dataAccess = context.dataAccess && typeof context.dataAccess.read === 'function' ? context.dataAccess : undefined;
  if (dataAccess === undefined && typeof context.readQuery !== 'function') throw new Error('COMMAND_OPERATIONS_AUTHORITY_NOT_RESOLVED');
  return declarationsFor(context.readQuery ?? dataAccess).resolve(
    { read: 'command-operations', authorityId: COMMAND_OPERATIONS_AUTHORITY_ID },
    async () => readCommandOperations(dataAccess ?? await createDataAccess({ query: context.readQuery })),
    operations => commandOperationsDocument(structuredClone(operations)));
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// A graph source supplied as the invocation input is the authority handed to
// the kernel, never a capability input to bind through its CLI mapping.
const suppliedGraphInput = value => object(value) && typeof value.capabilityId === 'string'
  && Array.isArray(value.scenarios) && Array.isArray(value.executionAuthorities);

export function namedPresentationOperation(commandOperations, name) {
  const spec = commandOperations?.operations?.[name];
  return object(spec) && typeof spec.reader === 'string' && spec.reader.length > 0 ? name : undefined;
}

// The declared operation resolution: the contract's expression selects the row
// for the requested (object, verb) from the declared vocabulary, and the entry
// key and row are returned. No carrier scan and no carrier branch.
export function declaredOperation(commandOperations, request, cliInvocationContract) {
  return resolveDeclaredOperation(commandOperations, request, cliInvocationContract);
}

// The declared reader for the selected view. A view entry may name its reader
// directly or declare it with the input projection that view fixes.
function declaredReader(spec, view) {
  if (typeof view === 'string' && object(spec?.readers)) {
    const entry = spec.readers[view];
    if (typeof entry === 'string') return entry;
    if (object(entry) && typeof entry.reader === 'string') return entry.reader;
  }
  return typeof spec?.reader === 'string' ? spec.reader : undefined;
}

function applyInputProjection(target, projection) {
  if (!object(projection)) return;
  for (const [member, value] of Object.entries(projection)) target[member] = structuredClone(value);
}

// The declared reader input for an operation row: the declared subject field,
// the selection members, the canonical command input through the read's own
// input member, and the operation's declared input projection (view-fixed
// projections included). The carrier composes no member of its own.
function declaredReaderInput(spec, request, view, selection, selectedScenarioId) {
  const input = {};
  if (request.subject !== undefined) {
    const subjectField = spec.subjectField;
    if (typeof subjectField !== 'string' || subjectField.length === 0)
      throw new Error('CAPABILITY_READER_SUBJECT_FIELD_NOT_DECLARED:' + String(spec.verb ?? ''));
    input[subjectField] = structuredClone(request.subject);
  }
  if (request.query !== undefined) input.query = structuredClone(request.query);
  if (selection.namespaceId !== undefined) input.namespaceId = structuredClone(selection.namespaceId);
  if (selectedScenarioId !== undefined) input.scenarioId = selectedScenarioId;
  if (request.input !== undefined) input.input = structuredClone(request.input);
  if (typeof request.input?.viewId === 'string') input.viewId = request.input.viewId;
  applyInputProjection(input, spec.readerInputProjection);
  if (typeof view === 'string' && object(spec.viewInputProjection)) applyInputProjection(input, spec.viewInputProjection[view]);
  return input;
}

// The declared request contract materialized from an executed subject's plan
// and testimony (the builder the declared request names). Plan may be the
// carrier state or the canonical graph; the contract's cells come from either.
function executedTestimonyRequest(contractId, subject, scenarioId, testimony, plan) {
  const graph = object(plan) && object(plan.canonicalGraph) ? plan.canonicalGraph : plan;
  const plannedCells = Array.isArray(graph?.cells) ? graph.cells.map(cell => ({
    cellId: cell.cellId, parentCellId: cell.parentCellId ?? null, altitude: cell.altitude })) : [];
  return { contractId, payload: {
    capabilityId: structuredClone(subject),
    ...(scenarioId === undefined ? {} : { scenarioId }),
    cellTestimony: Array.isArray(testimony?.cellTestimony) ? structuredClone(testimony.cellTestimony) : [],
    edgeTestimony: Array.isArray(testimony?.edgeTestimony) ? structuredClone(testimony.edgeTestimony) : [],
    plannedCells } };
}

export function validateDatabaseCommand(envelope, commandOperations, cliInvocationContract) {
  if (!object(commandOperations) || !object(commandOperations.operations)) throw new Error('COMMAND_OPERATIONS_AUTHORITY_NOT_RESOLVED');
  if (!object(cliInvocationContract)) throw new Error('CLI_INVOCATION_CONTRACT_NOT_DECLARED');
  admitCommandOperations(commandOperations, cliInvocationContract);
  const operations = commandOperations.operations;
  if (!object(envelope) || envelope.deliveryType !== cliInvocationContract.deliveryType
    || !Object.keys(envelope).every(key => cliInvocationContract.deliveryMembers.includes(key))) throw new Error('DELIVERY_PROTOCOL_REJECTED');
  if (Object.hasOwn(envelope, DELIVERY_OBSERVATION_MEMBER))
    admitCliDeliveryObservation(envelope[DELIVERY_OBSERVATION_MEMBER], cliInvocationContract);
  const request = envelope.request;
  const resolved = declaredOperation(commandOperations, request, cliInvocationContract);
  const spec = resolved?.value ?? (Object.hasOwn(operations, envelope.operation) ? operations[envelope.operation] : undefined);
  const declaredVerb = spec?.verb ?? envelope.operation;
  if (!spec || !object(request) || request.object !== spec.object || request.verb !== declaredVerb) throw new Error('DATABASE_OPERATION_NOT_OFFERED');
  const present = value => typeof value === 'string' && value.length > 0;
  // The request shape is the contract's own admitted schema; the declared
  // member set, types and closed-object rule are data, never a carrier table.
  admitCliInvocationRequest(request, cliInvocationContract);
  if ((spec.subject ? !present(request.subject) : request.subject !== undefined)
    || (spec.query ? !present(request.query) : request.query !== undefined)) throw new Error('DATABASE_COMMAND_REJECTED');
  // An option the declared operation does not offer is not applicable; only a
  // malformed value for an offered option is an envelope rejection. A declared
  // `formats: true` admits any named format the carrier offers (the
  // observation's circuit view), exactly as a declared format list restricts it.
  if (request.namespace !== undefined && !present(request.namespace)) throw new Error('DATABASE_COMMAND_REJECTED');
  if (request.scenario !== undefined) {
    if (!spec.scenario) throw new Error('OPTION_NOT_APPLICABLE');
    if (!present(request.scenario)) throw new Error('DATABASE_COMMAND_REJECTED');
  }
  if (request.as !== undefined) {
    if (!spec.views) throw new Error('OPTION_NOT_APPLICABLE');
    if (!present(request.as)) throw new Error('DATABASE_COMMAND_REJECTED');
  }
  if (request.display !== undefined && spec.display !== true) throw new Error('OPTION_NOT_APPLICABLE');
  if (request.inputType !== undefined && spec.inputType !== true) throw new Error('OPTION_NOT_APPLICABLE');
  if (request.observationAltitudes !== undefined && spec.observationAltitudes !== true) throw new Error('OPTION_NOT_APPLICABLE');
  if (request.format !== undefined) {
    if (!spec.formats) throw new Error('OPTION_NOT_APPLICABLE');
    if (!present(request.format)) throw new Error('DATABASE_COMMAND_REJECTED');
  }
  if (spec.observationAltitudes === true && request.observationAltitudes !== undefined
    && (!Array.isArray(request.observationAltitudes) || request.observationAltitudes.length === 0
      || !request.observationAltitudes.every(altitude => typeof altitude === 'string' && altitude.length > 0)
      || new Set(request.observationAltitudes).size !== request.observationAltitudes.length))
    throw new Error('CAPABILITY_OBSERVATION_ALTITUDE_NOT_OFFERED');
  if (spec.views && request.as !== undefined && !spec.views.includes(request.as)) throw new Error('CAPABILITY_VIEW_NOT_OFFERED');
  // A declared format list restricts the reading; `true` admits the declared
  // document's rendering styles and the named presentations the operation
  // vocabulary offers (an operation that declares a reader), and refuses any
  // other name with the declared format code rather than rendering another
  // document.
  if (Array.isArray(spec.formats) && request.format !== undefined && !spec.formats.includes(request.format)) throw new Error('CAPABILITY_FORMAT_NOT_OFFERED');
  if (spec.formats === true && request.format !== undefined
    && !cliInvocationContract.formatStyles.includes(request.format) && namedPresentationOperation(commandOperations, request.format) === undefined)
    throw new Error('CAPABILITY_FORMAT_NOT_OFFERED');
  // Only the narrated view is formatted. A retained circuit is delivered as the
  // publication retains it, so a format there is refused rather than ignored.
  if (Array.isArray(spec.formats) && request.format !== undefined && (request.as ?? commandOperations.defaultView) !== 'meaning') throw new Error('CAPABILITY_FORMAT_NOT_OFFERED');
  if (spec.input === 'required' && !Object.hasOwn(request, 'input')) throw new Error('CAPABILITY_INPUT_REQUIRED');
  if (spec.input === 'rejected' && Object.hasOwn(request, 'input')) throw new Error(envelope.operation === 'prepare' ? 'PREPARATION_INPUT_NOT_OFFERED' : 'OPERATION_INPUT_NOT_OFFERED');
  return request;
}

// The observation channel carries declared telemetry only. The allowlist is
// declared authority (read-observation-telemetry-authority); this seam applies
// the declared selection to each observation. The picker is the emission seam:
// no field name lives here, only the declared members. Inputs, provider bodies
// and secrets are never among the declared fields. The authority also names
// the bounded shapes, the denied members, the payload byte bound and the
// per-event and per-invocation budgets this seam enforces.
const scalarMember = value => typeof value === 'string' || typeof value === 'number' || value === null;
const nestedScalarMember = value => scalarMember(value) || typeof value === 'boolean';
function pickDeclared(value, fields) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const picked = Object.fromEntries(fields.filter(key => nestedScalarMember(value[key])).map(key => [key, value[key]]));
  return Object.keys(picked).length ? picked : null;
}
// A declared shape is a closed object: only the declared members are copied
// and the denied members are stripped recursively before a bound digest is
// computed. A payload over the declared bound is replaced by the canonical
// digest and byte length of the redacted payload.
const canonicalJson = value => Array.isArray(value)
  ? '[' + value.map(item => canonicalJson(item)).join(',') + ']'
  : object(value)
    ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}'
    : JSON.stringify(value);
const payloadDigest = payload => 'sha256:' + createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
const compactByteLength = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
function removeDeniedMembers(value, deniedMembers) {
  if (deniedMembers.size === 0) return;
  if (Array.isArray(value)) { for (const item of value) removeDeniedMembers(item, deniedMembers); return; }
  if (!object(value)) return;
  for (const key of Object.keys(value)) {
    if (deniedMembers.has(key)) { delete value[key]; continue; }
    removeDeniedMembers(value[key], deniedMembers);
  }
}
function pickShape(value, members, deniedMembers, payloadByteBound) {
  if (!object(value)) return null;
  const picked = {};
  for (const member of members) if (Object.hasOwn(value, member)) picked[member] = structuredClone(value[member]);
  if (Object.keys(picked).length === 0) return null;
  removeDeniedMembers(picked, deniedMembers);
  if (members.includes('payloadRef') && Object.hasOwn(picked, 'payload') && picked.payload !== null) {
    const byteLength = compactByteLength(picked.payload);
    if (byteLength > payloadByteBound) {
      const payload = picked.payload;
      delete picked.payload;
      picked.payloadRef = { digest: payloadDigest(payload), byteLength };
    }
  }
  return picked;
}
function clipToByteBound(text, byteBound) {
  if (Buffer.byteLength(text, 'utf8') <= byteBound) return text;
  const bound = Math.max(0, byteBound - 3);
  let clipped = '', bytes = 0;
  for (const character of text) {
    const length = Buffer.byteLength(character, 'utf8');
    if (bytes + length > bound) break;
    clipped += character;
    bytes += length;
  }
  return clipped + '\u2026';
}
export function createObservationFilter(authority) {
  const observationFields = Array.isArray(authority?.observationFields) ? authority.observationFields : null;
  const entryFields = Array.isArray(authority?.entryFields) ? authority.entryFields : null;
  const displayMembers = Array.isArray(authority?.objectFields?.display) ? authority.objectFields.display : null;
  const providerFields = Array.isArray(authority?.objectFields?.providerEvidence) ? authority.objectFields.providerEvidence : null;
  if (!observationFields || !entryFields || !displayMembers?.length || !providerFields)
    throw new Error('OBSERVATION_TELEMETRY_AUTHORITY_NOT_RESOLVED');
  const deniedMembers = new Set(Array.isArray(authority?.objectFields?.deniedMembers) ? authority.objectFields.deniedMembers : []);
  const shapeFields = object(authority?.objectFields?.shapes)
    ? Object.entries(authority.objectFields.shapes).map(([name, members]) => [name, Array.isArray(members) ? members : []])
    : null;
  // The declared value projections: each {field, idField} pair names the
  // dictionary its field is read against and the derived member its declared
  // ID occupies. The declaration is authority; the filter only reads it and
  // never allocates, renumbers, repairs or infers an ID. A projection whose
  // field has no declared dictionary (including an absent valueDictionaries)
  // is a declared inconsistency and refuses at this authority-resolution
  // locus; a declared but empty dictionary is not missing and projects
  // nothing. Absent or empty valueProjections declares no projection, so the
  // U2 behavior is unchanged.
  const declaredDictionaries = object(authority?.objectFields?.valueDictionaries)
    ? authority.objectFields.valueDictionaries : null;
  const declaredProjections = Array.isArray(authority?.objectFields?.valueProjections)
    ? authority.objectFields.valueProjections : null;
  const valueProjections = (declaredProjections ?? []).map(projection => {
    const field = projection?.field;
    const idField = projection?.idField;
    const dictionary = typeof field === 'string' ? declaredDictionaries?.[field] : undefined;
    if (typeof field !== 'string' || typeof idField !== 'string' || !object(dictionary))
      throw new Error('OBSERVATION_TELEMETRY_VALUE_PROJECTION_DICTIONARY_NOT_RESOLVED');
    return [field, idField, dictionary];
  });
  // The declared signal projections: each {signal, field, idField} triple
  // names the declared signal dictionary its field is read against and the
  // derived member its declared signal ID occupies. A projection whose signal
  // has no declared dictionary (including an absent signalDictionaries and a
  // map that declares no signals at all) is a declared inconsistency and
  // refuses at this authority-resolution locus. Absent or empty
  // signalProjections declares no projection, so the O3 behavior is unchanged.
  const declaredSignalDictionaries = object(authority?.objectFields?.signalDictionaries)
    ? authority.objectFields.signalDictionaries : null;
  const declaredSignalProjections = Array.isArray(authority?.objectFields?.signalProjections)
    ? authority.objectFields.signalProjections : null;
  const signalProjections = (declaredSignalProjections ?? []).map(projection => {
    const signal = projection?.signal;
    const field = projection?.field;
    const idField = projection?.idField;
    const dictionary = typeof signal === 'string' ? declaredSignalDictionaries?.[signal] : undefined;
    if (typeof signal !== 'string' || typeof field !== 'string' || typeof idField !== 'string' || !object(dictionary))
      throw new Error('OBSERVATION_TELEMETRY_SIGNAL_PROJECTION_DICTIONARY_NOT_RESOLVED');
    return [field, idField, dictionary];
  });
  const integerMember = (value, fallback) => Number.isInteger(value) ? value : fallback;
  const payloadByteBound = integerMember(authority?.objectFields?.payloadByteBound, 4096);
  const eventByteBudget = integerMember(authority?.objectFields?.eventByteBudget, 64 * 1024);
  const invocationByteBudget = integerMember(authority?.objectFields?.invocationByteBudget, 512 * 1024);
  let invocationBytes = 0;
  let shapesSuppressed = false;
  return observation => {
    // The public circuit record is its own declared record: a closed set of
    // ids, altitudes, kinds, authorities, addresses and ports built by the
    // kernel at plan capture. Its cells and edges must survive the scalar
    // telemetry allowlist, and it carries no evidence member, so it passes
    // unmodified.
    if (observation?.observationType === EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE) return structuredClone(observation);
    const source = object(observation) ? observation : {};
    const safe = {};
    for (const key of observationFields) {
      if (!Object.hasOwn(source, key) || !scalarMember(source[key])) continue;
      // A failure message is declared scalar testimony, but it is a free-form
      // string: the declared payload bound clips it so an embedding exception
      // cannot carry unbounded material.
      safe[key] = key === 'failureMessage' && typeof source[key] === 'string'
        ? clipToByteBound(source[key], payloadByteBound) : source[key];
    }
    // The declared projections apply after the scalar pick and before the
    // event size is computed, in declared order: a present string value the
    // dictionary declares emits its exact declared ID, and every other case
    // (unknown value, absent field, non-string value, non-string dictionary
    // key) emits no ID. The projection owns idField: when it emits nothing it
    // removes the member, so a producer-supplied value under idField never
    // rides the channel unverified.
    for (const [field, idField, dictionary] of valueProjections) {
      const value = Object.hasOwn(source, field) ? source[field] : undefined;
      if (typeof value === 'string' && Object.hasOwn(dictionary, value)) safe[idField] = dictionary[value];
      else delete safe[idField];
    }
    // The declared signal projections apply after the value projections and
    // before the event size is computed, in declared order: a present field
    // whose value is a JSON number emits the exact declared signal ID, and
    // every other case (absent field, non-number value) emits no ID and
    // coerces nothing. The projection owns idField: when it emits nothing it
    // removes the member, so a producer-supplied ID never rides unverified.
    for (const [field, idField, dictionary] of signalProjections) {
      const value = Object.hasOwn(source, field) ? source[field] : undefined;
      if (typeof value === 'number' && Number.isFinite(value)) safe[idField] = dictionary.id;
      else delete safe[idField];
    }
    const entry = pickDeclared(source.display?.[displayMembers[0]], entryFields);
    if (entry) safe.display = { [displayMembers[0]]: entry };
    const providerEvidence = pickDeclared(source.providerEvidence, providerFields);
    if (providerEvidence) safe.providerEvidence = providerEvidence;
    if (shapeFields !== null && !shapesSuppressed)
      for (const [name, members] of shapeFields) {
        const shape = pickShape(source[name], members, deniedMembers, payloadByteBound);
        if (shape !== null) safe[name] = shape;
      }
    // Per-event budget: shapes are the first material dropped, then the
    // provider evidence object; the declared scalar fields always fit.
    let size = compactByteLength(safe);
    if (size > eventByteBudget && shapeFields !== null) {
      for (const [name] of shapeFields) delete safe[name];
      size = compactByteLength(safe);
    }
    if (size > eventByteBudget) {
      delete safe.providerEvidence;
      size = compactByteLength(safe);
    }
    invocationBytes += size;
    if (invocationBytes > invocationByteBudget) shapesSuppressed = true;
    return safe;
  };
}

// Execute one closed command envelope through the kernel's declared reads and
// the kernel's declared-graph carrier. The ground is supplied by the caller
// that owns the pinned session (`readQuery`, `readAuthority`); this function
// never opens a connection, names a repository or selects meaning.
export async function executeDatabaseCommand(envelope, { sdaRoot, credentialVault, onObservation, spawnDeclared, outputContext,
  readAuthority: suppliedAuthorityReader, readQuery, sessionEvidence, rootExecutionId, signal, collectProviderExecution, effectContextOverrides,
  evaluateExpression: suppliedEvaluateExpression, resolveMechanic, dataAccess: suppliedDataAccess, commandOperations: suppliedCommandOperations,
  cliInvocationContract: suppliedCliInvocationContract, declaredChangeRunner }) {
  const authoritiesFrom = assembledAuthorityCount(readQuery);
  const timings = { unit: 'milliseconds', queries: {} };
  const observations = [];
  // Every fact the delivery emits rides the observation channel with the
  // declared execution-fact envelope stamped on it: kind from the shared
  // record-type mapping and occurredAt from the fact's own observed-at instant
  // (or the emission instant where it stamps none). The host's stamps and the
  // members the runtime does not hold stay absent.
  const observe = value => {
    const fact = stampExecutionFact(value);
    observations.push(fact);
    try { onObservation?.(fact); } catch { /* Observation is not execution authority. */ }
  };
  // Reuse declarations only within this invocation. No retained body or
  // declaration cache is consulted, and callers receive independent values.
  // Coherence is each capability's own (D10): a capability of this command may
  // come from another source than the one before it.
  const declarations = new Map();
  let mechanics;
  const declarationKey = (selection, options = {}) => JSON.stringify([selection,
    options.documents ?? true, options.resolution ?? 'closure', options.retainObjects ?? true]);
  const readSelectedAuthority = async (selection, options) => {
    const key = declarationKey(selection, options);
    if (declarations.has(key)) return structuredClone(declarations.get(key));
    const bundle = await suppliedAuthorityReader(selection, { ...options, mechanics });
    mechanics ??= bundle.mechanics;
    declarations.set(key, bundle);
    declarations.set(declarationKey(bundle.selection, options), bundle);
    declarations.set(declarationKey({ ...selection, scenarioId: bundle.authority.recordsets[0][0].scenario_id }, options), bundle);
    return structuredClone(bundle);
  };
  const measure = async (name, work) => timed(name, async () => {
    const start = performance.now();
    observe({ observationType: 'delivery-phase', phase: name, status: 'started', observedAt: new Date().toISOString() });
    try {
      const result = await work();
      observe({ observationType: 'delivery-phase', phase: name, status: 'completed', observedAt: new Date().toISOString() });
      return result;
    }
    catch (error) {
      observe({ observationType: 'delivery-phase', phase: name, status: 'failed', observedAt: new Date().toISOString() });
      throw error;
    }
    finally { timings[name] = performance.now() - start; }
  });
  // The carrier's operation vocabulary is declared authority, resolved from its
  // retained row through the declared authority read -- never a shipped table.
  const commandOperations = suppliedCommandOperations
    ?? await measure('readCommandOperations', () => loadCommandOperations({ readQuery, dataAccess: suppliedDataAccess }));
  const cliInvocationContract = suppliedCliInvocationContract
    ?? await measure('readCliInvocationContract', () => loadCliInvocationContract({ readQuery, dataAccess: suppliedDataAccess }));
  const request = structuredClone(validateDatabaseCommand(envelope, commandOperations, cliInvocationContract));
  const requestSpec = declaredOperation(commandOperations, request, cliInvocationContract)?.value;
  if (requestSpec === undefined) throw new Error('DATABASE_OPERATION_NOT_OFFERED');
  // The operation's declared execution class selects the carrier mechanism: an
  // invocation executes the selected capability, a declared read serves the
  // operation's declared reader. No verb names a mechanism here.
  const execution = typeof requestSpec.execution === 'string' ? requestSpec.execution : 'declared-read';
  const capturesPlan = requestSpec.formats !== undefined;
  // The operation row may declare a stop: the carrier returns the running
  // state once it carries the declared member, and the invocation stops there
  // (the declared compile-only verb stops at the compiled plan before any
  // dispatch). The stop is declared data, never a request member or a flag,
  // and it applies to the invocation carrier exactly as in the C# carrier.
  const stopWhenStateMember = execution === 'invocation' && object(requestSpec.stopWhen)
    && typeof requestSpec.stopWhen.stateMember === 'string' ? requestSpec.stopWhen.stateMember : undefined;
  // A scenario may be selected positionally for a view, or carried in the
  // circuit operation's existing input. Neither is inferred from an identity.
  const selectedScenarioId = request.scenario
    ?? (typeof request.input?.scenarioId === 'string' ? request.input.scenarioId : undefined);
  const selection = { capabilityId: request.subject,
    ...(request.namespace === undefined ? {} : { namespaceId: request.namespace }),
    ...(requestSpec.scenario === true && selectedScenarioId !== undefined ? { scenarioId: selectedScenarioId } : {}) };
  // The host's vault locator bindings ride the effect context to the
  // realization, so the canonical graph carries declared configuration exactly
  // as declared and the carrier never rewrites it before compile.
  const config = { sdaRoot, credentialVault, spawnDeclared, onObservation: observe, readAuthority: readSelectedAuthority, readQuery,
    resolveDeclaredApplication: createDeclaredApplicationResolver({ dataAccess: suppliedDataAccess, readQuery }),
    rootExecutionId, signal, collectProviderExecution, sessionEvidence,
    // The governed write execution class travels every invocation context; a
    // graph cell bound to the declared-change provider consumes it.
    executeDeclaredChange: declaredChangeRunner ?? createDeclaredChangeRunner(),
    // The invoked capability heads the request-named chain; a nested
    // request-named invocation extends it so direct and indirect composition
    // cycles refuse deterministically.
    invocationChain: [selection.capabilityId],
    effectContextOverrides: {
      ...(credentialVault?.locatorBindings === undefined ? {} : { vaultLocatorBindings: credentialVault.locatorBindings }),
      ...(object(effectContextOverrides) ? effectContextOverrides : {}) },
    ...(resolveMechanic === undefined ? {} : { resolveMechanic }) };
  let delivery;
  if (execution === 'invocation' || object(requestSpec.request)) {
    delivery = await measure('readExecutionDelivery', () => readExecutionDelivery(config));
    selection.target = delivery.defaultTarget;
    config.deliveryTarget = delivery.defaultTarget;
  }
  // A declared reader operation resolves through the operation's declared
  // reader capability; the subject is the read's input and is never executed.
  // The read returns its own declared facts and the capability's declared
  // display transformation turns them into the delivered document. Nothing
  // here shapes, names, counts or orders what a read returns.
  const view = request.as ?? commandOperations.defaultView;
  const readerCapability = declaredReader(requestSpec, view);
  const declaredCapabilityId = readerCapability ?? selection.capabilityId;
  // The direct invocation execution: the requested capability's own declared
  // graph executes under this command. A reader operation executes its
  // declared reader instead (its subject, where it executes one, goes through
  // the gated boot), so the direct-entry gate and the process admission
  // capture apply exactly here.
  const directInvocation = execution === 'invocation' && readerCapability === undefined;
  const bundle = await measure('readAuthority', () => readSelectedAuthority(
    readerCapability === undefined ? selection : { capabilityId: readerCapability },
    { retainObjects: false, documents: false, timings: timings.queries }));
  const cli = readCliConfiguration(bundle);
  const selected = bundle.authority.recordsets[0][0];
  // The invocation's trusted context, when the direct invocation command
  // carries one, is verified against the resolved framing before any
  // operation runs - the same gate the boot applies on its own entry path. A
  // deny is a non-execution outcome refused with the declared reason, and no
  // channel material configured fails closed. The verified context and its
  // decision ride the carrier config the declared providers receive, so a
  // request-named nested invocation inherits a narrowed reference; a command
  // that carries none is unchanged.
  if (directInvocation && request.trustedContext !== undefined && request.trustedContext !== null) {
    const decision = verifyTrustedInvocation({
      trustedContext: request.trustedContext,
      framing: { namespace: selected.namespace_id, capabilityId: request.subject,
        scenarioId: selected.scenario_id, operation: request.verb },
      authority: { generation: bundle.authority.snapshotId, requestDigest: trustedInvocationRequestDigest(request) },
      verification: verificationFromEnvironment()
    });
    if (decision.disposition !== 'allow') throw trustedInvocationRefusal(decision);
    config.trustedContext = request.trustedContext;
    config.trustedDecision = decision;
  }
  // The declared request contract: a reader operation whose row declares a
  // request materializes that contract from its subject's execution (the
  // captured plan and testimony). An observation already executed its subject,
  // so the testimony it captured is served directly instead of executing
  // again. The carrier knows the declared builder, never the operation's verb.
  const buildDeclaredRequest = async (capturedPlan, capturedOutcome) => {
    const declaredRequest = requestSpec.request;
    if (!object(declaredRequest)) return undefined;
    if (declaredRequest.build !== 'executed-testimony')
      throw new Error('CAPABILITY_READER_REQUEST_NOT_RESOLVED:' + String(readerCapability));
    if (typeof declaredRequest.contractId !== 'string')
      throw new Error('CAPABILITY_READER_REQUEST_CONTRACT_NOT_DECLARED:' + String(readerCapability));
    let subjectPlan = capturedPlan ?? null;
    let subjectOutcome = capturedOutcome ?? null;
    if (subjectOutcome === null) {
      const executionTemplate = declaredRequest.execution;
      if (!object(executionTemplate))
        throw new Error('CAPABILITY_READER_REQUEST_EXECUTION_NOT_DECLARED:' + String(readerCapability));
      // A context-bearing subject invocation carries the trusted context as
      // its own member -- never merged into the input -- and executes through
      // the same entry path a direct invocation uses, where the boot's gate
      // verifies the context before any operation runs. A carrier that owns no
      // pinned session cannot verify, so it fails closed.
      if (request.trustedContext !== undefined && request.trustedContext !== null) {
        if (typeof readQuery !== 'function' || sessionEvidence === undefined || sessionEvidence === null)
          throw trustedInvocationRefusal({ disposition: 'deny', reason: 'TRUSTED_CONTEXT_INVALID' });
        const subjectRequest = {};
        if (executionTemplate.object !== undefined) subjectRequest.object = structuredClone(executionTemplate.object);
        if (executionTemplate.verb !== undefined) subjectRequest.verb = structuredClone(executionTemplate.verb);
        subjectRequest.subject = structuredClone(request.subject);
        if (request.input !== undefined) subjectRequest.input = structuredClone(request.input);
        if (request.inputType !== undefined) subjectRequest.inputType = structuredClone(request.inputType);
        if (request.namespace !== undefined) subjectRequest.namespace = structuredClone(request.namespace);
        if (selectedScenarioId !== undefined) subjectRequest.scenario = selectedScenarioId;
        subjectRequest.trustedContext = structuredClone(request.trustedContext);
        const capturedRecords = [];
        const delivery = await measure('executeCircuitSubject', () => invokeDeclaredCapabilityInSession({
          request: subjectRequest, sdaRoot, credentialVault, readQuery, sessionEvidence,
          effectContextOverrides: config.effectContextOverrides,
          declaredChangeRunner: config.executeDeclaredChange,
          onObservation: value => capturedRecords.push(value)
        }));
        subjectPlan = capturedRecords.find(value =>
          value?.observationType === EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE) ?? null;
        subjectOutcome = delivery?.outcome?.result ?? null;
      } else {
        const subjectBundle = await readSelectedAuthority(selection, { retainObjects: false, documents: false });
        if (!subjectBundle.graphSource) throw new Error('DECLARED_GRAPH_SOURCE_MISSING:' + selection.capabilityId);
        const subjectCli = readCliConfiguration(subjectBundle);
        const subjectInput = canonicalInputValue(subjectBundle.graphSource, subjectCli.input, request.inputType, request.input);
        const subjectGraph = structuredClone(subjectBundle.graphSource);
        subjectGraph.input = subjectInput;
        let subjectPlanState = null;
        const priorOnState = config.onState;
        config.onState = value => { if (subjectPlanState === null && object(value?.canonicalGraph)) subjectPlanState = value; priorOnState?.(value); };
        try {
          const subjectOutcomeResult = await measure('executeCircuitSubject', () => executeDeclaredCapability(
            { capabilityId: DECLARED_GRAPH_RUNNER }, subjectGraph, config));
          subjectPlan = subjectPlanState;
          subjectOutcome = subjectOutcomeResult ?? null;
        } finally { config.onState = priorOnState; }
      }
    }
    return executedTestimonyRequest(declaredRequest.contractId, request.subject, selectedScenarioId, subjectOutcome, subjectPlan);
  };
  // The read input is the declared selection the reader's own request contract
  // names: the subject field the operation declares, a query for find, a
  // namespace for a listing, the canonical command input under the read's own
  // member, and the operation's declared input projection. The subject is never
  // an execution input.
  let input;
  if (readerCapability) {
    const declared = await buildDeclaredRequest(undefined, undefined);
    input = declared ?? declaredReaderInput(requestSpec, request, view, selection, selectedScenarioId);
  } else if (suppliedGraphInput(request.input)) input = structuredClone(request.input);
  // The binding and admission gate execution only: a declared compile-only stop
  // returns the compiled plan before any cell runs, and the compiled graph and
  // its digest are a function of the declared sources, never the invocation
  // input (U12), so the compile-only path keeps the parsed input verbatim.
  else input = canonicalInputValue(bundle.graphSource, cli.input, request.inputType, request.input,
    { bindDeclaredInput: stopWhenStateMember === undefined });
  // A graph source supplied as the invocation input is the authority handed to
  // the kernel; otherwise the selected capability's declared graph is read from
  // the estate view and the invocation input is threaded through it. The
  // assembled carrier is identical either way.
  const suppliedGraph = suppliedGraphInput(input);
  let graphSource;
  if (readerCapability) {
    if (!bundle.graphSource) throw new Error('DECLARED_GRAPH_SOURCE_MISSING:' + declaredCapabilityId);
    graphSource = structuredClone(bundle.graphSource);
    graphSource.input = input;
  } else if (suppliedGraph) graphSource = structuredClone(input);
  else {
    if (!bundle.graphSource) throw new Error('DECLARED_GRAPH_SOURCE_MISSING:' + selection.capabilityId);
    graphSource = structuredClone(bundle.graphSource);
    graphSource.input = input;
  }
  // The canonical graph carries declared configuration exactly as declared:
  // a host-rooted vault locator (`%LOCALAPPDATA%\sfx\vault`) resolves only
  // when a provider realizes it, never before compile.
  // The display projection is declared on the capability's CLI interface, which
  // travels with the graph source's interface authority. The bundle may not carry
  // it now that the boot read uses the estate views.
  const display = graphSource?.interfaceAuthority?.interfaces?.find(entry => entry.kind === 'cli')?.configuration?.display
    ?? cli.display ?? null;
  const outputExperience = resolveOutput({ ...(outputContext ?? { envelope: true }),
    displayRequested: request.display === true,
    displayAvailable: !!display?.transformationId && (graphSource.semanticTransformations ?? []).some(item => item?.id === display.transformationId),
    formatRequested: request.format != null });
  // Observation carries no drilldown code. Every invocation captures the
  // compiled plan from the running carrier: the declared display projection and
  // the declared observation projection both join planned topology against
  // testimony. The plan is read from the onState seam; nothing is re-compiled.
  let plan = null;
  let planAltitudeByCellId = null;
  let capturedRecordFailure = null;
  // The invocation instance's own root as its facts will stamp it: the carried
  // root for a request-named nested child, otherwise the captured canonical
  // graph's run default root. It stays null while the runtime holds no root;
  // a root is never synthesized from declared sources.
  let instanceRootExecutionId = rootExecutionId ?? null;
  const capturePlan = value => {
    if (plan !== null || !object(value) || !object(value.canonicalGraph)) return;
    plan = value;
    if (instanceRootExecutionId === null) instanceRootExecutionId = 'execution:' + value.canonicalGraph.graphId;
    planAltitudeByCellId = new Map((value.canonicalGraph.cells ?? []).map(cell => [cell.cellId, cell.altitude]));
    // The direct invocation's admission capture rides immediately before the
    // graph-capture observation - the same seam and record shape the boot
    // emits at. The process surface holds no authenticated client and no
    // caller-supplied label, so the ingress classification is authored
    // UNKNOWN with its basis; where this command verified a trusted context,
    // the decision's validated session rides beside it as a grouping-only
    // correlation fact. A nested child (a carrier call that declares a child
    // root) holds no process-ingress evidence.
    if (directInvocation) {
      try {
        for (const fact of rootAdmissionFacts(value.canonicalGraph,
          { rootExecutionId, trustedDecision: config.trustedDecision })) observe(fact);
      } catch { /* Admission observation is not execution authority. */ }
    }
    // The declared public circuit record travels the observation channel once,
    // at plan capture: after compile and before execution. An invocation emits
    // it for the capability it executes; a declared read serves its reader and
    // emits none. A canonical graph the record cannot be built from is kept
    // and fails the delivery once the carrier returns (the carrier's state
    // seam does not propagate), so it is never dropped silently.
    if (execution === 'invocation') {
      try { observe(executionGraphCapturedRecord(value.canonicalGraph, value.canonicalGraphDigest,
        rootExecutionId ?? ('execution:' + value.canonicalGraph.graphId))); }
      catch (error) { capturedRecordFailure = error; }
    }
  };
  // The observation stream is the declared testimony. The altitude vocabulary is
  // the interface's declared readings' altitude union; the requested altitudes
  // are admitted against it where the interface declares one. The sink forwards
  // the testimony whose altitude is selected and adds the emission time; every
  // entry, address, admission and timing it publishes is a declared field. No
  // cell id is parsed and no address is composed here.
  let selectedAltitudes = null;
  let coversAllAltitudes = false;
  const updateAltitudeCoverage = () => {
    const altitudes = [...(planAltitudeByCellId?.values() ?? [])];
    coversAllAltitudes = altitudes.length > 0 && altitudes.every(altitude => selectedAltitudes.has(altitude));
  };
  if (requestSpec.observationAltitudes === true) {
    const declaredReadings = Array.isArray(cli.readings) ? cli.readings : [];
    const vocabulary = new Set(declaredReadings.flatMap(entry => Array.isArray(entry?.altitudes) ? entry.altitudes : []));
    if (vocabulary.size > 0 && request.observationAltitudes !== undefined
      && !request.observationAltitudes.every(altitude => vocabulary.has(altitude)))
      throw new Error('CAPABILITY_OBSERVATION_ALTITUDE_NOT_OFFERED');
    selectedAltitudes = new Set(request.observationAltitudes ?? [...vocabulary]);
    config.onTestimony = testimony => {
      try {
        const type = testimony?.testimonyType;
        if (type === 'cell-execution-testimony.v1') {
          if (!selectedAltitudes.has(testimony.cellAltitude)) return;
        } else if (type === 'edge-execution-testimony.v1') {
          if (!coversAllAltitudes && !selectedAltitudes.has(planAltitudeByCellId?.get(testimony.destinationCellId))) return;
        } else return;
        observe({ ...testimony, observedAt: new Date().toISOString() });
      } catch { /* Testimony is not execution authority. */ }
    };
    config.onState = value => { capturePlan(value); updateAltitudeCoverage(); };
  } else {
    config.onState = capturePlan;
  }
  const outcome = await measure('executeDeclaredGraph', () => executeDeclaredCapability({ capabilityId: DECLARED_GRAPH_RUNNER }, graphSource,
    stopWhenStateMember === undefined ? config
      : { ...config, stopWhen: state => object(state) && object(state[stopWhenStateMember]) }));
  // The declared stop (`stopWhen.stateMember` on the operation row): the carrier
  // returned once the running state carried the declared member, so no later
  // operation ran and no provider executed. The output is the compiled circuit
  // itself. A plan that did not compile is a failure, never an empty or
  // substitute circuit.
  if (stopWhenStateMember !== undefined) {
    const compiled = object(outcome) ? outcome : null;
    const planGraph = compiled?.[stopWhenStateMember];
    const planDigest = compiled?.canonicalGraphDigest;
    if (!object(planGraph) || typeof planDigest !== 'string' || planDigest.length === 0)
      throw new Error('CAPABILITY_PLAN_NOT_COMPILED');
    return { disposition: 'terminated',
      outcome: { capabilityId: selection.capabilityId, scenarioId: selected.scenario_id,
        result: executionGraphCapturedRecord(planGraph, planDigest), evidence: {} } };
  }
  if (capturedRecordFailure !== null) throw capturedRecordFailure;
  // A failed read is the domain failure the declared read raised, not an
  // outcome a caller should inspect: the delivery fails with its message.
  if (readerCapability && (outcome?.disposition === 'failed' || outcome?.code === 'CELL_EXECUTION_FAILED')) {
    const serialized = JSON.stringify(outcome);
    const message = outcome.error?.message ?? outcome.message ?? outcome.errorCode ?? outcome.error?.code
      ?? /"message":"([^"]+)"/.exec(serialized)?.[1] ?? 'DECLARED_READ_FAILED';
    throw new Error(String(message));
  }
  // The declared display projection. The interface names the transformation and
  // the declared expression builds the display document from the carrier,
  // declared authority and testimony. Observation always asks for the display,
  // invocation asks with --display, and a reader operation's declared display is
  // its reading. The reading is the scope field the declared CLI configuration
  // selects from the requested altitudes; the carrier only forwards them.
  let displayProjection = null;
  if (display?.transformationId && (readerCapability !== undefined || requestSpec.observationAltitudes === true || request.display === true)) {
    const displaySpan = beginSpan("display-projection");
    try {
      const transformation = (graphSource.semanticTransformations ?? []).find(entry => entry?.id === display.transformationId);
      if (transformation) {
        const evaluateExpression = suppliedEvaluateExpression ?? await loadExpressionEvaluator(sdaRoot);
        const reading = deriveReading(cli.readings, request.observationAltitudes);
        displayProjection = { document: evaluateExpression(transformation.expression, {
          selection, selected, scenarioInput: input, rootExecutionId, authority: graphSource,
          plan, execution: outcome, reading, ...(readerCapability === undefined ? {} : { view }) }), as: display.as ?? 'json' };
      }
    } finally { displaySpan?.close(); }
  }
  // The declared observation projection: the planned-versus-observed overlay and
  // the observed story are declared authority (read-observation-projection). It
  // consumes the compiled plan, the declared execution authority rows and the
  // kernel testimony, and joins them on the declared semantic address; the boot
  // parses no id, composes no address and holds no ordering rule.
  let observationProjection = null;
  if (requestSpec.observationAltitudes === true && outputExperience.materialize.observationProjection) {
    const projectionSpan = beginSpan("observation-projection");
    try {
      const projectionBundle = await readSelectedAuthority({ capabilityId: 'read-observation-projection' },
        { retainObjects: false, documents: false });
      const projectionSource = structuredClone(projectionBundle.graphSource);
      projectionSource.input = { contractId: 'observation-projection-request.v1', payload: {
        capabilityId: selection.capabilityId, scenarioId: selected.scenario_id,
        graphId: plan?.canonicalGraph?.graphId ?? null,
        canonicalGraphDigest: plan?.canonicalGraphDigest ?? outcome?.canonicalGraphDigest ?? null,
        observedPathDigest: outcome?.observedPathDigest ?? null,
        plan: { canonicalGraph: plan?.canonicalGraph ?? null },
        scenarios: graphSource.scenarios ?? [], executionAuthorities: graphSource.executionAuthorities ?? [],
        cellTestimony: outcome?.cellTestimony ?? [], edgeTestimony: outcome?.edgeTestimony ?? [] } };
      const projection = await executeDeclaredCapability({ capabilityId: DECLARED_GRAPH_RUNNER }, projectionSource,
        { ...config, onTestimony: undefined, onState: undefined });
      if (projection?.disposition === 'failed' || projection?.code === 'CELL_EXECUTION_FAILED')
        throw new Error(projection?.error?.message ?? 'OBSERVATION_PROJECTION_FAILED');
      observationProjection = projection?.outcome ?? null;
    } finally { projectionSpan?.close(); }
  } else if (requestSpec.observationAltitudes === true) {
    beginSpan('observation-projection:deferred')?.close();
  }
  // A named observation format selects a declared presentation: the operation
  // of that name declares the reader that serves it, and that reader is served
  // over this observation's own captured plan and testimony without executing
  // the subject again. The declared frames are the presentation; the domain
  // payload is never substituted for it.
  let circuitView = null;
  if (execution === 'invocation' && request.format !== undefined
    && namedPresentationOperation(commandOperations, request.format) !== undefined) {
    const presentationSpec = commandOperations.operations[request.format];
    const presentationReader = declaredReader(presentationSpec, request.format);
    const presentationBundle = await readSelectedAuthority({ capabilityId: presentationReader },
      { retainObjects: false, documents: false });
    if (!presentationBundle.graphSource) throw new Error('DECLARED_GRAPH_SOURCE_MISSING:' + presentationReader);
    const presentationSource = structuredClone(presentationBundle.graphSource);
    // The named operation's declared request contract is served over this
    // observation's own captured plan and testimony; a named operation with no
    // declared request serves its declared reader input instead.
    if (object(presentationSpec.request)) {
      if (typeof presentationSpec.request.contractId !== 'string')
        throw new Error('CAPABILITY_READER_REQUEST_CONTRACT_NOT_DECLARED:' + String(presentationReader));
      presentationSource.input = executedTestimonyRequest(presentationSpec.request.contractId, selection.capabilityId,
        selectedScenarioId, outcome, plan);
    } else {
      presentationSource.input = declaredReaderInput(presentationSpec,
        { object: presentationSpec.object, verb: presentationSpec.verb ?? request.format, subject: selection.capabilityId },
        request.format, selection, selectedScenarioId);
    }
    const presentationOutcome = await measure('executeObservationPresentation', () => executeDeclaredCapability(
      { capabilityId: DECLARED_GRAPH_RUNNER }, presentationSource, { ...config, onTestimony: undefined, onState: undefined }));
    if (presentationOutcome?.disposition === 'failed' || presentationOutcome?.code === 'CELL_EXECUTION_FAILED') {
      const serialized = JSON.stringify(presentationOutcome);
      throw new Error(presentationOutcome.error?.message ?? presentationOutcome.message
        ?? /"message":"([^"]+)"/.exec(serialized)?.[1] ?? 'DECLARED_PRESENTATION_FAILED');
    }
    const presentationCli = readCliConfiguration(presentationBundle);
    const presentationDisplay = presentationSource.interfaceAuthority?.interfaces?.find(entry => entry.kind === 'cli')
      ?.configuration?.display ?? presentationCli.display ?? null;
    if (presentationDisplay?.transformationId) {
      const transformation = (presentationSource.semanticTransformations ?? []).find(
        entry => entry?.id === presentationDisplay.transformationId);
      if (transformation) {
        const evaluateExpression = suppliedEvaluateExpression ?? await loadExpressionEvaluator(sdaRoot);
        displayProjection = { document: evaluateExpression(transformation.expression, {
          selection, selected, scenarioInput: presentationSource.input, authority: presentationSource,
          plan: null, execution: presentationOutcome, reading: 'default', view: request.format }),
          as: presentationDisplay.as ?? 'json' };
      }
    }
    circuitView = presentationOutcome?.outcome ?? null;
  }
  const observedPathDigest = requestSpec.observationAltitudes === true && typeof outcome?.observedPathDigest === 'string'
    ? outcome.observedPathDigest : undefined;
  // The invocation's declared outcome is resolved and assembled: the delivery
  // result below is what the caller receives. The return fact rides the
  // observation channel once, at this resolution and nowhere else, for the
  // invocation itself. The declared compile-only stop returned above before
  // any outcome resolved, a declared read serves its reader and is inspection
  // rather than an admitted instance, and every failure path above threw - so
  // no return fact exists for an invocation that never resolved its outcome.
  // Process exit, idle time and disconnection have no path to this fact, and
  // a missing fact establishes nothing about completion, failure or
  // inactivity. The fact carries only the members this instance genuinely
  // holds; its absent members stay absent, never synthesized.
  if (directInvocation) {
    const returnFact = outcomeReturnedFact(outcome, instanceRootExecutionId);
    if (returnFact !== null) observe(returnFact);
  }
  return { disposition: 'terminated',
    outcome: { capabilityId: request.object === 'provider' && readerCapability !== undefined ? readerCapability : selection.capabilityId,
      scenarioId: selected.scenario_id, result: outcome, executions: [], observations: [],
      ...(request.object === 'provider' && request.subject !== undefined ? { providerId: request.subject } : {}),
      ...(readerCapability !== undefined && Array.isArray(requestSpec.views) ? { view } : {}),
      ...(displayProjection ? { display: displayProjection } : display ? { display } : {}),
      ...(observationProjection ? { overlay: observationProjection.overlay, story: observationProjection.story } : {}),
      ...(circuitView !== null ? { circuitView } : {}),
      ...(observedPathDigest !== undefined ? { observedPathDigest } : {}),
      evidence: { timings, authoritySource: 'DATABASE', bodyStorage: 'NOT_REQUESTED', managedAdmission: 'NOT_REQUESTED',
        outputExperience, snapshotId: bundle.authority.snapshotId, projectionDigest: bundle.authority.projectionDigest,
        viewDefinitionDigest: bundle.authority.viewDefinitionDigest, authorities: authoritiesSince(readQuery, authoritiesFrom),
        ...(observedPathDigest !== undefined ? { observedPathDigest } : {}) } } };
}
