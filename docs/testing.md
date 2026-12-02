# Testing policy

The SDA test suite is contract-driven. Contracts and declared vectors are the
authority; tests only hand data to them. A kernel behavior is a vector, not a
test, and adding one to every target is a suite document plus a binding entry
per target. Design and evidence: [request-contract-driven-conformance-suite.md](request-contract-driven-conformance-suite.md).

## 1. What runs

| Class | Where | What it is | Grows with |
| --- | --- | --- | --- |
| **Authority suite** | `node --test conformance/authority.test.mjs` | Generic over [conformance/manifest.json](../conformance/manifest.json): every schema of every schema set compiles strictly; every `examples` value satisfies its schema; every governed document satisfies its contract; every suite satisfies `conformance-suite.v1` and the contracts it declares; every bindings document binds only declared operations; closed directories hold no ungoverned file; the boundary registry is enforced in both directions. It checks data, not a kernel, so it runs **once** | Contracts and manifest entries; never names a schema, file or value |
| **Conformance suites** | `node conformance/run.mjs --target <language>` | Every suite the manifest declares, run against one target through its bridge and judged by the suite's declared comparison. A suite whose operation the target does not bind is reported as not embodied | Suite documents and binding entries |
| **Guards** | The register below | Behavior no schema or vector can express, whose failure is silent and severe | The admission criteria in rule 9; nothing else |
| **Native suites (migrating)** | The per-language suites in `.github/workflows/conformance.yml` | The hand-written suites this policy replaces. Each rule leaves them for a suite, a contract or a guard, and is recorded in §4 | Nothing: they only shrink |

CI runs the authority suite once and the driver once per target, then the
native suites until they are empty. A green run is conformance.

### Adding or changing a kernel behavior

1. Write or edit the suite document (`conformance-suite.v1`) where the manifest's
   `suites` locations find it. Record any ruling the declaration did not settle in
   its `decisions`.
2. Bind its `operation` in each target's `conformance/bindings/<language>.json`:
   the provider's module and export in that language, and how the step input maps
   onto the call (`arguments`), as data.
3. Run `node conformance/run.mjs --target <language>` for the targets you bound,
   and the authority suite.

No per-language test file is added. A bridge is changed only when the bridge
protocol changes.

### Running locally

- Authority: `node --test conformance/authority.test.mjs` (needs
  `languages/typescript/node_modules`, for the validator).
- A target: `node conformance/run.mjs --target csharp|node|python|java|go`;
  `--suite <text>` narrows to suite files whose path contains the text. Python
  reads `SDA_PYTHON` for its interpreter (`languages/python/.venv/Scripts/python.exe`
  on Windows).

## 2. Rules for every test

1. **Never restate a contract.** If a schema can state a rule, the rule goes in
   the schema and the authority suite or an observed contract enforces it.
   Testing that a schema refuses bad data is testing the validator: don't.
2. **A kernel behavior is a vector, not a test.** It is a suite document and a
   binding entry per target, never a per-language test file.
3. **No typed identities, digests, paths or values in test code.** Inputs come
   from suite documents and schema `examples`; digests are computed or come from
   an example.
4. **Examples are part of the contract.** Every `examples` value satisfies the
   schema location it annotates.
5. **An observed contract needs an observation.**
6. **Every check runs once.** Authority checks run once; kernel behavior runs
   once per target.
7. **A divergence is ruled, not skipped.** A target that fails a vector is fixed,
   or the vector is ruled wrong in the suite's `decisions`. There is no
   per-target skip list and no "known failure".
8. **Tests never reach an estate or a vault**, by default or behind an opt-in
   flag.
9. **Hand-written checks are guards, admitted by criteria.** A check is a guard
   only when all three hold: no schema or vector can express it, its failure is
   silent, and its failure is severe (credentials, security, data integrity). It
   enters §3 with the criterion it meets before it is written. Anything else is a
   suite, a contract, or dropped with its reason in §4.

## 3. Register

### Boundaries

[conformance/boundaries.json](../conformance/boundaries.json) names every
architecture boundary's contracts and how each is enforced. Its
`unenforced-contracts` boundary is the ledger of contracts nothing enforces yet:
an entry is proven only while nothing enforces it, so it leaves when its suite,
source or observation lands, or when the contract is retired. The ledger only
shrinks; its exit is empty.

