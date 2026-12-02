// The node target's conformance bridge: a resolver body. It reads
// conformance-bridge-request.v1 lines on stdin, resolves each operation through
// the node kernel's generic provider resolver from the target's conformance
// bindings, invokes it, and answers conformance-bridge-answer.v1 lines on stdout.
// It holds no comparison, no schema knowledge, no suite and no operation
// identity: everything it resolves is declared in the bindings document.
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';
import { resolveDeclaredProvider } from '../runtimes/node/declared-provider-operation.mjs';

const root = process.env.SDA_CONFORMANCE_ROOT;
const bindings = JSON.parse(fs.readFileSync(process.env.SDA_CONFORMANCE_BINDINGS, 'utf8'));
const moduleRoot = path.resolve(root, bindings.moduleRoot);
const operations = new Map(bindings.operations.map(operation => [operation.providerProfileId, operation]));
const providers = new Map();
const instances = new Map();
// The collaborators (stubs, observers, out streams) that live as long as an
// instance: those declared in its factory or initialize arguments.
const instanceCollaborators = new Map();
// Every stub call and observer emission, in order, since the last answer.
const sequence = [];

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

// A declared encoding turns the selected value into bytes, or a repository path into an absolute one.
const encoded = (value, encoding) => encoding === 'utf-8' ? Buffer.from(String(value), 'utf8')
  : encoding === 'json-text' ? Buffer.from(JSON.stringify(value), 'utf8')
  : encoding === 'base64' ? Buffer.from(String(value), 'base64')
  : encoding === 'hex' ? Buffer.from(String(value), 'hex')
  : encoding === 'path' ? path.resolve(root, String(value)) : value;

// A fresh directory of the vector, or a file inside it: "<name>" or "<name>/<relative path>".
function directoryPath(request, declared) {
  const [name, ...inside] = declared.split('/');
  const directory = request.directories?.[name];
  if (typeof directory !== 'string') throw new Fault('DIRECTORY_NOT_DECLARED', name);
  return path.join(directory, ...inside);
}

// The JSON a collaborator records for a value: absence is {$undefined: true}
// and a value without a JSON form (a function) is {$native: true}.
function recorded(value) {
  if (value === undefined) return { $undefined: true };
  if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') return { $native: true };
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(recorded);
  if (typeof value.toJSON === 'function') return recorded(value.toJSON());
  return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, recorded(member)]));
}
const recordedJson = value => JSON.parse(JSON.stringify(recorded(value)));

class StubRefusal extends Error {
  constructor(message) {
    super(message);
    this.code = /^[A-Z][A-Z0-9_]*/.exec(message)[0];
  }
}

// A declared stub collaborator: answers from its table and records every call.
function stubCallable(id, declared, request, collaborators) {
  const answers = Array.isArray(declared.answers) ? declared.answers
    : select(declared.answers.from === 'input' ? request.input : request.configuration, declared.answers.path) ?? [];
  const stub = { kind: 'stub', id, received: [], count: 0 };
  collaborators.push(stub);
  const respond = args => {
    const json = recordedJson(args);
    const index = stub.count++;
    stub.received.push(json);
    sequence.push(id);
    const matches = candidate => 'match' in candidate && isDeepStrictEqual(candidate.match, json);
    const entry = answers.find(candidate => candidate.call === index && matches(candidate))
      ?? answers.find(candidate => candidate.call === index && !('match' in candidate))
      ?? answers.find(candidate => !('call' in candidate) && matches(candidate))
      ?? answers.findLast(candidate => !('call' in candidate) && !('match' in candidate));
    if (entry === undefined) throw new StubRefusal(`STUB_UNANSWERED: ${id} ${JSON.stringify(json)}`);
    if ('refusal' in entry) throw new StubRefusal(entry.refusal);
    return 'value' in entry ? structuredClone(entry.value) : undefined;
  };
  return declared.async === true ? async (...args) => respond(args) : (...args) => respond(args);
}

function stubOf(declared, request, collaborators) {
  if (declared.members === undefined) return stubCallable(declared.id, declared, request, collaborators);
  return Object.fromEntries(Object.entries(declared.members)
    .map(([member, memberDeclared]) => [member, stubCallable(`${declared.id}.${member}`, memberDeclared, request, collaborators)]));
}

