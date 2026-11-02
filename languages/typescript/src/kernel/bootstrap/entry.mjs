#!/usr/bin/env node
import { CommandTimeline, timingEnabled, beginSpan, timed } from './command-timeline.mjs';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { readKernelBootConfiguration, readRuntimeConfiguration } from './runtime-configuration.mjs';
import { createDatabaseConnectBoundary, connectionString, sql } from './database-connect-boundary.mjs';
import { withDatabaseReadSession, digest, hash, normalizeSql, pinModel, stable } from './database-read-session.mjs';
import { readAuthority } from './authority-read.mjs';
import { declarationsFor } from './declaration-cache.mjs';
import { restrictMemoryProcess } from './process-restriction.mjs';
import { executeDatabaseCommand, createObservationFilter, declaredOperation, loadCommandOperations } from './command-carrier.mjs';
import { createDeclaredChangeRunner } from './declared-change-runner.mjs';
import { declaredIdentity, declaredInputTypeOffered, declaredObservationAltitudesOffered, loadCliInvocationContract }
  from './cli-invocation-contract.mjs';
import { emitDisplay, observationLine, createStreamClock } from './display-output.mjs';
import { runProject } from './project.mjs';
import { createResidentReadSession } from './resident-read-session.mjs';
import { runResidentDelivery } from './resident-delivery.mjs';
import { admitDeliveryObservation } from './delivery-observation.mjs';
import { createObservationChannel, descriptorWriter } from './observation-channel.mjs';
import { processCredentials } from './released-credentials.mjs';
import { admitHostAuthorityBundle, bindHostAuthority, createHostAuthorityRecorder, hostAuthorityEvidence }
  from './host-authority-bundle.mjs';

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
  const { connectionCredentialReference, queryRowLimit, requestTimeoutMs } = config;
  const connect = createDatabaseConnectBoundary({ sql,
    connectionString: await connectionString(config),
    connectionName: connectionCredentialReference, requestTimeoutMs });
  return await withDatabaseReadSession({ connect, sql, pinModel, normalizeSql, stable, hash, digest, queryRowLimit },
    readQuery => loadCommandOperations({ readQuery }));
  });
}

function parseCarrierOptions(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, strict: true, options: {
      config: { type: 'string' }, 'stdin-envelope': { type: 'boolean' }, 'resident-envelopes': { type: 'boolean' },
      input: { type: 'string' }, 'input-type': { type: 'string' },
      display: { type: 'boolean' }, namespace: { type: 'string' },
      as: { type: 'string' }, format: { type: 'string' }, query: { type: 'string' }, scenario: { type: 'string' },
      workspace: { type: 'string' }, targets: { type: 'string' }, 'full-mechanics': { type: 'boolean' },
      'codegen-pattern': { type: 'string', multiple: true },
      'observation-altitude': { type: 'string', multiple: true },
      trace: { type: 'boolean' }, json: { type: 'boolean' }, timeout: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    } });
  } catch (error) {
    throw new KernelCarrierError('USAGE_ERROR', error.message, 2);
  }
  return parsed;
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
    const identity = declaredIdentity(cliInvocationContract, spec.object);
    if (operands.length !== 1 || !identity.test(operands[0])) {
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
    || envelope.deliveryType !== 'sfx-command-delivery.v1') {
    throw new KernelCarrierError('DELIVERY_PROTOCOL_REJECTED', 'Expected a closed sfx-command-delivery.v1 envelope.', 2);
  }
  return envelope;
}

// The positionals `provider add` after any delivery options. Options that take
// a value are known here only to keep their values out of the scan; the command
// itself parses them again.
const PROVIDER_ADD_VALUE_OPTIONS = new Set(['--config', '--input', '--estate', '--sda-root', '--workspace', '--timeout']);

export function findProviderAdd(argv) {
  for (let index = 0; index < argv.length; index++) {
    if (argv[index].startsWith('--')) {
      if (PROVIDER_ADD_VALUE_OPTIONS.has(argv[index]) && index + 1 < argv.length) index++;
      continue;
    }
    if (argv[index] === 'provider' && index + 1 < argv.length && argv[index + 1] === 'add') return index;
  }
  return -1;
}

// Only declared telemetry leaves the observation channel. The allowlist is
// declared authority (read-observation-telemetry-authority), read once per
// sampled delivery through the same declared-invocation path; the seam applies
// it. A delivery that is not sampled has no sink and resolves nothing.
export async function readObservationTelemetry(context) {
  const telemetry = await executeDatabaseCommand({ deliveryType: 'sfx-command-delivery.v1', operation: 'invoke',
    request: { object: 'capability', verb: 'invoke', subject: 'read-observation-telemetry-authority',
      input: { contractId: 'observation-telemetry-request.v1' } } }, context);
  return createObservationFilter(telemetry?.outcome?.result?.outcome ?? telemetry?.outcome?.result);
}

