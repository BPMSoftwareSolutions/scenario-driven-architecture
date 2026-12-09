#!/usr/bin/env node
import { CommandTimeline, timingEnabled, beginSpan, timed } from './command-timeline.mjs';
import { DELIVERY_TYPE } from './delivery-transport.mjs';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { readKernelBootConfiguration, readRuntimeConfiguration } from './runtime-configuration.mjs';
import { readAuthority } from './authority-read.mjs';
import { bindDeclarations, declarationsFor, processDeclarationCache } from './declaration-cache.mjs';
import { restrictMemoryProcess } from './process-restriction.mjs';
import { executeDatabaseCommand, createObservationFilter, declaredOperation, loadCommandOperations } from './command-carrier.mjs';
import { declaredIdentityAdmitted, declaredInputTypeOffered, declaredObservationAltitudesOffered, declaredTelemetryEnvelope,
  loadCliInvocationContract }
  from './cli-invocation-contract.mjs';
import { emitDisplay, observationLine, createStreamClock } from './display-output.mjs';
import { runProject } from './project.mjs';
import { runResidentDelivery } from './resident-delivery.mjs';
import { resolveHostSession } from './host-session.mjs';
import { admitDeliveryObservation } from './delivery-observation.mjs';
import { createObservationChannel, descriptorWriter } from './observation-channel.mjs';
import { processCredentials } from './released-credentials.mjs';
import { createDeclaredReads, resolveDeclaredReadPort, withDeclaredReads } from './declared-read-port.mjs';

// The CLI invocation vocabulary and identity expressions are declared authority
// (cli-invocation-contract.v1); the entry holds none of them.
//
// The default delivery bound and the standard-input byte bound are
// pre-authority boot bounds: they must be known before any authority read, so
// they remain resolver-floor constants rather than declared vocabulary. The
// recorded acceptance's agent-lane invocation is a live governed model exchange
// and must not be bounded more tightly than the boot's own request timeout.
const DEFAULT_TIMEOUT_MS = 600_000;
const MAXIMUM_STANDARD_INPUT_BYTES = 8 * 1024 * 1024;

export class KernelCarrierError extends Error {
  constructor(code, message, exitCode = 4, details = undefined) {
    super(message);
    this.name = 'KernelCarrierError';
    this.code = code;
    this.exitCode = exitCode;
    this.details = details;
  }
}

const record = error => ({
  code: error.code ?? 'SIDEFX_FAILURE',
  message: error.message,
  ...(error.details === undefined ? {} : { details: error.details }),
});

const helpHeader = `SideFX kernel entry
Invoke a declared capability with no terminal required: the kernel owns the
carrier (arguments, input, streams, exit disposition) and interprets the
declared graph.

`;

const helpOptions = `Options:
  --config FILE      Kernel boot configuration file (default: the kernel's own boot config)
  --stdin-envelope   Read the closed sfx-command-delivery.v1 envelope from standard input
  --resident-envelopes  Serve closed sfx-command-delivery.v1 envelopes from standard input, one per line
  --input VALUE      Canonical JSON, @file.json, or - for standard input
  --input-type NAME  Type of a raw input scalar: json (default), text, number, boolean
  --display          Apply the capability's declared display projection
  --namespace NAME   Namespace the declared capability is selected in
  --as VIEW          Selectable view: meaning (default) or circuit
  --format NAME      Declared presentation: text (default) or markdown
  --query VALUE      Search query for find
  --scenario NAME    Select a declared scenario
  --workspace DIR    Projection workspace: the declared documents are staged there
  --targets NAMES    Comma-separated projection targets (node, python, csharp)
  --full-mechanics   Require every canonical cell's platform mechanic to be bound
  --codegen-pattern TYPE  Render that execution pattern type in codegen mode (repeatable)
  --observation-altitude NAME  Stream only the named semantic altitude (repeatable:
                     scenario, mechanic, provider, physical); observe only
  --trace            Select every observation altitude; observe only
  --json             Canonical JSON on standard output
  --timeout MS       Delivery timeout in milliseconds (default 600000)
  --help, -h         Show this help

The declared observation carrier (SIDEFX_OBSERVE=1) streams SFX_OBSERVATION
<json> lines on standard error. Exit 0 means delivery completed; inspect the
returned domain disposition. Exit 2: usage/input. Exit 3: not offered by the
estate. Exit 4: delivery/integrity.
`;

