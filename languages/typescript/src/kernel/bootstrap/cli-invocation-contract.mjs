import Ajv2020 from 'ajv/dist/2020.js';
import { contentBytes, createDeclaredReads } from './declared-read-port.mjs';
import { declarationsFor } from './declaration-cache.mjs';
import { evaluateExpression } from '../../../runtimes/node/semantic-transformation-evaluator.mjs';

// The CLI invocation contract is declared authority, resolved from its retained
// row through the same declared `provider-authority` read the operation
// vocabulary uses. The contract carries the request shape as an admitted JSON
// Schema and the vocabularies the entry path applies before a selected
// operation row is consulted; this module holds no vocabulary of its own. A
// new vocabulary value or shape is a contract edit, never a language change.
export const CLI_INVOCATION_CONTRACT_AUTHORITY_ID = 'sda-kernel-cli-invocation-contract.v1';
export const CLI_INVOCATION_CONTRACT_READ_ID = 'provider-authority';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

const requiredMembers = ['deliveryType', 'deliveryMembers', 'requestSchemaId', 'requestSchema',
  'operationSchemaId', 'operationSchema', 'resolution',
  'operationsAuthorityId', 'requestFields', 'inputTypes', 'observationAltitudes',
  'defaultObservationAltitudes', 'traceObservationAltitudes', 'formatStyles', 'identityPatterns'];
const requiredArrays = ['deliveryMembers', 'requestFields', 'inputTypes', 'observationAltitudes',
  'defaultObservationAltitudes', 'traceObservationAltitudes', 'formatStyles'];

// The admitted contract document: every member the carrier applies is declared
// (python contract_document, java contractDocument, csharp Document).
export function contractDocument(authority) {
  if (!object(authority)) throw new Error('CLI_INVOCATION_CONTRACT_NOT_DECLARED:' + CLI_INVOCATION_CONTRACT_AUTHORITY_ID);
  for (const member of requiredMembers) {
    if (authority[member] === undefined || authority[member] === null)
      throw new Error('CLI_INVOCATION_CONTRACT_MALFORMED:' + member);
  }
  for (const member of requiredArrays) {
    if (!Array.isArray(authority[member]) || authority[member].length === 0)
      throw new Error('CLI_INVOCATION_CONTRACT_MALFORMED:' + member);
  }
  if (!object(authority.requestSchema) || Object.keys(authority.requestSchema).length === 0)
    throw new Error('CLI_INVOCATION_CONTRACT_MALFORMED:requestSchema');
  if (!object(authority.operationSchema) || Object.keys(authority.operationSchema).length === 0)
    throw new Error('CLI_INVOCATION_CONTRACT_MALFORMED:operationSchema');
  if (!object(authority.transport) || !object(authority.transport.envelopeIdSchema)
    || ['deliveryType', 'observationMember', 'envelopeIdMember'].some(member => typeof authority.transport[member] !== 'string'))
    throw new Error('CLI_INVOCATION_CONTRACT_MALFORMED:transport');
  if (!object(authority.resolution?.resolveOperation) || !object(authority.resolution?.admitRequest))
    throw new Error('CLI_INVOCATION_CONTRACT_MALFORMED:resolution');
  if (!object(authority.observationTelemetry) || typeof authority.observationTelemetry.operation !== 'string'
    || !object(authority.observationTelemetry.request))
    throw new Error('CLI_INVOCATION_CONTRACT_MALFORMED:observationTelemetry');
  if (!object(authority.identityPatterns) || Object.keys(authority.identityPatterns).length === 0)
    throw new Error('CLI_INVOCATION_CONTRACT_MALFORMED:identityPatterns');
  return Object.freeze({ ...authority });
}

async function readCliInvocationContract(dataAccess) {
  const result = await dataAccess.read(CLI_INVOCATION_CONTRACT_READ_ID,
    { authorityId: CLI_INVOCATION_CONTRACT_AUTHORITY_ID }, { retainObjects: false, rowLimit: 10 });
  const record = result?.recordsets?.[0]?.[0];
  if (record === undefined) throw new Error('CLI_INVOCATION_CONTRACT_NOT_DECLARED:' + CLI_INVOCATION_CONTRACT_AUTHORITY_ID);
  let document;
  try { document = JSON.parse(contentBytes(record.content_bytes).toString('utf8')); }
  catch { throw new Error('CLI_INVOCATION_CONTRACT_MALFORMED:' + CLI_INVOCATION_CONTRACT_AUTHORITY_ID); }
  return contractDocument(document);
}

// Resolve the declared CLI invocation contract. A caller that owns the pinned
// read session supplies `readQuery` (or an already created `dataAccess`
// surface); the preflight and conformance hosts may supply
// `cliInvocationContract` directly. The result is shared by every command in
// that session.
export async function loadCliInvocationContract(context = {}) {
  if (context.cliInvocationContract !== undefined) return contractDocument(context.cliInvocationContract);
  const dataAccess = context.dataAccess && typeof context.dataAccess.read === 'function' ? context.dataAccess : undefined;
  if (dataAccess === undefined && typeof context.readQuery !== 'function')
    throw new Error('CLI_INVOCATION_CONTRACT_NOT_DECLARED:' + CLI_INVOCATION_CONTRACT_AUTHORITY_ID);
  // A declaration like the vocabulary: once per generation and pin.
  return declarationsFor(context.readQuery ?? dataAccess).resolve(
    { read: 'cli-invocation-contract', authorityId: CLI_INVOCATION_CONTRACT_AUTHORITY_ID },
    async () => readCliInvocationContract(dataAccess ?? createDeclaredReads({ query: context.readQuery })),
    contract => contractDocument(structuredClone(contract)));
}

