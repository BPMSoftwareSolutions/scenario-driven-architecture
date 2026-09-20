import crypto from 'node:crypto';
import { evaluateExpression } from './semantic-transformation-evaluator.mjs';

const supported = new Set(['literal', 'path', 'object', 'array', 'let', 'if', 'equals', 'structural-equals',
  'greater-than', 'includes', 'lookup', 'format', 'join', 'try-parse-json', 'call', 'refuse', 'matches',
  'type', 'length', 'unique', 'object-entries', 'object-from-entries', 'json-canonical', 'map', 'filter', 'find', 'some', 'every']);
export function refuseProgram(code) { const error = new Error(code); error.code = code; throw error; }
const object = value => value !== null && typeof value === 'object'
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const exact = (value, required, optional = []) => object(value)
  && required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => [...required, ...optional].includes(key));
export const programDigest = bytes => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');

// The bundle is fixed by the caller's admitted install, never by invocation data.
// Digests bind both executable authority and the operation-admission profile.
export function loadTransformationProgram(authorityBytes, profileBytes, bundle) {
  if (programDigest(authorityBytes) !== bundle.authorityDigest || programDigest(profileBytes) !== bundle.profileDigest)
    refuseProgram('SEJ_AUTHORITY_DIGEST_MISMATCH');
  return new TransformationProgram(JSON.parse(authorityBytes), JSON.parse(profileBytes));
}