// Render the carrier surface from the declared operation vocabulary. Every
// operation line is a declared row; the entry contributes only the framing. A
// caller whose estate is unreachable renders the option surface alone rather
// than a second, hand-kept operation table.
export function renderHelp(commandOperations) {
  const lines = [helpHeader.replace(/\n$/, ''), ''];
  const operations = commandOperations?.operations;
  if (operations !== null && typeof operations === 'object' && !Array.isArray(operations) && Object.keys(operations).length > 0) {
    for (const [key, spec] of Object.entries(operations)) {
      if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) continue;
      const objectName = typeof spec.object === 'string' ? spec.object : key;
      const verb = typeof spec.verb === 'string' ? spec.verb : key;
      let line = `  <entry> ${objectName} ${verb}`;
      if (spec.subject === true) line += ' <identity>';
      if (spec.query === true) line += ' <query>';
      lines.push(line + ' [options]');
    }
  } else {
    lines.push('  (the declared operation vocabulary is not reachable; options below)');
  }
  lines.push('  <entry> --stdin-envelope [--config FILE] [--timeout MS]');
  lines.push('  <entry> --resident-envelopes [--config FILE] [--timeout MS]');
  lines.push('');
  return lines.join('\n') + helpOptions;
}

// Help has no delivery session, so it reads the declared vocabulary on its own.
// Human commands resolve grammar inside their delivery session below; closed
// envelopes also resolve the vocabulary inside that same pinned session.
async function loadCommandOperationsForEntry(configPath) {
  return timed("command-vocabulary", async () => {
  const config = configPath === undefined ? readKernelBootConfiguration() : await readRuntimeConfiguration(path.resolve(configPath));
  const declaredRead = await resolveDeclaredReadPort(config);
  return await withDeclaredReads(declaredRead, readQuery => loadCommandOperations({ readQuery }));
  });
}

const CARRIER_OPTIONS = Object.freeze({
  config: { type: 'string' }, 'stdin-envelope': { type: 'boolean' }, 'resident-envelopes': { type: 'boolean' },
  input: { type: 'string' }, 'input-type': { type: 'string' },
  display: { type: 'boolean' }, namespace: { type: 'string' },
  as: { type: 'string' }, format: { type: 'string' }, query: { type: 'string' }, scenario: { type: 'string' },
  workspace: { type: 'string' }, targets: { type: 'string' }, 'full-mechanics': { type: 'boolean' },
  'codegen-pattern': { type: 'string', multiple: true },
  'observation-altitude': { type: 'string', multiple: true },
  trace: { type: 'boolean' }, json: { type: 'boolean' }, timeout: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
});

// The usage refusal every kernel's carrier reports, named by the token that
// broke the option surface: an option the carrier does not offer, or a value
// option with no value.
function usageRefusal(argv, error) {
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (token === '--') break;
    if (!token.startsWith('-') || token === '-') continue;
    const [option, inline] = token.startsWith('--') ? [token.split('=')[0], token.includes('=')] : [token, false];
    const declared = option.startsWith('--') ? CARRIER_OPTIONS[option.slice(2)]
      : Object.values(CARRIER_OPTIONS).find(candidate => `-${candidate.short}` === option);
    if (declared === undefined) return `Unknown option ${option}.`;
    if (declared.type === 'string' && !inline) {
      if (index + 1 >= argv.length) return `Option ${option} requires a value.`;
      index++;
    }
  }
  return error.message;
}

function parseCarrierOptions(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, strict: true, options: CARRIER_OPTIONS });
  } catch (error) {
    throw new KernelCarrierError('USAGE_ERROR', usageRefusal(argv, error), 2);
  }
  return parsed;
}

// The carrier grammar over a declared operation vocabulary and CLI invocation
// contract: the entry every kernel offers (python parse_carrier, java
// parseCarrier, csharp ParseCarrier). The entry itself resolves the vocabulary
// inside its delivery; this takes it as data.
export function parseDeclaredCarrier(argv, commandOperations, cliInvocationContract) {
  if (commandOperations === null || typeof commandOperations !== 'object' || commandOperations.operations === null
    || typeof commandOperations.operations !== 'object' || Array.isArray(commandOperations.operations)) {
    throw new KernelCarrierError('COMMAND_OPERATIONS_AUTHORITY_NOT_RESOLVED', 'The declared operation vocabulary is absent.', 2);
  }
  return parseCarrier(argv, async () => commandOperations, parseCarrierOptions(argv), cliInvocationContract);
}