// The request shape is the contract's own admitted JSON Schema: the schema
// engine is the native mechanic, the shape is declared data. A request outside
// the admitted shape carries the carrier's existing refusal code so every
// target keeps the same delivered disposition.
const requestValidators = new WeakMap();
function requestValidator(cliInvocationContract) {
  let validator = requestValidators.get(cliInvocationContract);
  if (validator === undefined) {
    validator = new Ajv2020({ strict: false, allErrors: false }).compile(cliInvocationContract.requestSchema);
    requestValidators.set(cliInvocationContract, validator);
  }
  return validator;
}

export function admitCliInvocationRequest(request, cliInvocationContract) {
  if (!requestValidator(cliInvocationContract)(request)) throw new Error('DATABASE_COMMAND_REJECTED');
  return request;
}

// The delivery's observation member is admitted against the contract's own
// delivery observation schema; a member outside it is a malformed envelope.
const deliveryObservationValidators = new WeakMap();
export function admitCliDeliveryObservation(member, cliInvocationContract) {
  let validator = deliveryObservationValidators.get(cliInvocationContract);
  if (validator === undefined) {
    if (!object(cliInvocationContract.deliveryObservationSchema))
      throw new Error('CLI_INVOCATION_CONTRACT_MALFORMED:deliveryObservationSchema');
    validator = new Ajv2020({ strict: false, allErrors: false }).compile(cliInvocationContract.deliveryObservationSchema);
    deliveryObservationValidators.set(cliInvocationContract, validator);
  }
  if (!validator(member)) throw new Error('DELIVERY_PROTOCOL_REJECTED');
  return member;
}

// The operation authority document is admitted against the contract's own
// operation schema: the declared row vocabulary is shape-checked before any row
// is consulted, so a malformed vocabulary fails closed as authority, not as an
// incidental command rejection.
const operationValidators = new WeakMap();
export function admitCommandOperations(commandOperations, cliInvocationContract) {
  let validator = operationValidators.get(cliInvocationContract);
  if (validator === undefined) {
    validator = new Ajv2020({ strict: false, allErrors: false }).compile(cliInvocationContract.operationSchema);
    operationValidators.set(cliInvocationContract, validator);
  }
  if (!validator(commandOperations)) throw new Error('COMMAND_OPERATIONS_AUTHORITY_MALFORMED');
  return commandOperations;
}

// The declared operation resolution: the contract's expression selects the
// operation entry for the requested (object, verb) from the declared vocabulary.
// The selection is data; the shared transformation engine is the only
// interpreter. The entry's key and row are returned; no caller scans or branches.
export function resolveDeclaredOperation(commandOperations, request, cliInvocationContract) {
  if (!object(cliInvocationContract?.resolution?.resolveOperation))
    throw new Error('CLI_INVOCATION_CONTRACT_NOT_DECLARED:resolution');
  const found = evaluateExpression(cliInvocationContract.resolution.resolveOperation,
    { operations: commandOperations?.operations ?? {}, request: object(request) ? request : null });
  return object(found) ? found : undefined;
}

// The declared request admission: the contract's expression yields the refusal
// code of the first rule the request breaks, or null. The rules are data; the
// shared transformation engine is the only interpreter.
export function declaredRequestRefusal(envelope, request, spec, commandOperations, cliInvocationContract) {
  const refusal = evaluateExpression(cliInvocationContract.resolution.admitRequest, {
    request, spec, vocabulary: commandOperations, contract: cliInvocationContract,
    operation: typeof envelope?.operation === 'string' ? envelope.operation : null
  });
  return typeof refusal === 'string' ? refusal : null;
}

// The delivery the carrier sends to resolve the declared observation telemetry.
export function declaredTelemetryEnvelope(cliInvocationContract) {
  return { deliveryType: cliInvocationContract.deliveryType, operation: cliInvocationContract.observationTelemetry.operation,
    request: structuredClone(cliInvocationContract.observationTelemetry.request) };
}

// The declared vocabularies the entry applies. Values are compared against the
// contract's own members; this module never restates them.
// The contract's document rendering styles (python is_format_style, java
// isFormatStyle, csharp IsFormatStyle).
export const declaredFormatStyle = (name, cliInvocationContract) =>
  typeof name === 'string' && cliInvocationContract.formatStyles.includes(name);
export const declaredInputTypeOffered = (value, cliInvocationContract) =>
  cliInvocationContract.inputTypes.includes(value);

export const declaredObservationAltitudesOffered = (altitudes, cliInvocationContract) =>
  Array.isArray(altitudes) && altitudes.every(altitude => cliInvocationContract.observationAltitudes.includes(altitude));

// The declared identity expression for an addressed object. An object the
// contract does not name is admitted by the declared capability expression.
export function declaredIdentity(cliInvocationContract, objectName) {
  const declared = cliInvocationContract.identityPatterns[objectName] ?? cliInvocationContract.identityPatterns.capability;
  return declared instanceof RegExp ? declared : new RegExp(declared);
}

// Whether the declared identity expression for an addressed object admits a
// value: the entry's subject admission, as a JSON answer. Only a string is an
// identity.
export function declaredIdentityAdmitted(cliInvocationContract, objectName, value) {
  return typeof value === 'string' && declaredIdentity(cliInvocationContract, objectName).test(value);
}
