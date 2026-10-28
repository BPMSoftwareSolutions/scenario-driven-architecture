# Request — admit the `configuration` parameter source for declared provider operations

Cross-language request for the estate purity workflow: let a declared provider operation read
its own port binding's configuration, so per-step values stay on each port instead of becoming
per-capability provider entries.
Date: 2026-10-28. Status: implemented in the working tree, uncommitted (section 5 results);
csharp reinstall and live acceptance pending.
Owners: SDA language maintainers (csharp is the live kernel and unblocks acceptance; node and python complete parity).

Evidence: live database `sidefx`. Truth lane: `sfx-embody/sql/inspect/estate-purity/` (files 00–02,
sfx-embody commit `a497285`); results as recorded in the set headers on 2026-10-28 (runs `163815c0`,
`51d3e716`, `3f9a8482`). Source citations are at SDA revision `d0e6896`.
No database or source changes were made by this request.

## 1. Scope

Every graph cell already carries its port binding. The compiler embeds the bound port's binding,
including its `configuration` and any inline `expression`, at `execution.configuration.binding`
(`SemanticExecutionGraphCompiler.cs:201-212`); the shape is asserted host-invariant by
`test_canonical_graph_host_invariance.py:204-209` and `graph_consumer_host_test.go:129-135`. All
three schedulers hand that configuration to the provider on the graph context
(`SemanticExecutionGraphScheduler.cs:1522-1525`, node `semantic-execution-graph/scheduler.js:475`,
python `platform/execution_graph.py:945`).

The declared-operation path of the generic resolver then discards the context:

- csharp `DeclaredProviderResolver.cs:122` builds the provider as `(input, _, token) => ...`;
- python `adapters/declared_provider_operation.py:122` takes `_graph_context` and never reads it;
- node `declared-provider-operation.mjs:120` declares `declaredOperationProvider(input)` only.

A parameter can take its value only from `input` or `credential`; any other source refuses
`DECLARED_PROVIDER_PARAMETER_SOURCE_UNSUPPORTED`. The static/factory path is not affected: it
already receives the context (`DeclaredProviderResolver.cs:93-98`).

Estate consequence. The estate's declared `sql-server-client` operation takes `statement` from
`source: "input"`, so a per-step value (statement, result column, command timeout) has to be
carried by something upstream: in practice its own DEPENDENCY operation and its own provider entry
on the shared binding row `run-declared-graph-execute`. `estate-purity/01` measures what an entry
costs. `model-declare-port-provider-binding` rewrites the whole PORT row, so the row holds 70
revisions totalling 3,190,278 bytes; the selected revision is 123,383 bytes with 34 provider
entries and 78 overlays. Every new entry re-stores the whole row, so revision storage grows
quadratically with the number of bindings. The consumer projects a row of about 2 MB and hundreds
of megabytes of revisions at full translation; that is a projection, not a measured row.

With the source admitted, each value stays on its own port's configuration, a handful of generic
consumer operations read it, and translating a capability adds no provider entry to the shared row.

Classification under ADR-0019 §6: binding configuration is declared (1); reading it into the
operation envelope is resolver (0) work; changing the envelope is an SDA change that owes
three-language conformance. No capability, provider, engine or SQL identity enters runtime code:
the resolver selects a value by declared path and never interprets it.

## 2. Declared change

| Member | Value |
| --- | --- |
| Parameter source | `configuration` |
| Root | the invoking cell's port binding configuration, `binding.configuration` of the cell's execution configuration; no fallback to the cell configuration or any other root |
| Path | `parameter.path`, else `parameter.name` (the rule `source: "input"` uses) |
| Encoding | `encoding: "json-text"` serializes a non-string value (the rule `source: "input"` uses) |
| Refusal: no binding configuration | `DECLARED_PROVIDER_CONFIGURATION_ABSENT:<name>`: the cell carries no `binding.configuration` object (a `for-each` body, or an invocation outside a graph) |
| Refusal: value missing | `DECLARED_PROVIDER_CONFIGURATION_VALUE_MISSING:<name>`: the path selects nothing or JSON null |
| Secrets | declared law: binding configuration never carries a secret, connection string or credential; those stay `source: "credential"` (host credential channel) or arrive through `input` from the vault. The resolver cannot inspect content, so the consumer enforces it. |

