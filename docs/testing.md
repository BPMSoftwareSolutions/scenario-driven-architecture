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
| **Guards** | The register below | Behavior no schema or vector can express, whose failure is silent and severe | The owner's approval, entry by entry |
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
9. **Hand-written checks are guards, registered first.** A guard enters §3, with
   the owner's approval and the date, before it is written.

## 3. Register

### Boundaries

[conformance/boundaries.json](../conformance/boundaries.json) names every
architecture boundary's contracts and how each is enforced. Its
`unenforced-contracts` boundary is the ledger of contracts nothing enforces yet:
an entry is proven only while nothing enforces it, so it leaves when its suite,
source or observation lands, or when the contract is retired. The ledger only
shrinks; its exit is empty.

### Guards

None is approved yet. Candidates awaiting the owner's approval:

| ID | Candidate | Driven by |
| --- | --- | --- |
| — | K030: no consumer capability, outcome or provider identity in a resolver body. Its scanner was removed with the hand-authored tooling tree on 2026-09-20 (ADR-0015), so re-admitting it as a guard is the owner's call | `governance/resolver-boundary-vocabulary.policy.v1.json` |
| — | Installed-closure digests, if they cannot be stated as a suite | the install closure |
| — | Launcher drain under a stalled collector, if it cannot be a multi-step vector | the launcher |

## 4. Where the removed tests' rules live now

Every rule a removed test held is recorded here, so nothing is dropped silently.

