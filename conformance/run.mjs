// The conformance driver: runs every suite the manifest declares against one
// target, through that target's bridge, and judges every target by the same
// rule. The suites are the authority; this only reports.
//
//   node conformance/run.mjs --target <language> [--suite <text>] [--consumer <directory>]
//
// It reads the target's bindings, runs their build commands, starts the bridge,
// sends each vector's steps as conformance-bridge-request.v1 lines, holds each
// answer to conformance-bridge-answer.v1, and compares it with the step's
// declared outcome by the suite's declared comparison. A suite whose operation
// the target does not bind is reported as not embodied. An owed suite (the
// manifest's owed locations) is run the same way and reported apart: each
// vector it fails is behavior the target owes. A target that passes every
// vector of an owed suite fails its run until the suite is promoted. Nothing
// here names a suite, operation, contract or target.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { isDeepStrictEqual, parseArgs } from 'node:util';
<<<<<<< Updated upstream
import {
  ROOT, readJson, loadManifest, suiteFiles, owedFiles, bindingFiles, createValidator, documentResolver, vectorConfiguration,
  vectorEnvironment, vectorDirectories, createDirectories, resolveDirectories, observedPaths, observe, unorderedPaths, unordered, emissionPaths, observeEmissions, instantsByForm, formatErrors
} from './lib.mjs';
=======
import { ROOT, readJson, loadManifest, filesOf, suiteFiles, bindingFiles, createValidator, documentResolver, vectorConfiguration, formatErrors } from './lib.mjs';
>>>>>>> Stashed changes

const ANSWER_TIMEOUT_MS = 120_000;

const { values: options } = parseArgs({ options: { target: { type: 'string' }, suite: { type: 'string' }, consumer: { type: 'string' } } });
if (!options.target) {
  console.error('usage: node conformance/run.mjs --target <language> [--suite <text>] [--consumer <directory>]');
  process.exit(2);
}

const manifest = loadManifest();
const { ajv } = createValidator(manifest);
const answerHolds = ajv.getSchema(manifest.protocol.answer);
const requestHolds = ajv.getSchema(manifest.protocol.request);

// A consumer runs its own suites through this driver and this repository's
// bridges: every suite in <consumer>/conformance/suites and every operation
// bindings document in <consumer>/conformance/bindings. The authority suite does
// not govern them, so each is held here to its protocol contract and to the
// contracts a suite declares. A consumer binds operations only; it declares no
// bridge, and an operation bound twice is a conflict.
const CONSUMER_SUITES = { dir: 'conformance/suites', match: '\\.v\\d+\\.json$' };
const CONSUMER_BINDINGS = { dir: 'conformance/bindings', match: '\\.json$' };
const consumer = options.consumer === undefined ? null : path.resolve(options.consumer);
const consumerFailures = [];
function consumerHolds(schema, value, label) {
  const validate = ajv.getSchema(schema);
  if (!validate) consumerFailures.push(`${label}: names contract ${schema}, which no schema set declares`);
  else if (!validate(value)) consumerFailures.push(`${label} violates ${schema}\n${formatErrors(validate.errors)}`);
}
// A consumer's documents are named by its directory, so --suite <directory name>/ selects its suites alone.
const consumerLabel = file => `${path.basename(consumer)}/${file}`;
const consumerBindings = consumer === null ? [] : filesOf(CONSUMER_BINDINGS, consumer).map(file => {
  const document = readJson(file, consumer);
  consumerHolds(manifest.protocol.bindings, document, consumerLabel(file));
  if (document.bridge) consumerFailures.push(`${consumerLabel(file)}: a consumer binds operations only; the bridge of ${document.language} is this repository's`);
  return document;
});
const consumerSuites = consumer === null ? [] : filesOf(CONSUMER_SUITES, consumer).map(file => {
  const suite = readJson(file, consumer);
  const label = consumerLabel(file);
  consumerHolds(manifest.protocol.suite, suite, label);
  const declared = suite.contracts ?? {};
  const resolve = documentResolver(suite, consumer);
  for (const vector of suite.vectors ?? []) {
    if (declared.configuration && vector.configuration) {
      consumerHolds(declared.configuration, vectorConfiguration(suite, vector, resolve), `${label}#${vector.vectorId} configuration`);
    }
    (vector.steps ?? []).forEach((step, index) => {
      const expected = resolve(step.expected);
      if (declared.input) consumerHolds(declared.input, resolve(step.input), `${label}#${vector.vectorId} step ${index} input`);
      if (declared.output && 'value' in expected) consumerHolds(declared.output, expected.value, `${label}#${vector.vectorId} step ${index} expected value`);
    });
  }
  return { file: label, suite, root: consumer };
});

