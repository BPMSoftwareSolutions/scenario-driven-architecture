// The node target's conformance bridge: a resolver body. It reads
// conformance-bridge-request.v1 lines on stdin, resolves each operation through
// the node kernel's generic provider resolver from the target's conformance
// bindings, invokes it, and answers conformance-bridge-answer.v1 lines on stdout.
// It holds no comparison, no schema knowledge, no suite and no operation
// identity: everything it resolves is declared in the bindings document.
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { PassThrough, Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { resolveDeclaredProvider } from '../runtimes/node/declared-provider-operation.mjs';

const root = process.env.SDA_CONFORMANCE_ROOT;
const bindings = JSON.parse(fs.readFileSync(process.env.SDA_CONFORMANCE_BINDINGS, 'utf8'));
const moduleRoot = path.resolve(root, bindings.moduleRoot);
const operations = new Map(bindings.operations.map(operation => [operation.providerProfileId, operation]));
const providers = new Map();
const instances = new Map();
// The collaborators (stubs, observers, out streams, clocks) that live as long as
// an instance: those declared in its factory or initialize arguments.
const instanceCollaborators = new Map();
// The native results steps kept, by instance, then by name.
const keptValues = new Map();
// Every stub call, observer emission and gate opening, in order, since the last answer.
const sequence = [];
// The step being answered: its request, its own collaborators, its gates, and a
// fault a collaborator raised inside the provider (reported instead of its outcome).
let current = { request: undefined, collaborators: [] };
let gates = null;
let stepFault = null;
// Cancellation tokens waiting for a gate to open, by gate.
const onGateOpen = new Map();

// A gated step opens the next declared gate once it has been idle this long, and
// gives an abandoned call this long to unwind.
const QUIET_MS = 100;
const POLL_MS = 5;
const ABANDON_MS = 5000;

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
const selected = (declared, request) => select(declared.from === 'input' ? request.input : request.configuration, declared.path);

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
const recordedJson = value => {
  try { return JSON.parse(JSON.stringify(recorded(value))); } catch { return { $native: true }; }
};

class StubRefusal extends Error {
  constructor(declared) {
    const { message, details, exitCode } = typeof declared === 'string' ? { message: declared } : declared;
    super(message);
    this.code = /^[A-Z][A-Z0-9_]*/.exec(message)[0];
    if (details !== undefined) this.details = structuredClone(details);
    if (exitCode !== undefined) this.exitCode = exitCode;
  }
}

// A collaborator's fault inside the provider: the step answers it, and the
// collaborator refuses so the provider unwinds.
function faultInside(code, message) {
  stepFault ??= new Fault(code, message);
  return new StubRefusal(`${code}: ${message}`);
}

// ---- gates ----

const activity = () => { if (gates) gates.last = performance.now(); };

function openGate(name) {
  for (const fire of onGateOpen.get(name) ?? []) fire();
  onGateOpen.delete(name);
  if (!gates || gates.open.has(name)) return;
  gates.open.add(name);
  sequence.push(`release:${name}`);
  activity();
  for (const resolve of gates.waiters.get(name) ?? []) resolve();
  gates.waiters.delete(name);
}

async function holdAt(name) {
  if (!gates) throw faultInside('GATE_NOT_DECLARED', `a call holds at '${name}' in a step that declares no gates`);
  if (gates.open.has(name)) return;
  gates.held.push(name);
  activity();
  try {
    await new Promise(resolve => gates.waiters.set(name, [...(gates.waiters.get(name) ?? []), resolve]));
  } finally {
    gates.held.splice(gates.held.indexOf(name), 1);
    activity();
  }
  if (gates.abandoned) throw new StubRefusal(`GATE_NEVER_RELEASED: '${name}'`);
}

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

// A gated step: the call runs while the bridge opens the declared gates in
// order, each once the step is idle (the call has not settled, a call is held,
// and nothing happened for the quiet interval). Idle with the order exhausted
// and a call still held, the step faults GATE_NEVER_RELEASED.
async function gated(request, run) {
  gates = { open: new Set(), waiters: new Map(), held: [], order: [...request.gates], last: performance.now(), abandoned: false };
  let settled = false;
  const running = run().finally(() => { settled = true; });
  running.catch(() => {});
  while (!settled) {
    await sleep(POLL_MS);
    if (settled || gates.held.length === 0 || performance.now() - gates.last < QUIET_MS) continue;
    while (gates.order.length > 0 && gates.open.has(gates.order[0])) gates.order.shift();
    if (gates.order.length > 0) { openGate(gates.order.shift()); continue; }
    stepFault ??= new Fault('GATE_NEVER_RELEASED', `held at ${[...new Set(gates.held)].map(name => `'${name}'`).join(', ')}`);
    gates.abandoned = true;
    for (const resolvers of gates.waiters.values()) for (const resolve of resolvers) resolve();
    gates.waiters.clear();
    await Promise.race([running.catch(() => {}), sleep(ABANDON_MS)]);
    break;
  }
  // An abandoned call that never unwinds is left behind: the step answers its fault.
  const abandoned = gates.abandoned && !settled;
  gates = null;
  return abandoned ? undefined : running;
}

// ---- clocks ----

const MILLISECONDS = { H: 3_600_000, M: 60_000, S: 1000 };
function milliseconds(duration) {
  if (typeof duration === 'number') return duration;
  let total = 0;
  for (const [, amount, unit] of String(duration).matchAll(/(\d+(?:\.\d+)?)([HMS])/gu)) total += Number(amount) * MILLISECONDS[unit];
  return total;
}
const instantMilliseconds = instant => typeof instant === 'number' ? instant : Date.parse(instant);

// A declared clock: each reading answers the next instant (the last repeats), or
// at plus step per earlier reading, plus what stubs advanced it by, in its form.
function clockOf(declared, request, collaborators) {
  const instants = declared.instants === undefined ? undefined
    : Array.isArray(declared.instants) ? declared.instants : selected(declared.instants, request);
  if (instants !== undefined && (!Array.isArray(instants) || instants.length === 0)) throw new Fault('CLOCK_NOT_DECLARED', 'its instants select no list');
  const first = instants ? instants[0] : declared.at;
  const form = declared.reads ?? (typeof first === 'number' ? 'milliseconds' : 'text');
  const clock = { kind: 'clock', id: declared.id ?? 'clock', readings: 0, advanced: 0 };
  collaborators.push(clock);
  return () => {
    const reading = clock.readings++;
    const base = instants ? instantMilliseconds(instants[Math.min(reading, instants.length - 1)])
      : instantMilliseconds(declared.at) + reading * milliseconds(declared.step ?? 0);
    const now = base + clock.advanced;
    return form === 'seconds' ? now / 1000 : form === 'nanoseconds' || form === 'timestamp' ? now * 1e6
      : form === 'instant' ? new Date(now) : form === 'text' ? new Date(now).toISOString() : now;
  };
}

function advanceClocks(advance) {
  const every = [...(instanceCollaborators.get(current.request?.instance) ?? []), ...current.collaborators];
  for (const [id, by] of Object.entries(advance)) {
    const clock = every.find(collaborator => collaborator.kind === 'clock' && collaborator.id === id);
    if (!clock) throw faultInside('CLOCK_NOT_DECLARED', `a stub advances the undeclared clock '${id}'`);
    clock.advanced += milliseconds(by);
  }
}

// ---- cancellation ----

// A cancellation token: a function answering whether it is cancelled, carrying its
// AbortSignal (already aborted, never aborted, or aborted when a gate opens).
function cancellationOf(declared) {
  const controller = new AbortController();
  if (declared === 'cancelled') controller.abort();
  if (typeof declared === 'object') onGateOpen.set(declared.gate, [...(onGateOpen.get(declared.gate) ?? []), () => controller.abort()]);
  const { signal } = controller;
  const token = () => signal.aborted;
  Object.defineProperties(token, {
    signal: { value: signal },
    aborted: { get: () => signal.aborted },
    reason: { get: () => signal.reason },
    throwIfAborted: { value: () => signal.throwIfAborted() },
    addEventListener: { value: (...args) => signal.addEventListener(...args) },
    removeEventListener: { value: (...args) => signal.removeEventListener(...args) }
  });
  return token;
}

// ---- stubs, observers, streams ----

// A declared stub collaborator: answers from its table and records every call.
function stubCallable(id, declared, request, collaborators) {
  const answers = Array.isArray(declared.answers) ? declared.answers : selected(declared.answers, request) ?? [];
  const stub = { kind: 'stub', id, received: [], count: 0 };
  collaborators.push(stub);
  const entryFor = args => {
    const json = recordedJson(args);
    const index = stub.count++;
    stub.received.push(json);
    sequence.push(id);
    activity();
    const matches = candidate => 'match' in candidate && isDeepStrictEqual(candidate.match, json);
    const entry = answers.find(candidate => candidate.call === index && matches(candidate))
      ?? answers.find(candidate => candidate.call === index && !('match' in candidate))
      ?? answers.find(candidate => !('call' in candidate) && matches(candidate))
      ?? answers.findLast(candidate => !('call' in candidate) && !('match' in candidate));
    if (entry === undefined) throw new StubRefusal(`STUB_UNANSWERED: ${id} ${JSON.stringify(json)}`);
    return entry;
  };
  // After its hold: the entry advances its clocks, opens its gates, then answers
  // its value, its refusal, or what the native callable it names answers.
  const settle = (entry, args) => {
    if (entry.advance) advanceClocks(entry.advance);
    for (const gate of entry.release ?? []) openGate(gate);
    if ('invoke' in entry) return invokeArgument(id, entry, args);
    if ('refusal' in entry) throw new StubRefusal(entry.refusal);
    return 'value' in entry ? structuredClone(entry.value) : undefined;
  };
  if (declared.async === true) {
    return async (...args) => {
      const entry = entryFor(args);
      if ('hold' in entry) await holdAt(entry.hold);
      return await settle(entry, args);
    };
  }
  return (...args) => {
    const entry = entryFor(args);
    if ('hold' in entry) throw faultInside('GATE_HOLD_NOT_ASYNC', `${id} holds, but the stub is not asynchronous`);
    return settle(entry, args);
  };
}

// An answer that calls back into a native callable the stub received (or a member of it).
function invokeArgument(id, entry, args) {
  const owner = args[entry.invoke];
  const callable = entry.member === undefined ? owner : owner?.[entry.member];
  if (typeof callable !== 'function') throw faultInside('ARGUMENT_NOT_CALLABLE', `${id} invokes argument ${entry.invoke}${entry.member ? `.${entry.member}` : ''}, which is not callable`);
  return callable.apply(entry.member === undefined ? undefined : owner, plainArguments(entry.arguments ?? [], current.request, current.collaborators));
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
    activity();
  };
}