Plumbing: in each language the whole graph execution context reaches the operation executor. Only
`configuration.binding.configuration` is read; nothing else in the context becomes part of the
operation envelope (section 7).

Unchanged: `input` and `credential` semantics, the static/factory provider path, the schedulers,
the compilers, the overlay builder and every registry.

## 3. Required per-language implementation

| Language | File | Change |
| --- | --- | --- |
| csharp | `languages/csharp/src/ScenarioKernel.Adapters/Graph/DeclaredProviderResolver.cs` | `:122` keeps the context: `(input, context, token)`; `ExecuteOperationAsync` takes the `GraphExecutionContext`; a `configuration` branch in the parameter loop (`:141-167`) selects from `context.Configuration["binding"]["configuration"]` with the existing `SelectValue` and applies the two refusals |
| node | `languages/typescript/runtimes/node/declared-provider-operation.mjs` | `:120` becomes `declaredOperationProvider(input, context)`; a `configuration` branch in the loop (`:126-134`) selects from `context.configuration.binding.configuration` with the existing `select` |
| python | `languages/python/src/scenario_kernel/adapters/declared_provider_operation.py` | `:122` keeps `graph_context`; a `configuration` branch in the loop (`:129-138`) selects from `graph_context.configuration["binding"]["configuration"]` with the existing `_select` |

The refusal is raised the same way each language raises `DECLARED_PROVIDER_CREDENTIAL_NOT_RESOLVED`
today. Go, Java and C++ have no declared-operation path; nothing changes there.

As implemented, `input` and `configuration` share one selection-and-encoding rule; only the root
differs. The root is read by one helper per language (`SelectBindingConfiguration`,
`selectBindingConfiguration`, `_select_binding_configuration`). The runtime diff is 56 lines across
the three resolver files.

## 4. Registry entries

None. No provider, mechanic, platform capability or registry entry is added; the change is inside
the generic resolver body. The csharp kernel must be reinstalled for the live install to pick it up.

## 5. Conformance evidence expected

Shared fixture: `conformance/execution-graph/fixtures/configuration-source.plan.v3.json`. Its
invoke-port cell shape follows `graph-host-effect.plan.v3.json`, taking the shape only: that
fixture's binding names the governed HTTP exchange port, which is ledger debt (KV-003). Each graph
is written in normalized order, because Python digests the graph as written while Node normalizes
first. The file holds one input (`"start"`), one provider profile and four cases:

| Case | Plan | Expected |
| --- | --- | --- |
| `per-binding-value` | two invoke-port cells in sequence on two ports, one profile, `statement` `"first"` and `"second"` | completed, outcome `"start/first/second"` |
| `missing-value` | the same, with the second binding configuration holding `resultColumn` but no `statement` | failed run, outcome `{"code": "CELL_EXECUTION_FAILED", "message": "DECLARED_PROVIDER_CONFIGURATION_VALUE_MISSING:statement"}` |
| `object-value` | one cell whose `statement` is the object `{"items": ["a", "b"]}` | completed, outcome `{"items": ["a", "b"]}` |
| `fold-body` | `for-each-parity.plan.v3.json` with the profile bound to the body | raised `DECLARED_PROVIDER_CONFIGURATION_ABSENT:statement` |

Values are neutral text, not SQL. Each language supplies its own provider entry over its existing
declared-provider fixture class, as the existing tests do. In the trail operation, each cell
constructs the fixture from `join([input, "/", statement])` and reads the value back, so the
outcome records every cell's own binding value in order. In the encoded operation, `statement`
is declared `encoding: "json-text"` and the result is decoded the same way.

Per-language tests (extend the existing suites):

- csharp `languages/csharp/tests/ScenarioKernel.ConformanceTests/DeclaredProviderResolutionTests.cs`;
- node `languages/typescript/runtimes/node/declared-provider-operation.conformance.test.mjs`;
- python `languages/python/tests/conformance/test_declared_provider_operation.py`.

They must assert:

- (a) the same declared operation, bound on two ports with different `configuration.statement`
  values, runs each binding's own statement: the first cell sees `"first"`, the second `"second"`;
