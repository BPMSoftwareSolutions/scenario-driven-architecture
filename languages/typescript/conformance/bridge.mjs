// The node target's conformance bridge: a resolver body. It reads
// conformance-bridge-request.v1 lines on stdin, resolves each operation through
// the node kernel's generic provider resolver from the target's conformance
// bindings, invokes it, and answers conformance-bridge-answer.v1 lines on stdout.
// It holds no comparison, no schema knowledge, no suite and no operation
// identity: everything it resolves is declared in the bindings document.
import fs from 'node:fs';
import path from 'node:path';
import { resolveDeclaredProvider } from '../runtimes/node/declared-provider-operation.mjs';

const root = process.env.SDA_CONFORMANCE_ROOT;
const bindings = JSON.parse(fs.readFileSync(process.env.SDA_CONFORMANCE_BINDINGS, 'utf8'));
const moduleRoot = path.resolve(root, bindings.moduleRoot);
const operations = new Map(bindings.operations.map(operation => [operation.providerProfileId, operation]));
const providers = new Map();
const instances = new Map();

class Fault extends Error {
  constructor(code, message) { super(message); this.faultCode = code; }
}

function select(source, memberPath) {
  if (memberPath === undefined) return source;
  let current = source;
  for (const member of memberPath.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    current = current[member];
  }
  return current;
}

// A declared encoding turns the selected value into bytes.
const encoded = (value, encoding) => encoding === 'utf-8' ? Buffer.from(String(value), 'utf8')
  : encoding === 'json-text' ? Buffer.from(JSON.stringify(value), 'utf8')
  : encoding === 'base64' ? Buffer.from(String(value), 'base64') : value;

const argumentsOf = (declared, input, configuration, fallback) =>
  (declared ?? [fallback]).map(argument => encoded('literal' in argument ? structuredClone(argument.literal)
    : select(structuredClone(argument.from === 'input' ? input : configuration), argument.path), argument.encoding));

async function providerOf(operationId) {
  const operation = operations.get(operationId);
  if (!operation) throw new Fault('OPERATION_NOT_BOUND', operationId);
  if (!providers.has(operationId)) {
    try {
      providers.set(operationId, await resolveDeclaredProvider({ ...operation, factory: false, providerModuleRoot: moduleRoot }, undefined, {}));
    } catch (error) {
      throw new Fault('PROVIDER_NOT_RESOLVED', `${operationId}: ${error.message}`);
    }
  }
  return { operation, exported: providers.get(operationId) };
}

// A provider declared pure may not change what it was given.
async function callUnchanged(operation, callable, args) {
  const before = operation.effectClassification === 'pure' ? JSON.stringify(encode(args)) : undefined;
  const result = await callable(...args);
  if (before !== undefined && JSON.stringify(encode(args)) !== before) {
    throw new Fault('ARGUMENT_MUTATED', `${operation.providerProfileId} is declared pure but changed its arguments`);
  }
  return result;
}

function memberOf(instance, member, operationId) {
  const callable = instance?.[member];
  if (typeof callable !== 'function') throw new Fault('MEMBER_NOT_CALLABLE', `${operationId}: ${member}`);
  return callable.bind(instance);
}

async function invoke(request) {
  const { operation, exported } = await providerOf(request.operation);
  const argumentsFrom = (declared, fallback) => argumentsOf(declared, request.input, request.configuration, fallback);
  let callable = exported;
  if (operation.factory === true) {
    if (!instances.has(request.instance)) {
      const create = operation.construct === true ? (...args) => new exported(...args) : exported;
      const created = await callUnchanged(operation, create, argumentsFrom(operation.factoryArguments, { from: 'configuration' }));
      if (operation.initialize) {
        await callUnchanged(operation, memberOf(created, operation.initialize.member, request.operation), argumentsFrom(operation.initialize.arguments ?? [], undefined));
      }
      instances.set(request.instance, created);
    }
    const instance = instances.get(request.instance);
    callable = operation.invoke ? memberOf(instance, operation.invoke, request.operation) : instance;
    if (typeof callable !== 'function') throw new Fault('FACTORY_RESULT_NOT_CALLABLE', request.operation);
  }
  return await callUnchanged(operation, callable, argumentsFrom(operation.arguments, { from: 'input' }));
}

// Absence is not a declared value: encode it so it can never equal one.
function encode(value) {
  if (value === undefined) return { $undefined: true };
  if (Array.isArray(value)) return value.map(encode);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, encode(member)]));
  return value;
}

function codeOf(error) {
  if (typeof error?.code === 'string' && error.code.length > 0) return error.code;
  const leading = /^([A-Z][A-Z0-9_]*[A-Z0-9])(?![a-z])/.exec(String(error?.message ?? ''));
  return leading ? leading[1] : (error?.constructor?.name ?? 'THROWN');
}

async function answer(request) {
  if ('release' in request) {
    instances.delete(request.release);
    return { requestId: request.requestId, released: true };
  }
  try {
    return { requestId: request.requestId, value: encode(await invoke(request)) };
  } catch (error) {
    if (error instanceof Fault) return { requestId: request.requestId, fault: { code: error.faultCode, message: error.message } };
    return { requestId: request.requestId, refusal: { code: codeOf(error), message: String(error?.message ?? error) } };
  }
}

// A protocol line ends at a line feed and nowhere else (some line readers also
// break at U+2028 and U+2029, which JSON text may carry raw), and answers escape
// those two characters so any reader sees one line.
async function* protocolLines(stream) {
  let buffered = '';
  for await (const chunk of stream.setEncoding('utf8')) {
    buffered += chunk;
    for (let end = buffered.indexOf('\n'); end >= 0; end = buffered.indexOf('\n')) {
      yield buffered.slice(0, end).replace(/\r$/, '');
      buffered = buffered.slice(end + 1);
    }
  }
  if (buffered.length > 0) yield buffered;
}
const LINE_SEPARATORS = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`, 'gu');
const protocolLine = message => JSON.stringify(message)
  .replace(LINE_SEPARATORS, character => `\\u${character.charCodeAt(0).toString(16)}`) + '\n';

for await (const line of protocolLines(process.stdin)) {
  if (line.trim().length === 0) continue;
  let request;
  try { request = JSON.parse(line); } catch (error) {
    process.stdout.write(protocolLine({ requestId: 1, fault: { code: 'REQUEST_NOT_JSON', message: error.message } }));
    continue;
  }
  process.stdout.write(protocolLine(await answer(request)));
}
