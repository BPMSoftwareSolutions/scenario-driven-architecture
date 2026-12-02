// The declared kernel acceptance evaluator for the Node resolver home.
//
// The suite is declared data (sfx-kernel-acceptance-suite.v1): each invocation
// declares its request envelope, the observed paths projected from the delivery
// outcome, and the conditions evaluated with the declared vocabulary (equals,
// present, number-greater-than, empty, one-of). The evaluator interprets no
// invocation identity and holds no path, digest, capability id or objective
// string: adding an invocation is a document change in the estate.
//
// The suite is read from an explicit document (tests and re-recording), the
// install root's suite file, or the installed kernel's declared
// acceptance-suite read. The child processes run with every credential name the
// admitted install manifest's vaultRealization declares absent, the
// manifest-stamped sfx-kernel-acceptance.v1 receipt is written next to the
// manifest, and any mismatch fails closed with exit 4. The identical contract
// is carried natively by the Python and C# resolver homes.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  KernelInstallError, deliveryCommand, resolveInstallRoot, sha256Hex, stableJson,
  verifyInstall
} from './kernel-install.mjs';

import { loadTransformationProgram } from '../../../runtimes/node/semantic-transformation-program.mjs';

const sejRoot = new URL('../../../../../kernel/semantic-authority/consumer/', import.meta.url);
function loadPinnedProgram(name) {
  const bundle = JSON.parse(fs.readFileSync(new URL(`${name}.sej.bundle.v1.json`, sejRoot), 'utf8'));
  return { bundle, program: loadTransformationProgram(
    fs.readFileSync(new URL(bundle.authorityRef, sejRoot)),
    fs.readFileSync(new URL(bundle.profileRef, sejRoot)), bundle) };
}
const acceptance = loadPinnedProgram('kernel-acceptance');
const envelope = loadPinnedProgram('command-envelope');
export const ACCEPTANCE_SEJ_AUTHORITY_DIGEST = acceptance.bundle.authorityDigest;
export const ENVELOPE_SEJ_AUTHORITY_DIGEST = envelope.bundle.authorityDigest;
const decision = (program, entry, input) => {
  try { return program.execute(entry, input); }
  catch (error) { throw new KernelInstallError(error.code ?? 'SEJ_EXECUTION_REJECTED', error.message, 4); }
};
const acceptanceDecision = (entry, input) => decision(acceptance.program, entry, input);
export const constructInvocationEnvelope = invocation => decision(envelope.program, 'construct-invocation-envelope', invocation);
export const constructSuiteReadEnvelope = () => decision(envelope.program, 'construct-suite-read-envelope', {});

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

export const ACCEPTANCE_RECEIPT_TYPE = 'sfx-kernel-acceptance.v1';
export const ACCEPTANCE_RECEIPT_NAME = 'kernel-acceptance-receipt.json';
export const SUITE_TYPE = 'sfx-kernel-acceptance-suite.v1';
export const SUITE_FILE_NAME = 'kernel-acceptance-suite.json';
export const DEFAULT_ACCEPTANCE_TIMEOUT_MS = 600_000;

export const CONDITION_VOCABULARY = Object.freeze(acceptanceDecision('condition-vocabulary', null));

// The child environment with every declared credential name removed. The scrub
// is case-insensitive so the same names are absent on every host.
export function acceptanceEnvironment(environment = process.env, credentialNames = []) {
  const forbidden = new Set(credentialNames.map(name => name.toUpperCase()));
  const scrubbed = {};
  const present = [];
  for (const [name, value] of Object.entries(environment)) {
    if (forbidden.has(name.toUpperCase())) { present.push(name); continue; }
    scrubbed[name] = value;
  }
  return { environment: scrubbed, presentBeforeScrub: present.sort() };
}

// Policy is resolved from one digest-bound shared SEJ authority.
export const validateSuite = suite => acceptanceDecision('validate-suite', suite);
export const walk = (root, projectionPath) => acceptanceDecision('walk', { root: root ?? null, path: projectionPath ?? null });
export const projectObserved = (outcome, observed) => acceptanceDecision('project-observed', { outcome: outcome ?? null, observed });
export const evaluateCondition = (observed, condition) => acceptanceDecision('evaluate-condition', { observed, condition });
export const evaluateExpectations = (observed, expect) => acceptanceDecision('evaluate-expectations', { observed, expect });
export const evaluateDelivery = (invocation, exitCode, standardOutput) =>
  acceptanceDecision('evaluate-delivery', { invocation, exitCode, standardOutput });

function runDelivery(command, args, workingDirectory, envelope, environment, timeout) {
  const run = spawnSync(command, args, {
    cwd: workingDirectory,
    env: environment,
    input: JSON.stringify(envelope),
    encoding: 'utf8',
    timeout,
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true
  });
  if (run.error?.code === 'ETIMEDOUT')
    throw new KernelInstallError('ACCEPTANCE_TIMEOUT', `The acceptance delivery exceeded ${timeout}ms.`, 4,
      { command, timeoutMs: timeout });
  return { exitCode: run.status ?? 4, stdout: run.stdout ?? '' };
}