- (b) the binding without the key refuses `DECLARED_PROVIDER_CONFIGURATION_VALUE_MISSING:statement`
  as a failed run (`CELL_EXECUTION_FAILED`, the code as `outcome.message`) in every language;
- (c) the operation run as a `for-each` body (`for-each-parity.plan.v3.json`; the fold body runs with
  the fold cell's configuration, `SemanticExecutionGraphScheduler.cs:1604-1606`, node
  `scheduler.js:519`) raises `DECLARED_PROVIDER_CONFIGURATION_ABSENT:statement` in every language;
- (d) an object value with `encoding: "json-text"` arrives as text that parses to the declared object;
- (e) the existing `input`, `credential` and static-path tests pass unchanged;
- (f) the three languages produce the same run outcome for (a).

Kernel scan: no SQL text, engine identity, provider or capability identity is added to runtime
code. No automated ADR-0016 repository scan exists in the suites; the added runtime lines were
checked by hand.

CI: the `SDA native conformance` workflow is green (C#, Python, Node, Go, Java).

Results, 2026-10-28, local working tree (Windows):

| Suite | Result |
| --- | --- |
| csharp `DeclaredProviderResolutionTests` | 14 passed (10 existing, 4 new) |
| csharp full conformance (`-c Release`) | 573 passed, 18 skipped, 14 failed; the 14 are `WindowsLauncher*` process tests and fail identically on the baseline without this change |
| python `test_declared_provider_operation.py` | 10 passed (6 existing, 4 new) |
| python full conformance | 963 passed, 1 skipped, 19 failed; the 19 are in `test_windows_launcher.py` and fail identically on the baseline (959 passed). Rerun after the containment repair: identical, no other test affected |
| node `npm test` main list (run directly; local npm is broken) | 124 passed |
| node `test:sej` list, including `declared-provider-operation.conformance.test.mjs` | 540 passed, 0 failed (541 tests) |
| go `./platform ./conformance` | passed |
| java | not run locally; no Java file changed |

How a refusal reaches the caller is now the same in every language, and the tests require the
exact shape:
- a normal cell's refusal is a failed run (`CELL_EXECUTION_FAILED`, the code as
  `outcome.message`). Python's sequential `_execute_cell` path raised it until the parity repair
  in section 6;
- a fold body's refusal is raised. csharp runs `ExecuteFoldAsync` inside `PrepareCellAsync`,
  outside the provider containment (`SemanticExecutionGraphScheduler.cs:1541-1546`); node and
  python raise from their fold loops too.

End-to-end acceptance on the live csharp kernel (consumer seam): after reinstall, one capability
that `estate-purity/00` marks translatable is translated with its statement in port configuration
and bound to the consumer's generic operation, and it runs its binding's statement. Translating a
second capability adds no provider entry to `run-declared-graph-execute`: re-running
`estate-purity/01` after each translation shows the provider-entry count unchanged.

The consumer's generic statement operation needs a csharp, a node and a python entry. A
csharp-only entry would make every capability translated onto it csharp-only: a Node or Python
kernel would refuse it `PROVIDER_LANGUAGE_UNAVAILABLE`, a host configuration failure under
ADR-0019 §4a. The shapes already exist in SDA's live wiring tests, which declare the same
profile for node (`mssql`, `consumer-sql-server-vault-live-wiring.test.mjs:145-161`) and python
(`pyodbc`, `test_consumer_sql_server_vault_live_wiring.py:147-167`), reading `statement` from
`input`. The configuration-source and refusal steps of the live acceptance run on all three
kernels.

## 6. Estate side already in place (do not re-declare)

| Item | Live state (recorded 2026-10-28) |
| --- | --- |
| Shared binding row `run-declared-graph-execute` | 70 revisions, 3,190,278 bytes; selected revision 123,383 bytes, 34 provider entries, 78 overlays (`01`) |
| `for-each` operations in selected capability documents | 18: 17 bodies on `sda-node-consumer-runtime.v1` (14 capabilities, dynamic targets), 1 on `sda-authority-transformation-port.v1` (1 capability), 0 on `sda-embodiment-plan-port.v1`; no statement runs in a fold (`02`) |
| Binding classification | `00` classifies every selected port binding (statement, expression, expression-ref, nested-static, nested-dynamic, other-flagged) and marks the translatable capabilities |
| Consumer work in flight | the unused-port remover and the draft translator for the configuration source; nothing switches onto the generic operations until this change ships |

