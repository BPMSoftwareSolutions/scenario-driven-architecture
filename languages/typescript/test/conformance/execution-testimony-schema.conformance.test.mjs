import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { GraphTokenScheduler } from '../../runtimes/node/semantic-execution-graph/scheduler.js';

const require = createRequire(import.meta.url);
const Ajv2020 = require('ajv/dist/2020').default;

// Every testimony record the scheduler writes is admitted by its declared
// schema, as the C# and Python kernels' conformance proves for theirs.

const readJson = relative => JSON.parse(fs.readFileSync(new URL(`../../../../${relative}`, import.meta.url), 'utf8'));
const SCHEMA_BASE = 'https://schemas.scenario-driven.dev/kernel/';

// The schemas reference each other by file name; each is registered under the
// name its references use.
function validators() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  for (const name of ['execution-display-entry.schema.json', 'semantic-primitives.schema.json', 'execution-fact-envelope.v1.schema.json',
    'cell-execution-testimony.schema.json', 'edge-execution-testimony.schema.json']) {
    const schema = readJson(`kernel/schemas/${name}`);
    ajv.addSchema({ ...schema, $id: SCHEMA_BASE + name });
  }
  return { cell: ajv.getSchema(SCHEMA_BASE + 'cell-execution-testimony.schema.json'),
    edge: ajv.getSchema(SCHEMA_BASE + 'edge-execution-testimony.schema.json') };
}

test('cell and edge testimony validate against their declared schemas', async () => {
  const fixture = readJson('conformance/execution-graph/fixtures/cross-target-selection.plan.v3.json');
  const scheduler = new GraphTokenScheduler(fixture.plan.canonicalGraph, fixture.plan.realizationOverlay, {
    rootExecutionId: fixture.rootExecutionId,
    providers: {
      'portable:cell:choose': async input => ({ outcomeValue: input, outcomeVariant: input.route }),
      'portable:cell:left': async input => ({ outcomeValue: { selected: 'LEFT', requestId: input.requestId } }),
      'portable:cell:right': async input => ({ outcomeValue: { selected: 'RIGHT', requestId: input.requestId } })
    }
  });

  const result = await scheduler.execute(fixture.input);

  const { cell, edge } = validators();
  assert.equal(result.cellTestimony.length, 2);
  assert.equal(result.edgeTestimony.length, 1);
  for (const record of result.cellTestimony) assert.ok(cell(record), JSON.stringify(cell.errors));
  for (const record of result.edgeTestimony) assert.ok(edge(record), JSON.stringify(edge.errors));
});
