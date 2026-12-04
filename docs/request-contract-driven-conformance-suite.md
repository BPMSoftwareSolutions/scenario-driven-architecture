# Request — contract-driven conformance: the manifest is the test suite

Cross-language request for how every SDA test is written, run and grown.
Date: 2026-12-02. Status: in progress. The owner ratified the proposals on
2026-12-02 (topology A, `provider-resolution-profile.v1`, the migration as
proposed). Phases 0 and 1 landed the same day; progress is recorded in
[testing.md §4](testing.md#4-where-the-removed-tests-rules-live-now).
Owners: SDA language maintainers (csharp, node, python, java, go). csharp remains
the live kernel; parity is measured per suite and per binding, not per test file.

Evidence: this repository at `db87163`, measured by scanning every test source
for the shared documents it reads (method at the end of §1). Reference model:
`C:\lab\repos\sfx-website\test` and its policy `docs/testing.md`.
No source, test or database change was made by this request.

## 1. Evidence

### 1.1 The suite is five hand-maintained test architectures

| Target | Test files | Lines | Read a shared document | Read none (hand-written) | Literal `sda-`/`sfx-` ids |
| --- | ---: | ---: | --- | --- | ---: |
| csharp | 70 | 18,803 | 30 files / 8,104 lines | 40 files / 10,699 lines | 101 |
| python | 60 | 16,325 | 35 / 9,646 | 25 / 6,679 | 100 |
| node | 79 | 16,449 | 35 / 9,232 | 44 / 7,217 | 146 |
| java | 50 | 16,446 | 37 / 13,258 | 13 / 3,188 | 85 |
| go | 16 | 4,847 | 8 / 2,528 | 8 / 2,319 | 24 |
| **total** | **275** | **72,870** | **145 / 42,768** | **130 / 30,102** | **456** |

For scale: sfx-website's whole suite is 27 test files and 4,288 lines, generic
over 450 manifest sources and 174 observed contracts, after its 2026-11-10
cleanup removed about 130 hand-written tests.

### 1.2 Shared vectors, but a bespoke runner per document per target

"Reads a shared document" does not mean generic. Each such file is a
hand-written runner for specific documents:
[observation-filter.conformance.test.mjs](../languages/typescript/test/conformance/observation-filter.conformance.test.mjs)
is 43 lines that know `authorityRef`, `filterLifetime`, `inputs` and `expected`,
and its csharp, python and java twins know the same.

- 140 conformance documents. 40 are run by four or five targets, through 331
  runner-file references. Adding one such document today costs four or five new
  test files.
- The vector documents use **43 distinct case shapes**
  (`vectors[] {expression,label,outcome,scope}`,
  `vectors[] {entry,expected,id,input}`,
  `vectors[] {authorityRef,expected,filterLifetime,inputs,purpose,vectorId}`,
  `redaction[] {…}`, `admission[] {…}`, …). With no common envelope, no runner
  can be generic.
- **125 of 179** JSON documents under `conformance/` declare no `$schema` and no
  contract. The test data is itself an ungoverned parallel architecture.
- 20 documents are run by no test: 10 of the 11 `corpus/runtime-facts`
  scenarios, `corpus/kernel/command-binding.v1.json` and
  `command-pipeline.v1.json`, the three `corpus/performance` metadata files, the
  four `provider-authority/…/conformance/*-provider-conformance.v1.json`
  documents, and `execution-graph/language-graph-v1-conformance.json`. (A first
  count also listed two `graph-compilation-*.sources.json` fixtures; they are read
  through `fixtureRefs` indirection.)

### 1.3 The contracts drive nothing

- `kernel/schemas/` holds 148 schemas, all draft 2020-12 with `$id`. **None
  declares `examples`**, so no test can build a fixture from a contract. Tests
  type them instead: 161 fabricated digests (`'2'.repeat(64)` and equivalents)
  across the five suites.
- **75 of 148** schemas are referenced by no code, test, corpus document or
  other schema. Among them are `kernel-canonical-encoding-conformance.v1` and
  `kernel-observation-signal-projection-conformance.v1`, the contracts of two
  corpora that four targets run.
- No test compiles every schema, validates every governed document against its
  schema, or proves a schema is enforced. Schema use is per test, by name.
- ADR-0016's boundary ("provider profile schema: identity, target language,
  module/export, factory") **has no schema**. Its instances live only in the six
  `kernel/semantic-authority/consumer/*-mechanic-registry.authority.v1.json`
  files, as `{providerProfileId, effectClassification, providerModule,
  providerExport, factory}`. `kernel/schemas/provider-profile.schema.json` is a
  different, operational profile (concurrency, autoscaling, drain) that no code
  or test references.

### 1.4 What already points the right way

[run-mechanic-conformance.mjs](../conformance/execution-graph/run-mechanic-conformance.mjs)
is the sfx-website shape inside SDA: one driver, 38 mechanic vector files as the
authority ("No target's runtime is the specification, including the Node one"),
a ~31-line bridge per target, and rulings recorded as `decisions` in the vector
file. Adding a mechanic is a vector file, never a test. **No CI step runs it.**

### 1.5 Hand-written tests carry the surface the law forbids

- 34 test files carry `sourceKind`, `tsql` or SQL statement literals. For example
  [declared-read-port.conformance.test.mjs:40](../languages/typescript/test/conformance/declared-read-port.conformance.test.mjs#L40)
  builds a ground of `{ sourceKind: 'tsql', statement: 'SELECT …' }`. A test that
  constructs the ledgered surface keeps it alive.
- [consumer-sql-server-vault-live-wiring.test.mjs:92](../languages/typescript/runtimes/node/consumer-sql-server-vault-live-wiring.test.mjs#L92)
  connects to a real SQL Server when `SDA_SQLSERVER_TEST_CONNECTION` is set: an
  opt-in live database test.
- Rules are restated per target. The declared-read rules D1–D18 are hand-written
  cases in node (930 lines) and again in csharp, python and java.
- The request template reproduces the problem:
  [request-sda-embodiment-plan-port-registration.md §5](request-sda-embodiment-plan-port-registration.md#5-conformance-evidence-expected)
  asks for three named per-language test files as conformance evidence.

Method: every test source under `languages/*/` was scanned for references to a
`conformance/` document; a file with none counts as hand-written. Documents read
by directory listing (`corpus/execution`, `expectations/execution`, the mechanic
vectors) are counted as read. Java suites use a custom runner, so case counts are
not comparable and are omitted.

## 2. The reference model

sfx-website's suite is generic over its contracts. Tests only hand data to them.

| sfx-website | What it buys | SDA equivalent |
| --- | --- | --- |
| `contracts/manifest.json`: every data file, directory and module export bound to the schema that governs it; `closedDirectories` | Adding a contract is a schema plus a manifest entry, never a test. No JSON file exists without a contract | `conformance/manifest.json` (§3.2) |
| `contracts.test.js`: every schema compiles strict, `$id` versioned, every `examples` value satisfies its schema, every source satisfies its schema, every file in a closed directory is accepted | Data and contracts are checked once, generically | The authority suite (§3.4), run once, not per target |
| `observed.test.js`: what the running system emits is recorded and held to an observed contract; a listed contract observed zero times fails | Output shape is asserted by schema, never by test code | Observed contracts over kernel emissions (§3.5) |
| `boundaries.json`: each boundary names its contracts and how each is enforced; tested in both directions; no orphan schemas | No contract is enforced in a vacuum, and none sits unenforced | `conformance/boundaries.json` over ADR-0016…0020 (§3.4) |
| `exampleOf(ref)`: fixtures built from `examples`, `const`, `enum`, `default` | No typed fixtures, ids or digests | Schema `examples`, referenced from suites (§3.1) |
| A register of C1–C5 outage-critical checks and G1–G16 guards: behavior no schema can express, silent and severe, each added only with the owner's approval | Hand-written code is the inventoried exception | The guard register (§5, rule 9) |
| "Where the removed tests' rules live now" | Nothing is dropped silently | The migration ledger (§6) |

## 3. Declared identities to register

All schemas go under `kernel/schemas/`, draft 2020-12, each with `examples` from
the start.

### 3.1 `conformance-suite.v1`: the one vector envelope

It replaces the 43 shapes.

```json
{
  "$schema": "…/conformance-suite.v1.schema.json",
  "suiteId": "observation-filter.v1",
  "operation": "sda-kernel-observation-filter.v1",
  "contracts": { "input": "<schema $id>", "output": "<schema $id>" },
  "comparison": "json-value",
  "authorities": { "<name>": {} },
  "decisions": [{ "id": "…", "question": "…", "ruling": "…", "rationale": "…", "evidence": "…" }],
  "vectors": [
    {
      "vectorId": "redacts-registered-credential",
      "purpose": "…",
      "steps": [{ "input": {}, "expected": { "value": {} } }]
    }
  ]
}
```

- `operation` is a declared identity, resolved per target through §3.3. A suite
  names no module, class or function.
- `comparison` is declared data from a closed set: `json-value` (member order and
  whitespace not significant), `canonical-bytes` (the kernel canonical encoding)
  or `digest`. A comparison outside the set is a schema change, never runner code.
- `expected` is `{ "value": … }` or `{ "refusal": "<CODE>" }`. A target may
  surface a refusal by throwing or through its failure envelope, but never as a
  value (the mechanic-vector rule).
- `steps` run in order against one operation instance; one step is the common
  case. Stateful rules, such as per-invocation filter lifetimes and D18 delivery
  lifetimes, are multi-step vectors. Concurrency is `"schedule": "concurrent"` on
  the vector, with the expected set compared without order.
- An input or authority may be `{ "$example": "<schema $id>#/<pointer>" }`
  instead of a repeated literal.
- `decisions` keeps the mechanic vectors' rule: where the declaration did not
  settle a question, the ruling is recorded in the suite, never in a target.

### 3.2 `conformance-manifest.v1`: `conformance/manifest.json`

```json
{
  "sources": [
    { "schema": "<$id>", "file": "…" },
    { "schema": "<$id>", "dir": "…", "match": "<regex>" }
  ],
  "suites": [{ "dir": "conformance/suites", "match": "\\.v\\d+\\.json$" }],
  "observed": [{ "schema": "<$id>", "description": "…" }],
  "closedDirectories": ["conformance", "kernel/semantic-authority"]
}
```

- `sources` binds every authority and corpus document to its schema: the
  mechanic registries, semantic authority, fixtures and plans.
- `closedDirectories`: every JSON file inside is accepted by some source, and
  every source accepts at least one file.
- `observed`: kernel emissions that a run must see and hold (§3.5).

### 3.3 The operation bindings are provider profiles

Each target declares how it serves each conformance operation in
`conformance/bindings/<language>.json`, in the ADR-0016 profile shape the
mechanic registries already use:

```json
{
  "language": "node",
  "operations": [
    {
      "providerProfileId": "sda-kernel-observation-filter.v1",
      "effectClassification": "pure",
      "providerModule": "src/kernel/bootstrap/command-carrier.mjs",
      "providerExport": "createObservationFilter",
      "factory": true
    }
  ]
}
```

The bridge resolves an operation through the target's own generic provider
resolver, the one the kernel uses. The harness therefore has no dispatch
architecture of its own: a conformance run exercises the boundary it tests.

This needs the ADR-0016 profile to exist as a schema (§1.3). Register it as
`kernel/schemas/provider-resolution-profile.v1.schema.json` (`provider-profile.schema.json` is taken by the unreferenced operational profile),
and validate both the bindings and the six mechanic registries' profile entries
against it.

A target with no binding for a suite's operation reports `not-embodied` for that
suite, as data. Parity is binding coverage, measured per mechanic. Java's
no-ledgered-debt rule holds: java never binds a ledgered surface.

### 3.4 `conformance-boundaries.v1`: `conformance/boundaries.json`

Each boundary names its contracts and how each is enforced (`source`, `suite`,
`observed` or `guard`): the ADR-0016 profile and resolver, ADR-0017
runtime-not-platform, ADR-0019 profile schema, ADR-0020 host-served authority,
the canonical encoding and digest rules, and the CLI interface authority.

The authority suite runs **once**, language-neutral, because it checks data, not
a kernel. It proves:

1. every schema compiles strict, and every `$id` is versioned and unique;
2. every `examples` value satisfies the schema it annotates;
3. every manifest source and every suite satisfies its schema;
4. every closed directory is fully governed;
5. every contract the boundary registry lists exists and is enforced the way the
   registry claims;
6. every contract the manifest enforces belongs to a boundary;
7. every authored schema is listed, or reached by `$ref` from a listed one. No
   orphans. Today this fails on 75 schemas (§6, class F).

### 3.5 Observed contracts

The bridge binds an in-memory observer to the target's observation port. With
every answer it returns the documents the kernel emitted during that call:
testimony, execution facts, observations, delivery parts and refusals. Every
emission names its contract, and the driver holds each one to that schema. A
contract listed under `observed` that a full run never observes fails the run.
This replaces every hand-written "the testimony carries field X" assertion.

### 3.6 The bridge protocol (topology A, §8)

`conformance-bridge-request.v1` and `conformance-bridge-answer.v1` are
newline-delimited JSON over stdio, with one process per target per run. Today's
mechanic bridges start one process per vector; this replaces that.

- request: `{ requestId, operation, instance?, input }`
- answer: `{ requestId, value }` or `{ requestId, refusal: { code } }`, plus
  `emitted: [ … ]`

`instance` keeps an operation instance alive across a vector's steps.

## 4. Required per-language implementation

Each target owes exactly one thing: the bridge. It is a resolver body. It reads a
request, resolves `operation` through the target's generic provider resolver
from `conformance/bindings/<language>.json`, invokes the operation, maps the
result or failure envelope to the answer, and attaches the observer's emissions.
It holds no comparison, no schema knowledge, no suite name and no operation
identity.

| Target | Bridge | Replaces |
| --- | --- | --- |
| csharp | `languages/csharp/conformance/bridge/` console host, extending `mechanic-vector-host` | the corpus runners in `ScenarioKernel.ConformanceTests` |
| node | `languages/typescript/conformance/bridge.mjs` | the corpus runners in `test/conformance/` and `runtimes/node/`, and the `npm test` file list |
| python | `languages/python/conformance/bridge.py` | the corpus runners in `tests/conformance/` |
| java | `languages/java/conformance/bridge/` | the corpus sections of `ConformanceSuite` and the per-corpus `*ConformanceSuite.java` files |
| go | `languages/go/conformance/bridge/` | the corpus runners in `conformance/*_test.go` |

One driver, `conformance/run.mjs --target <language>`, is owned once. It reads
the manifest, runs every suite through the target's bridge, compares by the
declared `comparison`, holds emissions to the observed contracts, and reports
per suite and per target. CI runs the authority suite once and the driver once
per target.

## 5. The testing rules (to land as `docs/testing.md`)

1. **Never restate a contract.** If a schema can state a rule, the rule is in the
   schema, and the authority suite or the observed contracts enforce it. Testing
   that a schema refuses bad data is testing the validator: don't.
2. **A kernel behavior is a vector, not a test.** Adding or changing a mechanic
   adds or edits a suite document and a binding entry. It never adds a
   per-language test file.
3. **No typed identities, digests, paths or values in test code.** Inputs come
   from suite documents and schema `examples`; digests are computed or come from
   an example.
4. **Examples are part of the contract.** Every `examples` value satisfies its
   schema.
5. **An observed contract needs an observation.**
6. **Every check runs once.** Authority checks run once; kernel behavior runs
   once per target.
7. **A divergence is ruled, not skipped.** A target that fails a vector is fixed,
   or the vector is ruled wrong in the suite's `decisions`. There is no
   per-target skip list and no "known failure".
8. **Tests never reach an estate or a vault**, by default or behind an opt-in
   flag.
9. **Hand-written checks are guards, admitted by criteria.** A guard is behavior
   no schema or vector can express, whose failure is silent and severe. It
   enters the register with the criterion it meets before it is written.

Guard candidates were decided against these criteria, with none admitted
([testing.md §3](testing.md#3-register)): K030 stays written law without a scanner
(ADR-0015); installed-closure digests are data and move to suites; the launcher
drain stays a limit recorded outside CI.

## 6. Migration: where every existing test's rule goes

| Class | What it is today | Where its rule goes | Measured size |
| --- | --- | --- | --- |
| A. Bespoke corpus runners | Files that read a shared document and assert it | The document becomes a `conformance-suite.v1`; the runners are deleted | 145 files / 42,768 lines; 40 documents run by four or more targets |
| B. Hand-written behavior cases | Cases typed into test code, e.g. D1–D18 | Extracted into suite vectors; the tests are deleted | within the 130 files / 30,102 lines |
| C. Schema restatements | Field and shape assertions | Deleted; the schema and the observed contracts hold them | within the same 130 files |
| D. Guards | Behavior no vector can express | Registered under rule 9 and kept hand-written | expected to be small |
| E. Invalid | Tests that reach an estate or a database | Removed | starts with `consumer-sql-server-vault-live-wiring.test.mjs` |
| F. Orphan schemas | Schemas nothing enforces | Each sits in the `unenforced-contracts` ledger and leaves it by one rule: a source, suite or observation enforces it, or it is retired once no artifact in SDA or the estate's repositories cites it. Measured across the whole repository (2026-12-02), every one is still cited (the kernel specification, workspace, projection manifests), and 19 are named in the estate's repositories, so none is retired yet | 75 unreferenced by code, tests, corpus or other schemas; 144 unenforced |
| G. Unread corpus | Documents no test runs | Converted to suites and run, or retired | 20 |

Every removed test is recorded in a "Where the removed tests' rules live now"
table in `docs/testing.md`, as sfx-website does, so nothing is dropped silently.

### Build order

| Phase | Work | Proves |
| --- | --- | --- |
| 0 | Register `conformance-suite.v1`, `conformance-manifest.v1`, `conformance-boundaries.v1`, the bridge pair and the profile schema, each with `examples`. Land the authority suite with `closedDirectories` empty | The schemas compile; the authority suite runs once in CI |
| 1 | The driver and five bridges. Convert the 38 mechanic vector files, already one shape, and run them in CI for every target | The topology end to end, on a corpus that is already generic; closes §1.4 |
| 2 | Convert the 40 multi-target documents, deleting each document's runners as its suite goes green on csharp | The bulk of class A |
| 3 | Classes B–E, one rule family at a time (declared-read D-rules, resident delivery, SEJ, execution facts, CLI), each closing its directory under `closedDirectories` | Hand-written code shrinks to the guard register |
| 4 | Classes F and G. Amend the request template §5 ("conformance evidence" becomes a suite document plus a binding entry per target) and the AGENTS.md line "Carry conformance evidence" | The process stops recreating per-language tests |

A contract never lands ahead of the data it requires: a directory joins
`closedDirectories` in the same change that governs its last file.

## 7. Non-goals

- No kernel runtime behavior changes. A vector that exposes a divergence is
  handled under rule 7.
- No new mechanic and no new provider family.
- No estate change. Nothing here touches `sfx-embody`.
- The two limits recorded outside CI (AGENTS.md) stay outside this suite.
- The `SDA native conformance` workflow remains the conformance bar. Its steps
  change, not its meaning.

## 8. The runner topology (ratified 2026-12-02: A)

**A. One driver, one bridge per target (recommended).** `conformance/run.mjs`
owns reading, comparison and observed-contract validation, once. Each target
ships only its bridge. The precedent is `run-mechanic-conformance.mjs`. Costs:
every target's CI step needs Node, which CI already installs, and a failure is
debugged across a process boundary; the answer carries the full request and the
emissions to offset that.

**B. A generic runner per target.** Each target's test framework iterates the
manifest natively. Debugging is idiomatic, but comparison, `$example`
resolution and observed-contract validation are written five times, and java and
go each need a JSON Schema validator. It reproduces, at a smaller size, the
duplication this request removes.

## 9. Exit criteria

- [ ] The five schemas of §3 and the profile schema are registered with
      `examples`; the authority suite runs once in CI and is green.
- [ ] Every JSON document under `conformance/` and `kernel/semantic-authority/`
      is governed by a manifest source, and both are closed directories.
- [ ] Every vector document is a `conformance-suite.v1`; the 43 shapes are gone.
- [ ] CI runs the driver for csharp, node, python, java and go, and the 38
      mechanic suites run in CI.
- [ ] No test file reads a conformance document by name: 0 per-language corpus
      runners.
- [ ] The boundary registry lists the ADR-0016…0020 contracts: 0 orphan schemas.
- [ ] Hand-written test code is only the guard register, each guard with its
      approval date.
- [ ] 0 tests reach an estate or a database; 0 literal `sda-`/`sfx-` identities
      and 0 fabricated digests in test code.
- [ ] `docs/testing.md` holds the rules, the register and the migration ledger;
      the request template §5 and AGENTS.md are amended.
- [ ] Adding a mechanic to all five targets is shown as one suite document plus
      five binding entries, with no test file.

## 10. Progress (2026-12-02, end of day)

Landed on main and green in CI:

- **The machinery.** The contracts of §3, the manifest, the boundary registry,
  the authority suite (183 checks), the driver and a bridge per target. The
  protocol grew only through generic, documented pieces, each held by a
  `protocol-*.v1` suite: document references, `construct`/`factory`/
  `initialize`/`invoke`, byte encodings and results, nested `call` arguments,
  `observe`, per-vector `environment`, declared stub collaborators with
  recorded `calls` and answers by call index, observers with `observed`, the
  cross-collaborator `sequence`, repository `path`s, fresh vector
  `directories`, captured `stream`s, and one value-serialization rule. A
  language's bindings are a bridge document plus one document per family.
- **Suites.** 154 suites. The driver runs 1641 vectors on csharp, 1611 on
  node, 1628 on python, 1634 on java and 613 on go, with no skip and no
  per-target exception: a target that does not embody an operation is
  reported, and every divergence is fixed or ruled in a suite's `decisions`.
  The families converted: the 38 mechanics, observation filter and
  projections, SEJ, the CLI contract and carrier, credential redaction,
  delivery observation, invocation refusals and output, execution facts,
  canonical digests and encoding, execution-graph compilation, symbol table,
  captured records and value cells, the scheduler, overlay, dispatch and
  graph execution, execution patterns and the scenario kernel, declared
  providers, the registry, the declaration cache, the declared-read port and
  delivery lifetime, provider requirements, contract-catalog admission, the
  memory loader, the plan cache, input binding, observation and resident
  bounds, command delivery through the boot seam, the entry, runtime
  configuration, display, and the install parsing and digests.
- **What went.** Per-language test files fell from 231 to 148 and test code
  by about 19,000 lines. Native totals: csharp 252 (from 647), python 391
  (from 869), node 139 + 110, java 355 + 46. Every removed rule is in
  [testing.md §4](testing.md#4-where-the-removed-tests-rules-live-now).
  The unenforced-contract ledger fell from 136 to 115.
- **Defects the suites exposed and the conversion fixed.** These are recorded in
  testing.md. They include: Node ordered canonical graphs by the host locale;
  a cross-kernel identity regex admitted a trailing newline; the go and cpp
  mechanic gaps; leaked provider resources on refusal; testimony members that
  differed by kernel; a stale realized digest; and node's diverging pattern
  resolvers.
- **Rulings** that decide the remaining native tests are in testing.md §3.
  - A test of a violation-ledger surface stays native until its surface
    leaves. Inside a ledgered file, what the entry's exit criteria keep in SDA
    (generic resolver path, envelopes, refusals, contracts) is converted.
  - A test that never ran in CI, or that skips, is removed.

Landed since, also green in CI: protocol wave 3 (gated collaborators and
concurrent steps, injectable clocks and cancellation, instants compared by
form, maps of stubs, kept results and per-step members, stub answers that call
back into the kernel, refusal details, static fields) and the cases it
unblocked, and the kernel parity gaps (the structural validator in python and
csharp, go value-graph cells, catalog admission and memory loader, install
delivery-type parsing, built-in read on csharp and java, the join settlement
envelope, the operations one kernel alone bound).

<<<<<<< Updated upstream
**What was owed is done (2026-12-02).** Every owed suite is promoted and passes on
every target that binds it, the last being `released-credentials-classified-provider`
once the platform-mechanic resolvers took one call shape; KV-001 and KV-002 are
closed. The statement-shaped graph steps are the declared change on the host session
(`declared-step-host-provider.v1`), and the native tests testing.md §4 listed as
owed a vector (provider-binding divergence, the projected-capability references, the
credential pointers and the channel, the carrier observation sink) are vectors. What
stays native is the ledgered surfaces, each until its entry's exit.

Ledgered-surface tests (KV-001 data access and sessions, KV-003/004/005
effects and credential custody, KV-006 process, KV-008 tooling) remain native
by ruling, and leave with their surfaces, when the owed suite naming their
entry is promoted.
=======
1. **CLI invocation contract.** Landed 2026-12-02 as three suites that name the
   corpus and the contract file by reference (the corpus still serves java
   `EntryHarness` and the delivery runners). Remaining in the runners: cross-member
   agreement, transport constants and identity patterns.
2. **Graph symbol table and graph compilation.** Bindable on four and five
   targets; needs an `observe` list of compared members (the compile result
   carries incidental members) and, for the host-invariance vectors, a per-vector
   `environment`.
3. **Canonical encoding.** Needs a byte `result` decoding (`utf-8-text`, `hex`) and
   nested calls, or one JSON-boundary entry per kernel (a cross-language request).
4. **Observed emissions.** A bindings member naming the observer argument, so a
   bridge passes a native sink and answers with what was emitted; then
   `manifest.observed` (testimony, execution facts, nested admission) has
   observations. Emission instants need the clock as a host port.
5. **Declared stub collaborators.** A callable that answers from a declared table
   and records its calls, for the declared-read port, resident delivery, execution
   patterns and the scenario kernel corpus. A consumer already waits on it:
   sfx-api's estate suites (`conformance/suites/sqlserver-*.v1.json`, run with
   `--consumer`, landed 2026-12-02) declare the estate as a strictly ordered
   conversation in each vector's configuration. Their 7 estate vectors fail until
   a bridge can put a declared collaborator behind a provider's connection,
   release it when the vector ends, fail a vector whose conversation is
   incomplete, and hand a read provider its graph context and delivery lifetime.
6. **No guards.** Every candidate is decided in testing.md §3: the harness,
   timeline and credential-channel cases become vectors through units 4 and 5;
   wall-clock budgets are dropped; K030 and the launcher drain stay where the law
   puts them.
>>>>>>> Stashed changes