### Guards

None. Every hand-written check that remains is a native test still migrating, with a named destination below; none meets rule 9. The candidates considered, and how each is decided:

| Candidate | Decision |
| --- | --- |
| K030 (no consumer identity in a resolver body) | Not a guard. ADR-0015 removed the repository scanners deliberately; K030 stays written law (`governance/workspace/k029-k031-enforcement-disposition.v1.json`) |
| Installed-closure digests | Not a guard: the closure is digested authority, expressible as data. It moves with the install family into suites; until then it runs in the native suites |
| Launcher drain under a stalled collector | Not a guard: it is a limit recorded outside CI in AGENTS.md and stays there |
| Wall-clock execution budgets | Dropped: a duration is not deterministic, so it cannot be a conformance outcome |
| Delivery and channel harness vectors, timeline mechanics, credential containment through the channel and a classified provider | Not guards: each is expressible once the declared clock, observer and collaborator protocol lands (request §10, units 4 and 5); they stay native until then |


### Ledgered surfaces

A native test whose subject is a path a
[violation ledger](../governance/kernel-violation-ledger.v1.json) entry lists
is part of that entry's debt. It is decided once, here, for every such test:

- **It is not converted into an SDA suite.** Data access, SQL sessions and
  grants, credential custody, filesystem and process ports belong to the host
  (ADR-0016, ADR-0019); a suite would make the violation part of SDA's
  conformance.
- **It is not dropped while its surface runs.** The surface ships in installed
  kernels, and rules such as SQL identifier shapes, path containment and
  credential non-leak must not go unguarded while it does. The test leaves with
  the surface: the host that receives the surface receives its rules.
- **It still obeys rules 7 and 8**: no skip, and no estate or vault. A test that
  breaks either is removed and recorded in §4.
- **A test never run in CI guards nothing.** It is removed with its reason in §4.
- A test that reaches a ledgered surface only through a resolver path is not
  covered here: its resolver behavior is converted with stub collaborators.

The same surface is the same violation in every language. On 2026-12-02 the
unledgered twins of KV-001 paths joined KV-001: java `DeclaredChange`,
`ExecuteDeclaredChange` and `ResidentDelivery`, python `execute_declared_change`,
node `execute-declared-change`, and the four declared-change graph provider
adapters, which carry the SQL grant vocabulary (`grantExecuteOn`) into a declared
change. The resident loop (R1–R6) is therefore ledgered in every kernel that
embodies it, and its tests are ledgered-surface tests.

## 4. Where the removed tests' rules live now

Every rule a removed test held is recorded here, so nothing is dropped silently.