// An observer: a sink that records each emission and answers nothing.
function observerCallable(id, collaborators) {
  const observer = { kind: 'observer', id, received: [] };
  collaborators.push(observer);
  return (...args) => {
    observer.received.push(recordedJson(args.length === 1 ? args[0] : args));
    sequence.push(id);
  };
}

function observerOf(declared, collaborators) {
  if (declared.members === undefined) return observerCallable(declared.id, collaborators);
  return Object.fromEntries(declared.members.map(member => [member, observerCallable(`${declared.id}.${member}`, collaborators)]));
}

// A captured text stream: a readable holding the declared text, or a writable whose text is captured.
function streamOf(declared, request, collaborators) {
  if ('in' in declared) {
    const text = typeof declared.in === 'string' ? declared.in
      : select(declared.in.from === 'input' ? request.input : request.configuration, declared.in.path);
    const readable = new PassThrough();
    readable.end(String(text ?? ''), 'utf8');
    return readable;
  }
  const stream = { kind: 'stream', id: declared.out, received: [] };
  collaborators.push(stream);
  return new Writable({
    write(chunk, encoding, done) {
      stream.received.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      done();
    }
  });
}

async function exportOf(operationId, providerModule, providerExport) {
  try {
    // A node: specifier names a built-in module, never a path under the module root.
    if (providerModule.startsWith('node:')) {
      const exported = (await import(providerModule))[providerExport];
      if (typeof exported !== 'function') throw new Error(`SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING: '${providerExport}'`);
      return exported;
    }
    return await resolveDeclaredProvider({ providerProfileId: operationId, providerModule, providerExport, factory: false, providerModuleRoot: moduleRoot }, undefined, {});
  } catch (error) {
    throw new Fault('PROVIDER_NOT_RESOLVED', `${operationId}: ${error.message}`);
  }
}

async function argumentsOf(declared, request, fallback, operation, collaborators) {
  const values = [];
  for (const argument of declared ?? [fallback]) {
    if ('stub' in argument) { values.push(stubOf(argument.stub, request, collaborators)); continue; }
    if ('observer' in argument) { values.push(observerOf(argument.observer, collaborators)); continue; }
    if ('stream' in argument) { values.push(streamOf(argument.stream, request, collaborators)); continue; }
    if ('call' in argument) {
      const call = argument.call;
      const exported = await exportOf(operation.providerProfileId, call.providerModule ?? operation.providerModule, call.providerExport);
      if (typeof exported !== 'function') throw new Fault('MEMBER_NOT_CALLABLE', `${operation.providerProfileId}: ${call.providerExport}`);
      values.push(await exported(...await argumentsOf(call.arguments ?? [], request, undefined, operation, collaborators)));
      continue;
    }
    if (argument.from === 'directory') { values.push(directoryPath(request, argument.path)); continue; }
    const value = 'literal' in argument ? structuredClone(argument.literal)
      : select(structuredClone(argument.from === 'input' ? request.input : request.configuration), argument.path);
    values.push(encoded(value, argument.encoding));
  }
  return values;
}

async function providerOf(operationId) {
  const operation = operations.get(operationId);
  if (!operation) throw new Fault('OPERATION_NOT_BOUND', operationId);
  if (!providers.has(operationId)) providers.set(operationId, await exportOf(operationId, operation.providerModule, operation.providerExport));
  return { operation, exported: providers.get(operationId) };
}

// A provider declared pure may not change what it was given. Native arguments
// (a parsed record's big integers, a stub) are held by their own text.
const snapshot = args => JSON.stringify(args, (_, value) => value === undefined ? '$undefined'
  : typeof value === 'bigint' ? `${value}n` : typeof value === 'function' ? `function ${value.name}` : value);
async function callUnchanged(operation, callable, args) {
  const before = operation.effectClassification === 'pure' ? snapshot(args) : undefined;
  const result = await callable(...args);
  if (before !== undefined && snapshot(args) !== before) {
    throw new Fault('ARGUMENT_MUTATED', `${operation.providerProfileId} is declared pure but changed its arguments`);
  }
  return result;
}

function memberOf(instance, member, operationId) {
  const callable = instance?.[member];
  if (typeof callable !== 'function') throw new Fault('MEMBER_NOT_CALLABLE', `${operationId}: ${member}`);
  return callable.bind(instance);
}

