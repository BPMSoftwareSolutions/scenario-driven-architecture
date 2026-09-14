# Handoff — `compile-semantic-execution-graph` for Python and C#

Date: 2026-09-13
Owner: SDA contributors (languages/python, languages/csharp)
Scope: implement the platform capability `sda-semantic-execution-graph-compilation-port.v1`
for Python and C#. Node exists; the other languages are the gap.

Related: `docs/handoff/semantic-execution-graph-cross-target-host-gaps.md`
(execution-host wiring gaps; separate from compilation).

## Why

The estate resolves a provider per `(platform capability, target)`. The current
resolution table from the selected generation:

| platformCapabilityId | target | provider | module |
| --- | --- | --- | --- |
| `sda-schema-contract-admission.v1` | node | `ScenarioKernel.NodePlatform.Schema.JsonSchemaContractAdmission` | `languages/typescript/runtimes/node/schema-contract-admission-provider.mjs` |
| `sda-schema-contract-admission.v1` | python | `scenario_kernel.adapters.JsonSchemaContractValidator` | `languages/python/src/scenario_kernel/adapters/core.py` |
| `sda-schema-contract-admission.v1` | csharp | `ScenarioKernel.Adapters.Schema.JsonSchemaContractValidator` | `languages/csharp/…/JsonSchemaContractValidator.cs` |
| `sda-semantic-execution-graph-compilation-port.v1` | node | `ScenarioKernel.NodePlatform.Execution.SemanticExecutionGraphCompilation` | `languages/typescript/runtimes/node/semantic-execution-graph-compilation-provider.mjs` |
| `sda-semantic-execution-graph-compilation-port.v1` | python | **absent** | — |
| `sda-semantic-execution-graph-compilation-port.v1` | csharp | **absent** | — |

Admission is already conforming across languages. Graph compilation is not:
`analysis.v_target_capability_provider` has no row for python or csharp, so any
estate declaration that selects this capability holds for those targets. This
handoff implements the absence.

## The contract (fixed by the Node implementation)

`languages/typescript/runtimes/node/semantic-execution-graph-compilation-provider.mjs`:

```js
export async function compileSemanticExecutionGraph(_configuration, input) {
  return compiler.compile(input);
}
```

- **Input** (`input`, the `sources` argument to `compile`): an object carrying
  `capability` (`capabilityId`, `rootScenarioId`), `scenarios`,
  `executionAuthorities`, `interfaceAuthority.portBindings`,
  `semanticTransformations`, `transitions`, `scenarioOutcomes`, `authorityDigest?`.
- **Output**: a single target-neutral graph object with `cells`, `edges`,
  `edgeGroups`, `decompositions`, `recurrenceAuthorities`,
  `requiredProviderSlots`, `sourceMap`.
- Pure: no filesystem, no clock, no language primitives. Deterministic.

Source of truth to port: `languages/typescript/runtimes/node/semantic-execution-graph/compiler.js`
(319 lines; `class SemanticExecutionGraphCompiler { compile(sources) }`). The
package `@sda/semantic-execution-graph-resolver` re-exports it.

The port must reproduce `compiler.js` byte-for-byte at the graph level; the
estate compares graph digests across targets (`canonicalGraphDigest`,
`realizedGraphDigest`), so any divergence in ordering, key handling, or
normalization is a cross-target failure.

## Deliverables

### Python

- `languages/python/src/scenario_kernel/adapters/semantic_execution_graph_compiler.py`
  — faithful port of `compiler.js`.
- `languages/python/src/scenario_kernel/adapters/semantic_execution_graph_compilation_provider.py`
  — exports `compile_semantic_execution_graph(configuration, input)`.
- Register both in `languages/python/src/scenario_kernel/adapters/__init__.py`.

### C#

- `languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphCompiler.cs`
  — faithful port of `compiler.js`.
- `languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphCompilationProvider.cs`
  — exports `CompileSemanticExecutionGraph(configuration, input)`.
- Add both to `ScenarioKernel.Adapters.csproj` (or the project's glob).

## Registration and the database row

Each language's `*-mechanic-registry.authority.v1.json` (node, python, csharp)
already exists and declares the registry authority. The new provider must be
declared there with:

- `capabilityId`: `sda-semantic-execution-graph-compilation-port.v1`
- `projectionTarget`: `python` / `csharp`
- `implementationRef`: the new file
- `provider`: `scenario_kernel.adapters.SemanticExecutionGraphCompilation` /
  `ScenarioKernel.Adapters.Graph.SemanticExecutionGraphCompilation`
- `providesMechanics`: `["event-port-invocation", "semantic-execution-graph-compilation"]`
- `status`: `ADMITTED`

The estate then ingests the registry generation; the row appears in
`analysis.v_target_capability_provider` for each target. No estate-side change
is needed beyond the ingest.

## Verification

1. **Cross-target graph parity.** Compile one retained `sources` document with
   the Node compiler and with each new implementation; assert
   `canonicalGraphDigest` and the full graph object are identical. Use a
   retained capability (e.g. `resolve-equity-market-price-evidence`) and a
   composed one.
2. **Conformance vectors.** Run the language's evaluator/compiler against the
   declared conformance corpus the way `semantic_transformation_evaluator.py`
   and `SemanticTransformationEngine.cs` do (157/157 vectors is the existing
   bar for the transformation evaluator; graph compilation needs an
   equivalent vector set — add cases to the corpus if none exists).
3. **C# build.** `dotnet build` for `ScenarioKernel.Adapters`.
4. **Estate row.** After ingest, `analysis.v_target_capability_provider` shows
   the python and csharp rows with the new `implementationRef`.

## Non-goals

- Do not change the Node compiler or provider.
- Do not add a module path to any estate Port declaration; the module lives only
  in the language registry / provider row.
- Do not implement graph compilation for the remaining languages in this pass
  (cpp, go, java, kotlin, swift remain held and will appear absent in the
  resolution table, which is the correct representation).
