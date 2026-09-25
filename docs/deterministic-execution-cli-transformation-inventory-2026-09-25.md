# CLI-1 to CLI-4 transformation inventory and contract set

**Status:** Inventory complete; contracts authored; **STOPPED FOR REVIEW** (no kernel code changed)

**Date:** 2026-09-25

**Baseline:** `3a9a6d9`

**Scope:** the data transformations from physical CLI invocation (CLI-1) through the canonical
execution request admitted by the capability execution graph (CLI-4). B5 and inward are out of
scope. This document is the review gate: it names every transformation, the provider each uses, the
input/output/provider contracts, and whether the contracts can replace the mechanics currently in
code.

---

## 1. The chain

```text
CLI-1 physical invocation      argv, env, stdin bytes
        │  acquisition
        ▼
   CliInvocationRequest        cli-invocation-request.v1 (+ sfx-command-delivery.v1 envelope)
        │  admission
        ▼
   AdmittedInvocation          admitted request, declared vocabulary, operation row offered
        │  resolution
        ▼
   ResolvedCommand             resolved-command.v1 (operation row, options, presentation, reader)
        │  binding
        ▼
 ScenarioExecutionRequest      scenario-execution-request.v1 (+ assembled graph source)
        │
        ▼
 execution graph admission     compile → cell-execution-protocol.v1 (admit-cell-input)
```

---

## 2. Transformation inventory

| # | Transformation | Input | Output | Current code | Provider(s) |
| --- | --- | --- | --- | --- | --- |
| T1 | Acquire physical invocation | argv, env, stdin, `@file`; CLI contract | raw envelope/request | `entry.mjs` `parseCarrierOptions`, `parseCarrier`, `readStandardInput`, `readInput`, `parseJsonInput`, `canonicalInput`, `readEnvelope`, `findProviderAdd` | P1 process/stream floor, P3 contract read |
| T2 | Admit invocation | raw request + envelope + CLI contract | `AdmittedInvocation` | `command-carrier.mjs` `validateDatabaseCommand` (delivery members, request schema), `entry.mjs` `declaredIdentity` | P4 schema admission, P6 identity match |
| T3 | Resolve operation | `AdmittedInvocation` + operation authority | operation key + row | `command-carrier.mjs` `declaredOperation` → contract `resolution.resolveOperation`; `entry.mjs` same | P5 transformation engine, P7 operations read |
| T4 | Admit options | operation row + request | admitted option set or refusal code | `command-carrier.mjs` `validateDatabaseCommand` option checks (`subject`, `query`, `scenario`, `as`, `display`, `inputType`, `observationAltitudes`, `format`, `input`) | P5 transformation engine |
| T5 | Resolve presentation / reader / reading | operation row + request + CLI configuration | format style or named presentation, declared view, reader capability, selected reading | `command-carrier.mjs` `namedPresentationOperation`, `declaredReader`; `invocation-boot.mjs` `deriveReading`, `readCliConfiguration` | P5 transformation engine |
| T6 | Resolve authority bindings | selection (capabilityId, namespaceId, scenarioId) | capability bundle, CLI interface configuration, execution-delivery declaration and target | `command-carrier.mjs` `readSelectedAuthority`, `readExecutionDelivery`, `readCliConfiguration` (imported); `delivery-read.mjs` | P7/P8/P9 declared reads |
| T7 | Bind admission input | declared CLI input mapping (`contract`, `path`, `fields`), raw input, inputType, contract catalog | canonical contract-shaped input | `invocation-boot.mjs` `buildCanonicalInput`, `setInputPath`, `contractCatalog`, `admitCanonicalInput`, `bindJsonInput`, `canonicalInputValue` | P4 schema admission, P5 transformation engine, **P11 bind-path (missing)** |
| T8 | Assemble execution request | resolved command + bindings + bound input + graph source | `ScenarioExecutionRequest` + graph source | `command-carrier.mjs` selection and graph-source assembly (`executeDatabaseCommand` preamble) | P5 transformation engine, P10 graph execution |
| T6b | Build reader/presentation input | operation row (`subjectField`, projections), admitted options, selected subject | declared read input | `command-carrier.mjs` `declaredReaderInput`, `applyInputProjection` | P5 transformation engine |
| T7b | Build testimony request | contract id, subject, scenario, testimony, plan | declared request payload | `command-carrier.mjs` `executedTestimonyRequest` | P5 transformation engine |

