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
| The identity loops of the four CLI runners | `cli-identity-admitted.v1` (9), through a JSON identity admission each kernel gained and its CLI entry now uses. python, java and csharp admitted an identity followed by a line terminator (`# Testing policy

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
 matches before a final newline in their dialects); the expression now must match the whole value, held by `identity-trailing-line-terminator-refused`. Still in the runners: cross-member agreement and transport constants |
| 23 node-only files that no test list ran, so they never ran in CI: `runtimes/node/{bounded-base64-byte-digest,canonical-capability-feature-resolution,governed-disposable-root-lifecycle,governed-external-root-batch-materialization,governed-external-root-consumer-projection,governed-external-root-observation,governed-external-root-projected-application-execution,governed-file-system-shaping,governed-repository-observation,governed-serial-execution,governed-target-execution-observation,governed-tooling-binding-transaction,governed-tooling-migration-operation,projected-capability-invocation}-port`, `execute-bounded-process`, `external-observation-port`, `generic-llm-connector-port`, `governed-http-effect-ports`, `filesystem-artifact-store`, `platform-effect-provider`, `declared-provider-authority`, `estate-port-provider-resolution`, `query-cli` (all `.conformance.test.mjs`) | Nothing in SDA: each held a node-only platform surface the violation ledger records (KV-003, KV-004, KV-006, KV-007, KV-008: the node mechanic registry, `admitted-consumer-platform`, filesystem and process ports, the tooling ports) and moves to the host with it, or is retired with it. `external-observation-port` reached a live public endpoint and `generic-llm-connector-port` read a repository outside SDA (rule 8); `query-cli` wrote into the working directory; `estate-port-provider-resolution` copied estate rows (rule 3). The catalog references to them are now `CONFORMANCE_REF_MISSING` debt in the generated `docs/capability-parity-ledger.md`, the record that those capabilities have no SDA conformance |
| The carrier admission, input-type, altitude and edited-contract cases of `CliInvocationContractConformanceTests.cs`, `test_cli_invocation_contract.py`, `cli-invocation-contract.conformance.test.mjs`, `CliInvocationContractConformanceSuite.java`; their check that the contract satisfies its own schema, and the constant `contractType` and `conformanceType` checks | `conformance/suites/cli-envelope-admission.v1.json` (37 vectors: every corpus envelope, admitted requests compared whole rather than by `object` and `verb`, refusals by whole message, and the edited-contract pair), `cli-input-type-offered.v1` and `cli-observation-altitudes-offered.v1`, on csharp, node, python and java; the edited contract is a merge-patch document of the real contract file. The contract file is a manifest source held to `cli-invocation-contract.v1`, which leaves the ledger; the runners had checked it with strict mode off. The cross-member agreement, the transport ground constants and the identity patterns (which return a pattern, not a JSON value) remain in the four runners |

### Defects the conversion exposed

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

- **Installed kernels emit execution facts without `kind`.** No installer ships
  `conformance/corpus/runtime-facts/execution-fact-kinds.v1.json`, which every
  kernel reads (csharp hid this with a hard-coded copy, now removed). Carrying
  the mapping in each install closure is the fix, scheduled with the install
  family.