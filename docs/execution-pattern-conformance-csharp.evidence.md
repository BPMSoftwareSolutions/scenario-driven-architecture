# C# execution-pattern conformance — run evidence

| | |
| --- | --- |
| Date | 2026-09-28 |
| Corpus | `conformance/execution-patterns/vectors.v1.json` (`execution-pattern-vectors.v1`, 23 vectors, 10 `patternType` values, digest `sha256:0878e89dce1ea91cdb9322db0bfca23a4a8ad01e0ce193fde7a5c2e5ab5416cb`) |
| Runner | `languages/csharp/tests/ScenarioKernel.ConformanceTests/ExecutionPatternConformanceTests.cs` |
| Kernel source under test | `languages/csharp/src/ScenarioKernel.Adapters/Graph/ExecutionPatternResolvers.cs` (blob `282a87347a305a74118e922c712b8f53f23987bf`) + `ExecutionPatternJson.cs` |
| Run record (written by the runner) | `artifacts/conformance/execution-patterns/csharp-execution-pattern-run.v1.json` |
| Request | `docs/request-csharp-execution-pattern-conformance.md` |
| Result | **23 PROVED, 0 COUNTEREXAMPLE**; 25/25 C# tests passed |

## 1. Command and result

```
.\languages\csharp\tests\run-conformance-tests.ps1 -Configuration Release -Filter "FullyQualifiedName~ExecutionPatternConformanceTests"
```

```
Total tests: 25
     Passed: 25
 Total time: 1.8100 Seconds
```

25 = 23 per-vector theory cases + `Corpus_declares_twenty_three_vectors_across_all_pattern_types`
+ `Run_records_every_vector_outcome_as_evidence`. The second fact writes the run
record unconditionally and fails if any vector is a counterexample.

Reference baselines re-run the same day:

| Language | Command | Result |
| --- | --- | --- |
| node | `node --test runtimes/node/execution-pattern-resolvers.conformance.test.mjs` (in `languages/typescript`) | 68/68 pass |
| python | `.\.venv\Scripts\python.exe -m pytest tests/conformance/test_execution_pattern_vectors.py -q` (in `languages/python`) | 49/49 pass (shared 23 + 25 in-memory + corpus-consumed) |

## 2. Installed-kernel identity (read-only)

`KernelEntry.exe verify --install-root C:\Users\Sidney Jones\AppData\Local\sfx\kernel\41c9cee1...`:

```json
{
  "status": "VERIFIED",
  "kernelLanguage": "csharp",
  "artifactDigest": "sha256:41c9cee1ed8d2cfd421fa6f5e728da6f6bb11f111bb9a4b9fbc1ae326fb68698",
  "manifestDigest": "sha256:20f09508bf5ecafa30b3c3bcb392e8178e39bacae6af1f442225ce726a782722"
}
```

`kernel-install-manifest.json` records `sdaRevision b4cb4c7db718142736b182b67036b1e5981a80b9`,
`sourceState working-tree`, `publishedAt 2026-09-26T15:01:52Z`. The resolver file
is byte-identical at `b4cb4c7` and HEAD `cc5791b` (both blob `282a8734…`;
`git diff b4cb4c7 HEAD -- <resolver path>` is empty), and the installed
`ScenarioKernel.Adapters.dll` contains the `ExecutionPatternResolvers` type and
every refusal literal the runner asserts. The installed binary is therefore
identified with the source under test, but the vectors were executed by the
freshly compiled runner, not by the installed process — see §4.

## 3. Vector outcomes

All 23 rows of the run record; `expected` is the corpus declaration, `observed`
is the resolver outcome, `calls` are the stepped cells.

