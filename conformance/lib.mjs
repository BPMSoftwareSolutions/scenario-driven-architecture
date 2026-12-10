// Shared reading of the conformance manifest for the authority suite and the
// conformance driver. Everything here is generic over the manifest: it names no
// schema, suite, operation or target. The manifest is the test suite.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MANIFEST = 'conformance/manifest.json';

// The validator is the node target's own declared dependency; the conformance
// ground adds no package of its own.
const require = createRequire(path.join(ROOT, 'languages', 'typescript', 'package.json'));
const Ajv2020 = require('ajv/dist/2020').default;

export const toPosix = file => file.split(path.sep).join('/');
export const readJson = (rel, root = ROOT) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

export function loadManifest() {
  return readJson(MANIFEST);
}

/** Repository-relative files directly in dir whose names match, sorted. */
export function filesOf({ dir, match }, root = ROOT) {
  const absolute = path.join(root, dir);
  if (!fs.existsSync(absolute)) return [];
  const pattern = new RegExp(match, 'u');
  return fs.readdirSync(absolute, { withFileTypes: true })
    .filter(entry => entry.isFile() && pattern.test(entry.name))
    .map(entry => `${dir}/${entry.name}`)
    .sort();
}

/** Every source expanded to the files it governs. */
export function expandSources(manifest) {
  return manifest.sources.map(source => ({
    ...source,
    files: source.file !== undefined
      ? (fs.existsSync(path.join(ROOT, source.file)) ? [source.file] : [])
      : filesOf(source)
  }));
}

export function suiteFiles(manifest) {
  return [...new Set(manifest.suites.flatMap(location => filesOf(location)))].sort();
}

/** The owed suites: behavior the kernels owe, run and reported until promoted. */
export function owedFiles(manifest) {
  return [...new Set((manifest.owed ?? []).flatMap(location => filesOf(location)))].sort();
}

export function bindingFiles(manifest) {
  return filesOf(manifest.bindings);
}

/** Every schema of every declared schema set. */
export function loadSchemaSets(manifest) {
  return manifest.schemaSets.flatMap(set => filesOf(set).map(file => ({ file, set, schema: readJson(file) })));
}

