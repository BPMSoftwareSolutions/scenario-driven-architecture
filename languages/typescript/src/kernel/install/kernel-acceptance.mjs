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
  CARRIER_CONTRACT, KernelInstallError, deliveryCommand, resolveInstallRoot, sha256Hex, stableJson,
  verifyInstall
} from './kernel-install.mjs';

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

// The declared command operation the estate installs to serve the suite. The
// names are the protocol seam, not a capability identity: the operation row
// resolves the declared read.
export const SUITE_READ_OPERATION = 'kernelAcceptanceSuite';
export const SUITE_READ_OBJECT = 'kernel';
export const SUITE_READ_VERB = 'acceptance-suite';

export const CONDITION_VOCABULARY = Object.freeze(['equals', 'present', 'number-greater-than', 'empty', 'one-of']);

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
  return { environment: scrubbed, present: present.sort() };
}

export function validateSuite(suite) {
  if (suite === null || typeof suite !== 'object' || Array.isArray(suite) || suite.suiteType !== SUITE_TYPE)
    throw new KernelInstallError('KERNEL_ACCEPTANCE_SUITE_REJECTED', `The acceptance suite must be a declared ${SUITE_TYPE}.`, 4);
  if (typeof suite.suiteId !== 'string' || suite.suiteId.length === 0)
    throw new KernelInstallError('KERNEL_ACCEPTANCE_SUITE_REJECTED', 'The acceptance suite declares no suiteId.', 4);
  if (!Array.isArray(suite.invocations) || suite.invocations.length === 0)
    throw new KernelInstallError('KERNEL_ACCEPTANCE_SUITE_REJECTED', 'The acceptance suite declares no invocations.', 4);
  for (const invocation of suite.invocations) {
    if (invocation === null || typeof invocation !== 'object' || Array.isArray(invocation))
      throw new KernelInstallError('KERNEL_ACCEPTANCE_SUITE_REJECTED', 'Every invocation must be an object.', 4);
    for (const field of ['id', 'command', 'operation', 'request', 'observed', 'expect']) {
      if (invocation[field] === undefined || invocation[field] === null)
        throw new KernelInstallError('KERNEL_ACCEPTANCE_SUITE_REJECTED',
          `Invocation ${invocation.id ?? '(unnamed)'} declares no ${field}.`, 4);
    }
    if (!Array.isArray(invocation.observed) || invocation.observed.length === 0)
      throw new KernelInstallError('KERNEL_ACCEPTANCE_SUITE_REJECTED',
        `Invocation ${invocation.id} must declare observed paths.`, 4);
    if (!Array.isArray(invocation.expect) || invocation.expect.length === 0)
      throw new KernelInstallError('KERNEL_ACCEPTANCE_SUITE_REJECTED',
        `Invocation ${invocation.id} must declare expectations.`, 4);
  }
  return suite;
}

export function walk(root, projectionPath) {
  if (root === null || root === undefined || typeof projectionPath !== 'string' || projectionPath.length === 0) return root ?? null;
  let current = root;
  for (const segment of projectionPath.split('.')) {
    if (current === null || typeof current !== 'object' || Array.isArray(current) || !Object.hasOwn(current, segment)) return null;
    current = current[segment];
  }
  return current === undefined ? null : current;
}

export function projectObserved(outcome, observed) {
  const projected = {};
  for (const projection of Array.isArray(observed) ? observed : []) {
    if (projection === null || typeof projection !== 'object') continue;
    if (typeof projection.name !== 'string' || projection.name.length === 0) continue;
    const value = walk(outcome, projection.path);
    projected[projection.name] = value === undefined ? null : value;
  }
  return projected;
}

const jsonEqual = (left, right) => stableJson(left) === stableJson(right);

function present(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.length > 0;
  return true;
}