// A language's bindings are its bridge document and every operation document
// of the same language, merged.
const documents = [...bindingFiles(manifest).map(file => readJson(file)), ...consumerBindings]
  .filter(document => document.language === options.target);
const bridgeDocument = documents.find(document => document.bridge);
if (!bridgeDocument) {
  console.error(`TARGET_NOT_BOUND: no bindings document declares the bridge of language '${options.target}'`);
  process.exit(2);
}
const bindings = { ...bridgeDocument, operations: documents.flatMap(document => document.operations) };
const profiles = bindings.operations.map(operation => operation.providerProfileId);
for (const duplicate of new Set(profiles.filter((profile, index) => profiles.indexOf(profile) !== index))) {
  consumerFailures.push(`${options.target} binds ${duplicate} more than once`);
}
if (consumerFailures.length) {
  console.error(`CONSUMER_CONFORMANCE_INVALID\n${consumerFailures.join('\n')}`);
  process.exit(2);
}
const bindingsFile = path.join(os.tmpdir(), `sda-conformance-bindings-${options.target}-${process.pid}.json`);
fs.writeFileSync(bindingsFile, JSON.stringify(bindings));
<<<<<<< Updated upstream
const bound = new Set(bindings.operations.map(operation => operation.providerProfileId));
const suites = [...suiteFiles(manifest).map(file => ({ file, owed: false })), ...owedFiles(manifest).map(file => ({ file, owed: true }))]
  .map(({ file, owed }) => ({ file, owed, suite: readJson(file) }))
=======
const bound = new Set(profiles);
const suites = [...suiteFiles(manifest).map(file => ({ file, suite: readJson(file), root: ROOT })), ...consumerSuites]
>>>>>>> Stashed changes
  .filter(({ file }) => options.suite === undefined || file.includes(options.suite));

function words(command) {
  return command.map(word => {
    if (typeof word === 'string') return word;
    if ('env' in word) return process.env[word.env] ?? word.default;
    const files = [];
    const pattern = new RegExp(word.argfile.match, 'u');
    const walk = dir => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (pattern.test(entry.name)) files.push(full.split(path.sep).join('/'));
      }
    };
    walk(path.join(ROOT, word.argfile.dir));
    const argfile = path.join(os.tmpdir(), `sda-conformance-${options.target}-${process.pid}.args`);
    fs.writeFileSync(argfile, files.sort().map(file => `"${file}"`).join('\n') + '\n');
    return `@${argfile}`;
  });
}

const workingDirectory = path.join(ROOT, bindings.bridge.workingDirectory ?? '.');
for (const command of bindings.bridge.build) {
  const [program, ...args] = words(command);
  const built = spawnSync(program, args, { cwd: workingDirectory, stdio: 'inherit', windowsHide: true });
  if (built.status !== 0) {
    console.error(`BRIDGE_BUILD_FAILED: ${[program, ...args].join(' ')} (exit ${built.status ?? built.error?.message})`);
    process.exit(1);
  }
}

const [program, ...args] = words(bindings.bridge.command);
let nextRequestId = 1;

