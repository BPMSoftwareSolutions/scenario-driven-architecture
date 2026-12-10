import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMechanicProvider } from '../../runtimes/node/semantic-execution-graph-mechanic-provider.mjs';

// How a value-graph cell answers its evaluated expression
// (conformance/execution-graph/value-graph-cell-outcomes.v1.json, replayed by
// every kernel): a null value is the cell's outcome and never a refusal; only a
// literal with no value member is refused.
const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const fixture = JSON.parse(fs.readFileSync(
  path.join(REPOSITORY_ROOT, 'conformance/execution-graph/value-graph-cell-outcomes.v1.json'), 'utf8'));

for (const declared of fixture.cases) {
  test(`value-graph cell: ${declared.label}`, () => {
    const mechanic = declared.cell === 'mechanic';
    const context = { cellId: 'cell:fixture', rootInput: declared.input,
      ...(mechanic ? { decompositionInput: declared.input } : {}),
      configuration: mechanic ? declared.expression : { binding: { configuration: { expression: declared.expression } } } };
    const provider = createMechanicProvider();
    if (declared.outcome.notAdmitted !== undefined) {
      assert.throws(() => provider(declared.input, context), error => error.message === declared.outcome.notAdmitted);
      return;
    }
    assert.deepEqual(provider(declared.input, context).outcomeValue, declared.outcome.value);
  });
}