// The declared suite for this acceptance run: an explicit document (tests and
// re-recording), the install root's suite file, or the installed kernel's
// declared acceptance-suite read. The latter keeps the document estate-owned:
// the operation row and the read are installed authority.
export function resolveSuite(options, installRoot, command, args, environment, timeout) {
  if (options.suiteDocument !== undefined) return validateSuite(options.suiteDocument);
  if (options.suite !== undefined) return validateSuite(readJson(path.resolve(options.suite)));
  const local = path.join(installRoot, SUITE_FILE_NAME);
  if (fs.existsSync(local)) return validateSuite(readJson(local));
  const envelope = constructSuiteReadEnvelope();
  const run = runDelivery(command, args, installRoot, envelope, environment, timeout);
  let delivery = null;
  try { delivery = JSON.parse((run.stdout ?? '').replace(/^\uFEFF/, '')); } catch { delivery = null; }
  if (delivery === null || typeof delivery !== 'object' || Array.isArray(delivery)) delivery = null;
  const outcome = delivery?.outcome !== null && typeof delivery?.outcome === 'object' && !Array.isArray(delivery?.outcome)
    ? delivery.outcome : null;
  const result = outcome?.result !== null && typeof outcome?.result === 'object' && !Array.isArray(outcome?.result)
    ? outcome.result : null;
  const suite = result?.outcome !== null && typeof result?.outcome === 'object' && !Array.isArray(result?.outcome)
    ? result.outcome : result;
  if (run.exitCode !== 0 || delivery?.disposition !== 'terminated' || suite === null || typeof suite !== 'object') {
    throw new KernelInstallError('KERNEL_ACCEPTANCE_SUITE_NOT_RESOLVED',
      'The installed kernel did not serve the declared acceptance suite; install the estate suite and retry.', 4,
      { exitCode: run.exitCode, errorCode: delivery?.errorCode ?? null });
  }
  return validateSuite(suite);
}

// Run the declared acceptance suite against the admitted entry's declared
// delivery command with every manifest-declared credential name absent, write
// the manifest-stamped receipt, and fail closed on any mismatch.
export function acceptKernel(options = {}) {
  const timeout = options.timeout ?? DEFAULT_ACCEPTANCE_TIMEOUT_MS;
  if (!Number.isInteger(timeout) || timeout < 1)
    throw new KernelInstallError('USAGE_ERROR', '--timeout needs a positive integer.', 2);
  const { installRoot, manifestPath } = resolveInstallRoot(options);
  const verified = verifyInstall({ installRoot, manifest: manifestPath });
  const manifest = verified.manifest;
  const { command, args, entryPath } = deliveryCommand(manifest, installRoot);
  if (!fs.existsSync(entryPath)) throw new KernelInstallError('KERNEL_ENTRY_NOT_FOUND', `No ${entryPath}.`, 4);

  // The credential names the child processes must not see are declared by the
  // install manifest's vault realization; the boot credential and every
  // provider credential resolve through the declared vault.
  const credentialNames = Array.isArray(manifest.vaultRealization?.credentialReferences)
    ? manifest.vaultRealization.credentialReferences.filter(name => typeof name === 'string' && name.length > 0)
    : [];
  if (credentialNames.length === 0)
    throw new KernelInstallError('KERNEL_ACCEPTANCE_CREDENTIALS_NOT_DECLARED',
      "The install manifest's vaultRealization declares no credentialReferences; acceptance cannot prove credential non-disclosure.", 4);
  const { environment, presentBeforeScrub: present } = acceptanceEnvironment(process.env, credentialNames);

  const suite = resolveSuite(options, installRoot, command, args, environment, timeout);
  const suiteDigest = `sha256:${sha256Hex(Buffer.from(stableJson(suite), 'utf8'))}`;

  const invocations = [];
  const failures = [];
  for (const invocation of suite.invocations) {
    const envelope = constructInvocationEnvelope(invocation);
    const started = Date.now();
    const run = runDelivery(command, args, installRoot, envelope, environment, timeout);
    const evaluated = evaluateDelivery(invocation, run.exitCode, run.stdout);
    const record = {
      id: invocation.id,
      command: invocation.command ?? invocation.id,
      exitCode: run.exitCode,
      durationMilliseconds: Date.now() - started,
      disposition: evaluated.disposition,
      errorCode: evaluated.errorCode,
      observed: evaluated.observed,
      expected: evaluated.expected,
      matched: evaluated.matched,
      ...(evaluated.matchedExpectation === null ? {} : { matchedExpectation: evaluated.matchedExpectation }),
      ...(evaluated.failure === null ? {} : { failure: evaluated.failure })
    };
    if (evaluated.failure !== null) failures.push(`${invocation.id}: ${evaluated.failure}`);
    invocations.push(record);
  }

  const receipt = {
    receiptType: ACCEPTANCE_RECEIPT_TYPE,
    status: failures.length === 0 ? 'ACCEPTED' : 'REJECTED',
    kernelLanguage: manifest.kernelLanguage,
    rid: manifest.rid,
    installRoot,
    manifestPath: verified.manifestPath,
    manifestDigest: verified.manifestDigest,
    artifactDigest: verified.artifactDigest,
    sdaRevision: manifest.sdaRevision,
    sourceState: manifest.sourceState ?? 'clean',
    vaultRealization: manifest.vaultRealization,
    parity: manifest.parity,
    suite: { suiteId: suite.suiteId, suiteDigest },
    credentialEnvironment: {
      scrubbed: credentialNames,
      presentBeforeScrub: present,
      vaultOnly: true,
      meaning: "the acceptance child processes ran with every credential environment name declared by the install manifest's vaultRealization absent; the boot credential and provider credentials resolve only through the declared vault"
    },
    invocations,
    acceptedAt: new Date().toISOString()
  };
  const receiptPath = path.join(installRoot, ACCEPTANCE_RECEIPT_NAME);
  writeJson(receiptPath, receipt);
  if (failures.length > 0) {
    throw new KernelInstallError('ACCEPTANCE_REJECTED',
      `The installed ${manifest.kernelLanguage} kernel failed acceptance: ${failures.join('; ')}`, 4,
      { receipt: receiptPath, failures });
  }
  return { status: 'ACCEPTED', installRoot, manifestPath: verified.manifestPath, receiptPath, manifest, receipt };
}