// A protocol line ends at a line feed and nowhere else: some line readers also
// break at U+2028 and U+2029, which JSON text may carry raw, so requests escape
// them and answers are split here by line feed alone. Every bridge's answers
// and requests go through these two.
const LINE_SEPARATORS = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`, 'gu');
const protocolLine = message => JSON.stringify(message)
  .replace(LINE_SEPARATORS, character => `\\u${character.charCodeAt(0).toString(16)}`) + '\n';
function onLines(stream, listener) {
  let buffered = '';
  stream.setEncoding('utf8');
  stream.on('data', chunk => {
    buffered += chunk;
    for (let end = buffered.indexOf('\n'); end >= 0; end = buffered.indexOf('\n')) {
      const line = buffered.slice(0, end).replace(/\r$/, '');
      buffered = buffered.slice(end + 1);
      if (line.trim().length > 0) listener(line);
    }
  });
}

// One bridge process per distinct vector environment, started when a vector
// first needs it: the bridge of a vector that declares no environment runs in
// the driver's own environment, and a vector's declared variables are added to
// it for that vector's bridge. Every bridge is ended at the end of the run.
const bridges = new Map();
function bridgeFor(environment) {
  const key = JSON.stringify(Object.keys(environment).sort().map(name => [name, environment[name]]));
  if (!bridges.has(key)) bridges.set(key, startBridge(environment));
  return bridges.get(key);
}

function startBridge(environment) {
  const bridge = spawn(program, args, {
    cwd: workingDirectory,
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
    env: { ...process.env, SDA_CONFORMANCE_ROOT: ROOT, SDA_CONFORMANCE_BINDINGS: bindingsFile, ...environment }
  });
  let ended = null;
  const pending = new Map();
  const failPending = reason => {
    for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(new Error(reason)); }
    pending.clear();
  };
  bridge.on('error', error => { ended = `BRIDGE_START_FAILED: ${error.message}`; failPending(ended); });
  bridge.on('exit', code => { ended = `BRIDGE_EXITED: ${code}`; failPending(ended); });
  onLines(bridge.stdout, line => {
    let answer;
    try { answer = JSON.parse(line); } catch { failPending(`BRIDGE_ANSWER_NOT_JSON: ${line.slice(0, 200)}`); return; }
    if (!answerHolds(answer)) { failPending(`BRIDGE_ANSWER_VIOLATES_CONTRACT: ${line.slice(0, 200)}\n${formatErrors(answerHolds.errors)}`); return; }
    const waiter = pending.get(answer.requestId);
    if (!waiter) { failPending(`BRIDGE_ANSWER_UNREQUESTED: ${answer.requestId}`); return; }
    pending.delete(answer.requestId);
    clearTimeout(waiter.timer);
    waiter.resolve(answer);
  });
  const ask = request => {
    const message = { requestId: nextRequestId++, ...request };
    if (!requestHolds(message)) throw new Error(`DRIVER_REQUEST_VIOLATES_CONTRACT\n${formatErrors(requestHolds.errors)}`);
    if (ended) return Promise.reject(new Error(ended));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(message.requestId);
        reject(new Error(`BRIDGE_ANSWER_TIMEOUT after ${ANSWER_TIMEOUT_MS} ms`));
      }, ANSWER_TIMEOUT_MS);
      pending.set(message.requestId, { resolve, reject, timer });
      bridge.stdin.write(protocolLine(message));
    });
  };
  return { ask, end: () => bridge.stdin.end() };
}

// What a step's collaborators received, compared as a JSON value when the step
// declares it, for every bridge instance; absent from an answer is nothing received.
const ACCOMPANIMENTS = { calls: {}, observed: {}, sequence: [], streams: {} };
const accompaniment = (answer, member) => answer[member] ?? ACCOMPANIMENTS[member];

// A declared refusal is its code (or, under message comparison, its whole
// message), written alone or as the code member of an object that also
// declares the refusal's details and exit code, each compared when declared.
function judge(comparison, expected, answer) {
  if ('fault' in answer) return false;
  for (const member of Object.keys(ACCOMPANIMENTS)) {
    if (member in expected && !isDeepStrictEqual(accompaniment(answer, member), expected[member])) return false;
  }
  if ('value' in expected) return 'value' in answer && isDeepStrictEqual(answer.value, expected.value);
  const declaredRefusal = typeof expected.refusal === 'string' ? { code: expected.refusal } : expected.refusal;
  if ('refusal' in answer) {
    for (const member of ['details', 'exitCode']) {
      if (member in declaredRefusal && !isDeepStrictEqual(answer.refusal[member], declaredRefusal[member])) return false;
    }
    if (comparison.refusal === 'any') return true;
    if (comparison.refusal === 'message') return answer.refusal.message === declaredRefusal.code;
    return answer.refusal.code === declaredRefusal.code;
  }
  return comparison.refusal === 'any' && 'value' in answer && answer.value === declaredRefusal.code;
}

const show = answer => 'value' in answer ? JSON.stringify(answer.value)
  : 'refusal' in answer ? `refused ${answer.refusal.code}${answer.refusal.message ? ` (${answer.refusal.message.slice(0, 160)})` : ''}${'details' in answer.refusal ? ` details ${JSON.stringify(answer.refusal.details)}` : ''}${'exitCode' in answer.refusal ? ` exitCode ${answer.refusal.exitCode}` : ''}`
  : 'fault' in answer ? `fault ${answer.fault.code}${answer.fault.message ? ` (${answer.fault.message.slice(0, 160)})` : ''}`
  : JSON.stringify(answer);
// The declared accompaniments of a step, beside its value or refusal, and what the answer carried for them.
const withAccompaniments = (text, expected, answer) => [text, ...Object.keys(ACCOMPANIMENTS).filter(member => member in expected)
  .map(member => `${member} ${JSON.stringify(accompaniment(answer, member))}`)].join(' ');
const declared = expected => withAccompaniments('value' in expected ? JSON.stringify(expected.value)
  : `refuse ${typeof expected.refusal === 'string' ? expected.refusal : JSON.stringify(expected.refusal)}`, expected, expected);
const clipped = text => text.length > 2000 ? `${text.slice(0, 2000)}... (${text.length} characters)` : text;

<<<<<<< Updated upstream
const tally = () => ({ suites: 0, notEmbodied: [], vectorsPassed: 0, vectorsFailed: 0, failures: [] });
const report = { target: options.target, ...tally(), owed: { ...tally(), met: [] } };
for (const { file, suite, owed } of suites) {
  const record = owed ? report.owed : report;
  if (!bound.has(suite.operation)) { record.notEmbodied.push(file); continue; }
  record.suites++;
  const failedBefore = record.vectorsFailed;
  const resolve = documentResolver(suite);
=======
const report = { target: options.target, suites: 0, notEmbodied: [], vectorsPassed: 0, vectorsFailed: 0, failures: [] };
for (const { file, suite, root } of suites) {
  if (!bound.has(suite.operation)) { report.notEmbodied.push(file); continue; }
  report.suites++;
  const resolve = documentResolver(suite, root);
>>>>>>> Stashed changes
  for (const vector of suite.vectors) {
    const instance = `${suite.suiteId}#${vector.vectorId}`;
    const { ask } = bridgeFor(vectorEnvironment(vector, resolve));
    const paths = observedPaths(suite, vector);
    const reordered = unorderedPaths(suite, vector);
    const emitted = emissionPaths(suite, vector);
    // The vector's fresh directories live from its first step until its instance is released.
    const declaredDirectories = vectorDirectories(vector, resolve);
    const directories = createDirectories(declaredDirectories, os.tmpdir());
    const located = Object.keys(directories).length ? { directories } : {};
    // A {"$directory"} in the configuration or an input is the absolute path of the directory or file it names.
    const declaredConfiguration = vectorConfiguration(suite, vector, resolve);
    const configuration = declaredConfiguration === undefined ? undefined : resolveDirectories(declaredConfiguration, directories);
    const failures = [];
    for (const [index, step] of vector.steps.entries()) {
      let expected = resolve(step.expected);
      let answer;
      // A step's member call, kept result and gates cross with its request.
      const stepped = Object.fromEntries(['invoke', 'keep', 'gates'].filter(member => member in step).map(member => [member, step[member]]));
      try {
        answer = await ask({ operation: suite.operation, instance, ...(configuration === undefined ? {} : { configuration }), input: resolveDirectories(resolve(step.input), directories), ...located, ...stepped });
      } catch (error) {
        answer = { fault: { code: 'DRIVER', message: error.message } };
      }
      // An observed vector compares only the declared members of the answer's value; its accompaniments are compared whole.
      const stepPaths = step.observe ?? paths;
      if (stepPaths && 'value' in answer) answer = { ...answer, value: observe(answer.value, stepPaths) };
      // Declared emission paths project each observer's emissions, as observe projects the value.
      if (emitted) answer = observeEmissions(answer, emitted);
      // Declared instant members compare by form: both sides are normalized alike.
      if (suite.comparison.instants) {
        answer = instantsByForm(answer, suite.comparison.instants);
        expected = instantsByForm(expected, suite.comparison.instants);
      }
      // Declared unordered paths compare as multisets: both sides are reordered alike.
      if (reordered) {
        answer = unordered(answer, reordered);
        expected = unordered(expected, reordered);
      }
      if (!judge(suite.comparison, expected, answer)) {
        failures.push({ step: index, declared: clipped(declared(expected)), observed: clipped(withAccompaniments(show(answer), expected, answer)) });
      }
    }
    try { await ask({ release: instance }); } catch { /* the bridge's end is reported by the next request */ }
    for (const directory of Object.values(directories)) fs.rmSync(directory, { recursive: true, force: true });
    if (failures.length) { record.vectorsFailed++; record.failures.push({ file, vectorId: vector.vectorId, failures }); }
    else record.vectorsPassed++;
  }
  // An owed suite the target meets in full is no longer owed by it: promote it.
  if (owed && record.vectorsFailed === failedBefore) report.owed.met.push(file);
}
for (const bridge of bridges.values()) bridge.end();