async function parseCarrier(argv, resolveCommandOperations, parsed = parseCarrierOptions(argv), cliInvocationContract) {
  const { values, positionals } = parsed;
  if (values.help) return { values, help: true };
  if (values['stdin-envelope'] === true && values['resident-envelopes'] === true) {
    throw new KernelCarrierError('USAGE_ERROR', '--stdin-envelope and --resident-envelopes are mutually exclusive.', 2);
  }
  if (values['resident-envelopes'] === true) {
    if (positionals.length > 0) throw new KernelCarrierError('USAGE_ERROR', '--resident-envelopes carries the envelopes; no positional operands are accepted.', 2);
    if (values.timeout !== undefined) validateTimeout(values.timeout);
    return { values, resident: true };
  }
  if (values['stdin-envelope'] === true) {
    if (positionals.length > 0) throw new KernelCarrierError('USAGE_ERROR', '--stdin-envelope carries the command; no positional operands are accepted.', 2);
    if (values.timeout !== undefined) validateTimeout(values.timeout);
    return { values, envelope: true };
  }
  if (positionals.length === 0) return { values, help: true };
  if (values.timeout !== undefined) validateTimeout(values.timeout);
  if (values['input-type'] !== undefined && !declaredInputTypeOffered(values['input-type'], cliInvocationContract)) {
    throw new KernelCarrierError('USAGE_ERROR',
      `--input-type must be ${declaredAlternatives(cliInvocationContract.inputTypes)}.`, 2);
  }
  // The operation vocabulary is the database's declared authority; the grammar
  // is built from it, never from a table carried here.
  const commandOperations = await resolveCommandOperations(values.config);
  const [object, verb, ...operands] = positionals;
  if (verb === undefined) throw new KernelCarrierError('COMMAND_REJECTED', 'A command operand is required. Run --help.', 2);
  // The entity and operation are resolved by the contract's declared selection
  // over the operation vocabulary: a new entity is a row, not a grammar branch.
  // The projection lifecycle is served by the delivery and is not a declared
  // carrier row.
  const declared = verb === 'project' ? undefined
    : declaredOperation(commandOperations, { object, verb }, cliInvocationContract);
  const operation = verb === 'project' ? 'project' : declared?.key;
  const spec = verb === 'project' ? { object: 'capability', subject: true } : declared?.value;
  if (spec === undefined) {
    throw new KernelCarrierError('COMMAND_REJECTED', `Unknown operation ${object} ${verb}. Run --help.`, 2);
  }
  const request = { object, verb: spec.verb ?? operation };
  if (spec.subject) {
    if (operands.length !== 1 || !declaredIdentityAdmitted(cliInvocationContract, spec.object, operands[0])) {
      throw new KernelCarrierError('USAGE_ERROR', `Supply one ${spec.object} identity for ${object} ${verb}.`, 2);
    }
    request.subject = operands[0];
  } else if (spec.query) {
    if (operands.length === 0) throw new KernelCarrierError('USAGE_ERROR', `Supply a query for ${object} ${verb}.`, 2);
    request.query = operands.join(' ');
  } else if (operands.length > 0) {
    throw new KernelCarrierError('USAGE_ERROR', `${object} ${verb} takes no identity.`, 2);
  }
  for (const [field, value] of [['namespace', values.namespace], ['as', values.as], ['format', values.format],
    ['query', values.query && spec.query ? values.query : undefined], ['scenario', values.scenario], ['inputType', values['input-type']]]) {
    if (value !== undefined) request[field] = value;
  }
  if (verb === 'project') {
    if (values.workspace === undefined) throw new KernelCarrierError('USAGE_ERROR', 'capability project requires --workspace.', 2);
    request.workspace = values.workspace;
    if (values.targets !== undefined) request.targets = values.targets.split(',').filter(target => target.length > 0);
    if (values['full-mechanics'] !== undefined) request.fullMechanics = values['full-mechanics'];
    if (values['codegen-pattern'] !== undefined) request.codegenPatterns = values['codegen-pattern'];
  } else {
    if (values.workspace !== undefined || values.targets !== undefined || values['full-mechanics'] !== undefined
      || values['codegen-pattern'] !== undefined) throw new KernelCarrierError('OPTION_NOT_APPLICABLE', 'Projection options apply only to capability project.', 2);
    if (values.display !== undefined) request.display = values.display;
  }
  const isObservation = spec.observationAltitudes === true;
  if (values.trace === true && !isObservation) {
    throw new KernelCarrierError('OPTION_NOT_APPLICABLE', '--trace applies only to observation operations.', 2);
  }
  if (values['observation-altitude'] !== undefined && !isObservation) {
    throw new KernelCarrierError('OPTION_NOT_APPLICABLE',
      '--observation-altitude applies only to observation operations.', 2);
  }
  if (values['observation-altitude'] !== undefined
    && !declaredObservationAltitudesOffered(values['observation-altitude'], cliInvocationContract)) {
    throw new KernelCarrierError('OPTION_NOT_APPLICABLE',
      `--observation-altitude names a semantic altitude: ${cliInvocationContract.observationAltitudes.join(', ')}.`, 2);
  }
  if (isObservation) {
    request.observationAltitudes = values['observation-altitude'] === undefined
      ? [...(values.trace === true
        ? cliInvocationContract.traceObservationAltitudes : cliInvocationContract.defaultObservationAltitudes)]
      : values['observation-altitude'];
  }
  return { values, verb: operation, request, commandOperations };
}

