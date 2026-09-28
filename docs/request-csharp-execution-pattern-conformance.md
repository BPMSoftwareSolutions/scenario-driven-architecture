# Request — add C# conformance for the execution-pattern vectors

Cross-language follow-up closing `sfx-embody/docs/formal-verification-readiness.md`
§5 disconnection 2 and §6 item 2: run the kernel's declared execution semantics
against the installed C# interpreter and rule on every divergence.
Date: 2026-09-28. Status: runner delivered; no divergence observed; ruling process
open for any future counterexample.
Owners: SDA language maintainers (csharp is the live kernel; node and python
already run the corpus and remain the parity baseline).

Evidence: readiness revision 2 (`formal-verification-readiness.md` §2.2, §3, §5,
§6); corpus `conformance/execution-patterns/vectors.v1.json`
(`execution-pattern-vectors.v1`, 23 vectors, 10 `patternType` values, matching
`kernel/schemas/execution-pattern.v1.schema.json`); C# runner
`languages/csharp/tests/ScenarioKernel.ConformanceTests/ExecutionPatternConformanceTests.cs`;
run record `artifacts/conformance/execution-patterns/csharp-execution-pattern-run.v1.json`
(23 PROVED, 0 COUNTEREXAMPLE; corpus digest
`sha256:0878e89dce1ea91cdb9322db0bfca23a4a8ad01e0ce193fde7a5c2e5ab5416cb`);
evidence record `docs/execution-pattern-conformance-csharp.evidence.md`.

Installed kernel (read-only identity, `KernelEntry.exe verify` → `VERIFIED`):
`kernelLanguage csharp`, `artifactDigest sha256:41c9cee1ed8d2cfd421fa6f5e728da6f6bb11f111bb9a4b9fbc1ae326fb68698`,
`sdaRevision b4cb4c7db718142736b182b67036b1e5981a80b9`, `publishedAt 2026-09-26`.
Resolver source
`languages/csharp/src/ScenarioKernel.Adapters/Graph/ExecutionPatternResolvers.cs`
has Git blob `282a87347a305a74118e922c712b8f53f23987bf` at both the installed
revision `b4cb4c7` and current HEAD `cc5791b` (empty diff), and the installed
`ScenarioKernel.Adapters.dll` carries the `ExecutionPatternResolvers` type and
each refusal literal. No database rows were read or written by this request; no
kernel behavior was edited.

## 1. Scope

The corpus is the kernel's declared operational semantics **by example** for
sequence, selection, broadcast, join, recurrence, return, failure, cancellation,
decomposition and for-each. Node
(`execution-pattern-resolvers.conformance.test.mjs`) and python
(`test_execution_pattern_vectors.py`) already execute it; C#, the installed
kernel, did not. This request adds the C# parity runner at the same layer the
other two languages are tested: `ExecutionPatternJson.Read` +
`ExecutionPatternResolvers.ExecuteAsync`, driven by a vector-scripted
`ExecutionPatternContext`.

**What the runner proves:**

- all 23 vectors reach the declared value, variant, disposition and routes, or
  the declared refusal code, through the C# resolver implementation;
- per-vector pass/fail is reported by xUnit, and the run writes a machine
  readable record with `expected`, `observed`, the step call trace and the
  disposition `PROVED | COUNTEREXAMPLE` per vector.

**What the runner does not cover** (kept visible on purpose):

- the installed CLI has no execution-pattern vector entry point, so the
  installed binary is identified by digest and revision, not exercised as a
  process; the runner compiles the same source revision;
- the execution-graph compiler and scheduler (`topologyKind`, for-each fold) and
  their mapping from estate declarations to pattern semantics — the failures
  `e114d10` observed (no gate on ADMITTED, REFUSED cannot terminate before the
  trailing invoke) live in that runtime mapping, not in the resolver, and no
  corpus vector exercises them;
- codegen mode for sequence, selection and recurrence (`ExecutionPatternCodegenResolvers`),
  which has its own Node tests but no corpus vectors.

## 2. What is added

