// The authority suite. Driven entirely by conformance/manifest.json: adding a
// contract is a schema and a manifest entry, adding a kernel behavior is a suite
// document, and neither is a test. It checks data, not a kernel, so it runs once
// for every target. Nothing here knows any specific schema, suite, operation or
// target; the manifest names the conformance machinery's own contracts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  ROOT, MANIFEST, readJson, loadManifest, filesOf, expandSources, suiteFiles, owedFiles, bindingFiles,
  createValidator, nonFragmentReferences, documentResolver, vectorConfiguration, vectorEnvironment, vectorDirectories, directoryReferences,
  observedPaths, formatErrors
} from './lib.mjs';

const DRAFT = 'https://json-schema.org/draft/2020-12/schema';
const manifest = loadManifest();
const { ajv, schemas, identifierOf } = createValidator(manifest);
const { protocol } = manifest;
const sources = expandSources(manifest);
// Admitted suites and owed suites are held to the same suite contract; only
// an admitted suite's contracts count as enforced.
const admittedFiles = suiteFiles(manifest);
const owedSuiteFiles = owedFiles(manifest);
const suites = [
  ...admittedFiles.map(file => ({ file, suite: readJson(file), owed: false })),
  ...owedSuiteFiles.map(file => ({ file, suite: readJson(file), owed: true }))
];
const bindings = bindingFiles(manifest).map(file => ({ file, document: readJson(file) }));
const registry = readJson(manifest.boundaries);

function holds(schemaId, value, label) {
  const validate = ajv.getSchema(schemaId);
  assert.ok(validate, `unknown contract ${schemaId}`);
  assert.ok(validate(value), `${label} violates ${schemaId}:\n${formatErrors(validate.errors)}`);
}

test('the manifest satisfies its own contract', () => {
  holds(manifest.$schema, manifest, MANIFEST);
});

test('every schema of every schema set declares draft 2020-12 and compiles in strict mode', () => {
  const failures = [];
  for (const { file, schema } of schemas) {
    if (schema.$schema !== DRAFT) failures.push(`${file}: $schema must be ${DRAFT}`);
    try { ajv.getSchema(schema.$id); } catch (error) { failures.push(`${file}: ${error.message}`); }
  }
  assert.deepEqual(failures, []);
});

test('every schema identifier is unique', () => {
  const seen = new Map();
  const duplicates = [];
  for (const { file, schema } of schemas) {
    if (seen.has(schema.$id)) duplicates.push(`${schema.$id}: ${seen.get(schema.$id)} and ${file}`);
    seen.set(schema.$id, file);
  }
  assert.deepEqual(duplicates, []);
});

// Fixtures come from contract examples, so an example is part of the contract:
// it must satisfy the very schema location it annotates.
test('every example a contract declares satisfies the schema it annotates', () => {
  const invalid = [];
  const walk = (node, id, pointer) => {
    if (Array.isArray(node)) return node.forEach((item, index) => walk(item, id, `${pointer}/${index}`));
    if (node === null || typeof node !== 'object') return;
    if (Array.isArray(node.examples) && node.examples.length > 0) {
      const validate = ajv.getSchema(`${id}#${pointer}`);
      for (const example of node.examples) {
        if (!validate?.(example)) invalid.push(`${id}#${pointer}: ${JSON.stringify(example).slice(0, 160)}\n${formatErrors(validate?.errors)}`);
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key !== 'examples' && key !== 'enum' && key !== 'const' && key !== 'default') {
        walk(value, id, `${pointer}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`);
      }
    }
  };
  for (const { schema } of schemas) walk(schema, schema.$id, '');
  assert.deepEqual(invalid, []);
});

// The declared self-digest methods. A method outside this set is a change to the
// manifest contract, never a test.
const sortedKeys = value => Array.isArray(value) ? value.map(sortedKeys)
  : value !== null && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sortedKeys(value[key])]))
    : value;
const digestMethods = {
  'sha256-sorted-keys-json': document => `sha256:${createHash('sha256').update(JSON.stringify(sortedKeys(document)), 'utf8').digest('hex')}`
};

for (const source of sources) {
  const label = source.file ?? `${source.dir}/${source.match}`;
  test(`source ${label} governs a file, and every file satisfies ${source.schema}${source.digest ? ' and its self-digest' : ''}`, () => {
    assert.ok(source.files.length > 0, `${label}: the source governs no file`);
    for (const file of source.files) {
      const document = readJson(file);
      holds(source.schema, document, file);
      if (source.digest) {
        const { [source.digest.member]: declared, ...rest } = document;
        assert.equal(declared, digestMethods[source.digest.method](rest), `${file}: ${source.digest.member} is not the ${source.digest.method} digest of the document`);
      }
    }
  });
}

test('no file is both a suite and an owed suite', () => {
  const admitted = new Set(admittedFiles);
  assert.deepEqual(owedSuiteFiles.filter(file => admitted.has(file)), []);
});

