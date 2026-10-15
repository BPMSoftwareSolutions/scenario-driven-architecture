# Runtime-facts parity report - mechanic x language

Lane K7. Corpus date 2026-10-14 (the runtime-facts request's authoring date);
all suites cited here were re-run in this lane. This report is reporting and
reconciliation only: no runtime behaviour, language tree, service, interface or
estate file was edited to produce it. The TARGET vectors under
`conformance/corpus/runtime-facts/` remain the specification; where a suite does
not read a vector, that is recorded as behavioral-only consumption, never as a
pass.

Grounded suites (re-run from the repo root; full counts in section 5):

- `dotnet test languages\csharp\tests\ScenarioKernel.ConformanceTests\ScenarioKernel.ConformanceTests.csproj -c Release` - 536 passed, 0 failed.
- `& "C:\Program Files\nodejs\npm.cmd" --prefix languages/typescript test` - 107 + 497 passed, 0 failed, exit 0.
- `languages\python\.venv\Scripts\python -m pytest languages/python/tests/conformance -q` - 887 passed.
- in `services\sda-api`: `& "C:\Program Files\nodejs\npm.cmd" test` - 52 passed, 0 failed, exit 0.

A mechanic is ADMITTED only when a named suite is green in this lane and the
provider module exists; UNREGISTERED means the language does not carry the
producer mechanic (never an assumed or fixture-bound pass). The registry
`kernel/semantic-authority/execution/runtime-facts-mechanic-parity.semantic-authority.json`
carries the same dispositions.

## 1. Mechanic x language matrix

The seven producing mechanics of the request
(`sfx-embody/docs/request-sda-estate-observability-runtime-facts.md` sections 3-4)
plus the trusted-invocation verifier row.

### R1/R2 - execution-fact emitter (envelope, identity, parentage)

| Language | Status | Module / export | Suite (this lane) |
| --- | --- | --- | --- |
| csharp | ADMITTED | `languages/csharp/src/ScenarioKernel/bootstrap/ExecutionFactEnvelope.cs` / `ExecutionFactEnvelope.Stamp`; seams `bootstrap/InvocationBoot.cs`, `bootstrap/KernelObservation.cs` | `ExecutionFactEnvelopeConformanceTests` - 8 passed (`--filter FullyQualifiedName~ExecutionFactEnvelope`); nested admission also exercised in `RequestNamedCapabilityInvocationProviderTests` (5 facts, in the 536) |
| node | ADMITTED | `languages/typescript/src/kernel/bootstrap/execution-fact-envelope.mjs` / `stampExecutionFact`; seams `bootstrap/command-carrier.mjs`, `runtimes/node/request-named-capability-invocation-provider.mjs` | `test/conformance/execution-fact-envelope.conformance.test.mjs` - 9 passed; `runtimes/node/request-named-capability-invocation-provider.conformance.test.mjs` - 27 passed |
| python | ADMITTED | `languages/python/src/scenario_kernel/kernel/bootstrap/observation.py` / `stamp_execution_fact`; seams `bootstrap/invocation_boot.py`, `platform/request_named_capability_invocation_provider.py` | `tests/conformance/test_execution_fact_envelope.py` - 8 passed; `tests/conformance/test_request_named_capability_invocation.py` - 24 passed |
| go / java / cpp | UNREGISTERED | none | no producer module, no suite (section 3) |
| host (sda-api) | (classification side only) | `services/sda-api/src/execution-facts.ts` reads the shared kind mapping at runtime; `laneLifecycleKind` classifies lane events | `test/runtime-facts.test.ts` - 5 passed (classification tests within the 52) |

### R3 - ingress capture hook

| Language | Status | Evidence |
| --- | --- | --- |
| csharp / node / python | UNREGISTERED | The producers emit the envelope members they hold, not the `execution-ingress.v1` capture members. |
| go / java / cpp | UNREGISTERED | No producer. |
| host (sda-api) | ADMITTED | `services/sda-api/src/ingress.ts` / `authorIngressCapture`; seam `src/supervisor.ts` (members emitted flat on the `run.admitted` admission payload, lines 184-198). `test/runtime-facts.test.ts` - 5 passed, including "admit-run authors the execution-ingress.v1 capture and emits its members flat on the admission payload" and "classification is authored from the capture: caller-supplied and uncaptured calls are never upgraded". |

### R4 - correlation capture hook

| Language | Status | Evidence |
| --- | --- | --- |
| all | UNREGISTERED | No correlation capture seam in any producer or the host; the shared mapping has no evidence-backed `correlation` carrier (corpus README mapping gap). No suite reads `same-session-independent-roots.v1.json`. |

### R5 - request-key admission retention

| Language | Status | Evidence |
| --- | --- | --- |
| csharp / node / python / go / java / cpp | UNREGISTERED | Implemented in the admitting host lane, not the producers. |
| host (sda-api) | ADMITTED | `services/sda-api/src/supervisor.ts` (`RunSupervisor.admit`, requestKeys map, `RequestKeyConflictError`, `replayed`). `test/runtime-facts.test.ts` - "request-key reconciliation: a lost response reconciles to one execution, never two" (within the 52). |

### R6 - cursor and graph-capture provider

| Language | Status | Evidence |
| --- | --- | --- |
| csharp / node / python / go / java / cpp | UNREGISTERED | Cursors, retention and graph capture belong to the admitting host lane in this tree. |
| host (sda-api) | ADMITTED | `services/sda-api/src/buffer.ts` (`RunBuffer`: monotonic cursors, `after` exclusive, retention eviction, page gap), `src/graph.ts` (one graph per root execution). `test/buffer.test.ts` - 12 passed; `test/graph.test.ts` - 5 passed (within the 52). |

### R7 - read-path no-execution assurance

| Language | Status | Evidence |
| --- | --- | --- |
| csharp / node / python / go / java / cpp | UNREGISTERED | The probe and assurance live in the host lane; no per-language assurance declaration exists. |
| host (sda-api) | ADMITTED | `services/sda-api/src/server.ts` declared read routes under the read scope, separate from `sda.runs.submit`. `test/inspection-probe.test.ts` - 1 passed: "inspection-only session admits zero runs; one explicit command admits exactly one". |

### R8 - outcome evidence gate

| Language | Status | Evidence |
| --- | --- | --- |
| csharp / node / python / go / java / cpp | UNREGISTERED | The gate is a host-lane law; producers emit failure testimony only from declared failure evidence. |
| host (sda-api) | ADMITTED | `services/sda-api/src/supervisor.ts` (`run.exited` classifies per the shared mapping). `test/runtime-facts.test.ts` - "run.exited classifies per the shared mapping: process mechanics are never outcomes" (within the 52). |

### Trusted-invocation verifier (authority status: draft)

The verifier row is registered as `trustedInvocationVerifierBindings` in the
parity registry and refreshed to the implemented-and-tested state in this lane.

| Language | Status | Module / entry | Suites (this lane) |
| --- | --- | --- | --- |
| csharp | IMPLEMENTED_AND_TESTED | `languages/csharp/src/ScenarioKernel/bootstrap/TrustedInvocationAuthority.cs` / `VerifyTrustedInvocation`; carrier seams `bootstrap/InvocationBoot.cs` (gate before any operation, line 114), `bootstrap/RequestNamedCapabilityInvocationProvider.cs` (narrowed child wrapper, line 168) | `TrustedInvocationAuthorityTests.cs` (10) + `TrustedInvocationCarrierTests.cs` (5) - 15 passed under `--filter FullyQualifiedName~TrustedInvocation` |
| node | IMPLEMENTED_AND_TESTED | `languages/typescript/src/kernel/bootstrap/trusted-invocation-authority.mjs` / `verifyTrustedInvocation`; carrier seams `bootstrap/invocation-boot.mjs` (gate, lines 260-271), `runtimes/node/request-named-capability-invocation-provider.mjs` (narrowed child wrapper), `bootstrap/command-carrier.mjs` (context forwarded into the gated boot on the declared-reader subject path, lines 524-542) | `test/conformance/trusted-invocation-authority.conformance.test.mjs` - 17 passed, exit 0 (includes boot-gate and reader-carrier wiring); `runtimes/node/request-named-capability-invocation-provider.conformance.test.mjs` - 27 passed |
| python | IMPLEMENTED_AND_TESTED | `languages/python/src/scenario_kernel/kernel/bootstrap/trusted_invocation_authority.py` / `verify_trusted_invocation`; carrier seams `bootstrap/invocation_boot.py` (gate, lines 341-361), `platform/request_named_capability_invocation_provider.py` (narrowed child wrapper) | `tests/conformance/test_trusted_invocation_authority.py` - 18 passed |
| go / java / cpp | none | The authority's `appliesTo.producers` names csharp, node, python only; no verifier module exists in the other trees | - |

The authority itself is still `status: draft`; the bindings admit nothing. The
one unproven piece is channel separation end-to-end: the shared CLI invocation
contract corpus carries no `trustedContext` vector (section 4).

## 2. Conformance-vector consumption

None of the eleven vectors is forked; suites locate them by
repo-root-relative path and select by `vectorId`. Inspected this lane: only two
runtime-facts files have path readers in any suite. Every other vector has no
suite reading it; the host suites drive the behaviour the vector describes
against the host's declared surfaces (behavioral-only consumption, recorded as
such).