| Artifact | Path |
| --- | --- |
| C# runner (fail-by-vector theory, corpus contract fact, evidence fact) | `languages/csharp/tests/ScenarioKernel.ConformanceTests/ExecutionPatternConformanceTests.cs` |
| Run record written by the runner | `artifacts/conformance/execution-patterns/csharp-execution-pattern-run.v1.json` |
| Evidence record (vector id, expected, observed, disposition) | `docs/execution-pattern-conformance-csharp.evidence.md` |

No production source file changes. The runner mirrors the Node `corpusContext`
and the python `_CorpusContext` exactly: `stepsByCell` queues, the boolean
`cancelled` input probe, scripted outcomes with empty routes, and
`VECTOR_UNDECLARED_STEP` / `UNDECLARED_DISPOSITION` harness refusals, so a
counterexample is a resolver divergence and never a harness artifact.

## 3. Expected evidence

- C# run: `.\languages\csharp\tests\run-conformance-tests.ps1 -Configuration
  Release -Filter "FullyQualifiedName~ExecutionPatternConformanceTests"` →
  25/25 passed (23 vectors + 2 facts).
- Run record: `corpusDigest sha256:0878e89dce1ea91cdb9322db0bfca23a4a8ad01e0ce193fde7a5c2e5ab5416cb`,
  `provedCount 23`, `counterexampleVectorIds []`, per-vector `expected` /
  `observed` / `calls` / `disposition`.
- Reference parity baselines re-run 2026-09-28: node 68/68 pass, python 49/49
  pass (shared 23 plus each language's in-memory extras).
- Installed-kernel identity as above; re-verify with
  `KernelEntry.exe verify --install-root <installed-root>`.

## 4. Ruling process for divergences

A divergence is a **declared finding**, never an informal edit. Every
counterexample follows the loop: record → classify → rule → repair/receipt →
re-run.

1. **Record.** The evidence record already carries vector id, expected fields,
   observed outcome, call trace and the disposition `COUNTEREXAMPLE`. Minimal
   repro: `.\languages\csharp\tests\run-conformance-tests.ps1 -Configuration
   Release -Filter "DisplayName~<vectorId>"`.
2. **Classify the layer.** Interpreter resolver vs codegen mode vs graph
   compiler/scheduler mapping vs corpus vector. A resolver counterexample is a
   C# implementation finding; a mapping counterexample is a declared-mapping
   finding (disconnection 1), not a resolver bug.
3. **Rule from cross-language evidence.**
   - Node and python agree with the vector, only C# diverges → evidence favors
     the vector. The kernel repair is a cross-language implementation request
     (this document stays open for it); no local hack, no vector edit.
   - Node, python and C# all agree against the vector → evidence favors the
     implementations. The vector is amended through the corpus with a recorded
     semantic ruling, and all three runners change together.
   - The languages disagree with each other → the divergence is a finding for
     the observable-mapping track; the affected vector is scoped or withdrawn
     until the ruling lands.
4. **Disposition.** Use the readiness vocabulary: `PROVED`, `COUNTEREXAMPLE`,
   `NOT_FORMALLY_OBSERVABLE`, `PROVIDER_ASSUMPTION_REQUIRED`. Every result states
   its scope: semantics version (corpus digest) and whether the executing kernel
   is conformance-verified.
5. **Repair/receipt.** A repair is a per-language implementation change with
   conformance evidence (tests, refusals, digests), admitted through the normal
   request/loop; the evidence record is regenerated and the finding closes. The
   corpus itself is a digest-bearing artifact: any change re-mints it and
   re-runs node, python and C#.

## 5. Non-goals

- No kernel behavior change in this request: the delivered run found no
  divergence.
- No estate migration to the pattern vocabulary (disconnection 1) and no total
  semantics or prover (disconnection 3).
- No database inspection or migration: this is interpreter evidence, not estate
  row evidence.
- No new vector; the 23 shared vectors are the authority exactly as declared.

## 6. Exit criteria

- [x] C# runner executes all 23 shared vectors through the resolver and reports
      per-vector pass/fail with divergence details.
- [x] Run recorded with per-vector `expected`, `observed`, `calls` and
      `PROVED/COUNTEREXAMPLE`; 23 PROVED, 0 COUNTEREXAMPLE.
- [x] Evidence record authored alongside the request document.
- [ ] Any future `COUNTEREXAMPLE` is ruled by §4 and repaired or receipted
      through the loop before this request closes.