for (const { file, suite, owed } of suites) {
  test(`suite ${file} satisfies the suite contract and the contracts it declares`, () => {
    holds(protocol.suite, suite, file);
    // An owed suite names what it is owed by, and each thing it names exists;
    // an admitted suite owes nothing.
    assert.equal('owedBy' in suite, owed, owed ? `${file}: an owed suite declares owedBy` : `${file}: an admitted suite declares no owedBy`);
    for (const owing of suite.owedBy ?? []) {
      assert.ok(fs.existsSync(path.join(ROOT, owing.document)), `${file}: owedBy names ${owing.document}, which does not exist`);
      if ('entry' in owing) {
        const entries = readJson(owing.document).entries ?? [];
        assert.ok(entries.some(entry => entry.id === owing.entry), `${file}: owedBy names entry ${owing.entry}, which ${owing.document} does not record`);
      }
    }
    const declared = suite.contracts ?? {};
    const configurations = suite.configurations ?? {};
    // Every document reference resolves; values are held to contracts as the targets receive them.
    const resolve = documentResolver(suite);
    for (const vector of suite.vectors) {
      const label = `${file}#${vector.vectorId}`;
      if (vector.configuration && '$configuration' in vector.configuration) {
        assert.ok(vector.configuration.$configuration in configurations,
          `${label}: names configuration '${vector.configuration.$configuration}', which the suite does not declare`);
      }
      const configuration = vectorConfiguration(suite, vector, resolve);
      if (declared.configuration && vector.configuration) holds(declared.configuration, configuration, `${label} configuration`);
      // A declared environment resolves to variables a process can be started with.
      const environment = vectorEnvironment(vector, resolve);
      assert.ok(environment !== null && typeof environment === 'object' && !Array.isArray(environment)
        && Object.entries(environment).every(([name, value]) => /^[A-Za-z_][A-Za-z0-9_]*$/u.test(name) && typeof value === 'string'),
        `${label}: the environment does not resolve to an object of string variables`);
      // Every file of a declared fresh directory resolves to the text the driver writes.
      const directories = vectorDirectories(vector, resolve);
      for (const [name, files] of Object.entries(directories)) {
        for (const [file, content] of Object.entries(files)) {
          assert.ok('json' in content || typeof content.text === 'string', `${label}: directory ${name} file ${file} does not resolve to text`);
        }
      }
      // Every {"$directory"} names a declared directory of the vector, or a declared file of one.
      const referenced = [configuration, ...vector.steps.map(step => resolve(step.input)),
        ...Object.values(directories).flatMap(files => Object.values(files).filter(content => 'json' in content).map(content => content.json))]
        .flatMap(value => directoryReferences(value));
      for (const reference of referenced) {
        const [name, ...inside] = reference.split('/');
        assert.ok(name in directories && (inside.length === 0 || inside.join('/') in directories[name]),
          `${label}: {"$directory": "${reference}"} names no declared directory or file of the vector`);
      }
      // An observed vector's expected values are projections: each names exactly
      // the observed paths, and the whole-value output contract does not apply.
      const paths = observedPaths(suite, vector);
      vector.steps.forEach((step, index) => {
        const input = resolve(step.input);
        const expected = resolve(step.expected);
        if (declared.input) holds(declared.input, input, `${label} step ${index} input`);
        if (!('value' in expected)) return;
        const stepPaths = step.observe ?? paths;
        if (stepPaths) {
          assert.ok(expected.value !== null && typeof expected.value === 'object' && !Array.isArray(expected.value),
            `${label} step ${index}: an observed expected value is an object of the observed paths`);
          assert.deepEqual(Object.keys(expected.value).sort(), [...stepPaths].sort(),
            `${label} step ${index}: the expected value names exactly the observed paths`);
        } else if (declared.output) holds(declared.output, expected.value, `${label} step ${index} expected value`);
      });
    }
  });
}

test('every target has one bridge document, binds each operation once, and binds only operations a suite declares', () => {
  const declaredOperations = new Set(suites.map(({ suite }) => suite.operation));
  const bridges = new Map();
  const bound = new Map();
  const failures = [];
  for (const { file, document } of bindings) {
    try { holds(protocol.bindings, document, file); } catch (error) { failures.push(error.message); continue; }
    if (document.bridge) {
      if (bridges.has(document.language)) failures.push(`${file}: ${document.language} already declares its bridge in ${bridges.get(document.language)}`);
      bridges.set(document.language, file);
    }
    for (const operation of document.operations) {
      const key = `${document.language} ${operation.providerProfileId}`;
      if (bound.has(key)) failures.push(`${file}: ${key} is already bound by ${bound.get(key)}`);
      bound.set(key, file);
      if (!declaredOperations.has(operation.providerProfileId)) failures.push(`${file}: binds ${operation.providerProfileId}, which no suite declares`);
    }
  }
  for (const { file, document } of bindings) {
    if (!bridges.has(document.language)) failures.push(`${file}: no bindings document declares the bridge of ${document.language}`);
  }
  assert.deepEqual(failures, []);
});