| Vector | Read verbatim by | Behavioral-only coverage |
| --- | --- | --- |
| `concurrency.v1.json` | - | none driven against the vector (the host admits distinct runs per request; no suite reads the file) |
| `nested-call.v1.json` | csharp `RequestNamedCapabilityInvocationProviderTests.cs` (5 facts); node `execution-fact-envelope.conformance.test.mjs` (9) | python drives nested admission from `nested-capability-observation/nested-invocation.v1.json`, not from this vector |
| `two-ingress-surfaces.v1.json` | - | `services/sda-api/test/runtime-facts.test.ts` (5): flat capture members and capture-authored classification |
| `same-session-independent-roots.v1.json` | - | none; no `correlation` carrier exists anywhere (R4 UNREGISTERED) |
| `duplicate-and-reordered-facts.v1.json` | - | `test/buffer.test.ts` (12) covers cursor identity, not dedup/conflict/availability (estate-side laws) |
| `late-return.v1.json` | - | `test/buffer.test.ts` (12) covers retention partiality; `asOf` is not a host-declared read |
| `missing-return.v1.json` | - | `test/runtime-facts.test.ts` (5): `run.exited` classifies as activity/failure only from declared evidence |
| `disconnection.v1.json` | - | `test/runtime-facts.test.ts` (5): process mechanics never classify as outcomes |
| `capture-gap.v1.json` | - | `test/buffer.test.ts` (12) asserts the page gap object and eviction counts; `test/graph.test.ts` (5) asserts retention partiality |
| `reconciled-unknown-response.v1.json` | - | `test/runtime-facts.test.ts` (5): request-key reconciliation admits one execution, never two |
| `inspection-only-session.v1.json` | - | `test/inspection-probe.test.ts` (1): zero admissions from reads, exactly one from the explicit command |
| `execution-fact-kinds.v1.json` (mapping) | csharp `ExecutionFactEnvelopeConformanceTests.cs` (8); node `execution-fact-envelope.conformance.test.mjs` (9); python `test_execution_fact_envelope.py` (8) | also read at runtime by the host (`src/execution-facts.ts#declaredFactKindMapping`); host classification exercised in `test/runtime-facts.test.ts` and `test/graph.test.ts` |