export class TransformationProgram {
  #authority; #profile; #expressions;
  constructor(authority, profile) {
    this.#authority = structuredClone(authority);
    this.#profile = structuredClone(profile);
    if (!exact(profile, ['profileType', 'profileId', 'limits', 'operations'])
      || profile.profileType !== 'semantic-transformation-profile.v1'
      || typeof profile.profileId !== 'string' || !profile.profileId.length
      || !exact(profile.limits, ['steps', 'depth', 'nodes', 'stringLength']) || !object(profile.operations))
      refuseProgram('SEJ_PROFILE_REJECTED');
    for (const [key, ceiling] of Object.entries({ steps: 200000, depth: 64, nodes: 20000, stringLength: 262144 }))
      if (!Number.isInteger(profile.limits[key]) || profile.limits[key] < 1 || profile.limits[key] > ceiling)
        refuseProgram('SEJ_PROFILE_REJECTED');
    for (const [name, spec] of Object.entries(profile.operations)) {
      if (!supported.has(name) || !exact(spec, ['required'], ['optional', 'expressions', 'maps', 'lists', 'strings', 'booleans'])
        || !Object.values(spec).every(value => Array.isArray(value) && value.every(item => typeof item === 'string')))
        refuseProgram('SEJ_PROFILE_REJECTED');
    }
    this.#inspect(authority);
    if (!exact(authority, ['authorityType', 'transformations']) || authority.authorityType !== 'semantic-transformation-authority.v1'
      || !Array.isArray(authority.transformations) || !authority.transformations.length) refuseProgram('SEJ_AUTHORITY_REJECTED');
    this.#expressions = new Map();
    const graph = new Map();
    for (const entry of this.#authority.transformations) {
      if (!exact(entry, ['id', 'expression']) || typeof entry.id !== 'string' || !entry.id.length || this.#expressions.has(entry.id))
        refuseProgram('SEJ_AUTHORITY_REJECTED');
      this.#expressions.set(entry.id, entry.expression); graph.set(entry.id, []);
    }
    let nodes = 0;
    const admit = (expression, references, depth = 0) => {
      if (++nodes > profile.limits.nodes || depth > profile.limits.depth) refuseProgram('SEJ_LIMIT_EXCEEDED');
      const spec = object(expression) && typeof expression.op === 'string' && Object.hasOwn(profile.operations, expression.op) && profile.operations[expression.op];
      if (!spec || !exact(expression, ['op', ...spec.required], spec.optional)) refuseProgram('SEJ_EXPRESSION_REJECTED');
      for (const key of spec.strings ?? []) if (Object.hasOwn(expression, key) && typeof expression[key] !== 'string') refuseProgram('SEJ_EXPRESSION_REJECTED');
      for (const key of spec.booleans ?? []) if (Object.hasOwn(expression, key) && typeof expression[key] !== 'boolean') refuseProgram('SEJ_EXPRESSION_REJECTED');
      for (const key of spec.expressions ?? []) admit(expression[key], references, depth + 1);
      for (const key of spec.maps ?? []) {
        if (!object(expression[key])) refuseProgram('SEJ_EXPRESSION_REJECTED');
        for (const child of Object.values(expression[key])) admit(child, references, depth + 1);
      }
      for (const key of spec.lists ?? []) {
        if (!Array.isArray(expression[key])) refuseProgram('SEJ_EXPRESSION_REJECTED');
        for (const child of expression[key]) admit(child, references, depth + 1);
      }
      if (expression.op === 'call') references.push(expression.target);
      if (expression.op === 'matches' && (expression.pattern.length > 128
        || !/^\^\[(?:[A-Za-z0-9]|A-Z|a-z|0-9)+\]\[(?:[A-Za-z0-9]|A-Z|a-z|0-9)+\]\*\$$/.test(expression.pattern)))
        refuseProgram('SEJ_EXPRESSION_REJECTED');
      if (expression.op === 'literal') this.#inspect(expression.value);
    };
    for (const [id, expression] of this.#expressions) admit(expression, graph.get(id));
    const visited = new Set(), active = new Set(), heights = new Map();
    const visit = (id, depth = 0) => {
      if (depth > profile.limits.depth) refuseProgram('SEJ_LIMIT_EXCEEDED');
      if (!graph.has(id)) refuseProgram('SEJ_REFERENCE_REJECTED');
      if (active.has(id)) refuseProgram('SEJ_REFERENCE_CYCLE');
      if (visited.has(id)) return;
      active.add(id); for (const next of graph.get(id)) visit(next, depth + 1); active.delete(id);
      const height = Math.max(0, ...graph.get(id).map(next => heights.get(next) + 1));
      if (height > profile.limits.depth) refuseProgram('SEJ_LIMIT_EXCEEDED');
      heights.set(id, height); visited.add(id);
    };
    for (const id of graph.keys()) visit(id);
  }

  #inspect(value) {
    let nodes = 0, textUnits = 0;
    const visit = (value, depth) => {
      if (++nodes > this.#profile.limits.nodes || depth > this.#profile.limits.depth) refuseProgram('SEJ_LIMIT_EXCEEDED');
      if (typeof value === 'string' && (textUnits += value.length) > this.#profile.limits.stringLength) refuseProgram('SEJ_LIMIT_EXCEEDED');
      if (typeof value === 'string' && !value.isWellFormed()) refuseProgram('SEJ_VALUE_REJECTED');
      if (typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))))
        refuseProgram('SEJ_VALUE_REJECTED');
      if (Array.isArray(value)) for (const item of value) visit(item, depth + 1);
      else if (object(value)) for (const [key, item] of Object.entries(value)) { visit(key, depth + 1); visit(item, depth + 1); }
      else if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) refuseProgram('SEJ_VALUE_REJECTED');
    };
    visit(value, 0); return nodes;
  }

  execute(id, input) {
    this.#inspect(input);
    let steps = 0, depth = 0;
    const execution = {
      text: length => { if (length > this.#profile.limits.stringLength) refuseProgram('SEJ_LIMIT_EXCEEDED'); },
      enter: () => { if (++steps > this.#profile.limits.steps || ++depth > this.#profile.limits.depth) refuseProgram('SEJ_LIMIT_EXCEEDED'); },
      leave: () => { depth--; },
      inspect: value => { steps += this.#inspect(value); if (steps > this.#profile.limits.steps) refuseProgram('SEJ_LIMIT_EXCEEDED'); },
      call: (target, value) => {
        if (!this.#expressions.has(target)) refuseProgram('SEJ_REFERENCE_REJECTED');
        return evaluateExpression(this.#expressions.get(target), { input: value, root: value }, execution);
      }
    };
    return execution.call(id, structuredClone(input));
  }
}