export function nonFragmentReferences(node, base, found = []) {
  if (Array.isArray(node)) { for (const item of node) nonFragmentReferences(item, base, found); return found; }
  if (node === null || typeof node !== 'object') return found;
  for (const [key, value] of Object.entries(node)) {
    if (key === '$ref' && typeof value === 'string' && !value.startsWith('#')) {
      if (URL.canParse(value, base)) found.push(new URL(value, base).href.replace(/#.*$/, ''));
    } else if (key !== 'examples' && key !== 'const' && key !== 'enum') nonFragmentReferences(value, base, found);
  }
  return found;
}

/**
 * The validator every conformance check uses: draft 2020-12, strict except
 * strictRequired (it rejects the standard oneOf-required pattern), formats as
 * annotations (the 2020-12 default), union types admitted. Every schema of every
 * schema set is registered; a set declaring sibling-file reference resolution
 * also answers a reference no identifier carries with the same-named file of
 * the set, registered under the identifier the reference resolved to.
 */
export function createValidator(manifest) {
  const ajv = new Ajv2020({ strict: true, strictRequired: false, allErrors: true, validateFormats: false, allowUnionTypes: true });
  ajv.addKeyword({
    keyword: 'x-uniqueBy',
    type: 'array',
    schemaType: 'string',
    error: { message: ({ schema }) => `items must be unique by ${schema}` },
    validate: (member, items) => {
      const seen = new Set();
      for (const item of items) {
        if (item === null || typeof item !== 'object' || !(member in item)) continue;
        const key = JSON.stringify(item[member]);
        if (seen.has(key)) return false;
        seen.add(key);
      }
      return true;
    }
  });
  const schemas = loadSchemaSets(manifest);
  const identifiers = new Set();
  for (const { schema } of schemas) { ajv.addSchema(schema); identifiers.add(schema.$id); }
  const siblings = new Map();
  for (const { file, set, schema } of schemas) {
    if (set.referenceResolution === 'sibling-file') siblings.set(path.posix.basename(file), schema);
  }
  const canonical = new Map([...identifiers].map(id => [id, id]));
  const pending = schemas.filter(({ set }) => set.referenceResolution === 'sibling-file').map(({ schema }) => schema);
  while (pending.length) {
    const schema = pending.pop();
    for (const target of nonFragmentReferences(schema, schema.$id)) {
      if (identifiers.has(target)) continue;
      const sibling = siblings.get(new URL(target).pathname.split('/').pop());
      if (!sibling) continue;
      const alias = { ...structuredClone(sibling), $id: target };
      ajv.addSchema(alias);
      identifiers.add(target);
      canonical.set(target, sibling.$id);
      pending.push(alias);
    }
  }
  // The identifier a reference target stands for: itself, or the schema a
  // sibling-file alias was registered for.
  const identifierOf = id => canonical.get(id);
  return { ajv, schemas, identifierOf };
}

/** RFC 7386 JSON merge patch: returns the patched value. */
export function mergePatch(target, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return structuredClone(patch);
  const result = target !== null && typeof target === 'object' && !Array.isArray(target) ? structuredClone(target) : {};
  for (const [member, value] of Object.entries(patch)) {
    if (value === null) delete result[member];
    else result[member] = mergePatch(result[member], value);
  }
  return result;
}

/**
 * Resolves a suite's {"$document": name, "path"?} references against its
 * declared documents: a file of the suite's repository (gunzipped when it ends
 * in .gz), text fragments, or a merge-patch variant of another document.
 */
export function documentResolver(suite, root = ROOT) {
  const loaded = new Map();
  const load = name => {
    if (loaded.has(name)) return loaded.get(name);
    const declared = suite.documents?.[name];
    if (declared === undefined) throw new Error(`DOCUMENT_NOT_DECLARED: ${name}`);
    let value;
    if ('file' in declared) {
      const bytes = fs.readFileSync(path.join(root, declared.file));
      value = declared.as === 'base64' ? bytes.toString('base64')
        : JSON.parse((declared.file.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8'));
    } else if ('text' in declared) {
      value = declared.text.map(fragment => typeof fragment === 'string' ? fragment : fragment.repeat.repeat(fragment.count)).join('');
    } else {
      value = mergePatch(load(declared.document), declared.mergePatch);
    }
    loaded.set(name, value);
    return value;
  };
  const isReference = node => typeof node.$document === 'string' && Object.keys(node).every(member => member === '$document' || member === 'path');
  const resolve = node => {
    if (Array.isArray(node)) return node.map(resolve);
    if (node === null || typeof node !== 'object') return node;
    if (isReference(node)) {
      let value = load(node.$document);
      for (const member of node.path ? node.path.split('.') : []) value = value?.[member];
      return structuredClone(value);
    }
    return Object.fromEntries(Object.entries(node).map(([member, value]) => [member, resolve(value)]));
  };
  return resolve;
}

/** The configuration a vector's instance is created with, documents resolved. */
export function vectorConfiguration(suite, vector, resolve) {
  if (vector.configuration === undefined) return undefined;
  return resolve('$configuration' in vector.configuration
    ? suite.configurations[vector.configuration.$configuration]
    : vector.configuration.value);
}

/**
 * The files of a vector's fresh directories, documents resolved: by directory
 * name, each relative file path mapped to the content it holds ({json}, written
 * as compact JSON text, or {text}, verbatim). None when the vector declares no
 * directories.
 */
export function vectorDirectories(vector, resolve) {
  return Object.fromEntries(Object.entries(vector.directories ?? {}).map(([name, directory]) => [name,
    Object.fromEntries(Object.entries(directory.files).map(([file, content]) => [file, resolve(content)]))]));
}

const isDirectoryReference = node => typeof node.$directory === 'string' && Object.keys(node).length === 1;

/**
 * Every {"$directory": "<name>[/<file>]"} in a value (a configuration, an
 * input, a JSON file of a directory), replaced by the absolute path of the
 * vector's fresh directory, or of the file inside it, that it names.
 */
export function resolveDirectories(node, directories) {
  if (Array.isArray(node)) return node.map(item => resolveDirectories(item, directories));
  if (node === null || typeof node !== 'object') return node;
  if (isDirectoryReference(node)) {
    const [name, ...inside] = node.$directory.split('/');
    if (directories[name] === undefined) throw new Error(`DIRECTORY_NOT_DECLARED: ${node.$directory}`);
    return path.join(directories[name], ...inside);
  }
  return Object.fromEntries(Object.entries(node).map(([member, value]) => [member, resolveDirectories(value, directories)]));
}

/** The {"$directory"} references of a value, each as its "<name>[/<file>]" text. */
export function directoryReferences(node, found = []) {
  if (Array.isArray(node)) { for (const item of node) directoryReferences(item, found); return found; }
  if (node === null || typeof node !== 'object') return found;
  if (isDirectoryReference(node)) { found.push(node.$directory); return found; }
  for (const value of Object.values(node)) directoryReferences(value, found);
  return found;
}

/**
 * Creates a vector's fresh directories under a temporary root; returns their
 * absolute paths by name. Every directory exists before any file is written, so
 * a JSON file may name a directory or a file of the vector by {"$directory"}.
 */
export function createDirectories(declared, temporaryRoot) {
  const directories = Object.fromEntries(Object.keys(declared).map(name => [name, fs.mkdtempSync(path.join(temporaryRoot, `sda-conformance-${name}-`))]));
  for (const [name, files] of Object.entries(declared)) {
    for (const [file, content] of Object.entries(files)) {
      const target = path.join(directories[name], ...file.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, 'json' in content ? JSON.stringify(resolveDirectories(content.json, directories)) : content.text, 'utf8');
    }
  }
  return directories;
}

/**
 * The environment variables a vector's bridge is started with, documents
 * resolved: none when the vector declares no environment.
 */
export function vectorEnvironment(vector, resolve) {
  return vector.environment === undefined ? {} : resolve(vector.environment);
}

/** The member paths a vector compares: its own observe list, else the suite's, else none (the whole value). */
export function observedPaths(suite, vector) {
  return vector.observe ?? suite.observe;
}

/**
 * The observed projection of a value: an object whose members are the declared
 * dotted paths, each mapped to the value it selects. A segment selects an
 * object member, or an array item by its decimal index; a path that selects
 * nothing maps to null.
 */
export function observe(value, paths) {
  const select = dotted => {
    let selected = value;
    for (const segment of dotted.split('.')) {
      if (Array.isArray(selected) && /^(?:0|[1-9][0-9]*)$/u.test(segment)) selected = selected[Number(segment)];
      else if (selected !== null && typeof selected === 'object' && !Array.isArray(selected) && Object.hasOwn(selected, segment)) selected = selected[segment];
      else return null;
    }
    return selected === undefined ? null : selected;
  };
  return Object.fromEntries(paths.map(dotted => [dotted, select(dotted)]));
}

/** The outcome paths a vector compares without order: its own unordered list, else the suite's, else none. */
export function unorderedPaths(suite, vector) {
  return vector.unordered ?? suite.unordered;
}

const canonicalText = value => JSON.stringify(value, (_, member) => member !== null && typeof member === 'object' && !Array.isArray(member)
  ? Object.fromEntries(Object.keys(member).sort().map(key => [key, member[key]])) : member);
const byCodeUnits = (left, right) => left < right ? -1 : left > right ? 1 : 0;

/**
 * An outcome (declared or answered) with every unordered path's array put in
 * one canonical order: by the canonical JSON text of each item, compared by
 * UTF-16 code units. A string at the path (a captured stream's text) is its
 * lines, split at line feeds, in that order. A path segment selects the
 * longest object member its remaining segments spell (so a member named
 * <id>.<member> or an observed path is one segment), or an array item by
 * decimal index; a path that selects nothing leaves the outcome as it is.
 */
export function unordered(outcome, paths) {
  const result = structuredClone(outcome);
  for (const dotted of paths) {
    const segments = dotted.split('.');
    let owner = null;
    let key = null;
    let current = result;
    let index = 0;
    while (index < segments.length) {
      let found = false;
      if (Array.isArray(current) && /^(?:0|[1-9][0-9]*)$/u.test(segments[index]) && Number(segments[index]) < current.length) {
        owner = current; key = Number(segments[index]); current = current[key]; index += 1; found = true;
      } else if (current !== null && typeof current === 'object' && !Array.isArray(current)) {
        for (let end = segments.length; end > index; end -= 1) {
          const member = segments.slice(index, end).join('.');
          if (Object.hasOwn(current, member)) { owner = current; key = member; current = current[member]; index = end; found = true; break; }
        }
      }
      if (!found) break;
    }
    if (index < segments.length || owner === null) continue;
    if (Array.isArray(current)) owner[key] = [...current].sort((left, right) => byCodeUnits(canonicalText(left), canonicalText(right)));
    else if (typeof current === 'string') owner[key] = current.split('\n').sort(byCodeUnits);
  }
  return result;
}

/** The emissions a vector projects: its own observeEmissions, else the suite's, else none. */
export function emissionPaths(suite, vector) {
  return vector.observeEmissions ?? suite.observeEmissions;
}

/**
 * An answer whose declared observers' emissions and stubs' calls are each
 * projected to their paths, as observe projects a value: an object emission, or
 * a call (the array of its arguments, whose items a path selects by index),
 * becomes an object of the paths; any other emission stays as it is.
 */
export function observeEmissions(answer, byId) {
  const project = records => Object.fromEntries(Object.entries(records).map(([id, emissions]) => [id,
    byId[id] === undefined ? emissions : emissions.map(emission => emission !== null && typeof emission === 'object'
      ? observe(emission, byId[id]) : emission)]));
  return {
    ...answer,
    ...(answer.observed ? { observed: project(answer.observed) } : {}),
    ...(answer.calls ? { calls: project(answer.calls) } : {})
  };
}

// RFC 3339 date-time: full date, T, full time with optional fraction, and Z or an offset.
const INSTANT = /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$/u;
export const isInstant = value => typeof value === 'string' && INSTANT.test(value) && !Number.isNaN(Date.parse(value));

/**
 * An outcome with every member named in instants, anywhere in its value, calls
 * and observed, that holds a well-formed RFC 3339 instant replaced by one
 * marker, so instants compare by form; any other value of such a member is left
 * as it is.
 */
export function instantsByForm(outcome, instants) {
  const names = new Set(instants);
  const walk = node => {
    if (Array.isArray(node)) return node.map(walk);
    if (node === null || typeof node !== 'object') return node;
    return Object.fromEntries(Object.entries(node).map(([member, value]) =>
      [member, names.has(member) && isInstant(value) ? '$instant' : walk(value)]));
  };
  const result = { ...outcome };
  for (const member of ['value', 'calls', 'observed']) if (member in result) result[member] = walk(result[member]);
  return result;
}

export function formatErrors(errors) {
  return (errors ?? []).map(error => `  ${error.instancePath || '/'} ${error.message}${error.params ? ' ' + JSON.stringify(error.params) : ''}`).join('\n');
}