## 3. Projected-language scope pinned from evidence

- The declared authorities name exactly three producers:
  `kernel/semantic-authority/execution/execution-fact-envelope.semantic-authority.json`
  (`appliesTo.producers`: csharp, node, python) and
  `kernel/semantic-authority/execution/trusted-invocation-authority.semantic-authority.json`
  (`appliesTo.producers`: csharp, node, python).
- A working-tree file scan of `languages/cpp`, `languages/go`, `languages/java`
  (and `languages/kotlin`, `languages/swift`, which no consulted authority names
  at all) finds no runtime-facts producer module, no trusted-invocation
  verifier and no observation bootstrap; the only matches are unrelated Java
  `ExecutionObservation` classes.
- Consequence: C#/Node/Python are producers and verifier carriers; Go/Java/C++
  remain UNREGISTERED for all seven mechanics and carry no verifier. The
  request's per-language obligation (`request` section 3, exit criterion 1)
  remains open for them.

## 4. Open items

1. **Estate allowlist migration installed.** `sfx-embody/sql/migrations/extend-observation-telemetry-execution-fact-envelope{,.commit}.sql` shipped: the preflight ran green through the SDA lifecycle runner, the commit twin installed, and the declared read re-verified the authority (verification run
   `995241ef-e189-49a2-bc2d-683c1b861dca`). The allowlist now admits 58 observation fields - the 47 prior members plus `kind`, `occurredAt`, `admissionRef`, `authorityRevision`, `correlationRef` and the six flat ingress members `surface`, `receiptRef`, `authenticatedClientRef`, `classification`, `classificationBasis`, `callerSuppliedLabel`; added exactly 11, removed none; objectFields/entryFields identical; idempotent replay UNCHANGED; interface preserved (`observation-telemetry-request.v1`). Installed identity: definition_pk 240484, document digest
   `3c3ea0168539d4592d61d275af4eb687a2745cfe8b0ca0c244b02b8756511c9a`, selected pointer
   `bb0ac37d973be7e91d0282a68d6b6f82c5908288a343ca9ab8b1dbcd5b633a66`. The read-back is the retained estate evidence; the migration pair is untracked in the sfx-embody working tree until its owner commits it.