Separate findings, not this request; each is its own unit of work:

- Estate: the whole-row rewrite in `model-declare-port-provider-binding` makes revision storage
  quadratic in the number of bindings. This change stops the growth for translated capabilities;
  it does not repair the writer.
- SDA scheduler parity (closed by this change): every scheduler states that "a cell's refusal is
  a cell outcome". Node (`scheduler.js:491-495`), csharp (`SemanticExecutionGraphScheduler.cs:1541-1546`)
  and python's concurrent dispatch path (`execution_graph.py:1017-1020`) contained it as
  `CELL_EXECUTION_FAILED`. Python's sequential `_execute_cell` path called the provider without
  that containment, so the same declared refusal was a failed run in node and a raised error in
  python. The compiler emits graph v1 unless the sources declare v2, so python took the
  sequential path by default. The repair wraps that one provider call exactly as csharp does:
  binding divergence before the call stays raised. The shared `missing-value` case now requires
  the failed-run shape in every language. Fold-body refusals are raised in all three, which is
  consistent; whether a fold body's refusal should become a cell outcome is a separate decision.

## 7. Future options (recorded, not admitted)

Each option below is additive later: unknown sources already refuse, so admitting one changes no
existing program. Each must answer its questions before admission.

| Candidate | Fields today | Determinism question | Cross-language shape question |
| --- | --- | --- | --- |
| `root-input` source | csharp `RootInput`, node `rootInput`, python `root_input`, go `RootInput` | node computes it per cell (`scheduler.js:470-471`); does a resumed cell get the same value in every language? | names align; resume semantics must be proven equal |
| `fold-index` source | csharp `FoldIndex`, node `foldIndex`, python `fold_index`; go carries `IterationID` (text) instead | deterministic by position | go has no index field |
| `decomposition-input` source | csharp `DecompositionInput`, node `decompositionInput` (innermost of `decompositionInputs`), python `decomposition_input` | under nested decomposition, which frame is read? | every language must pick the same frame |
| `optional: true` on a parameter | none | an absent value yields null instead of the refusal | one member, identical in every language |
| fold-body binding | none; the compiler gives a fold cell `bodyProviderSlotId` and no `binding` (`SemanticExecutionGraphCompiler.cs:202`) | none | a compiler change in each language; would lift (c) for bodies and close the one expression-body gap in `02` |

Not candidates: `rootExecutionId` and `cellExecutionId` (the host may supply the root id,
`SemanticExecutionGraphScheduler.cs:290-291`, so a `pure` program reading it breaks digest
parity); graph and cell ids and the rest of `execution.configuration` (compiler layout, not a
consumer contract); the provider profile id (it would let a program branch on provider identity).

## 8. Non-goals

- No source other than `configuration`; section 7 is a record, not scope.
- No compiler change for `for-each` bodies; the one expression body on
  `sda-authority-transformation-port.v1` inside a fold stays a named gap.
- No change to the static/factory provider path, the compilers or the overlay builder, and none
  to the schedulers beyond the python refusal-containment parity repair (section 6).
- No change to the `model-declare-port-provider-binding` writer (section 6, separate finding).
- No retirement of the kernel-resident declared-read provider here.
- Node and python acceptance does not gate the csharp install; csharp unblocks the live kernel
  first. The platform still keeps all three kernels in live acceptance (`d0e6896`).

## 9. Exit criteria

- [x] csharp, node and python resolvers admit `source: "configuration"` rooted at
      `binding.configuration`, with both refusal codes; the whole context reaches the executor.
- [x] the shared fixture exists and assertions (a)–(f) pass in all three languages.
- [ ] the change is committed and `SDA native conformance` is green in CI (locally green apart
      from the pre-existing Windows launcher failures; the added runtime lines carry no
      forbidden identity).
- [ ] the csharp kernel is reinstalled.
- [ ] live acceptance: a translated capability runs its binding's statement, and `estate-purity/01`
      shows no new provider entry per translated capability.
