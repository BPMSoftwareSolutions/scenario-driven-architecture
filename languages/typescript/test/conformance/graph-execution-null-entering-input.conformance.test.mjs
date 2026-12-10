import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SemanticExecutionGraphCompiler } from '../../runtimes/node/semantic-execution-graph/compiler.js';
import { canonicalGraphDigest } from '../../runtimes/node/semantic-execution-graph/normalizer.js';
import { executeSemanticExecutionGraph } from '../../runtimes/node/semantic-execution-graph-execution-provider.mjs';
import { createMechanicProvider } from '../../runtimes/node/semantic-execution-graph-mechanic-provider.mjs';

// A step entered on null computes from null: a decomposed transformation port is
// re-entered on the input it entered with, a recorded null included
// (conformance/execution-graph/fixtures/graph-execution-null-entering-input.sources.json,
// run by every kernel).
const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const fixture = JSON.parse(fs.readFileSync(path.join(REPOSITORY_ROOT,
  'conformance/execution-graph/fixtures/graph-execution-null-entering-input.sources.json'), 'utf8'));
const PROFILE = 'provider:null-entering-input';

for (const declared of fixture.graphs) {
  const graph = new SemanticExecutionGraphCompiler().compile({ ...fixture.sources, ...declared.declaration }).graph;

  test(`${declared.graphType}: the sources compile to the fixture's graph`, () => {
    assert.equal(graph.graphType, declared.graphType);
    assert.equal(canonicalGraphDigest(graph), declared.expectedGraphDigest);
    assert.equal(graph.cells.length, declared.expectedCellCount);
    assert.equal(graph.edges.length, declared.expectedEdgeCount);
  });

  const overlayBindings = [...new Set(graph.requiredProviderSlots.map(slot => slot.mechanicId))].sort().map(mechanicId => ({
    mechanicId, providerProfileId: PROFILE, providerProfileDigest: 'sha256:' + '0'.repeat(64), implementationRef: 'fixture-provider'
  }));
  for (const execution of fixture.executions) {
    test(`${declared.graphType}: ${execution.label}`, async () => {
      const result = await executeSemanticExecutionGraph(
        { overlayBindings, rootExecutionId: fixture.rootExecutionId },
        { canonicalGraph: graph, input: execution.input },
        { providers: { [PROFILE]: createMechanicProvider() } });
      assert.equal(result.disposition, 'completed');
      assert.deepEqual(result.outcome, execution.expectedOutcome);
    });
  }
}