---

## 3. Provider inventory

| # | Provider | Role | Provider contract | Status |
| --- | --- | --- | --- | --- |
| P1 | Process/stream floor | argv, env, stdin, stdout, `@file` read | physical; resolver host boundary | resolver floor |
| P2 | Clock/identity | `observedAt`, execution ids | declared effect context; provider-resolved, natively bound | provider (not a resolver floor) |
| P3 | CLI contract authority read | `provider-authority` read of `sda-kernel-cli-invocation-contract.v1` | `declared-read-request.v1` / `declared-read-result.v1` (**authored**) | consumed |
| P4 | Schema admission | admit value against declared JSON Schema | `schema-admission-request.v1` / `schema-admission-outcome.v1` (**authored**) | consumed (Ajv); declared mechanic `evaluate-bounded-schema` |
| P5 | Transformation engine | evaluate declared expression over a scope | expression governed by `semantic-transformation-authority.schema.json`; mechanics by `semantic-value-mechanics.authority.v1.json` | consumed (`evaluateExpression`) |
| P6 | Identity match | subject identity per object | declared pattern + `matches` mechanic | consumed (`RegExp` in `declaredIdentity`) |
| P7 | Operations authority read | `provider-authority` read of `sda-kernel-command-operations.v1` | `declared-read-request.v1` / `declared-read-result.v1` (**authored**) | consumed |
| P8 | Capability authority read | `capability-authority` bundle (graph source, closures) | `declared-read-request.v1` / `declared-read-result.v1` + `capability-interface-authority.v1` (CLI projection) | consumed; contracts authored |
| P9 | Execution delivery read | execution capability id, `requestExpression`, `resultExpression`, default target | `declared-read-request.v1` / `declared-read-result.v1` (**authored**) | consumed |
| P10 | Graph execution | compile and run a declared graph from a request | `run-declared-graph` declared capability (`requestExpression`, `resultExpression`) | consumed; request/result contract owed |
| P11 | Bind path | write a value at a dotted path, reject prototype-pollution segments | `bind-path-input.v1` / `bind-path-outcome.v1`; `conformance/execution-graph/mechanics/bind-path.v1` | contracts and vectors authored; embodiment pending (Node first) |

---

## 4. Contract inventory

**Input contracts (exist):**

| Contract | Authority | Used by |
| --- | --- | --- |
| `cli-invocation-request.v1` | `kernel/schemas/cli-invocation-request.v1.schema.json` | T2 |
| `cli-invocation-contract.v1` | `kernel/contracts/cli/cli-invocation-contract.v1.json` (+ schema) | T1–T5, T7 |
| `sda-kernel-command-operations.v1` | `kernel/schemas/sda-kernel-command-operations.v1.schema.json` | T3, T4 |
| `sfx-command-delivery.v1` | contract member + `command-envelope.sej.v1.json` | T1, T2 |
| capability CLI input contract | per-capability interface authority (estate) | T7 |

**Output contracts (authored 2026-09-25):**

| Contract | Authority | Replaces |
| --- | --- | --- |
| `resolved-command.v1` | `kernel/schemas/resolved-command.v1.schema.json` | T3/T4/T5 output shape (operation row, execution class, admitted options, presentation, reader) |
| `scenario-execution-request.v1` | `kernel/schemas/scenario-execution-request.v1.schema.json` | T8 output shape consumed by graph admission |

**Provider contracts (authored 2026-09-25):**

| Contract | Authority | Provider |
| --- | --- | --- |
| `declared-read-request.v1` / `declared-read-result.v1` | `kernel/schemas/declared-read-request.v1.schema.json`, `kernel/schemas/declared-read-result.v1.schema.json` | P3, P7, P9 |
| `schema-admission-request.v1` / `schema-admission-outcome.v1` | `kernel/schemas/schema-admission-request.v1.schema.json`, `kernel/schemas/schema-admission-outcome.v1.schema.json` | P4 |
| `bind-path-input.v1` / `bind-path-outcome.v1` | `kernel/schemas/bind-path-input.v1.schema.json`, `kernel/schemas/bind-path-outcome.v1.schema.json` | P11 |
| `capability-interface-authority.v1` | `kernel/schemas/capability-interface-authority.v1.schema.json` | P8 CLI projection |