| Removed | Now |
| --- | --- |
| `conformance/execution-graph/run-mechanic-conformance.mjs` and its five per-target evaluator bridges and vector hosts (not in CI) | The 38 mechanic files are `conformance-suite.v1` suites run by `conformance/run.mjs` on csharp, node, python, java and go in CI, and on cpp. Go's and cpp's missing `bind-path` (7 of 231 vectors each, never run in CI) was implemented, with a full-scope entry (`platform.TransformInScope`, `graph::evaluate_in_scope`) like the other targets' |
| `BindPathConformanceTests.cs`, `test_bind_path_mechanic.py` (replayed `bind-path.v1`; asserted its vector count; asserted the source carrier is not mutated) | The vectors run in the driver. The count restated data and is dropped. Non-mutation is the vector `bind-path.v1#the-source-carrier-is-untouched` |
| `semantic-transformation-evaluator.conformance.test.mjs` (node only) | Replays of `bind-path` and the arithmetic suites: the driver. "The authority schema admits every implemented operation": every mechanic suite declares the input contract `semantic-transformation-request.v1`, so every vector's expression is held to the transformation authority's grammar. The `semantic-value-mechanics` self-digest: a declared `digest` rule on the mechanic-authority and node-registration manifest sources, now enforced for every such document, not one. Canonicalize ordering, non-mutation and order-independent digests; trim with lower-case; directed graph closure stability, findings, empty and self-loop graphs: vectors in `canonicalize.v1`, `lower-case.v1` and `directed-graph-closure.v1`, held on every target (node alone held them before). Canonicalize's member order was never verified by JSON-value comparison; its vectors now observe it through `json-stringify` |
| `KernelObservationFilterConformanceTests.cs`, `ObservationSignalProjectionConformanceTests.cs`, `ObservationValueProjectionConformanceTests.cs`, `test_observation_{filter,signal_projection,value_projection}_vectors.py`, `observation-{filter,signal-projection,value-projection}.conformance.test.mjs`, `ObservationFilterConformanceSuite.java`, `ObservationProjectionConformanceSuite.java` (12 runners of three corpora) | The three corpora are `conformance-suite.v1` suites of `sda-kernel-observation-filter.v1`, bound as a factory on csharp, node, python and java (76 vectors each; go embodies no filter). Per-invocation budgets are multi-step vectors on one filter; per-input vectors run on a fresh filter each. "The filter left its input unchanged": every bridge now faults `ARGUMENT_MUTATED` when a provider declared `pure` changes its arguments, on every vector of every pure operation. Their three corpus schemas (`kernel-observation-*-conformance.v1`) governed only the old corpus shape and are retired. Shape checks (inputs and expected of equal length, the refusal's locus) disappear with the suite format |
| `SejAcceptanceTests.cs`, `test_sej_acceptance.py`, `sej-acceptance.test.mjs`, `transformation_program_test.go`, `SejConformanceSuite.java` (and its own CI compile and run), `sej-baseline.benchmark.mjs`; the command-timing and command-output loops of `command-timeline.test.mjs`, `test_command_timeline.py`, `CommandTimelineConformanceSuite.java`; `DeveloperOutputTests.Command_output_corpus_resolves_in_the_csharp_binding` | The seven SEJ corpora are suites of `sda-kernel-sej-program.v1` (construct the program from its authority and profile, execute an entry), 216 vectors held on csharp, node, python, java and go. C# never ran `command-timing` before. Pinned programs are named by their files as suite documents, not copied; document fragments and limit overrides are documents too. Admission, reference, duplicate-identity, string-limit, step-limit and LCG cases that node and java held by hand are vectors. Tamper refusal: `pinned-program-load.v1`, the production digest-pinned loader on all five programs and targets, with a changed authority refused `SEJ_AUTHORITY_DIGEST_MISMATCH`. The host entry points (`validateSuite`, `evaluateDelivery`, the two envelope constructors) are wiring suites `host-*.v1` (csharp's `EvaluateDelivery` returns a typed record and is not embodied). Program, bundle, profile and obligation documents are manifest sources. Dropped, with reasons: wall-clock budgets (not deterministic; a guard candidate if the owner wants one); digest constants equal to their bundle (restated data); the path-existence check over migration obligations (historical records citing removed runners); a NaN input (JSON cannot carry it: a decision in `kernel-acceptance.v1`); lexical number forms (a decision in `pure-profile.v1`). The scheduler tests in all five languages that read `graph-dispatch.v1.json` as fixture data now read its suite shape |
| `ConsumerSqlServerVaultLiveWiringTests.cs`, `test_consumer_sql_server_vault_live_wiring.py`, `consumer-sql-server-vault-live-wiring.test.mjs`, and `SqlResidentSessionGroundTests.Forty_envelopes_on_one_connection_each_return_to_the_boot_user` (each reached a live SQL Server behind an opt-in connection-string variable; they were the native suites' only skips) | Removed under rule 8: no test reaches a database, by default or behind an opt-in flag |
| `HostCredentialAuthorityDeclarationTests.cs`, `HostCredentialAuthorityConformanceSuite.java` (the declaration satisfies its schema; the validator refuses a declaration outside it) | `conformance/corpus/declared-provider-credential/host-credential-authority.v1.json` is a manifest source governed by `host-credential-authority.v1`. Testing that the validator refuses bad data is testing the validator (rule 1), and is dropped |
| `ObservationCredentialRedactionConformanceSuite.java`; the marker, redaction and pointer cases of `ObservationCredentialRedactionConformanceTests.cs`, `test_observation_credential_redaction.py`, `observation-credential-redaction.conformance.test.mjs` | `conformance/suites/released-credentials-redaction.v1.json` (`sda-kernel-released-credentials-redaction.v1`): a registry created, initialized with the released result at its pointers, then asked to redact, on csharp, node, python and java. The vectors name the corpus records by path, not copies. "The record is left unchanged" is the bridges' purity check. Java's "an empty or non-string value registers nothing" is the vector `empty-and-non-string-values-register-nothing`, now held on every target. Java's "a record with no credential is returned as the same object" is reference identity, not observable as JSON, and is dropped. The classified-provider and channel cases stay native as guard candidates |
| — (added, no runner removed yet) | `delivery-observation-well-formed.v1`, `scenario-output.v1` and `request-named-invocation-refusals.v1` in `conformance/suites/`, each naming its corpus records by path. The refusal suite compares the whole `CODE:detail` message and adds every refusal again under a bound cell's `{binding: {configuration}}`, which node, python and java unwrap; csharp's entry takes a carrier context instead and is not embodied. The corpus loops of the request-named and delivery runners are next to remove |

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