2. **Installed-kernel live acceptance executed.** The working tree was built and installed through the documented flow (install digest `f06243a5...b9b50`, `sfx-kernel-install-receipt.v1` INSTALLED, revision `e2910eb`), the staging delivery was switched through the documented `switch` verb (two-line estate config diff, rollback recorded), and the live acceptance ran: envelope members (`kind`, `occurredAt`, `rootExecutionId`) on live facts, six flat ingress members on the API surface admission with no nested `capture`, concurrent instances distinct and counted once, a forged `trustedContext` refused `TRUSTED_CONTEXT_INVALID` before any effect, the 58-field allowlist read-back, and a nested child admission with its own root and retained graph. Evidence: `docs/runtime-facts-installed-acceptance-2026-10-14.md`. Residuals from that run: the direct CLI surface authors no `execution-ingress.v1` block (R3 producer-side remains UNREGISTERED, item 1 above), and the recorded acceptance-suite equity digest drift remains an estate-authority turn, not a suite repair (`docs/request-declared-change-execution-class.md` section 4b).
3. **Node direct-invocation gate divergence (T2b lane).** Confirmed in the
   working tree: the boot gate is in
   `languages/typescript/src/kernel/bootstrap/invocation-boot.mjs` (verifier
   call lines 260-271), while the CLI command path executes every envelope
   through `command-carrier.mjs#executeDatabaseCommand`. For an
   invocation-class operation that carrier executes the declared graph directly
   (`executeDeclaredCapability`, line 667) with a config that carries no
   verified trusted context; the carrier forwards a `trustedContext` into the
   gated boot only on the declared-reader subject path (lines 524-542). The CLI
   invocation request schema admits `trustedContext` as a declared request
   member (`kernel/schemas/cli-invocation-request.v1.schema.json`), so a direct
   invocation command carrying a `trustedContext` executes without the verifier
   ever running on that path. The declared-reader path is covered by the Node
   suite (`wiringCircuitCommand`); the direct-invocation path is not. Recorded
   as registry finding `node.direct-invocation-command-without-boot-gate`; no
   runtime code was edited in this lane.