// Whether the host bundle serves this delivery, or it is being recorded into one.
function hostingOf(envelope, hostAuthority, hostRecorder) {
  if (hostAuthority?.servesEnvelope(envelope)) return { bundle: hostAuthority };
  if (hostRecorder?.recordsEnvelope(envelope)) return { recorder: hostRecorder };
  return undefined;
}

// A delivery the host bundle served names the bundle and every document it used (H8).
function withHostAuthorityEvidence(evidence, readQuery) {
  const hosted = hostAuthorityEvidence(readQuery);
  if (hosted !== undefined) evidence.hostAuthority = hosted;
}

// One command envelope on the kernel ground: the boot configuration's single
// vault credential reference, one pinned read session, the kernel's declared
// reads and its declared-graph carrier. The observation channel is the
// declared telemetry allowlist (read-observation-telemetry-authority); the
// projection lifecycle command is routed here too. No meaning is selected.
export async function executeKernelCommand(envelope, { bootConfiguration, onObservation, declaredTelemetry, commandOperations, cliInvocationContract, prepareEnvelope, outputContext,
  hostAuthority, hostRecorder }) {
  if (envelope.operation === 'project') {
    return { disposition: 'terminated', outcome: await runProject({ request: envelope.request, bootConfiguration }) };
  }
  const started = performance.now();
  const config = bootConfiguration ?? readKernelBootConfiguration();
  const { connectionCredentialReference, queryRowLimit, requestTimeoutMs, sdaRoot, credentialVault } = config;
  const connect = createDatabaseConnectBoundary({ sql,
    connectionString: await connectionString(config),
    connectionName: connectionCredentialReference, requestTimeoutMs });
  let processEvidence;
  let projectionRequest;
  let cliContract = cliInvocationContract;
  const setupTime = performance.now() - started;
  // A one-shot delivery the host bundle serves resolves its declarations from
  // the bundle; its session opens eagerly.
  const hosting = hostingOf(envelope, hostAuthority, hostRecorder);
  const result = await withDatabaseReadSession({ connect, sql, pinModel, normalizeSql, stable, hash, digest, queryRowLimit },
    async (readQuery, sessionEvidence) => {
      if (hosting !== undefined) bindHostAuthority(readQuery, hosting);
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
        ? observation => onObservation(processCredentials.redact(observation)) : onObservation;
      if (typeof onObservation === 'function' && (declaredTelemetry ?? process.env.SIDEFX_OBSERVE === '1')) {
        const filter = await readObservationTelemetry({ sdaRoot, credentialVault, readQuery,
          readAuthority: readSelectedAuthority, commandOperations, cliInvocationContract: cliContract });
        observationSink = observation => onObservation(filter(processCredentials.redact(observation)));
      }
      const commandResult = await executeDatabaseCommand(envelope,
        { sdaRoot, credentialVault, readQuery, readAuthority: readSelectedAuthority, spawnDeclared: processEvidence.spawnDeclared,
          onObservation: observationSink, commandOperations, cliInvocationContract: cliContract, outputContext, sessionEvidence,
          declaredChangeRunner: createDeclaredChangeRunner({ bootConfiguration: config }) });
      if (commandResult.outcome?.evidence) {
        commandResult.outcome.evidence.readSession = sessionEvidence;
        commandResult.outcome.evidence.declarations = declarationsFor(readQuery).evidence();
        withHostAuthorityEvidence(commandResult.outcome.evidence, readQuery);
      }
      return commandResult;
    });
  // Authoring owns its own session and file permissions. Release the grammar
  // pin before starting that existing lifecycle.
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
  // A recorded delivery carries the bundle recorded so far in its evidence;
  // the host persists it and pins its manifest digest (H9).
  hosting?.recorder?.attachTo(result);
  return result;
}