console.log(`target              : ${report.target}`);
console.log(`suites run          : ${report.suites}`);
console.log(`suites not embodied : ${report.notEmbodied.length}`);
console.log(`vectors passed      : ${report.vectorsPassed}`);
console.log(`vectors failed      : ${report.vectorsFailed}`);
for (const failure of report.failures) {
  console.log(`\n  ${failure.file} #${failure.vectorId}`);
  for (const step of failure.failures) console.log(`      step ${step.step}\n         declared: ${step.declared}\n         observed: ${step.observed}`);
}
if (report.notEmbodied.length) console.log(`\nnot embodied by ${report.target}:\n${report.notEmbodied.map(file => `  ${file}`).join('\n')}`);
// The owed behavior: reported, not judged, except a suite the target now meets in full.
const vectorsOf = file => suites.find(entry => entry.file === file).suite.vectors.length;
console.log(`\nowed suites run          : ${report.owed.suites}`);
console.log(`owed suites not embodied : ${report.owed.notEmbodied.length} (${report.owed.notEmbodied.reduce((sum, file) => sum + vectorsOf(file), 0)} vectors)`);
console.log(`owed vectors failing     : ${report.owed.vectorsFailed}`);
console.log(`owed vectors met         : ${report.owed.vectorsPassed}`);
for (const failure of report.owed.failures) {
  const [first] = failure.failures;
  console.log(`\n  owed ${failure.file} #${failure.vectorId}\n      step ${first.step}\n         declared: ${first.declared.slice(0, 400)}\n         observed: ${first.observed.slice(0, 400)}`);
}
if (report.owed.notEmbodied.length) console.log(`\nowed and not embodied by ${report.target}:\n${report.owed.notEmbodied.map(file => `  ${file}`).join('\n')}`);
for (const file of report.owed.met) console.log(`\nOWED_SUITE_MET: ${report.target} passes every vector of ${file}; promote it to a suite location, with every target meeting it`);
process.exitCode = report.vectorsFailed || report.owed.met.length ? 1 : 0;
