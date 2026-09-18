#!/usr/bin/env node
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { invokeDeclaredCapability } from './invocation-boot.mjs';
import { readRuntimeConfiguration } from './runtime-configuration.mjs';

export const OBSERVATION_ALTITUDES = Object.freeze(['scenario', 'mechanic', 'provider', 'physical']);
const INPUT_TYPES = new Set(['json', 'text', 'number', 'boolean']);
const OPERATIONS = new Set(['invoke', 'observe']);
const CAPABILITY_IDENTITY = /^[a-z][a-z0-9.-]*$/;
const DEFAULT_TIMEOUT_MS = 120_000;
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

const help = `SideFX kernel entry
Invoke a declared capability with no terminal required: the kernel owns the
carrier (arguments, input, streams, exit disposition) and interprets the
declared graph.

  <entry> capability invoke <identity> [options]
  <entry> capability observe <identity> [options]

Options:
  --config FILE      Kernel boot configuration file (default: the kernel's own boot config)
  --input VALUE      Canonical JSON, @file.json, or - for standard input
  --input-type NAME  Type of a raw input scalar: json (default), text, number, boolean
  --display          Apply the capability's declared display projection
  --namespace NAME   Namespace the declared capability is selected in
  --observation-altitude NAME  Stream only the named semantic altitude (repeatable:
                     scenario, mechanic, provider, physical); observe only
  --trace            Select every observation altitude; observe only
  --json             Canonical JSON on standard output
  --timeout MS       Delivery timeout in milliseconds (default 120000)
  --help, -h         Show this help

The declared observation carrier (SIDEFX_OBSERVE=1) streams SFX_OBSERVATION
<json> lines on standard error. Exit 0 means delivery completed; inspect the
returned domain disposition. Exit 2: usage/input. Exit 3: not offered by the
estate. Exit 4: delivery/integrity.
`;

function parseCarrier(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, strict: true, options: {
      config: { type: 'string' }, input: { type: 'string' }, 'input-type': { type: 'string' },
      display: { type: 'boolean' }, namespace: { type: 'string' },
      'observation-altitude': { type: 'string', multiple: true },
      trace: { type: 'boolean' }, json: { type: 'boolean' }, timeout: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    } });
  } catch (error) {
    throw new KernelCarrierError('USAGE_ERROR', error.message, 2);
  }
  const { values, positionals } = parsed;
  if (values.help || positionals.length === 0) return { values, help: true };
  if (values.timeout !== undefined) {
    if (!/^\d+$/.test(values.timeout) || Number(values.timeout) <= 0 || Number(values.timeout) > 2_147_483_647) {
      throw new KernelCarrierError('INVALID_TIMEOUT', '--timeout must be a positive integer below 2147483648.', 2);
    }
  }
  if (values['input-type'] !== undefined && !INPUT_TYPES.has(values['input-type'])) {
    throw new KernelCarrierError('USAGE_ERROR', '--input-type must be json, text, number or boolean.', 2);
  }
  const [object, verb, ...operands] = positionals;
  if (object !== 'capability' || !OPERATIONS.has(verb)) {
    throw new KernelCarrierError('COMMAND_REJECTED',
      `Unknown operation ${[object, verb].filter(Boolean).join(' ')}. Run --help.`, 2);
  }
  if (operands.length !== 1 || !CAPABILITY_IDENTITY.test(operands[0])) {
    throw new KernelCarrierError('USAGE_ERROR', `Supply one capability identity for capability ${verb}.`, 2);
  }
  if (values.trace === true && verb !== 'observe') {
    throw new KernelCarrierError('OPTION_NOT_APPLICABLE', '--trace applies only to observation operations.', 2);
  }
  if (values['observation-altitude'] !== undefined && verb !== 'observe') {
    throw new KernelCarrierError('OPTION_NOT_APPLICABLE',
      '--observation-altitude applies only to observation operations.', 2);
  }
  if (values['observation-altitude'] !== undefined
    && !values['observation-altitude'].every(altitude => OBSERVATION_ALTITUDES.includes(altitude))) {
    throw new KernelCarrierError('OPTION_NOT_APPLICABLE',
      '--observation-altitude names a semantic altitude: scenario, mechanic, provider, physical.', 2);
  }
  const request = {
    subject: operands[0],
    ...(values.namespace === undefined ? {} : { namespace: values.namespace }),
    ...(values.display === undefined ? {} : { display: values.display }),
    ...(values['input-type'] === undefined ? {} : { inputType: values['input-type'] }),
  };
  if (verb === 'observe') {
    request.observationAltitudes = values['observation-altitude'] === undefined
      ? (values.trace === true ? [...OBSERVATION_ALTITUDES] : ['scenario'])
      : values['observation-altitude'];
  }
  return { values, verb, request };
}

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

export async function runKernelEntry(argv, { stdout = process.stdout, stderr = process.stderr, stdin = process.stdin } = {}) {
  const json = argv.includes('--json');
  try {
    const parsed = parseCarrier(argv);
    if (parsed.help) {
      stdout.write(help);
      return 0;
    }
    const { values, verb, request } = parsed;
    request.input = await canonicalInput(values, stdin);
    if (verb === 'observe' && request.display === undefined) request.display = true;
    const bootConfiguration = values.config === undefined ? undefined : await readRuntimeConfiguration(path.resolve(values.config));
    const observe = process.env.SIDEFX_OBSERVE === '1'
      ? value => stderr.write('SFX_OBSERVATION ' + JSON.stringify(value) + '\n')
      : undefined;
    const timeoutMs = values.timeout === undefined ? DEFAULT_TIMEOUT_MS : Number(values.timeout);
    const result = await withTimeout(timeoutMs, () => invokeDeclaredCapability({ request,
      ...(observe === undefined ? {} : { onObservation: observe }),
      ...(bootConfiguration === undefined ? {} : { bootConfiguration }) }));
    stdout.write(`${JSON.stringify(result.outcome ?? result, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (error.code === 'EPIPE') return 0;
    const errorCode = error.code ?? /^[A-Z][A-Z0-9_]+(?=:|$)/.exec(error.message)?.[0] ?? 'SIDEFX_FAILURE';
    const errorRecord = { ...record(error), code: errorCode };
    stderr.write(json ? `${JSON.stringify({ error: errorRecord })}\n`
      : `${errorRecord.code}: ${errorRecord.message}${errorRecord.details ? `\n${JSON.stringify(errorRecord.details, null, 2)}` : ''}\n`);
    return error.exitCode ?? 4;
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
  runKernelEntry(process.argv.slice(2), {}).then(code => { process.exitCode = code; }, () => { process.exitCode = 4; });
}