function validateTimeout(value) {
  if (!/^\d+$/.test(value) || Number(value) <= 0 || Number(value) > 2_147_483_647) {
    throw new KernelCarrierError('INVALID_TIMEOUT', '--timeout must be a positive integer below 2147483648.', 2);
  }
}

// The declared vocabulary rendered as a human option list: `a, b or c`.
const declaredAlternatives = values => values.length === 1 ? values[0]
  : `${values.slice(0, -1).join(', ')} or ${values.at(-1)}`;

async function readStandardInput(stdin) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stdin) {
    size += Buffer.byteLength(chunk);
    if (size > MAXIMUM_STANDARD_INPUT_BYTES) {
      throw new KernelCarrierError('INPUT_TOO_LARGE', 'Standard input exceeds 8 MiB.', 2);
    }
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readInput(value, stdin) {
  if (value.startsWith('@')) return { text: await readFile(value.slice(1), 'utf8'), carried: true };
  if (value === '-') return { text: await readStandardInput(stdin), carried: true };
  return { text: value, carried: false };
}

function parseJsonInput(text) {
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch (error) { throw new KernelCarrierError('INPUT_JSON_REJECTED', `Input must be valid JSON: ${error.message}`, 2); }
}

async function canonicalInput(values, stdin) {
  if (values.input === undefined) return undefined;
  const { text, carried } = await readInput(values.input, stdin);
  const type = values['input-type'];
  if (type !== undefined && type !== 'json') return text;
  if (type === 'json' || carried) return parseJsonInput(text);
  return text;
}

function withTimeout(timeoutMs, work) {
  const running = work();
  running.catch(() => {});
  let timer;
  return Promise.race([running, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new KernelCarrierError('DELIVERY_TIMEOUT',
      `Delivery exceeded ${timeoutMs}ms; external effects may be incomplete.`, 4)), timeoutMs);
  })]).finally(() => clearTimeout(timer));
}