async function invoke(request, collaborators) {
  const { operation, exported } = await providerOf(request.operation);
  const argumentsFrom = (declared, fallback, into) => argumentsOf(declared, request, fallback, operation, into);
  // Without factory, construct makes each step's result a constructed value.
  let callable = operation.construct === true && operation.factory !== true ? (...args) => new exported(...args) : exported;
  if (operation.factory === true) {
    if (!instances.has(request.instance)) {
      const lasting = [];
      instanceCollaborators.set(request.instance, lasting);
      const create = operation.construct === true ? (...args) => new exported(...args) : exported;
      const created = await callUnchanged(operation, create, await argumentsFrom(operation.factoryArguments, { from: 'configuration' }, lasting));
      if (operation.initialize) {
        await callUnchanged(operation, memberOf(created, operation.initialize.member, request.operation), await argumentsFrom(operation.initialize.arguments ?? [], undefined, lasting));
      }
      instances.set(request.instance, created);
    }
    const instance = instances.get(request.instance);
    callable = operation.invoke ? memberOf(instance, operation.invoke, request.operation) : instance;
    if (typeof callable !== 'function') throw new Fault('FACTORY_RESULT_NOT_CALLABLE', request.operation);
  }
  return decoded(operation, await callUnchanged(operation, callable, await argumentsFrom(operation.arguments, { from: 'input' }, collaborators)));
}

// A declared result decoding turns a byte result into text.
function decoded(operation, result) {
  if (operation.result === undefined) return result;
  if (!(result instanceof Uint8Array)) throw new Fault('RESULT_NOT_BYTES', `${operation.providerProfileId} declares a ${operation.result} result`);
  if (operation.result === 'hex') return Buffer.from(result).toString('hex');
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(result);
  } catch (error) {
    throw new Fault('RESULT_NOT_UTF8', `${operation.providerProfileId}: ${error.message}`);
  }
}

// A value crosses as JSON by the bridges' one rule: absence is encoded so it can
// never equal a declared value, an object as its own enumerable members, a
// regular expression as its pattern; a big integer has no JSON form.
function encode(value) {
  if (value === undefined) return { $undefined: true };
  if (typeof value === 'bigint') throw new Fault('VALUE_NOT_JSON', `a big integer (${value}) has no JSON form`);
  if (Array.isArray(value)) return value.map(encode);
  if (value instanceof RegExp) return value.source;
  if (value !== null && typeof value === 'object') {
    if (typeof value.toJSON === 'function') return encode(value.toJSON());
    return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, encode(member)]));
  }
  return value;
}

function codeOf(error) {
  if (typeof error?.code === 'string' && error.code.length > 0) return error.code;
  const leading = /^([A-Z][A-Z0-9_]*[A-Z0-9])(?![a-z])/.exec(String(error?.message ?? ''));
  return leading ? leading[1] : (error?.constructor?.name ?? 'THROWN');
}

// What the step's collaborators received while it was answered: calls of its
// stubs, emissions of its observers, the order of both, and the text of its out
// streams; nothing for a kind the step does not have.
function drained(collaborators) {
  const order = sequence.splice(0);
  const received = kind => {
    const found = collaborators.filter(collaborator => collaborator.kind === kind);
    if (found.length === 0) return undefined;
    const byId = {};
    for (const collaborator of found) {
      if (collaborator.received.length > 0) byId[collaborator.id] = [...(byId[collaborator.id] ?? []), ...collaborator.received.splice(0)];
    }
    return byId;
  };
  const calls = received('stub');
  const observed = received('observer');
  const streams = received('stream');
  return {
    ...(calls ? { calls } : {}),
    ...(observed ? { observed } : {}),
    ...(calls || observed ? { sequence: order } : {}),
    ...(streams ? { streams: Object.fromEntries(Object.entries(streams).map(([name, chunks]) => [name, Buffer.concat(chunks).toString('utf8')])) } : {})
  };
}

async function answer(request) {
  if ('release' in request) {
    instances.delete(request.release);
    instanceCollaborators.delete(request.release);
    return { requestId: request.requestId, released: true };
  }
  const collaborators = [];
  const all = () => [...(instanceCollaborators.get(request.instance) ?? []), ...collaborators];
  try {
    const value = encode(await invoke(request, collaborators));
    return { requestId: request.requestId, value, ...drained(all()) };
  } catch (error) {
    if (error instanceof Fault) { sequence.length = 0; return { requestId: request.requestId, fault: { code: error.faultCode, message: error.message } }; }
    return { requestId: request.requestId, refusal: { code: codeOf(error), message: String(error?.message ?? error) }, ...drained(all()) };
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
