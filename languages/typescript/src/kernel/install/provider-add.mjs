// `provider add` for the Node resolver home.
//
// The Node twin of languages/csharp/src/ScenarioKernel/Install/ProviderAddCommand.cs
// and languages/python/src/scenario_kernel/kernel/install/provider_add.py. One
// command adds a provider end to end: author the declared change through the
// installed declared read (`provider set`), prepare a declared change request,
// run the lifecycle (prepare, dry run, from-transaction preflight, install) and
// verify the installed route with a live invocation. Every stage is reported; a
// HELD authoring result stops before anything is written or installed.
//
// The command is resolver (0) like the other install commands: it drives
// declared authority and the declared lifecycle and holds no provider meaning
// of its own. The change itself is data - a provider-binding-change.v1 document
// - and no provider-specific code path exists here.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

export const CHANGE_CONTRACT = 'provider-binding-change.v1';

export const HELP = `SideFX provider add (resolver 0)
Add a provider binding end to end through the declared lifecycle.

  kernel-entry provider add --input <spec.json|@file|-> [options]

Stages (each reported):
  author      the declared provider set read validates the change document
              against the outcome contract and the observed sample and mints
              the endpoint authority content address; a HELD result installs
              nothing.
  prepare     resolve the declared installer and contracts, pin its authority
              digest, and bind the change document as a JSON parameter.
  dry-run     the declared change runs uncommitted (ROLLBACK); the result sets
              prove the appended route, the contract and the slots.
  preflight   the target capability is invoked from the uncommitted change.
  install     the same declared change commits after restoring its guards.
  verify      the installed capability is invoked live and its provider
              testimony reported.

Options:
  --input FILE        the change document; @file, - for stdin, or inline JSON
  --estate DIR        estate root (default: current directory)
  --sda-root DIR      SDA checkout holding the lifecycle runners (default: SDA_ROOT)
  --workspace DIR     change/request output (default: %TEMP%/sfx/provider-add)
  --config FILE       runtime configuration shared by every lifecycle stage
  --dry-run           stop after the lifecycle preflight; install nothing
  --timeout MS        per lifecycle command bound (default 600000)
  --json              machine-readable stage report
  --help, -h          Show this help
`;

export class ProviderAddError extends Error {
  constructor(code, message, exitCode = 4, details = undefined) {
    super(message);
    this.name = 'ProviderAddError';
    this.code = code;
    this.exitCode = exitCode;
    this.details = details;
  }
}

const optionalText = (options, key) => typeof options[key] === 'string' && options[key].length > 0 ? options[key] : null;

export function parseArguments(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (token === '--help' || token === '-h') { values.help = true; continue; }
    if (token === '--dry-run') { values.dryRun = true; continue; }
    if (token === '--json') { values.json = true; continue; }
    if (!token.startsWith('--')) throw new ProviderAddError('USAGE_ERROR', `Unknown operand ${token}. Run --help.`, 2);
    const separator = token.indexOf('=');
    const option = separator >= 0 ? token.slice(0, separator) : token;
    const value = separator >= 0 ? token.slice(separator + 1) : argv[++index];
    if (value === undefined) throw new ProviderAddError('USAGE_ERROR', `Option ${option} requires a value.`, 2);
    switch (option) {
      case '--input': values.input = value; break;
      case '--estate': values.estate = value; break;
      case '--sda-root': values.sdaRoot = value; break;
      case '--workspace': values.workspace = value; break;
      case '--config': values.config = value; break;
      case '--timeout': {
        const parsed = Number(value);
        if (!Number.isInteger(parsed) || parsed < 1) throw new ProviderAddError('USAGE_ERROR', '--timeout needs a positive integer.', 2);
        values.timeout = parsed;
        break;
      }
      default: throw new ProviderAddError('USAGE_ERROR', `Unknown option ${option}. Run --help.`, 2);
    }
  }
  return values;
}