async function readEnvelope(stdin) {
  const text = await readStandardInput(stdin);
  let envelope;
  try { envelope = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch (error) { throw new KernelCarrierError('DELIVERY_PROTOCOL_REJECTED', `Envelope must be valid JSON: ${error.message}`, 2); }
  if (envelope === null || typeof envelope !== 'object' || Array.isArray(envelope)
    || envelope.deliveryType !== DELIVERY_TYPE) {
    throw new KernelCarrierError('DELIVERY_PROTOCOL_REJECTED', `Expected a closed ${DELIVERY_TYPE} envelope.`, 2);
  }
  return envelope;
}

// Only declared telemetry leaves the observation channel. The allowlist is
// declared authority (read-observation-telemetry-authority), read once per
// sampled delivery through the same declared-invocation path; the seam applies
// it. A delivery that is not sampled has no sink and resolves nothing.
export async function readObservationTelemetry(context) {
  const cliInvocationContract = await loadCliInvocationContract(context);
  const telemetry = await executeDatabaseCommand(declaredTelemetryEnvelope(cliInvocationContract),
    { ...context, cliInvocationContract });
  return createObservationFilter(telemetry?.outcome?.result?.outcome ?? telemetry?.outcome?.result);
}

// One command envelope on the kernel ground: the kernel's declared reads, served
// by the provider the host binds to the declared-read port, and its
// declared-graph carrier. The observation channel is the
// declared telemetry allowlist (read-observation-telemetry-authority); the
// projection lifecycle command is routed here too. No meaning is selected.
export async function executeKernelCommand(envelope, { bootConfiguration, onObservation, declaredTelemetry, commandOperations, cliInvocationContract, prepareEnvelope, outputContext }) {
  if (envelope.operation === 'project') {
    return { disposition: 'terminated', outcome: await runProject({ request: envelope.request, bootConfiguration }) };
  }
  const started = performance.now();
  const config = bootConfiguration ?? readKernelBootConfiguration();
  const { sdaRoot, credentialVault } = config;
  let processEvidence;
  let projectionRequest;
  let cliContract = cliInvocationContract;
  // The provider the host binds to the declared-read port serves the
  // delivery's declared reads (D1), and the delivery's lifetime ends with its
  // work (D18). With nothing bound each read is refused (D17).
  const declaredRead = await resolveDeclaredReadPort(config);
  const setupTime = performance.now() - started;
  const result = await withDeclaredReads(declaredRead, async readQuery => {
      if (prepareEnvelope) {
        await timed('command-vocabulary', async () => {
          commandOperations = await loadCommandOperations({ readQuery });
          cliContract = await loadCliInvocationContract({ readQuery });
          envelope = await prepareEnvelope(commandOperations, cliContract);
        });
        if (envelope.operation === 'project') {
          projectionRequest = envelope.request;
          return null;
        }
      }
      processEvidence = restrictMemoryProcess({ sdaRoot, credentialVault });
      const readSelectedAuthority = (selection, options) => readAuthority(selection, { ...options, query: readQuery });
      // A released credential never reaches the observation channel: every
      // record is redacted before anything else reads it, the declared telemetry
      // filter included, so no payload digest covers a credential (C3).
      let observationSink = typeof onObservation === 'function'
        ? processCredentials.sink(onObservation) : onObservation;
      if (typeof onObservation === 'function' && (declaredTelemetry ?? process.env.SIDEFX_OBSERVE === '1')) {
        const filter = await readObservationTelemetry({ bootConfiguration: config, sdaRoot, credentialVault, readQuery,
          readAuthority: readSelectedAuthority, commandOperations, cliInvocationContract: cliContract });
        observationSink = processCredentials.sink(observation => onObservation(filter(observation)));
      }
      const commandResult = await executeDatabaseCommand(envelope,
        { bootConfiguration: config, sdaRoot, credentialVault, readQuery, readAuthority: readSelectedAuthority, spawnDeclared: processEvidence.spawnDeclared,
          onObservation: observationSink, commandOperations, cliInvocationContract: cliContract, outputContext });
      if (commandResult.outcome?.evidence) {
        commandResult.outcome.evidence.declarations = declarationsFor(readQuery).evidence();
      }
      return commandResult;
    });
  // Authoring owns its own lifecycle and file permissions; the grammar's
  // declared reads end first.
  if (projectionRequest) {
    return { disposition: 'terminated', outcome: await runProject({ request: projectionRequest, bootConfiguration }) };
  }
  if (processEvidence && result.outcome?.evidence) {
    const evidence = result.outcome.evidence;
    // A declared stop returns empty evidence (the compile-only result). Both
    // the C# kernel entry and the Python entry mint the timing envelope for it;
    // this entry keeps the same observable contract instead of assuming a
    // full-execution result.
    if (evidence.timings === null || typeof evidence.timings !== 'object' || Array.isArray(evidence.timings))
      evidence.timings = { unit: 'milliseconds', queries: {} };
    evidence.timings.processSetup = setupTime;
    evidence.timings.processTotal = performance.now() - started;
    evidence.process = processEvidence;
  }
  return result;
}

// The estate's declared generation read: the declared `reuse-generation` read's
// `declaration_generation`, joined with the pin the provider reports in the
// result's identity fields (D6). No bound provider, an undeclared read or a row
// without the declared column reports none, and the envelope resolves fresh; a
// row without its `reuse_key` is a declaration defect and ends the process
// rather than reusing. The read is the envelope's own (D18).
export const REUSE_GENERATION_READ_ID = 'reuse-generation';
export const DECLARATION_GENERATION_COLUMN = 'declaration_generation';

export async function declarationGeneration(readQuery) {
  let result;
  try {
    result = await createDeclaredReads({ query: readQuery })
      .read(REUSE_GENERATION_READ_ID, {}, { retainObjects: false, rowLimit: 1 });
  } catch (error) {
    const message = String(error?.message);
    if (message.startsWith('DECLARED_READ_PORT_NOT_BOUND:') || message.startsWith('DATA_ACCESS_READ_NOT_DECLARED:')) return null;
    throw error;
  }
  const row = result?.recordsets?.[0]?.[0];
  if (row === undefined || row === null || row.reuse_key === undefined || row.reuse_key === null)
    throw Object.assign(new Error(`The declared ${REUSE_GENERATION_READ_ID} read returned no reuse_key.`),
      { code: 'DATA_ACCESS_REUSE_GENERATION_MALFORMED:' + REUSE_GENERATION_READ_ID, exitCode: 4, fatal: true });
  const declared = row[DECLARATION_GENERATION_COLUMN];
  if (declared === undefined || declared === null) return null;
  return { declarationGeneration: declared, snapshotId: result.snapshotId ?? null,
    projectionDigest: result.projectionDigest ?? null, viewDefinitionDigest: result.viewDefinitionDigest ?? null };
}

// The provider that serves one resident envelope's declared reads: the one the
// host binds to the declared-read port, else the host session the envelope runs
// on (S3). With neither bound the envelope has no session at all.
function residentReadProvider(declaredRead, hostSession, session) {
  if (declaredRead !== null) return declaredRead;
  return async request => hostSession.read(session, request);
}

// One closed envelope on the resident loop's session for it (S5). The carrier
// body is the same one the one-shot path runs; the host owns the session's
// connection, pin and revert, and the envelope's declarations are keyed on the
// generation the provider reports for it (D11).
export async function executeResidentEnvelope(envelope, { session, hostSession, bootConfiguration, onObservation,
  declaredTelemetry, processEvidence, setupTime, outputContext, readTelemetry = readObservationTelemetry }) {
  if (envelope.operation === 'project') {
    return { disposition: 'terminated', outcome: await runProject({ request: envelope.request, bootConfiguration }) };
  }
  const config = bootConfiguration ?? readKernelBootConfiguration();
  const { sdaRoot, credentialVault } = config;
  const started = performance.now();
  const declaredRead = residentReadProvider(await resolveDeclaredReadPort(config), hostSession, session);
  // The envelope's lifetime ends with its work, even when that work finishes
  // past the delivery's timeout (D18).
  const result = await withDeclaredReads(declaredRead, async readQuery => {
    bindDeclarations(readQuery, processDeclarationCache.begin(await declarationGeneration(readQuery)));
    const readSelectedAuthority = (selection, options) => readAuthority(selection, { ...options, query: readQuery });
    let observationSink = typeof onObservation === 'function'
      ? processCredentials.sink(onObservation) : onObservation;
    if (typeof onObservation === 'function' && (declaredTelemetry ?? process.env.SIDEFX_OBSERVE === '1')) {
      const filter = await readTelemetry({ bootConfiguration: config, sdaRoot, credentialVault, readQuery, readAuthority: readSelectedAuthority });
      observationSink = processCredentials.sink(observation => onObservation(filter(observation)));
    }
    const commandResult = await executeDatabaseCommand(envelope,
      { bootConfiguration: config, sdaRoot, credentialVault, readQuery, readAuthority: readSelectedAuthority,
        spawnDeclared: processEvidence.spawnDeclared, onObservation: observationSink, outputContext });
    if (commandResult.outcome?.evidence) {
      commandResult.outcome.evidence.declarations = declarationsFor(readQuery).evidence();
    }
    return commandResult;
  });
  if (result.outcome?.evidence) {
    const evidence = result.outcome.evidence;
    if (evidence.timings === null || typeof evidence.timings !== 'object' || Array.isArray(evidence.timings))
      evidence.timings = { unit: 'milliseconds', queries: {} };
    evidence.timings.processSetup = setupTime;
    evidence.timings.processTotal = performance.now() - started;
    evidence.process = processEvidence;
  }
  return result;
}

async function runResidentEntry({ values, bootConfiguration, observation, timeoutMs, stdin, stdout }) {
  const config = bootConfiguration ?? readKernelBootConfiguration();
  const { sdaRoot, credentialVault } = config;
  // The delivery's session is the provider the host binds to the host-session
  // port (ADR-0020): one session per envelope in flight, opened around its work
  // and settled when it ends; the loop's end releases the provider (S5).
  const hostSession = await resolveHostSession(config);
  const restrictionStarted = performance.now();
  const processEvidence = restrictMemoryProcess({ sdaRoot, credentialVault });
  const setupTime = performance.now() - restrictionStarted;
  const outputContext = { json: values.json === true, envelope: true, trace: values.trace === true,
    profile: process.env.SFX_OUTPUT_PROFILE ?? null, setting: process.env.SFX_TIMING ?? null,
    environment: process.env.SIDEFX_OBSERVE === '1' };
  const executeEnvelope = async (envelope, delivery) => {
    const session = await hostSession.open();
    try {
      return await executeResidentEnvelope(envelope, { session, hostSession, bootConfiguration, onObservation: delivery.observe,
        declaredTelemetry: delivery.sampled, processEvidence, setupTime, outputContext });
    } catch (error) {
      if (Number.isInteger(error?.exitCode)) error.fatal = true;
      throw error;
    } finally { await hostSession.settle(session); }
  };
  return await runResidentDelivery({ stdin, stdout, timeoutMs, executeEnvelope, observation,
    teardown: () => hostSession.close(),
    concurrentEnvelopes: config.resident?.concurrentEnvelopes, detachedDeliveries: config.resident?.detachedDeliveries,
    maximumEnvelopeLineBytes: config.resident?.maximumEnvelopeLineBytes, sdaRoot });
}

// The entry over the process's three streams, given in the order every kernel's
// entry takes them as parameters (python run_kernel_entry, csharp
// RunKernelEntryAsync, java run): the exit is its return value.
export function runKernelEntryOnStreams(argv, stdin, stdout, stderr) {
  return runKernelEntry(argv, { stdin, stdout, stderr });
}

export async function runKernelEntry(argv, { stdout = process.stdout, stderr = process.stderr, stdin = process.stdin,
  onUndrained } = {}) {
  const json = argv.includes('--json');
  let timeline, commandSpan, delivery, observationChannel;
  try {
    // The bootstrap installer commands are resolver (0), not declared
    // operations: they are dispatched before the capability carrier, exactly
    // as the C# entry dispatches them.
    if (argv.length > 0 && ['install', 'verify', 'switch', 'provision', 'accept'].includes(argv[0])) {
      const { runCli } = await import('../install/kernel-install.mjs');
      return await runCli(argv, { stdout, stderr });
    }
    const options = parseCarrierOptions(argv);
    if (timingEnabled(options.positionals, options.values.trace === true,
      process.env.SIDEFX_OBSERVE === '1', options.values.help === true
        || options.positionals.length === 0 && !options.values['stdin-envelope'] && !options.values['resident-envelopes'])) {
      timeline = new CommandTimeline(stderr, json, performance.now(), undefined, {
        trace: options.values.trace === true, environment: process.env.SIDEFX_OBSERVE === '1',
        setting: process.env.SFX_TIMING ?? null, capture: process.env.SFX_TIMING_CAPTURE === '1'
      });
      commandSpan = timeline.open('kernel-command', true);
      timeline.recordStartup();
    }
    const help = options.values.help || options.positionals.length === 0
      && !options.values['stdin-envelope'] && !options.values['resident-envelopes'];
    let parsed;
    if (help) {
      let helpOperations;
      try { helpOperations = await loadCommandOperationsForEntry(options.values.config); }
      catch { /* an unreachable estate renders the option surface alone */ }
      stdout.write(renderHelp(helpOperations));
      return 0;
    }
    const { values } = options;
    if (values.timeout !== undefined) validateTimeout(values.timeout);
    const bootConfiguration = values.config === undefined ? undefined : await readRuntimeConfiguration(path.resolve(values.config));
    // The observation channel is the SFX_OBSERVATION stream. An envelope
    // delivery decides per envelope whether it writes there
    // (delivery-observation.v1); the process default decides for an envelope
    // that does not say and for a direct command. The channel is one bounded
    // queue drained by its own writer, so recording never waits on the reader
    // (S11).
    const processObservation = process.env.SIDEFX_OBSERVE === '1';
    if (processObservation || values['stdin-envelope'] === true || values['resident-envelopes'] === true) {
      observationChannel = createObservationChannel({ bounds: bootConfiguration?.observation,
        write: stderr === process.stderr && !process.stderr.isTTY ? descriptorWriter(2) : async line => { stderr.write(line); } });
    }
    const machineLine = value => 'SFX_OBSERVATION ' + JSON.stringify(value) + '\n';
    // The channel is the last guard: a record that carries a released credential
    // is redacted, and one that cannot be redacted is refused, never written
    // (C3, C6).
    const guarded = value => { try { return processCredentials.redact(value); } catch { return undefined; } };
    const channel = {
      record: value => {
        const observed = guarded(value);
        return observed !== undefined && observationChannel.record(machineLine(observed));
      },
      frame: value => observationChannel.frame(machineLine(value))
    };
    let observe;
    if (processObservation) {
      if (json) {
        observe = channel.record;
      } else {
        // The declared display entry owns the streamed bytes; the terminal
        // renders the glyph, time and framing. --json keeps the machine stream
        // exactly as the estate reports it.
        const clock = createStreamClock();
        observe = value => {
          const observed = guarded(value);
          if (observed === undefined) return false;
          const line = observationLine(observed, clock.gap(observed));
          return line ? observationChannel.record(line + '\n') : true;
        };
      }
    }
    const timeoutMs = values.timeout === undefined ? DEFAULT_TIMEOUT_MS : Number(values.timeout);
    if (values['resident-envelopes'] === true) {
      await parseCarrier(argv, loadCommandOperationsForEntry, options);
      return await runResidentEntry({ values, bootConfiguration, timeoutMs, stdin, stdout,
        observation: { processObservation, processSink: observe, channel } });
    }
    const prepareEnvelope = async (operations, cliInvocationContract) => {
      parsed = await parseCarrier(argv, async () => operations, options, cliInvocationContract);
      const request = { ...parsed.request };
      if (parsed.verb !== 'project') {
        const declaredSpec = parsed.commandOperations?.operations?.[parsed.verb];
        if (values.input !== undefined) request.input = await canonicalInput(values, stdin);
        if (declaredSpec?.observationAltitudes === true && request.display === undefined) request.display = true;
        // A human invocation asks for the capability's declared display
        // document, because the declared document is the human reading. --json
        // carries the canonical result and asks only what was requested.
        else if (!json && request.display === undefined && declaredSpec?.display === true) request.display = true;
      }
      return { deliveryType: cliInvocationContract.deliveryType, operation: parsed.verb, request };
    };
    let envelope = {};
    if (values['stdin-envelope']) {
      parsed = await parseCarrier(argv, loadCommandOperationsForEntry, options);
      envelope = await readEnvelope(stdin);
      // A one-shot delivery has no host to execute a declared crossing (resident
      // delivery R6): it is refused at entry and never runs in-process.
      if (envelope?.request !== null && typeof envelope?.request === 'object' && Object.hasOwn(envelope.request, 'crossings'))
        throw Object.assign(new Error('HOST_INVOCATION_NOT_BOUND: a one-shot delivery cannot execute a declared crossing.'),
          { code: 'HOST_INVOCATION_NOT_BOUND' });
      delivery = admitDeliveryObservation(envelope, { processObservation, processSink: observe, channel });
      delivery.open();
    }
    const onObservation = delivery === undefined ? observe : delivery.observe;
    const result = await timed("command-delivery", () => withTimeout(timeoutMs, () => executeKernelCommand(envelope,
      { ...(bootConfiguration === undefined ? {} : { bootConfiguration }), ...(onObservation === undefined ? {} : { onObservation }),
        declaredTelemetry: delivery === undefined ? processObservation : delivery.sampled,
        ...(values['stdin-envelope'] ? {} : { prepareEnvelope }),
        outputContext: { json, envelope: values['stdin-envelope'] === true, trace: values.trace === true,
          profile: process.env.SFX_OUTPUT_PROFILE ?? null, setting: process.env.SFX_TIMING ?? null,
          environment: process.env.SIDEFX_OBSERVE === '1' } })));
    delivery?.close();
    // The closed envelope is the CLI wire protocol: its full disposition/outcome
    // result is the delivery. A direct argv invocation reads the declared
    // output: --json is the canonical result, human mode is the declared display
    // document, emitted by the generic block mechanic. No raw result is dumped
    // as a human reading.
    if (timeline && result.outcome?.evidence) result.outcome.evidence.commandSpansBeforeOutput = timeline.snapshot();
    const outputSpan = beginSpan('render-and-write-output');
    try {
      if (parsed.envelope === true) stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      else {
        const outcome = result.outcome ?? result;
        if (json) stdout.write(`${JSON.stringify(outcome, null, 2)}\n`);
        else stdout.write(`${emitDisplay(outcome, values.format)}\n`);
      }
    } finally { outputSpan?.close(); }
    if (commandSpan) commandSpan.status = "completed";
    return 0;
  } catch (error) {
    if (commandSpan) commandSpan.status = 'failed';
    if (error.code === 'EPIPE') return 0;
    const errorCode = error.code ?? /^[A-Z][A-Z0-9_]+(?=:|$)/.exec(error.message)?.[0] ?? 'SIDEFX_FAILURE';
    const errorRecord = { ...record(error), code: errorCode };
    // A one-shot delivery queues its closing frame with its own failure line
    // and the line does not wait for it; a timeout abandons the delivery and
    // leaves the stream open (S5, S7).
    if (errorCode !== 'DELIVERY_TIMEOUT') delivery?.close();
    // The closed envelope is the CLI wire protocol: its failure is a closed
    // result envelope on standard output, exactly as its success is. A direct
    // argv invocation reads diagnostics on standard error instead, after its
    // observations: the process-end drain comes first there.
    if (argv.includes('--stdin-envelope') || argv.includes('--resident-envelopes')) {
      stdout.write(`${JSON.stringify({ disposition: 'failed', errorCode, error: errorRecord })}\n`);
    } else {
      if (observationChannel && !(await observationChannel.drain())) onUndrained?.();
      stderr.write(json ? `${JSON.stringify({ error: errorRecord })}\n`
        : `${errorRecord.code}: ${errorRecord.message}${errorRecord.details ? `\n${JSON.stringify(errorRecord.details, null, 2)}` : ''}\n`);
    }
    return error.exitCode ?? 4;
  } finally {
    // Process end: the writer drains for at most the drain deadline; a stream
    // left without its closing frame reads as incomplete (S7, S11).
    if (observationChannel && !(await observationChannel.drain())) onUndrained?.();
    commandSpan?.close();
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', error => { if (error.code === 'EPIPE') process.exit(0); throw error; });
  }
  const interrupt = () => {
    process.stderr.write('DELIVERY_INTERRUPTED: Delivery was interrupted; effects may have occurred.\n');
    process.exit(4);
  };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  // A channel that could not drain within its deadline holds a pending write;
  // the process ends anyway, and that stream reads as incomplete (S7).
  let undrained = false;
  runKernelEntry(process.argv.slice(2), { onUndrained: () => { undrained = true; } }).then(code => {
    if (undrained) process.exit(code);
    process.exitCode = code;
  }, () => { process.exitCode = 4; });
}