// A document kept in several homes is one document: every copy, less its
// marker naming the canonical, is the same JSON value as the canonical, or
// with no canonical as every other copy.
for (const group of manifest.copies ?? []) {
  const reference = group.canonical ?? group.copies[0];
  test(`copies of ${reference} are one document`, () => {
    assert.ok((group.canonical ? 1 : 0) + group.copies.length >= 2, `${reference}: a copy group holds at least two documents`);
    const expected = readJson(reference);
    for (const file of group.copies) {
      const { [group.marker]: named, ...rest } = readJson(file);
      if (group.marker) assert.equal(named, group.canonical, `${file}: ${group.marker} must name ${group.canonical}`);
      assert.deepStrictEqual(group.marker ? rest : readJson(file), expected, `${file} is not a copy of ${reference}`);
    }
  });
}

for (const closed of manifest.closedDirectories) {
  test(`closed directory ${closed.dir}: every matching file has a contract`, () => {
    const accepted = new Set([
      ...schemas.map(({ file }) => file),
      ...sources.flatMap(source => source.files),
      ...suites.map(({ file }) => file),
      ...bindings.map(({ file }) => file),
      MANIFEST,
      manifest.boundaries
    ]);
    const unaccepted = filesOf(closed).filter(file => !accepted.has(file));
    assert.deepEqual(unaccepted, [], 'files no source, suite or bindings location accepts: add a contract and a manifest source for their kind');
  });
}

// The boundary registry proves both directions: every contract it lists is
// enforced the way it claims, and every contract the manifest enforces, and
// every authored schema, belongs to a boundary.
const listed = registry.boundaries.flatMap(boundary => boundary.contracts.map(contract => ({ boundary: boundary.id, ...contract })));
const sourced = new Set(manifest.sources.map(source => source.schema));
const suiteContracts = new Set(suites.filter(({ owed }) => !owed).flatMap(({ suite }) => Object.values(suite.contracts ?? {})));
const observed = new Set((manifest.observed ?? []).map(entry => entry.schema));
const protocolContracts = new Set([manifest.$schema, ...Object.values(protocol)]);
const referencesOf = id => {
  const schema = ajv.getSchema(id)?.schema;
  return schema ? nonFragmentReferences(schema, id).map(identifierOf).filter(Boolean) : [];
};
const enforcedOtherwise = new Set([...sourced, ...suiteContracts, ...observed, ...protocolContracts]);
const reachedFromEnforced = (() => {
  const reached = new Set();
  const queue = [...enforcedOtherwise];
  while (queue.length) for (const next of referencesOf(queue.shift())) if (!reached.has(next)) { reached.add(next); queue.push(next); }
  return reached;
})();
const proves = {
  source: id => sourced.has(id),
  'suite-contract': id => suiteContracts.has(id),
  observed: id => observed.has(id),
  protocol: id => protocolContracts.has(id),
  reference: id => reachedFromEnforced.has(id),
  // Recorded debt holds only while nothing enforces the contract.
  ledger: id => !enforcedOtherwise.has(id) && !reachedFromEnforced.has(id)
};

test('the boundary registry satisfies its contract, and every boundary record exists', () => {
  holds(protocol.boundaries, registry, manifest.boundaries);
  const missing = registry.boundaries.filter(boundary => !fs.existsSync(path.join(ROOT, boundary.authority)));
  assert.deepEqual(missing.map(boundary => `${boundary.id}: ${boundary.authority}`), []);
});

test('every contract the registry lists exists and is enforced the way the registry claims', () => {
  const failures = [];
  for (const contract of listed) {
    if (!ajv.getSchema(contract.schema)) { failures.push(`${contract.boundary}: ${contract.schema} does not exist`); continue; }
    if (contract.enforcedBy.includes('ledger') && contract.enforcedBy.length > 1) failures.push(`${contract.boundary}: ${contract.schema} is either enforced or ledgered, not both`);
    for (const how of contract.enforcedBy) if (!proves[how](contract.schema)) failures.push(`${contract.boundary}: ${contract.schema} is not enforced by ${how}`);
  }
  assert.deepEqual(failures, []);
});

test('every contract the manifest enforces belongs to a boundary', () => {
  const inRegistry = new Set(listed.map(contract => contract.schema));
  assert.deepEqual([...enforcedOtherwise].filter(id => !inRegistry.has(id)).sort(), [],
    'add each to the boundary it governs in the boundary registry');
});

test('every authored schema is listed by a boundary or reached from a listed one (no orphan contracts)', () => {
  const reached = new Set(listed.map(contract => contract.schema));
  const queue = [...reached];
  while (queue.length) for (const next of referencesOf(queue.shift())) if (!reached.has(next)) { reached.add(next); queue.push(next); }
  const orphans = schemas.filter(({ schema }) => !reached.has(schema.$id)).map(({ file }) => file).sort();
  assert.deepEqual(orphans, [], 'a contract nothing enforces does not count: register it in a boundary, or retire it');
});