function empty(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string' || Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}

// The declared condition vocabulary. Returns null when the condition holds,
// else the failure.
export function evaluateCondition(observed, condition) {
  if (condition === null || typeof condition !== 'object' || Array.isArray(condition)) return 'malformed declared condition';
  const { condition: type, path: conditionPath } = condition;
  if (typeof type !== 'string' || typeof conditionPath !== 'string' || conditionPath.length === 0)
    return 'malformed declared condition';
  const value = Object.hasOwn(observed, conditionPath) ? observed[conditionPath] : null;
  if (type === 'equals')
    return jsonEqual(value, condition.value) ? null : `equals ${conditionPath} observed ${JSON.stringify(value)}`;
  if (type === 'present')
    return present(value) ? null : `present ${conditionPath} absent`;
  if (type === 'number-greater-than') {
    const numeric = typeof value === 'number' && Number.isFinite(value);
    const bound = typeof condition.value === 'number' && Number.isFinite(condition.value);
    return numeric && bound && value > condition.value ? null
      : `number-greater-than ${conditionPath} observed ${JSON.stringify(value)} is not greater than ${JSON.stringify(condition.value)}`;
  }
  if (type === 'empty')
    return empty(value) ? null : `empty ${conditionPath} is not empty`;
  if (type === 'one-of') {
    if (!Array.isArray(condition.values) || condition.values.length === 0) return `one-of ${conditionPath} declares no values`;
    return condition.values.some(candidate => jsonEqual(value, candidate)) ? null
      : `one-of ${conditionPath} observed ${JSON.stringify(value)} is not one of the declared values`;
  }
  return `unknown declared condition ${type}`;
}

// The declared alternatives are tried in order; the first whose conditions all
// hold is the match. Nothing here interprets an invocation.
export function evaluateExpectations(observed, expect) {
  const rejections = [];
  for (const alternative of Array.isArray(expect) ? expect : []) {
    if (alternative === null || typeof alternative !== 'object') continue;
    const label = typeof alternative.label === 'string' ? alternative.label : 'declared';
    const conditions = Array.isArray(alternative.conditions) ? alternative.conditions : [];
    const unmet = conditions.map(condition => evaluateCondition(observed, condition)).filter(reason => reason !== null);
    if (unmet.length === 0) return { matchedExpectation: label, failure: null };
    rejections.push(`${label}: ${unmet.join('; ')}`);
  }
  return { matchedExpectation: null, failure: `no declared expectation matched (${rejections.join(' | ')})` };
}

// One declared invocation against one delivery: project every declared observed
// path from the outcome, then evaluate the declared alternatives.
export function evaluateDelivery(invocation, exitCode, standardOutput) {
  let delivery = null;
  try { delivery = JSON.parse((standardOutput ?? '').replace(/^\uFEFF/, '')); } catch { delivery = null; }
  if (delivery === null || typeof delivery !== 'object' || Array.isArray(delivery)) delivery = null;
  const disposition = delivery?.disposition ?? null;
  const errorCode = delivery?.errorCode ?? (exitCode === 0 ? null : `EXIT_${exitCode}`);
  const outcome = delivery?.outcome !== null && typeof delivery?.outcome === 'object' && !Array.isArray(delivery?.outcome)
    ? delivery.outcome : null;
  const observed = projectObserved(outcome, invocation.observed);
  const expected = Array.isArray(invocation.expect) ? invocation.expect : [];
  if (exitCode !== 0 || disposition !== 'terminated' || outcome === null) {
    return {
      disposition, errorCode, observed, expected, matched: false, matchedExpectation: null,
      failure: `delivery did not terminate (exit ${exitCode}, disposition ${disposition ?? 'none'}, ${errorCode ?? 'no error code'})`
    };
  }
  const evaluated = evaluateExpectations(observed, expected);
  return {
    disposition, errorCode, observed, expected, matched: evaluated.failure === null,
    matchedExpectation: evaluated.matchedExpectation, failure: evaluated.failure
  };
}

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
  const envelope = {
    deliveryType: CARRIER_CONTRACT,
    operation: SUITE_READ_OPERATION,
    request: { object: SUITE_READ_OBJECT, verb: SUITE_READ_VERB }
  };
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
  const { environment, present } = acceptanceEnvironment(process.env, credentialNames);

  const suite = resolveSuite(options, installRoot, command, args, environment, timeout);
  const suiteDigest = `sha256:${sha256Hex(Buffer.from(stableJson(suite), 'utf8'))}`;

  const invocations = [];
  const failures = [];
  for (const invocation of suite.invocations) {
    const envelope = {
      deliveryType: CARRIER_CONTRACT,
      operation: invocation.operation,
      request: invocation.request
    };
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