function observerOf(declared, collaborators) {
  if (declared.members === undefined) return observerCallable(declared.id, collaborators);
  return Object.fromEntries(declared.members.map(member => [member, observerCallable(`${declared.id}.${member}`, collaborators)]));
}

// A captured text stream: a readable holding the declared text, or a writable whose text is captured.
function streamOf(declared, request, collaborators) {
  if ('in' in declared) {
    const text = typeof declared.in === 'string' ? declared.in : selected(declared.in, request);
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

// ---- resolution ----

// An export, or a member of one (dotted), bound to the value that holds it.
function memberPath(holder, dotted) {
  let owner;
  let value = holder;
  for (const member of dotted.split('.')) {
    owner = value;
    value = value?.[member];
  }
  return typeof value === 'function' && owner !== holder ? value.bind(owner) : value;
}

async function exportOf(operationId, providerModule, providerExport) {
  try {
    // globalThis names the global object (its constructors and their static members).
    if (providerModule === 'globalThis') {
      const exported = memberPath(globalThis, providerExport);
      if (exported === undefined) throw new Error(`SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING: '${providerExport}'`);
      return exported;
    }
    // A node: specifier names a built-in module, never a path under the module root.
    if (providerModule.startsWith('node:')) {
      const exported = memberPath(await import(providerModule), providerExport);
      if (exported === undefined) throw new Error(`SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING: '${providerExport}'`);
      return exported;
    }
    try {
      return await resolveDeclaredProvider({ providerProfileId: operationId, providerModule, providerExport, factory: false, providerModuleRoot: moduleRoot }, undefined, {});
    } catch (error) {
      // A constant or a member of an export is read from the module itself; the
      // kernel's resolver resolves callables only.
      let exported;
      try { exported = memberPath(await import(pathToFileURL(path.resolve(moduleRoot, providerModule)).href), providerExport); } catch { throw error; }
      if (exported === undefined) throw error;
      return exported;
    }
  } catch (error) {
    throw new Fault('PROVIDER_NOT_RESOLVED', `${operationId}: ${error.message}`);
  }
}

// Every argument but a nested call is built without waiting.
function plainArgument(argument, request, collaborators) {
  if ('stub' in argument) return stubOf(argument.stub, request, collaborators);
  // A map of stubs by key: a plain object of their callables.
  if ('stubs' in argument) return Object.fromEntries(Object.entries(argument.stubs).map(([key, declared]) => [key, stubOf(declared, request, collaborators)]));
  if ('observer' in argument) return observerOf(argument.observer, collaborators);
  if ('stream' in argument) return streamOf(argument.stream, request, collaborators);
  if ('clock' in argument) return clockOf(argument.clock, request, collaborators);
  if ('cancellation' in argument) return cancellationOf(argument.cancellation);
  // A collaborator the suite declares as data: the selected member is itself an argument, built as one.
  if ('declared' in argument) return plainArgument(selected(argument.declared, request), request, collaborators);
  // A typed value: the plain object of its declared members.
  if ('typed' in argument) return structuredClone(selected(argument.typed, request));
  // An options bag: a plain object of its member arguments.
  if ('object' in argument) return Object.fromEntries(Object.entries(argument.object).map(([member, declared]) => [member, plainArgument(declared, request, collaborators)]));
  if ('call' in argument) throw faultInside('ARGUMENT_NOT_EMBODIED', 'a synchronous stub answer cannot make a nested call');
  if (argument.from === 'directory') return directoryPath(request, argument.path);
  if (argument.from === 'kept') {
    const [name, ...inside] = argument.path.split('.');
    const kept = keptValues.get(request.instance);
    if (!kept?.has(name)) throw new Fault('KEPT_NOT_DECLARED', name);
    return inside.reduce((value, member) => value?.[member], kept.get(name));
  }
  if (argument.from === 'instance') {
    if (!instances.has(request.instance)) throw new Fault('INSTANCE_NOT_CREATED', request.instance);
    return instances.get(request.instance);
  }
  const value = 'literal' in argument ? structuredClone(argument.literal)
    : select(structuredClone(argument.from === 'input' ? request.input : request.configuration), argument.path);
  return encoded(value, argument.encoding);
}
const plainArguments = (declared, request, collaborators) => declared.map(argument => plainArgument(argument, request, collaborators));

async function argumentsOf(declared, request, fallback, operation, collaborators) {
  const values = [];
  for (const argument of declared ?? [fallback]) {
    if ('call' in argument) {
      const call = argument.call;
      // A call that names a target and member calls that member of the target's value.
      if (call.target !== undefined) {
        const [target] = await argumentsOf([call.target], request, undefined, operation, collaborators);
        values.push(await Reflect.apply(target[call.member], target, await argumentsOf(call.arguments ?? [], request, undefined, operation, collaborators)));
        continue;
      }
      const exported = await exportOf(operation.providerProfileId, call.providerModule ?? operation.providerModule, call.providerExport);
      // An export that is not callable is read, as the operation's own export is, when it takes no arguments.
      if (typeof exported !== 'function' && (call.arguments ?? []).length === 0) { values.push(exported); continue; }
      if (typeof exported !== 'function') throw new Fault('MEMBER_NOT_CALLABLE', `${operation.providerProfileId}: ${call.providerExport}`);
      values.push(await exported(...await argumentsOf(call.arguments ?? [], request, undefined, operation, collaborators)));
      continue;
    }
    values.push(plainArgument(argument, request, collaborators));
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

// A member that is not callable (a field, property or getter) is read; it takes no arguments.
function readOrCall(value, owner, args, label) {
  if (typeof value === 'function') return (...given) => value.apply(owner, given);
  if (args.length > 0) throw new Fault('MEMBER_NOT_CALLABLE', label);
  return () => value;
}

function memberOf(instance, member, operationId) {
  const callable = instance?.[member];
  if (typeof callable !== 'function') throw new Fault('MEMBER_NOT_CALLABLE', `${operationId}: ${member}`);
  return callable.bind(instance);
}

async function instanceOf(request, operation, exported, argumentsFrom) {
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
  return instances.get(request.instance);
}

// The step's native result: the operation's own call, or the member the step invokes.
async function invoke(request, collaborators) {
  const { operation, exported } = await providerOf(request.operation);
  const argumentsFrom = (declared, fallback, into) => argumentsOf(declared, request, fallback, operation, into);
  if (request.invoke !== undefined) {
    const declared = operation.members?.[request.invoke];
    if (operation.factory === true) await instanceOf(request, operation, exported, argumentsFrom);
    // A member naming another export calls it with the member's arguments.
    if (declared?.providerExport !== undefined) {
      const other = await exportOf(operation.providerProfileId, declared.providerModule ?? operation.providerModule, declared.providerExport);
      const args = await argumentsFrom(declared.arguments ?? [], undefined, collaborators);
      // The vector's own action, not the provider's: the purity rule holds the provider alone.
      return readOrCall(other, undefined, args, `${request.operation}: ${declared.providerExport}`)(...args);
    }
    const target = declared?.target !== undefined ? (await argumentsFrom([declared.target], undefined, collaborators))[0]
      : operation.factory === true ? await instanceOf(request, operation, exported, argumentsFrom)
      : (() => { throw new Fault('MEMBER_NO_TARGET', `${request.operation}: ${request.invoke} names no target and the operation creates no instance`); })();
    const member = declared?.member ?? request.invoke;
    const args = await argumentsFrom(declared ? declared.arguments ?? [] : operation.arguments, { from: 'input' }, collaborators);
    return callUnchanged(operation, readOrCall(target?.[member], target, args, `${request.operation}: ${member}`), args);
  }
  // Without factory, construct makes each step's result a constructed value.
  let callable = operation.construct === true && operation.factory !== true ? (...args) => new exported(...args) : exported;
  if (operation.factory === true) {
    const instance = await instanceOf(request, operation, exported, argumentsFrom);
    callable = operation.invoke ? memberOf(instance, operation.invoke, request.operation) : instance;
    if (typeof callable !== 'function') throw new Fault('FACTORY_RESULT_NOT_CALLABLE', request.operation);
  }
  const args = await argumentsFrom(operation.arguments, { from: 'input' }, collaborators);
  // A constant export is read as its value.
  if (typeof callable !== 'function') callable = readOrCall(callable, undefined, args, `${request.operation}: ${operation.providerExport}`);
  return callUnchanged(operation, callable, args);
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

// A kept result answers its JSON form, or {$native: true} when it has none.
function encodeKept(value) {
  if (typeof value === 'function' || typeof value === 'symbol') return { $native: true };
  try { return JSON.parse(JSON.stringify(encode(value))); } catch { return { $native: true }; }
}

function codeOf(error) {
  if (typeof error?.code === 'string' && error.code.length > 0) return error.code;
  const leading = /^([A-Z][A-Z0-9_]*[A-Z0-9])(?![a-z])/.exec(String(error?.message ?? ''));
  return leading ? leading[1] : (error?.constructor?.name ?? 'THROWN');
}

// A refusal: its code and message, and the details and exit code it carries.
function refusalOf(error) {
  const refusal = { code: codeOf(error), message: String(error?.message ?? error) };
  if (error !== null && typeof error === 'object') {
    if (error.details !== undefined) refusal.details = recordedJson(error.details);
    if (Number.isInteger(error.exitCode)) refusal.exitCode = error.exitCode;
  }
  return refusal;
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
    keptValues.delete(request.release);
    return { requestId: request.requestId, released: true };
  }
  const collaborators = [];
  current = { request, collaborators };
  stepFault = null;
  const all = () => [...(instanceCollaborators.get(request.instance) ?? []), ...collaborators];
  const faulted = fault => { sequence.length = 0; return { requestId: request.requestId, fault: { code: fault.faultCode, message: fault.message } }; };
  try {
    const run = async () => {
      const result = await invoke(request, collaborators);
      if (request.keep !== undefined) {
        if (!keptValues.has(request.instance)) keptValues.set(request.instance, new Map());
        keptValues.get(request.instance).set(request.keep, result);
      }
      return result;
    };
    const result = Array.isArray(request.gates) ? await gated(request, run) : await run();
    if (stepFault) return faulted(stepFault);
    const { operation } = await providerOf(request.operation);
    const value = request.keep !== undefined ? encodeKept(decoded(operation, result)) : encode(decoded(operation, result));
    return { requestId: request.requestId, value, ...drained(all()) };
  } catch (error) {
    if (stepFault) return faulted(stepFault);
    if (error instanceof Fault) return faulted(error);
    return { requestId: request.requestId, refusal: refusalOf(error), ...drained(all()) };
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