// One closed envelope on the resident session's per-envelope transaction and
// declared reader identity. The carrier body is the same one the one-shot path
// runs; the session owns the connection, applock, pin, impersonation cookie and
// rollback.
export async function executeResidentEnvelope(envelope, { session, bootConfiguration, onObservation, declaredTelemetry,
  processEvidence, setupTime, outputContext, readTelemetry = readObservationTelemetry, hostAuthority, hostRecorder }) {
  if (envelope.operation === 'project') {
    return { disposition: 'terminated', outcome: await runProject({ request: envelope.request, bootConfiguration }) };
  }
  const config = bootConfiguration ?? readKernelBootConfiguration();
  const { sdaRoot, credentialVault } = config;
  const started = performance.now();
  // A delivery the host bundle serves resolves every declaration from it and
  // begins the estate envelope only at its first data query (H5).
  const hosting = hostingOf(envelope, hostAuthority, hostRecorder);
  const run = hosting?.bundle !== undefined ? session.runDeferred : session.run;
  const result = await run(async (readQuery, sessionEvidence) => {
    if (hosting !== undefined) bindHostAuthority(readQuery, hosting);
    const readSelectedAuthority = (selection, options) => readAuthority(selection, { ...options, query: readQuery });
    let observationSink = typeof onObservation === 'function'
      ? observation => onObservation(processCredentials.redact(observation)) : onObservation;
    if (typeof onObservation === 'function' && (declaredTelemetry ?? process.env.SIDEFX_OBSERVE === '1')) {
      const filter = await readTelemetry({ sdaRoot, credentialVault, readQuery, readAuthority: readSelectedAuthority });
      observationSink = observation => onObservation(filter(processCredentials.redact(observation)));
    }
    const commandResult = await executeDatabaseCommand(envelope,
      { sdaRoot, credentialVault, readQuery, readAuthority: readSelectedAuthority,
        spawnDeclared: processEvidence.spawnDeclared, onObservation: observationSink, outputContext, sessionEvidence,
        declaredChangeRunner: createDeclaredChangeRunner({ bootConfiguration: config }) });
    if (commandResult.outcome?.evidence) {
      commandResult.outcome.evidence.readSession = sessionEvidence;
      commandResult.outcome.evidence.declarations = declarationsFor(readQuery).evidence();
      withHostAuthorityEvidence(commandResult.outcome.evidence, readQuery);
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
  // A recorded delivery carries the bundle recorded so far in its evidence;
  // the host persists it and pins its manifest digest (H9).
  hosting?.recorder?.attachTo(result);
  return result;
}

async function runResidentEntry({ values, bootConfiguration, observation, timeoutMs, stdin, stdout, hostAuthority, hostRecorder }) {
  const config = bootConfiguration ?? readKernelBootConfiguration();
  const { connectionCredentialReference, queryRowLimit, requestTimeoutMs, sdaRoot, credentialVault } = config;
  const connect = createDatabaseConnectBoundary({ sql,
    connectionString: await connectionString(config),
    connectionName: connectionCredentialReference, requestTimeoutMs });
  const session = createResidentReadSession({ connect, sql, pinModel, normalizeSql, stable, hash, digest, queryRowLimit });
  const restrictionStarted = performance.now();
  const processEvidence = restrictMemoryProcess({ sdaRoot, credentialVault });
  const setupTime = performance.now() - restrictionStarted;
  const outputContext = { json: values.json === true, envelope: true, trace: values.trace === true,
    profile: process.env.SFX_OUTPUT_PROFILE ?? null, setting: process.env.SFX_TIMING ?? null,
    environment: process.env.SIDEFX_OBSERVE === '1' };
  const executeEnvelope = (envelope, delivery) => executeResidentEnvelope(envelope,
    { session, bootConfiguration, onObservation: delivery.observe, declaredTelemetry: delivery.sampled,
      processEvidence, setupTime, outputContext, hostAuthority, hostRecorder });
  return await runResidentDelivery({ stdin, stdout, timeoutMs, executeEnvelope, observation,
    teardown: () => session.close() });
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
    // `provider add` is resolver (0), not a declared operation: it drives the
    // declared provider change and the declared lifecycle and is dispatched
    // before the capability carrier, exactly as the C# entry dispatches it.
    const providerAdd = findProviderAdd(argv);
    if (providerAdd >= 0) {
      const rest = argv.filter((_, index) => index !== providerAdd && index !== providerAdd + 1);
      const { runProviderAddCli } = await import('../install/provider-add.mjs');
      return await runProviderAddCli(rest, { stdout, stderr, stdin });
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
    // A host's own authority is admitted before anything is served; a bundle
    // that does not admit refuses the process (H1).
    const declaredHost = bootConfiguration?.hostAuthority;
    const hostAuthority = declaredHost?.manifestPath === undefined ? undefined
      : admitHostAuthorityBundle(declaredHost.manifestPath, declaredHost.manifestDigest);
    const hostRecorder = declaredHost?.serves === undefined ? undefined
      : createHostAuthorityRecorder({ bundleId: declaredHost.bundleId, serves: declaredHost.serves });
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
      return await runResidentEntry({ values, bootConfiguration, timeoutMs, stdin, stdout, hostAuthority, hostRecorder,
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
      return { deliveryType: 'sfx-command-delivery.v1', operation: parsed.verb, request };
    };
    let envelope = {};
    if (values['stdin-envelope']) {
      parsed = await parseCarrier(argv, loadCommandOperationsForEntry, options);
      envelope = await readEnvelope(stdin);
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
          environment: process.env.SIDEFX_OBSERVE === '1' },
        hostAuthority, hostRecorder })));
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