export function readInput(options, stdin = process.stdin) {
  const value = optionalText(options, 'input');
  if (value === null) throw new ProviderAddError('PROVIDER_SPEC_REQUIRED', '--input is required (a provider-binding-change.v1 document).', 2);
  try {
    if (value.startsWith('@')) return fs.readFileSync(value.slice(1), 'utf8').replace(/^\uFEFF/, '');
    if (value === '-') return fs.readFileSync(stdin.fd ?? 0, 'utf8').replace(/^\uFEFF/, '');
    return value.replace(/^\uFEFF/, '');
  } catch (error) {
    throw new ProviderAddError('PROVIDER_SPEC_UNREADABLE', error.message, 2);
  }
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function providerPayload(change) {
  let payload = change;
  if (object(change) && change.contractId === 'declared-change.v1') {
    if (Object.keys(change).some(key => !['contractId', 'changeKind', 'payload'].includes(key))
      || change.changeKind !== 'provider-binding' || !object(change.payload)) {
      throw new ProviderAddError('PROVIDER_CHANGE_KIND_REJECTED', 'provider add requires the provider-binding change kind.', 2);
    }
    payload = change.payload;
  }
  if (!object(payload) || payload.contractId !== CHANGE_CONTRACT) {
    throw new ProviderAddError('PROVIDER_CHANGE_KIND_REJECTED', 'The provider payload contract is invalid.', 2);
  }
  return structuredClone(payload);
}

export function createChangeRequest(change) {
  return {
    requestType: 'declared-change-request.v2',
    change: { contractId: 'declared-change.v1', changeKind: 'provider-binding', payload: providerPayload(change) }
  };
}

const at = (value, dottedPath) => dottedPath.split('.').reduce((node, key) =>
  object(node) && Object.hasOwn(node, key) ? node[key] : undefined, value);

export function outcomeMatches(outcome, expected) {
  return object(outcome) && object(expected) && Object.keys(expected).length > 0
    && Object.entries(expected).every(([key, value]) => JSON.stringify(at(outcome, key)) === JSON.stringify(value));
}

export function extractDeclaredChangeResult(standardOutput) {
  if (typeof standardOutput !== 'string') return null;
  const line = standardOutput.split('\n').toReversed().find(candidate => candidate.startsWith('DECLARED_CHANGE '));
  if (line === undefined) return null;
  try { return JSON.parse(line.slice('DECLARED_CHANGE '.length)); } catch { return null; }
}

const slug = value => value.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();

function defaultDependencies() {
  const author = async (spec, providerId, bootConfiguration) => {
    const { executeKernelCommand } = await import('../bootstrap/entry.mjs');
    return executeKernelCommand({
      deliveryType: 'sfx-command-delivery.v1',
      operation: 'providerSet',
      request: { object: 'provider', verb: 'set', subject: providerId, input: structuredClone(spec) }
    }, { bootConfiguration });
  };
  const verify = async (capabilityId, input, bootConfiguration) => {
    const { executeKernelCommand } = await import('../bootstrap/entry.mjs');
    const result = await executeKernelCommand({
      deliveryType: 'sfx-command-delivery.v1',
      operation: 'invoke',
      request: { object: 'capability', verb: 'invoke', subject: capabilityId, input: structuredClone(input) }
    }, { bootConfiguration });
    const container = result?.outcome?.result ?? {};
    const canonical = container.outcome ?? container;
    return { stage: 'verify', disposition: canonical?.disposition ?? container?.disposition ?? 'UNRESOLVED',
      outcomeVariant: container?.outcomeVariant, outcome: canonical };
  };
  const run = async (mode, requestFile, bootConfiguration) => {
    const { runDeclaredChange } = await import('../bootstrap/run-declared-change.mjs');
    return runDeclaredChange({ requestFile, mode, bootConfiguration });
  };
  return { author, verify, run };
}

// The command drives the same stage contract as the C# resolver and the
// Python home; dependencies are injectable so the lifecycle can be proven
// without a live estate.
export async function executeProviderAdd(options, { stdout = process.stdout, stderr = process.stderr, stdin = process.stdin, dependencies } = {}) {
  const specText = readInput(options, stdin);
  let document;
  try { document = JSON.parse(specText); }
  catch { throw new ProviderAddError('PROVIDER_SPEC_INVALID', 'The change document must be a JSON object.', 2); }
  if (!object(document)) throw new ProviderAddError('PROVIDER_SPEC_INVALID', 'The change document must be a JSON object.', 2);
  const spec = providerPayload(document);
  const providerId = typeof spec.providerId === 'string' && spec.providerId.length > 0 ? spec.providerId : null;
  if (providerId === null) throw new ProviderAddError('PROVIDER_SPEC_INVALID', 'The change document declares no providerId.', 2);
  const capabilityId = typeof spec.capabilityId === 'string' && spec.capabilityId.length > 0 ? spec.capabilityId : null;
  if (capabilityId === null) throw new ProviderAddError('PROVIDER_SPEC_INVALID', 'The change document declares no capabilityId.', 2);

  const { readKernelBootConfiguration, readRuntimeConfiguration } = await import('../bootstrap/runtime-configuration.mjs');
  let bootConfiguration = readKernelBootConfiguration();
  if (optionalText(options, 'config') !== null) bootConfiguration = await readRuntimeConfiguration(path.resolve(options.config));
  const deps = dependencies ?? defaultDependencies();

  const stages = [];
  const report = { command: 'provider add', providerId, capabilityId, disposition: 'PROVIDER_ADD_STARTED', installed: false, stages };

  // ------------------------------------------------------ stage 1: author
  const authoring = await deps.author(spec, providerId, bootConfiguration);
  const authorResult = authoring?.outcome?.result ?? {};
  const authorOutcome = authorResult?.outcome ?? authorResult;
  const disposition = authorOutcome?.disposition;
  stages.push({
    stage: 'author',
    disposition: typeof disposition === 'string' ? disposition : 'PROVIDER_CHANGE_HELD',
    endpointAuthorityDigest: authorOutcome?.endpointAuthorityDigest ?? null,
    findings: authorOutcome?.findings ?? []
  });
  if (disposition !== 'PROVIDER_CHANGE_AUTHORED') {
    report.disposition = 'PROVIDER_CHANGE_HELD';
    report.installed = false;
    return report;
  }
  let change = object(authorOutcome?.change) ? structuredClone(authorOutcome.change) : structuredClone(spec);
  const preflight = object(spec.preflight) ? spec.preflight : null;
  if (preflight === null || !object(preflight.input)) {
    throw new ProviderAddError('PROVIDER_PREFLIGHT_INPUT_REQUIRED', 'preflight.input is required before installation.', 2);
  }
  let expected = object(preflight.expected) ? preflight.expected : null;
  if (expected === null) {
    const resolved = object(change.route) ? change.route.resolvedDisposition : null;
    if (typeof resolved !== 'string' || resolved.length === 0) {
      throw new ProviderAddError('PROVIDER_EXPECTED_OUTCOME_REQUIRED', 'Declare preflight.expected or route.resolvedDisposition.', 2);
    }
    expected = { disposition: resolved };
  }
  change.preflight = structuredClone(preflight);
  const preflightInput = preflight.input;

  // ------------------------------------ stage 2: prepare the declared change
  let workspace = path.resolve(optionalText(options, 'workspace') ?? path.join(os.tmpdir(), 'sfx', 'provider-add'));
  // Each invocation owns its request; concurrent adds cannot overwrite it.
  workspace = path.join(workspace, randomUUID().replaceAll('-', ''));
  fs.mkdirSync(workspace, { recursive: true });
  const changeFile = path.join(workspace, `provider-add-${slug(providerId)}.change.json`);
  const changeRequest = createChangeRequest(change);
  fs.writeFileSync(changeFile, `${JSON.stringify(changeRequest)}\n`);

  const runStage = async mode => {
    try { return await deps.run(mode, changeFile, optionalText(options, 'config') === null ? null : bootConfiguration); }
    catch (error) { return { disposition: 'FAILED', error: error.message }; }
  };

  const prepared = await runStage('prepare');
  const prepareStage = { stage: 'prepare', disposition: 'FAILED', changeFile };
  stages.push(prepareStage);
  if (prepared.disposition !== 'PREPARED' || !prepared.authorityDigest || !prepared.parametersDigest || !prepared.modelId) {
    prepareStage.error = prepared.error ?? '';
    report.disposition = 'PROVIDER_ADD_FAILED';
    return report;
  }
  changeRequest.authorityDigest = prepared.authorityDigest;
  changeRequest.parametersDigest = prepared.parametersDigest;
  changeRequest.modelId = prepared.modelId;
  fs.writeFileSync(changeFile, `${JSON.stringify(changeRequest)}\n`);
  prepareStage.disposition = 'PREPARED';
  prepareStage.authorityDigest = prepared.authorityDigest;
  prepareStage.requestDigest = 'sha256:' + createHash('sha256').update(fs.readFileSync(changeFile)).digest('hex');

  // ------------------------------------------------------- stage 3: dry run
  const dryRun = await runStage('dry-run');
  stages.push(lifecycleStage('dry-run', dryRun, false));
  if (dryRun.disposition !== 'ROLLED_BACK') {
    report.disposition = 'PROVIDER_ADD_FAILED';
    return report;
  }

  // ------------------------------- stage 4: from-transaction preflight
  const preflightRun = await runStage('preflight');
  const preflightStage = lifecycleStage('preflight', preflightRun, false);
  const preflightResult = object(preflightRun.outcome) ? preflightRun.outcome : null;
  const preflightOutcome = preflightResult === null ? null
    : object(preflightResult.outcome) ? preflightResult.outcome : preflightResult;
  preflightStage.outcome = preflightOutcome;
  stages.push(preflightStage);
  if (preflightRun.disposition !== 'ROLLED_BACK' || !outcomeMatches(preflightOutcome, expected)) {
    preflightStage.disposition = 'FAILED';
    report.disposition = 'PROVIDER_ADD_FAILED';
    return report;
  }

  if (options.dryRun === true) {
    report.disposition = 'PROVIDER_CHANGE_AUTHORED';
    report.installed = false;
    report.dryRun = true;
    return report;
  }

  // --------------------------------------------------------- stage 5: install
  const installRun = await runStage('install');
  stages.push(lifecycleStage('install', installRun, true));
  if (installRun.disposition !== 'COMMITTED') {
    report.disposition = 'PROVIDER_ADD_FAILED';
    return report;
  }
  report.installed = true;

  // --------------------------------------------------- stage 6: verify live
  const verifySpec = object(spec.verify) ? spec.verify : {};
  const verifyCapability = typeof verifySpec.capabilityId === 'string' && verifySpec.capabilityId.length > 0
    ? verifySpec.capabilityId : capabilityId;
  const verifyInput = object(verifySpec.input) ? verifySpec.input : preflightInput;
  const verified = await deps.verify(verifyCapability, verifyInput, bootConfiguration);
  stages.push(verified);
  const expectedVerify = object(verifySpec.expected) ? verifySpec.expected : expected;
  if (!outcomeMatches(verified.outcome, expectedVerify)) {
    verified.disposition = 'FAILED';
    report.disposition = 'PROVIDER_ADD_FAILED';
    return report;
  }
  report.disposition = 'PROVIDER_ADD_INSTALLED';
  return report;
}

function lifecycleStage(stage, run, expectCommit) {
  const expected = expectCommit ? 'COMMITTED' : 'ROLLED_BACK';
  const value = {
    stage,
    disposition: run.disposition === expected ? expected : 'FAILED',
    exitCode: object(run) && 'disposition' in run ? 0 : 1
  };
  if (value.disposition === 'FAILED') value.error = String(run.error ?? '').slice(0, 400);
  return value;
}

export async function runProviderAddCli(argv, { stdout = process.stdout, stderr = process.stderr, stdin = process.stdin } = {}) {
  try {
    const options = parseArguments(argv);
    if (options.help === true) { stdout.write(HELP); return 0; }
    const report = await executeProviderAdd(options, { stdout, stderr, stdin });
    stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report.disposition === 'PROVIDER_ADD_FAILED' ? 4 : 0;
  } catch (error) {
    if (error instanceof ProviderAddError) {
      stderr.write(`${JSON.stringify({ code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) })}\n`);
      return error.exitCode;
    }
    stderr.write(`${JSON.stringify({ code: 'SIDEFX_FAILURE', message: error.message })}\n`);
    return 4;
  }
}