| Removed | Now |
| --- | --- |
| `conformance/execution-graph/run-mechanic-conformance.mjs` and its five per-target evaluator bridges and vector hosts (not in CI) | The 38 mechanic files are `conformance-suite.v1` suites run by `conformance/run.mjs` on csharp, node, python, java and go in CI, and on cpp. Go's and cpp's missing `bind-path` (7 of 231 vectors each, never run in CI) was implemented, with a full-scope entry (`platform.TransformInScope`, `graph::evaluate_in_scope`) like the other targets' |
| `BindPathConformanceTests.cs`, `test_bind_path_mechanic.py` (replayed `bind-path.v1`; asserted its vector count; asserted the source carrier is not mutated) | The vectors run in the driver. The count restated data and is dropped. Non-mutation is the vector `bind-path.v1#the-source-carrier-is-untouched` |
| `semantic-transformation-evaluator.conformance.test.mjs` (node only) | Replays of `bind-path` and the arithmetic suites: the driver. "The authority schema admits every implemented operation": every mechanic suite declares the input contract `semantic-transformation-request.v1`, so every vector's expression is held to the transformation authority's grammar. The `semantic-value-mechanics` self-digest: a declared `digest` rule on the mechanic-authority and node-registration manifest sources, now enforced for every such document, not one. Canonicalize ordering, non-mutation and order-independent digests; trim with lower-case; directed graph closure stability, findings, empty and self-loop graphs: vectors in `canonicalize.v1`, `lower-case.v1` and `directed-graph-closure.v1`, held on every target (node alone held them before). Canonicalize's member order was never verified by JSON-value comparison; its vectors now observe it through `json-stringify` |
| `KernelObservationFilterConformanceTests.cs`, `ObservationSignalProjectionConformanceTests.cs`, `ObservationValueProjectionConformanceTests.cs`, `test_observation_{filter,signal_projection,value_projection}_vectors.py`, `observation-{filter,signal-projection,value-projection}.conformance.test.mjs`, `ObservationFilterConformanceSuite.java`, `ObservationProjectionConformanceSuite.java` (12 runners of three corpora) | The three corpora are `conformance-suite.v1` suites of `sda-kernel-observation-filter.v1`, bound as a factory on csharp, node, python and java (76 vectors each; go embodies no filter). Per-invocation budgets are multi-step vectors on one filter; per-input vectors run on a fresh filter each. "The filter left its input unchanged": every bridge now faults `ARGUMENT_MUTATED` when a provider declared `pure` changes its arguments, on every vector of every pure operation. Their three corpus schemas (`kernel-observation-*-conformance.v1`) governed only the old corpus shape and are retired. Shape checks (inputs and expected of equal length, the refusal's locus) disappear with the suite format |
| `SejAcceptanceTests.cs`, `test_sej_acceptance.py`, `sej-acceptance.test.mjs`, `transformation_program_test.go`, `SejConformanceSuite.java` (and its own CI compile and run), `sej-baseline.benchmark.mjs`; the command-timing and command-output loops of `command-timeline.test.mjs`, `test_command_timeline.py`, `CommandTimelineConformanceSuite.java`; `DeveloperOutputTests.Command_output_corpus_resolves_in_the_csharp_binding` | The seven SEJ corpora are suites of `sda-kernel-sej-program.v1` (construct the program from its authority and profile, execute an entry), 216 vectors held on csharp, node, python, java and go. C# never ran `command-timing` before. Pinned programs are named by their files as suite documents, not copied; document fragments and limit overrides are documents too. Admission, reference, duplicate-identity, string-limit, step-limit and LCG cases that node and java held by hand are vectors. Tamper refusal: `pinned-program-load.v1`, the production digest-pinned loader on all five programs and targets, with a changed authority refused `SEJ_AUTHORITY_DIGEST_MISMATCH`. The host entry points (`validateSuite`, `evaluateDelivery`, the two envelope constructors) are wiring suites `host-*.v1` (csharp's `EvaluateDelivery` returns a typed record; the csharp bridge serializes CLR results with JSON's camelCase members, so it binds like the others). Program, bundle, profile and obligation documents are manifest sources. Dropped, with reasons: wall-clock budgets (not deterministic; a guard candidate if the owner wants one); digest constants equal to their bundle (restated data); the path-existence check over migration obligations (historical records citing removed runners); a NaN input (JSON cannot carry it: a decision in `kernel-acceptance.v1`); lexical number forms (a decision in `pure-profile.v1`). The scheduler tests in all five languages that read `graph-dispatch.v1.json` as fixture data now read its suite shape |
| `ConsumerSqlServerVaultLiveWiringTests.cs`, `test_consumer_sql_server_vault_live_wiring.py`, `consumer-sql-server-vault-live-wiring.test.mjs`, and `SqlResidentSessionGroundTests.Forty_envelopes_on_one_connection_each_return_to_the_boot_user` (each reached a live SQL Server behind an opt-in connection-string variable; they were the native suites' only skips) | Removed under rule 8: no test reaches a database, by default or behind an opt-in flag |
| `HostCredentialAuthorityDeclarationTests.cs`, `HostCredentialAuthorityConformanceSuite.java` (the declaration satisfies its schema; the validator refuses a declaration outside it) | `conformance/corpus/declared-provider-credential/host-credential-authority.v1.json` is a manifest source governed by `host-credential-authority.v1`. Testing that the validator refuses bad data is testing the validator (rule 1), and is dropped |
| `ObservationCredentialRedactionConformanceSuite.java`; the marker, redaction and pointer cases of `ObservationCredentialRedactionConformanceTests.cs`, `test_observation_credential_redaction.py`, `observation-credential-redaction.conformance.test.mjs` | `conformance/suites/released-credentials-redaction.v1.json` (`sda-kernel-released-credentials-redaction.v1`): a registry created, initialized with the released result at its pointers, then asked to redact, on csharp, node, python and java. The vectors name the corpus records by path, not copies. "The record is left unchanged" is the bridges' purity check. Java's "an empty or non-string value registers nothing" is the vector `empty-and-non-string-values-register-nothing`, now held on every target. Java's "a record with no credential is returned as the same object" is reference identity, not observable as JSON, and is dropped. The classified-provider and channel cases stay native as guard candidates |
| The corpus loops and `counts` assertions of `request-named-capability-invocation-provider.conformance.test.mjs`, `test_request_named_capability_invocation.py`, `RequestNamedCapabilityInvocationConformanceSuite.java`, `RequestNamedCapabilityInvocationProviderTests.cs` | `request-named-invocation-refusals.v1` and `scenario-output.v1`, now on csharp too: its public entry is `(configuration, input, context)` like the other three, unwrapping a bound cell and refusing cycles from `context.invocationChain`. The counts restated data and are dropped. The registry-identity refusal loops stay native: they hold registry resolution, not the body |
| The well-formed member assertions in `delivery-observation.conformance.test.mjs`, `test_delivery_observation.py`, `DeliveryObservationConformanceTests.cs`, `DeliveryObservationConformanceSuite.java` | `delivery-observation-well-formed.v1`. Node keeps, once, the member schema's agreement with the corpus verdicts and with the contract's copy of the schema |
| The pure stamp and return-fact cases of `execution-fact-envelope.conformance.test.mjs`, `test_execution_fact_envelope.py`, `ExecutionFactEnvelopeConformanceTests.cs`, `ExecutionFactEnvelopeConformanceSuite.java` | `execution-fact-stamp.v1` (29) and `execution-outcome-returned-fact.v1` (14) on four targets. csharp kept a hard-coded copy of the mapping, left unmapped facts without `occurredAt`, stamped in place and took a string root; all fixed. Still native: the emission-instant fallback (a clock reading), java's `kindsFrom`, the emitters, the allowlist compositions |
| The `canonical-digest`, `inline-outcome` and `reference-missing` cases of the four projected runners; the four "no resolver bound" cases; csharp `An_application_ref_combined_with_an_inline_declaration_is_invalid` | `canonical-document-digest.v1` (8) and `projected-capability-invocation.v1` (4) on four targets, through a pure `(configuration, state, context)` entry node and csharp gained. Node's TypeError on a plan without `requiredProviderCapabilityIds` is fixed. The resolver vectors (equivalence, digest mismatch, unresolved, cycle, resolved-once) wait for declared stub collaborators |
| The identity loops of the four CLI runners | `cli-identity-admitted.v1` (9), through a JSON identity admission each kernel gained and its CLI entry now uses. python, java and csharp admitted an identity followed by a line terminator (`$` matches before a final newline in their dialects); the expression now must match the whole value, held by `identity-trailing-line-terminator-refused`. Still in the runners: cross-member agreement and transport constants |
| The carrier admission, input-type, altitude and edited-contract cases of `CliInvocationContractConformanceTests.cs`, `test_cli_invocation_contract.py`, `cli-invocation-contract.conformance.test.mjs`, `CliInvocationContractConformanceSuite.java`; their check that the contract satisfies its own schema, and the constant `contractType` and `conformanceType` checks | `conformance/suites/cli-envelope-admission.v1.json` (37 vectors: every corpus envelope, admitted requests compared whole rather than by `object` and `verb`, refusals by whole message, and the edited-contract pair), `cli-input-type-offered.v1` and `cli-observation-altitudes-offered.v1`, on csharp, node, python and java; the edited contract is a merge-patch document of the real contract file. The contract file is a manifest source held to `cli-invocation-contract.v1`, which leaves the ledger; the runners had checked it with strict mode off. The cross-member agreement, the transport ground constants and the identity patterns (which return a pattern, not a JSON value) remain in the four runners |
| 23 node-only files that no test list ran, so they never ran in CI: `runtimes/node/{bounded-base64-byte-digest,canonical-capability-feature-resolution,governed-disposable-root-lifecycle,governed-external-root-batch-materialization,governed-external-root-consumer-projection,governed-external-root-observation,governed-external-root-projected-application-execution,governed-file-system-shaping,governed-repository-observation,governed-serial-execution,governed-target-execution-observation,governed-tooling-binding-transaction,governed-tooling-migration-operation,projected-capability-invocation}-port`, `execute-bounded-process`, `external-observation-port`, `generic-llm-connector-port`, `governed-http-effect-ports`, `filesystem-artifact-store`, `platform-effect-provider`, `declared-provider-authority`, `estate-port-provider-resolution`, `query-cli` (all `.conformance.test.mjs`) | Nothing in SDA: each held a node-only platform surface the violation ledger records (KV-003, KV-004, KV-006, KV-007, KV-008: the node mechanic registry, `admitted-consumer-platform`, filesystem and process ports, the tooling ports) and moves to the host with it, or is retired with it. `external-observation-port` reached a live public endpoint and `generic-llm-connector-port` read a repository outside SDA (rule 8); `query-cli` wrote into the working directory; `estate-port-provider-resolution` copied estate rows (rule 3). The catalog references to them are now `CONFORMANCE_REF_MISSING` debt in the generated `docs/capability-parity-ledger.md`, the record that those capabilities have no SDA conformance |
| `ProcessIsolationAclLifecycleTests.cs` (ran a copied `ScenarioKernel.exe --help` five times under the AppContainer profiles and compared the entry directory's ACL before and after) | Nothing in SDA: its subject, `ProcessIsolation.cs`, is KV-006 (move to host), and the AppContainer ACL lifecycle moves with it as the host's rule. It broke rule 8: without `--config` the entry reads the default boot configuration, releases `DB_CONNECTION_STRING` from the developer's vault and opens a SQL session, with the failure swallowed, so it passed whether or not it reached an estate. It also returned early off Windows, a silent skip on CI (rule 7) |
| `SemanticExecutionGraphCompilerTests.cs` compile cases (fixture digests, classification, root scope, effect descent and its two port variants, referenced transformation, declared authority document, provider boundary), `test_semantic_execution_graph_compilation.py`, java `ConformanceSuite` graphCompilationParity, graphClassificationParity, graphEffectDescentParity, semanticExecutionGraphCompilationProvider and the root-scope compile assertions, go `TestGraphCompilationReproducesCanonicalDigest`, `TestGraphCompilationClassificationReproducesCanonicalDigest`, the effect-descent compile tests and the root-scope compile assertions | `conformance/suites/semantic-execution-graph-compile.v1.json` (`sda-kernel-semantic-execution-graph-compile.v1`) on csharp, node, python, java and go: the fixtures by reference, the inline declarations, observed members (`observe`). Cell and edge counts restate the digest and are dropped; "graph equals canonicalGraph" is incidental (all five targets agree on the whole result). The for-each per-element run and the root-scope execution stay native (scheduler with native providers). go held the compile boundary for the first time; three go defects it exposed are fixed (Defects) |
| The direct-compile cases of `canonical-graph-host-invariance.conformance.test.mjs` and all of `CanonicalGraphHostInvarianceSuite.java` | The compile suite's host vectors, each in a bridge started with the host's variables (`environment`), comparing the whole canonical graph with the stored `graph-compilation-*.canonical-graph.json`; the capability-shaped invocation-input vectors; the U13b input-contract vectors. The hosts vary their locale and data root but not their profile roots, because the go bridge is started through `go run`, whose toolchain cannot start under them; node, csharp, python and java pass under the full hosts. `realization-may-vary` asserted nothing and is dropped. The boot-seam cases stay native (csharp `CanonicalGraphHostInvarianceTests.cs`, `test_canonical_graph_host_invariance.py`, the node runner trimmed to its three boot tests, java `BootCompileConformanceSuite`) until declared stub collaborators drive the boot |
| `GraphSymbolTableTests.cs`, `test_graph_symbol_table.py`, `graph-symbol-table.conformance.test.mjs`, `GraphSymbolTableConformanceSuite.java`, and the symbol-table section of `BootCompileConformanceSuite.java` | `conformance/suites/graph-symbol-table.v1.json` on csharp, node, python and java: expectations from `graph-symbol-table.v1.json` by path (now a manifest source), compiled and equity projections from records the captured-record suite holds. One table per host and per invocation input follows from the compile suite's equal graphs. positionsDiffering counts input data and is dropped; "tableDigest is sha256 of the table" is the pinned digests; non-mutation is the bridges' purity check |
| The fixture cases of `ExecutionGraphCapturedProjectionTests.cs` (public schema, camelCase projection, declared-members-only scan, missing authorityId four ways, non-string variants and classifications) | `conformance/suites/execution-graph-captured-record.v1.json` on csharp, node, python and java: whole records held to the closed `execution-graph-captured.v1`, the leak graph, and refusals by whole message including missing members. The validator-refusal checks are dropped (rule 1). The testimony-schema, observation-filter and emission-order cases stay native |
| `ValueGraphCellOutcomeConformanceTests.cs`, `test_value_graph_cell_outcomes.py`, `value-graph-cell-outcomes.conformance.test.mjs`, the corpus loop of `DeclarativeMechanicsConformanceSuite.java` | `conformance/suites/value-graph-cell-outcome.v1.json`, the corpus converted, through a JSON entry `valueCellOutcome(expression, input, root)` over each kernel's mechanic provider in csharp, node, python and java. go is not embodied: its provider answers an absent path with false and refuses a null literal (decision `go-not-embodied`) |
| `CanonicalEncodingConformanceTests.cs`, `test_canonical_encoding_vectors.py`, `canonical-encoding.conformance.test.mjs`, `CanonicalEncodingConformanceSuite.java` (each replayed the 172 vectors of `conformance/corpus/kernel/canonical-encoding.v1.json` by family, asserted byteLength and sha256 beside the canonical text, the corpus counts and its conformanceType) | Five suites name every corpus vector by path, one per law, on csharp, node, python and java (go does not embody canonical encoding): `canonical-record-normalize.v1` (133: text to canonical text, the canonical text a fixed point, the refusals), `canonical-record-normalize-bytes.v1` (the 3 byte refusals), `ce1-encode.v1` (92), `ce1-decode.v1` (128) and `ce1-reencode.v1` (23), bound through nested calls (the declarations object, the read record, the decoded value) and byte results. Python's encode(decode(ce1Hex)) = ce1Hex on the roundtrip vectors is now held on every target. byteLength and sha256 restate the canonical text and the counts restate the corpus: dropped by decision. The conformanceType check is the const of the corpus schema: the corpus is a manifest source governed by `kernel-canonical-encoding-conformance.v1`, which leaves the ledger |
| The "outside a delivery's carrier the port refuses" case of `provider-requirements.conformance.test.mjs`, `test_provider_requirements.py`, `ProviderRequirementsConformanceTests.cs`, `ProviderRequirementsConformanceSuite.java` | `provider-requirements.v1`, the port created with no carrier, on csharp, node, python and java (node, python and java resolved it through the scheduler registry; the suite creates it by its factory). `provider-requirements-request.v1` leaves the ledger. The corpus's three carrier vectors stay native: a decision in the suite names the parity entry they need, one carrier built from a declared-read provider and a host provider authority document in every kernel |
| The "built-in read step refuses outside the port provider" case of `declared-read-port.conformance.test.mjs`, `test_declared_read_port.py`, `DeclaredReadPortConformanceTests.cs` | `built-in-read-step.v1` on csharp, node and python (java has no built-in read step). Added: `built-in-read-delegation.v1` (4 vectors on node and python), the step on a host whose builtInRead is a declared stub collaborator: the request crosses whole, the read is the outcome value, the host's refusal is the step's, and a request that is not an object never reaches the host; csharp's step takes a CarrierContext, a class a stub cannot fill, and is reported not embodied. `declared-read-request.v1` leaves the ledger |
| `test_execution_pattern_vectors.py`, `execution-pattern-resolvers.conformance.test.mjs` (node, never in CI), `ExecutionPatternConformanceTests.cs`, every execute-mode case of `test_execution_pattern_resolvers.py` and `ExecutionPatternConformanceSuite.java` but the two below, the codegen emit-time refusals of python, node and java, and the corpus `conformance/execution-patterns/vectors.v1.json` | `conformance/suites/execution-pattern.v1.json` (56 vectors: the 23 corpus vectors, python's in-memory and resolver-level cases, node's and java's, and pins for the recurrence bound, the default-decision order and exact variant comparison), `execution-pattern-undeclared.v1.json` (2) and `execution-pattern-codegen.v1.json` (4 emit-time refusals), on csharp, node, python and java (go embodies no patterns). One dispatcher per kernel, `executePattern(instance, input, walker)` (node gained it; csharp gained the JSON entry `ExecutePatternAsync`), and one codegen dispatcher, `emitPattern` (python, node and java gained it; csharp's `Emit` gained a JSON entry). The walker is a declared stub whose answers match each call's exact arguments, so an unexpected or extra step fails the vector; its step is now `(cellId, input, options or null)` in every kernel, and java's walker declares stepMany and cancelled instead of defaulting them. Each pattern instance is held to `execution-pattern.v1#/$defs/pattern` (a suite contract of the `declared-mechanics` boundary; the whole catalog schema stays ledgered). Dropped: the registry-order and count checks (the dispatcher vectors reach every type; counts restate data); the "corpus is consumed" check and its dead skip branch; csharp `Run_records_every_vector_outcome_as_evidence`, which wrote into `artifacts/` in the repository; the emitted-text fragment checks (the emit-and-run cases hold what the text does); node's emit-and-run cases (never in CI); node's variant normalization, last-participant join and undeclared-topology fallbacks, and python's and java's `join.slotValues`, ruled out in the suite's decisions. Still native: a walker cancelled after its first iteration (`test_execution_pattern_resolvers.py`, `ExecutionPatternConformanceSuite.java`), which needs stub answers selected by call index; and codegen emit-and-run (python `exec`, java in-process javac), which needs the emitted code evaluated |
| `test_generated_execution_vector.py`, node `execution-vector.test.ts` and `generated-execution-vector.test.ts` (the latter never in CI) with the seven `test/conformance/*.ts` helpers, python's six execution-vector helpers (`fixture.py`, `expectation_catalog.py`, `fixture_driven_contract_validator.py`, `fixture_driven_semantic_executor.py`, `in_memory_execution_observer.py`, `passthrough_execution_authority_resolver.py`), the disposition half of `test_execution_vector.py` and of go `TestSharedExecutionVector` and `TestGeneratedExecutionVector`, go `TestAuthorityComesFromScenarioData`, and java `ConformanceSuite` modes `kernel`, `generated` and `kernel-mechanics` (never in CI, so the corpus was unheld for java) | `conformance/suites/scenario-execution.v1.json` and `scenario-execution-generated.v1.json` (9 vectors each), the hand-written and the projected kernel, on csharp, node, python, java and go. Each kernel gained the same JSON entry beside its kernel (python `execute_scenario`, node `executeScenario`, csharp `ScenarioExecutionEntry`, java `ScenarioExecutionEntry`, go `platform.ExecuteScenario`, each with its generated twin): the scenario and options as JSON, the three adapter-variable ports (admit, resolve, execute) as declared stubs, the execution answered as JSON and held to `scenario-execution.v1`. The five fixtures and their expectations are named by reference and are now manifest sources; `calls` hold which ports each run reached and with what, which is the java and go "authority comes from scenario data" rule. csharp's scenario kernel is held for the first time (its catalog entry cited a test file that does not exist; it and python's now cite the suite). A new boundary, `scenario-execution-vector`, takes `scenario-execution.v1` (suite contract), the fixture and expectation schemas (source), and `scenario.v1`, `scenario-event.v1`, `scenario-input.v1`, `scenario-outcome.v1` and `gherkin-binding.v1` (reference) out of the ledger. Dropped: java `cancellationPropagation` and `fatalErrorsPropagate` (never in CI; the bridge protocol has no cancellation and JVM errors have no cross-target contract), the five-fixture counts, node's generated-versus-hand-written equality (both are held to the same vectors). Still native: the observation trace of each run (`test_execution_vector.py`, node `execution-vector-trace.test.mjs`, go `Test*ExecutionVectorTrace`), through the same JSON entry with an observer, until the observer protocol carries emissions; go `TestContextCancellationRemainsPhysical` (cancellation). The node trace test reads the TypeScript build, so `npm test` keeps `npm run build`; tsconfig no longer compiles `test/`, and the `dist/test` entries are gone |

### Defects the conversion exposed

- **Node ordered canonical graphs by the host locale.** Its graph normalizer
  sorted entities with `localeCompare(..., "und")`, and its projections,
  scheduler, verifier, validator and pattern join with `localeCompare` and no
  locale. Both resolve to the host default locale, which on POSIX follows
  `LANG`/`LC_ALL`: under `cs_CZ` the host-locator graph compiled to another
  digest. The compile suite's host vectors exposed it on CI's Linux runner.
  The canonical entity order is the root collation (C# reproduces it, and
  pinned digests were minted under it), so node now names it (`"en"`) at
  every site; switching to code-unit order would have moved every digest of a
  graph with mixed-case identities.
- **Declared provider programs leaked their resources on refusal** (csharp,
  node, python, java). The interpreter ran a program's `release` steps only
  after the program completed, so a program that refused part way left what it
  bound (a file stream, a hasher) open. On Windows this kept the pinned-document
  fixture locked and failed `A_document_under_another_pin_answers_no_result`
  (it failed at the commit this work started from); on Linux the leak was
  silent. Releases now run in a `finally`, in reverse order, in all four
  interpreters.
- **go and cpp did not embody `bind-path`** and evaluated only `input` and
  `root` scope bindings; both now expose a full-scope entry and the mechanic.
- **Canonicalize's member order was never verified**: JSON-value comparison is
  order-insensitive. Its vectors now observe order through `json-stringify`.
- **The schema set did not compile**: 94 of 148 kernel schemas referenced
  sibling files by names their identifiers do not carry, and five had strict
  defects. The manifest declares sibling-file resolution, and the defects are
  fixed (the four language copies of `sfx-kernel-acceptance.v1` with the shared
  one).
- **A registration violated its own contract**:
  `scenario-semantic-carrier-validation.registration.authority.json` loads a
  module from a subdirectory the registration schema refused; the schema now
  admits relative module paths, still refusing absolute, backslash and parent
  segments.
- **The capability catalog cites 45 missing conformance references**
  (`kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json`),
  most into the `tools/` tree removed on 2026-09-20. They predate this work and
  are recorded here, not repointed blind.

- **go compiled a different graph than the other kernels.** It sorted string-array
  members by collation instead of UTF-16 order (the string-order fixture gave
  Python's pre-U3 digest), returned a capability-shaped source whole so the
  invocation input changed both digests, and refused its own declaration-ordered
  JSON at the compile boundary. All three are fixed.
- **csharp's captured record filled missing members with null** and refused a
  cell without `execution` as a missing authorityId; node, python and java refuse
  each missing member by name. csharp now does too.
- **The canonical graph schema refused compiler-minted camelCase identities** in
  decompositions, groups, recurrences and slots, which the cell, edge and
  captured schemas admit; those members are now `projectionId`.
- **go's value-graph cell diverges** (an absent path answers false, a null
  literal is refused). go is not bound for that suite yet.
- **Installed kernels emit execution facts without `kind`.** No installer ships
  `conformance/corpus/runtime-facts/execution-fact-kinds.v1.json`, which every
  kernel reads (csharp hid this with a hard-coded copy, now removed). Carrying
  the mapping in each install closure is the fix, scheduled with the install
  family.
- **node's execution-pattern resolvers diverged from csharp, java and python.**
  They normalized an outcome variant to a semantic id (lower case, separators)
  before comparing it with a recurrence's declared variants, so `CONTINUE`
  continued a recurrence declared `continue`; preferred the named default
  decision over one flagged default, and named a missing one as no decision; ran
  a join with no declared join cell on its last participant, a decomposition with
  no declaration through its participants, and an undeclared recurrence or fold
  as empty, where the others refuse; sorted the join buffer with a locale
  collation; and had no dispatcher. All fixed, in the codegen resolvers too.
- **The pattern walker had three shapes.** csharp's step took a bare
  `iterationId`, python and node omitted the third argument, java passed an
  options map; java's `stepMany` and `cancelled` were default methods a declared
  collaborator cannot answer. Every kernel now steps `(cellId, input, options or
  null)` through a walker that declares all three members.
- **python and java read `join.slotValues`**, a member the closed pattern
  contract does not declare and no compiler emits. Removed.
- **The scenario kernels recognized an admission rejection only by a native
  exception class** (node's generated kernel re-exports the hand-written class
  for exactly that reason), so no host port could declare one. Each kernel's JSON
  entry maps an admit refusal coded `CONTRACT_ADMISSION_REJECTED` to its own
  exception; any other admit refusal propagates, as before.
- **csharp's scenario kernel had no conformance.** Its catalog entry
  (`sda-csharp-consumer-runtime.v1`) cited `ExecutionVectorFixtureTests.cs`, which
  does not exist; it now cites the scenario-execution suite.