| # | Vector | Pattern | Expected | Observed | Disposition |
| --- | --- | --- | --- | --- | --- |
| 1 | `sequence-threads-input` | sequence | `{value:4, variant:next, disposition:completed}` | same, `routes:[]`; `cell:first → cell:second` | PROVED |
| 2 | `sequence-failure-stop` | sequence | `{value:{code:STOPPED}, variant:failure, disposition:failed}` | same, `routes:[]`; `cell:first → cell:stop` (`cell:unreached` not stepped) | PROVED |
| 3 | `selection-variant` | selection | `{value:{admitted:true}, variant:success, disposition:completed, routes:[cell:admit]}` | same; `cell:route → cell:admit` | PROVED |
| 4 | `selection-default` | selection | `{value:{held:true}, variant:success, disposition:completed, routes:[cell:hold]}` | same; `cell:route → cell:hold` | PROVED |
| 5 | `selection-exhaustive-refusal` | selection | `refused:SELECTION_BRANCH_UNMATCHED` | `SELECTION_BRANCH_UNMATCHED` refusal; `cell:route` | PROVED |
| 6 | `broadcast-fans-out` | broadcast | `{value:[{seed:0,a:1},{seed:0,b:2}], disposition:completed}` | same, `variant:null, routes:[]`; `cell:a → cell:b` | PROVED |
| 7 | `join-all-required-buffers` | join | `{value:{joined:{a:1,b:2}}, variant:success, disposition:completed}` | same; sorted buffer `{a:1,b:2}`; `cell:leg-b → cell:leg-a → cell:join` | PROVED |
| 8 | `join-first-admitted-declared-order` | join | `{value:{first:first}, variant:success, disposition:completed}` | same; `cell:first → cell:join` (`cell:second` not stepped) | PROVED |
| 9 | `join-first-admitted-non-completed-leg` | join | `{value:{code:REJECTED}, variant:input_rejected, disposition:rejected}` | same; `cell:first` only | PROVED |
| 10 | `recurrence-continue-stop` | recurrence | `{value:{count:3}, variant:stop, disposition:completed}` | same; `cell:loop ×3` | PROVED |
| 11 | `recurrence-bound-refusal` | recurrence | `refused:RECURRENCE_BOUND_EXCEEDED` | refusal after 3 steps at `maximumIterations:2`; `cell:loop ×3` | PROVED |
| 12 | `recurrence-cancellation-immediate` | recurrence | `{value:{cancelled:true,count:0}, variant:CANCELLED, disposition:cancelled}` | same; no steps | PROVED |
| 13 | `recurrence-cancellation-route-cancelled` | recurrence | `{value:{cancelled:true,count:0}, variant:CANCELLED, disposition:cancelled}` | same; no steps | PROVED |
| 14 | `recurrence-cancellation-complete-current` | recurrence | `{value:{count:1}, variant:CANCELLED, disposition:cancelled}` | same; `cell:loop` completes the current iteration | PROVED |
| 15 | `return-passthrough` | return | `{value:{done:true}, variant:stop, disposition:completed, routes:[]}` | same; `cell:exit` | PROVED |
| 16 | `return-outcome-passthrough` | return | `{value:{done:true}, variant:stop, disposition:completed, routes:[route:exit]}` | same; no steps (already-resolved outcome) | PROVED |
| 17 | `failure-disposition` | failure | `{value:{code:CELL_EXECUTION_FAILED}, variant:failure, disposition:failed}` | same; source disposition `rejected` re-disposed `failed` | PROVED |
| 18 | `cancellation-disposition` | cancellation | `{value:{work:stopped}, variant:CANCELLED, disposition:cancelled}` | same; `cell:source` | PROVED |
| 19 | `decomposition-passthrough` | decomposition | `{value:{done:true}, variant:stop, disposition:completed, routes:[]}` | same; `cell:exit` | PROVED |
| 20 | `decomposition-outcome-passthrough` | decomposition | `{value:{done:true}, variant:stop, disposition:completed, routes:[route:exit]}` | same; no steps | PROVED |
| 21 | `for-each-fold` | for-each | `{value:[{doubled:2},{doubled:4}], variant:SUCCESS, disposition:completed}` | same; `cell:body ×2` | PROVED |
| 22 | `for-each-non-array-refusal` | for-each | `{value:{code:FOR_EACH_COLLECTION_REJECTED,path:/cases}, variant:FAILURE, disposition:failed}` | same; no steps | PROVED |
| 23 | `for-each-bound-refusal` | for-each | `refused:FOR_EACH_BOUND_EXCEEDED` | refusal before the first body step; no steps | PROVED |

## 4. Divergences

**None.** `counterexampleVectorIds` is empty; every vector's declared fields
match exactly. No kernel behavior was edited.

Two scope notes for the record, both consistent with the request's §4 ruling
process:

- **Runtime mapping not exercised.** The `e114d10` observations (no gate on
  `ADMITTED`; `REFUSED` cannot terminate before the trailing invoke) concern the
  execution-graph compiler/scheduler mapping of estate declarations onto pattern
  semantics, not `ExecutionPatternResolvers`, and no corpus vector reaches them.
  They remain findings for the observable-mapping track. Nothing here refutes or
  repairs them.
- **Document count.** Readiness revision 2 §1 says "23 execution-pattern vectors
  across 11 pattern types". The corpus, the schema
  (`execution-pattern.v1.schema.json` `patternType` enum) and all three language
  registries declare **10** pattern types; the C# corpus fact asserts those 10.
  Evidence favors the corpus/schema reading; the readiness prose is a summary
  discrepancy, not a semantics divergence.

## 5. What remains unproven

- The installed `KernelEntry.exe` process was identified (verify, digest,
  revision, literals), not executed against the vectors: no CLI vector entry
  point exists.
- Codegen mode (`ExecutionPatternCodegenResolvers`, three pattern types) is not
  covered by the 23-vector corpus.
- The graph compiler/scheduler's on-estate interpretation of `topologyKind` and
  the for-each fold is not covered by this record.
- The total (non-example) semantics of the ten pattern types (disconnection 3)
  is untouched.

## 6. Minimal repro

```
.\languages\csharp\tests\run-conformance-tests.ps1 -Configuration Release -Filter "FullyQualifiedName~ExecutionPatternConformanceTests"
.\languages\csharp\tests\run-conformance-tests.ps1 -Configuration Release -Filter "DisplayName~sequence-threads-input"
```