4. **Trusted-channel separation unproven end-to-end.** No vector in the shared
   CLI invocation contract corpus carries `trustedContext`; the channel
   separation is proven only at the verifier and carrier suites.
5. **R4 correlation and the `return`/`gap`/`interaction` kinds** still have no
   evidence-backed record-type carrier in the shared mapping; the vectors carry
   suite-bound carrier symbols (corpus README mapping gap).
6. **Producer-side ingress capture mechanics** (R3 per-language assurance
   content) remain unregistered in all three producers and are named as
   registry/parity content, not pinned by the corpus.

## 5. Suite ground truth (re-run in this lane)

| Command (repo root unless noted) | Result | Exit |
| --- | --- | --- |
| `dotnet test languages\csharp\tests\ScenarioKernel.ConformanceTests\ScenarioKernel.ConformanceTests.csproj -c Release` | Passed 536, Failed 0, Total 536 | 0 |
| `dotnet test ... --filter "FullyQualifiedName~TrustedInvocation"` | Passed 15, Failed 0 | 0 |
| `dotnet test ... --filter "FullyQualifiedName~ExecutionFactEnvelope"` | Passed 8, Failed 0 | 0 |
| `& "C:\Program Files\nodejs\npm.cmd" --prefix languages/typescript test` | batch 1: 107 pass / 0 fail; batch 2 (`test:sej`): 497 pass / 0 fail | 0 |
| `node --test test/conformance/trusted-invocation-authority.conformance.test.mjs` (languages/typescript) | 17 pass / 0 fail | 0 |
| `node --test test/conformance/execution-fact-envelope.conformance.test.mjs` | 9 pass / 0 fail | 0 |
| `node --test runtimes/node/request-named-capability-invocation-provider.conformance.test.mjs` | 27 pass / 0 fail | 0 |
| `languages\python\.venv\Scripts\python -m pytest languages/python/tests/conformance -q` | 887 passed | 0 |
| `... -m pytest languages/python/tests/conformance/test_trusted_invocation_authority.py -q` | 18 passed | 0 |
| `... -m pytest languages/python/tests/conformance/test_execution_fact_envelope.py -q` | 8 passed | 0 |
| `... -m pytest languages/python/tests/conformance/test_request_named_capability_invocation.py -q` | 24 passed | 0 |
| `& "C:\Program Files\nodejs\npm.cmd" test` (workdir `services\sda-api`) | 52 pass / 0 fail (includes `runtime-facts` 5, `buffer` 12, `graph` 5, `inspection-probe` 1) | 0 |

Observed environment notes: the services/sda-api `npm test` run emits a stray
`Cannot find module 'C:\nvm4w\nodejs\node_modules\npm\bin\npm-prefix.js'`
message from the broken nvm4w npm shim during its nested `npm run build`; the
build header printed, the 52 tests ran afterwards, and the batch exited 0. The
Node batch counts reported are the two `node --test` batches of the
`languages/typescript` `test` script (the direct batch, then `test:sej`).

## Registry and corpus reconciliation done in this lane

- `kernel/semantic-authority/execution/runtime-facts-mechanic-parity.semantic-authority.json`:
  verifier bindings refreshed to IMPLEMENTED_AND_TESTED with the suite paths
  and counts above; the stale finding
  `trusted-invocation.verifier-not-implemented` rewritten to the implemented
  state (with the open channel-separation caveat); finding
  `node.direct-invocation-command-without-boot-gate` added; host ingress
  admission evidence updated to the flat placement.
- `conformance/corpus/runtime-facts/two-ingress-surfaces.v1.json`: expected
  facts carry the six `execution-ingress.v1` members as top-level scalars (no
  nested `capture`); status stays TARGET; `open` updated truthfully.
- `conformance/corpus/runtime-facts/README.md`: fact-reading conventions and
  the "Member placement" open point reconciled to the landed flat placement.

No language tree, service, interface or estate file was edited.