**Provider contracts still owned elsewhere:** P10 graph execution request/result (platform
capability catalog, estate-owned). Mechanic input/outcome schemas are declared by the mechanics
authority contract IDs; per-mechanic schemas are authored where the CLI path consumes them.

---

## 5. Code-to-contract feasibility matrix

Every reducible block from the observer ledger, against the contract that would replace it.

| Code block (Node) | Replaced by | Required contract / provider | Verdict |
| --- | --- | --- | --- |
| `entry.mjs` `parseCarrier` option assembly, altitude/input-type/identity checks | declared request schema + contract vocabularies + P5/P6 | `cli-invocation-request.v1`, `cli-invocation-contract.v1` | **REPLACEABLE** (partly landed) |
| `command-carrier.mjs` `declaredOperation` scan | `resolution.resolveOperation` (landed) | contract `resolution` + P5 | **REPLACED** |
| `command-carrier.mjs` option `if` chain | declared predicate expressions | `resolved-command.v1` + P5; needs boolean conjunction convention (see §6) | **REPLACEABLE**, decision needed |
| `command-carrier.mjs` `namedPresentationOperation`, `declaredReader` | declared selection expressions | `resolved-command.v1` presentation/reader + P5 | **REPLACEABLE** |
| `invocation-boot.mjs` `deriveReading` | declared `find`/`every` selection | `resolved-command.v1` (reading) + P5 | **REPLACEABLE** |
| `command-carrier.mjs` `readCliConfiguration` record scan | declared interface observation (read result mapping) | `capability-interface-authority.v1` + declared-read contracts | **REPLACEABLE** (contract authored; fallback deletion is an estate/read step) |
| `command-carrier.mjs` `declaredReaderInput`, `applyInputProjection` | declared composition (`object-from-entries`, `merge`, `path`) | `resolved-command.v1` options + per-operation `readerInputProjection` | **REPLACEABLE** |
| `command-carrier.mjs` `executedTestimonyRequest` | declared composition (`object`, `path`, `literal`, `map`) | capability request contract (estate) + P5 | **REPLACEABLE** |
| `invocation-boot.mjs` `buildCanonicalInput`, `setInputPath`, `bindJsonInput`, `canonicalInputValue` | declared binding transformation | capability CLI input mapping + P4 + P5 + P11 `bind-path` (contracts and vectors authored) | **SPECIFIED**; replacement pending embodiment (Node first) or compiler-emitted static expressions |
| `command-carrier.mjs` selection + graph-source assembly | declared assembly of `ScenarioExecutionRequest` | `scenario-execution-request.v1` + graph source | **REPLACEABLE** once T7 lands |
| `delivery-read.mjs` `readExecutionDelivery` | declared read | P9 + declared-read contracts | **REPLACEABLE** (contract authored) |

**Conclusion:** every reducible block now has a contract or a specified mechanic. No code block is
blocked on a missing artifact; the remaining choices are implementation routes (embody `bind-path`
vs compiler-emitted expressions) and estate-read adoption.

---

## 6. Decisions requested at review

1. **Input binding route (T7):** the `bind-path` contracts and vectors are authored. Choose either to
   embody the declared mechanic (Node first, then C#/Python/Java/Go) or to lower each capability's
   declared mapping into a static expression at admission (compiler-emitted; existing ops only).
   Both routes now have their artifacts; the choice is cost and ownership.
2. **Boolean conjunction convention (blocks T4):** the declared op set has no `and`/`or`. Options:
   add declared `and`/`or`/`not` ops (schema + vectors + five embodiments), or use the existing
   `structural-equals` over an evaluated condition array (as `resolution.resolveOperation` does).
   Recommendation: adopt the array convention first; add ops only if a second consumer needs them.
3. **Provider contract ownership:** confirm `declared-read-*` and `schema-admission-*` as kernel
   schemas, and name the owner of the P8 bundle shape and the P10 graph execution request/result.
4. **Admitted-invocation output shape:** confirm that CLI-2's output needs no distinct schema (it is
   `cli-invocation-request.v1` plus an admission disposition), or request one.
5. **`bind-path` conformance reference:** resolved — `conformance/execution-graph/mechanics/bind-path.v1`
   now exists and is the specification every target must satisfy.

No kernel code is changed in this turn. On approval of decisions 1–3, the next turn replaces T4, T5,
T6b, T7b and T8 (all REPLACEABLE), then T7 and the CLI-configuration read per the chosen route.
