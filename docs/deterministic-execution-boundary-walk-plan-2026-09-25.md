# Deterministic execution: boundary-walk plan and pattern playbook

**Status:** Proposed for architecture-team review

**Date:** 2026-09-25

**Baseline inspected:** `bb052a4a3392ab0b59c38ce3cf938e7335ac3ea3` (working tree; `docs/deterministic-execution.md` and `docs/deterministic-execution-observability.md` are untracked)

**Target model:** [deterministic-execution.md](deterministic-execution.md)

**In-flight constraints:** Wave F owns canonical encoding and symbol-table conformance in the
`sda-wt-f0` / `sda-wt-f1` worktrees (`docs/handoff/sidefx-protocol-layer-wave-f/wave-f-brief.md`).
The main checkout is read-only to those lanes; this plan touches none of their surfaces. The walk
does not wait on Wave 2 of [next-wave-focus.md](next-wave-focus.md) or on the observability
subsystem: per [deterministic-execution-observability.md](deterministic-execution-observability.md),
the human (plus tests, diffs, and the ledger) is the observability layer until B1–B7 are clean, and
formal observation projection is deliberately cleaned at B8 against stable canonical shapes.

---

## 1. Executive answer

The transformation is already half-built. The kernel executes declared authority today: command
vocabulary is a database row, output and timing are SEJ bundles, display is a declared document,
mechanics are registered data, graph topology is declared, and the public API is an authority file.
What remains is bounded and already inventoried: a recorded Class C surface of **49 files / 11,913
lines** inside the declared resolver boundaries, each with a named successor, in
`governance/resolver-class-c-baseline.policy.v1.json`.

Getting started does not require a redesign. It requires four things:

1. **Make the ledger true again.** The classifier is archived (K029–K031 enforcement is
   documentation-only) and 20 of 49 recorded files now exceed their recorded ceilings.
2. **Declare each resolver boundary in its binding.** No binding declares one today.
3. **Walk the invocation path outside-in, one boundary at a time**, using one classification
   taxonomy, one boundary card, and one proof recipe.
4. **Delete each displaced native body on promotion and record the ledger reduction.** More JSON
   without deleting native policy is not progress.

The first turn is concrete and data-driven: author the CLI invocation contract (request schema plus
contract instance), drive the entry path from it, delete the hard-coded vocabularies, and prove
identical behavior (§10). It needs none of the surrounding machinery.

The first boundary is the CLI. The last is observability/evidence, and it is deliberately last:
cleaning it earlier would instrument mechanics that B1–B7 are about to delete. Every boundary has
the same four-part shape (contract in, declared movement, contract out, native mechanic), so the
walk is repeatable and can be parallelized by boundary and by language. The walk's proof is
human-observed and corpus-backed parity — same admitted input, same intended result, fewer native
decisions, displaced code deleted — not new telemetry.

---

## 2. The law this plan enforces

The distinction from the target model:

> **Schema governs admissible shape. Declared transformations govern deterministic reshaping.
> Language resolvers perform only the irreducible native mechanics required to interpret those
> declarations.** (`docs/deterministic-execution.md:1-7`)

The boundary law:

> Every state crossing a semantic boundary must be contract-addressable. Every deterministic
> movement between states must be authority-addressable. Every physical effect must be
> provider-addressable. Every hand-authored executable body must be justifiable as an irreducible
> language resolver. (`docs/deterministic-execution.md:395-419`)

The repository law already in force, ADR-0013 §3: projection, CLI, compatibility,
document-generation, and capability-scenario tooling **are not resolver bodies** and must be
projected (`docs/decisions/0013-hand-authored-surface-is-language-resolvers-only.md:48-53`). The
transistor model states the same binary: declared authority (1) or admitted resolver boundary (0);
no third place (`docs/transistor-model.md:31-57`, `:531-545`).

### 2.1 The six destination classes

Every executable decision is asked one question — **why is this code?** — and sorted into one of
six destinations. This is the classification the entire walk uses, at every boundary, in every
language.

| Class | Test question | Destination | Existing repository home |
| --- | --- | --- | --- |
| CONTRACT | May this state exist? | JSON Schema / admitted contract | `kernel/schemas/`, `interfaces/` |
| TRANSFORMATION | Does this deterministically map admitted state A to state B? | SEJ authority + profile + bundle | `kernel/semantic-authority/consumer/*.sej.*.json` |
| SELECTION | Does this choose a declared route or variant from data? | transition / graph edge / dispatch authority | `semantic-execution-graph.*`, `graph-dispatch-policy.sej.bundle.v1.json` |
| EFFECT | Does this cross a physical boundary? | declared port + provider binding | `*-mechanic-registry.authority.v1.json`, providers |
| NATIVE MECHANIC | Must a programming language physically implement this primitive? | language resolver floor | `docs/transistor-model.md:202-224` |
| NONE OF THE ABOVE | none of the above | technical debt: relocate, then delete | `governance/resolver-class-c-baseline.policy.v1.json` |

The walk's unit of account is a **classified decision**, not a line of code. A branch site, a
normalization site, an object-shaping site, a capability-dispatch site, and a literal that names
meaning are each one decision. The ledger's line counts bound the surface; the decision counts show
whether meaning moved.

---

## 3. What is already deterministic (recorded inventory)

This is not a greenfield refactor. The following are real, in-repo declarations consumed by real
interpreter code at the pinned baseline.

| Declaration kind | Authority | Consumed by |
| --- | --- | --- |
| Command vocabulary, options, readers, views, formats, execution class | DB row `sda-kernel-command-operations.v1` | `languages/typescript/src/kernel/bootstrap/command-carrier.mjs:18-19,46-58` |
| Delivery envelope | `kernel/semantic-authority/consumer/command-envelope.sej.v1.json` + bundle | three acceptance hosts (pilot) |
| Output policy | `command-output.sej.bundle.v1.json` | `command-output.mjs:6-15` |
| Timing policy and rendering | `command-timing.sej.bundle.v1.json` | `command-timeline.mjs:10-18` |
| Display document | `kernel/semantic-authority/consumer/display-presentation.seed.v1.json` | generic block emitter `display-output.mjs:50-91` |
| Mechanic registry per language | `kernel/semantic-authority/consumer/{node,python,csharp,java,go,cpp}-mechanic-registry.authority.v1.json` | `languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs:20-53` |
| Execution topology / cell protocol | `semantic-execution-graph.*`, `cell-execution-protocol.v1.json` | graph schedulers in five languages |
| Dispatch policy (concurrency) | `graph-dispatch-policy.sej.bundle.v1.json` | `graph-dispatch-policy.mjs:9-30` |
| Boot data access (ground read + declared reads) | `sda-kernel-boot-data-access-authority.v1` | `data-access.mjs`, `data_access.py`, `DataAccess.cs` |
| Public interface authority | `interfaces/sda-api/sda-api-v1.authority.json` | `services/sda-api/src/authority.ts:22-79` |
| Observation telemetry allowlist, shapes, budgets | `scenario-execution.telemetry-authority.json` | observation filters in five languages |
| Acceptance decision body | shared `sfx-kernel-acceptance-suite` SEJ body | Node, C#, Python acceptance hosts; Java and Go pure resolution (pilot) |

The "CLI decides what a capability means" list in `docs/deterministic-execution.md:135-147` is
therefore mostly already retired. What remains is concentrated exactly at the edges: physical
argument acquisition, identity and pattern checks, host-layer literals, special cases, and the
observation/evidence boundary.

---

## 4. Findings: what is missing or obstructing (pinned to the baseline)

### F1. The debt ledger is dark — and already exceeded

`governance/resolver-class-c-baseline.policy.v1.json` recorded **49 files / 11,913 lines** at
revision `d366010` (2026-09-20), ceiling equal to baseline, `amendments: []`. At the inspected
baseline, the same 49 files measure **13,235 lines**: **+1,322 (+11.1%)**; **20 of 49 files exceed
their recorded ceilings**, 4 have reduced, 25 are unchanged. Growth is concentrated at the first
boundaries of this walk:

| File | Recorded | Now | Delta | Classification |
| --- | ---: | ---: | ---: | --- |
| `languages/python/src/scenario_kernel/kernel/bootstrap/observation.py` | 122 | 360 | +238 | rendering |
| `languages/csharp/src/ScenarioKernel/bootstrap/KernelObservation.cs` | 105 | 331 | +226 | rendering |
| `languages/csharp/src/ScenarioKernel/bootstrap/InvocationBoot.cs` | 578 | 777 | +199 | dto-stitching |
| `languages/typescript/src/kernel/bootstrap/command-carrier.mjs` | 619 | 806 | +187 | dto-stitching |
| `languages/typescript/src/kernel/bootstrap/invocation-boot.mjs` | 184 | 273 | +89 | dto-stitching |
| `languages/python/src/scenario_kernel/kernel/bootstrap/entry.py` | 649 | 736 | +87 | orchestration |
| `languages/typescript/src/kernel/bootstrap/entry.mjs` | 410 | 496 | +86 | orchestration |
| `languages/csharp/src/ScenarioKernel/bootstrap/KernelEntry.cs` | 710 | 787 | +77 | orchestration |

Method note: current lines counted with the policy's stated definition (line terminators; trailing
newline terminates the last line) and spot-checked against three recorded entries at `d366010`, so
the delta is real under the policy's own measure. The growth includes landed Wave 1 / observation
work; that is not the finding. The finding is procedural: K032 permits an upward move only through
a recorded amendment naming the successor and revisit trigger, and no amendment was recorded, so
the ledger no longer describes the boundary. `governance/workspace/k029-k031-enforcement-disposition.v1.json`
records K029–K031 as **DOCUMENTATION_ONLY / enforcement REMOVED**, and the K032 classifier names the
archived `tools/src/consumer-projection/proof/mechanical-sterility-evaluator.ts`, which no longer
exists (ADR-0015 removed the tooling tree).

### F2. No binding declares a resolver boundary

ADR-0013 §3 requires each admitted language binding to declare its resolver boundary. None of the
six bindings does; `languages/typescript/binding/scenario-kernel-node.binding.json` is a
representative (only `projectReferences`, lines 16-23). K029 therefore infers the boundary from
`projectReferences.kernel` plus the admitted mechanic-provider root — an inference, not a
declaration. The C++ binding points at a projected directory (`languages/cpp/generated/execution`),
which the transistor model already flags as ambiguous (G10).

### F3. The front door is broken

`README.md:135-149` instructs `npm run test:all`, `npm run sda -- capability-catalog`, and three
more scripts. There is **no root `package.json`**; it was deleted with the hand-authored tooling
tree (ADR-0015). The commands and the catalog path in the README do not exist. A new participant
following the repository's own entry point cannot get started.

### F4. Destination authorities owed at the CLI boundary

Several host literals have no declared home yet. They are each one decision and each is a small
authority admission, not a code change:

- `requestFields` literal — `command-carrier.mjs:65` (`docs/cli-parity-api-surface-plan-2026-09-20.md:205`
  already prescribes replacing the three `requestFields` literals with schema validation).
- `DECLARED_FORMAT_STYLES` — `command-carrier.mjs:70`.
- The resolver-0 command list and `provider add` interception — `entry.mjs:374-386`.
- `PROVIDER_ADD_VALUE_OPTIONS` and option special cases — `entry.mjs:284-295`.
- Observation altitudes, input types, identity patterns, default timeout — `entry.mjs:16-26`.
- Default execution class and hardcoded kernel capability ids (`run-declared-graph`,
  `read-observation-projection`) — `command-carrier.mjs:484,558,665,721,732,769`.
- Host literals: delivery key `database-memory` and `kernel-host.json` (`estate.ts:43,54`), fixed
  scope list (`auth.ts:4-12`), env defaults (`config.ts:42-53`), the `object=capability,
  operation=observe` admission (`server.ts:139`), wire prefixes (`observation.ts:1-2`).

### F5. The observability boundary carries recorded defects

The boundary from invocation to observability is the *last* boundary of the walk, and it already
has a recorded defect list. Under the observation doctrine in §5 these are deliberately deferred to
B8: fixing them first would instrument mechanics that B1–B7 are about to delete. The defects are
B8's input, not the walk's gate: evidence members still pass the kernel filter
(`docs/dynamic-execution-graph-trace-plan-review-2026-09-23.md` §14 item 4,
§15.1); kernel 64 KB vs host 4 KB budget mismatch;
retention can present a partial execution as complete (`docs/next-wave-focus.md:79-128`); domain
failures can exit 0 while the lane says `completed`
(`docs/observability-capability-coverage-2026-09-21/run-findings.md:97-105`). Two laws from prior
work govern any change here: **the observation profile determines what testimony is projected, not
what execution occurs**
(`docs/deterministic improvement that crosses the observability-telemetry boundary.md:442-456`), and
**every turn ends with a new or improved output shape crossing the observability boundary** — internal
tables, encoders, resolvers, schemas, and migrations are not completion (`:474-533`).

### F6. The classification instrument is archived

K032's classifier no longer exists in the repository, and ADR-0015 forbids simply restoring the
hand-authored tooling tree. The walk needs a measurement decision before it can claim burn-down
(see §10, parallel hygiene).

---

## 5. Observation doctrine for the walk (human-first, projection at B8)

Source: [deterministic-execution-observability.md](deterministic-execution-observability.md). This
section supersedes any reading of the walk that would pull the formal observability subsystem
forward.

### 5.1 Two meanings of "observable"

- **Refactoring observability** — what the walk needs now. The human, plus tests, diffs, execution
  output, and the K032 ledger, observes that a boundary lost native decisions and lines while the
  same admitted input produced the same intended result, and that displaced code was deleted. No
  telemetry architecture is required to know this.
- **Production telemetry observability** — the observation-projection subsystem, deliberately
  deferred to B8, after B1–B7 have left stable canonical shapes to project. A dedicated
  observability gate (O0) before the walk is retracted: it would force instrumentation of mechanics
  about to be deleted.

```text
B1 → B2 → B3 → B4 → B5 → B6 → B7     clean; prove output parity; human observes reduction
                                │
                                ▼
                               B8      clean observability against stable canonical shapes
```

Every earlier slice makes B8 easier; none waits on it.

### 5.2 The human is the observability layer

For the first walk, the evidence at each boundary is a before/after observation (illustrative):

```text
BOUNDARY B1

Before:  native decisions      17
         native lines          806

After:   declared decisions    13
         native decisions       4
         native lines          241

Input corpus:   same
Output corpus:  same
Disposition:    BEHAVIOR PRESERVED
```

That is sufficient to move inward. The boundary pattern card (§6.2) records it, and the ledger
reduction is the burn-down.

### 5.3 Three mandatory questions per boundary

For now every boundary answers only:

```text
1. What comes in?                        → schema
2. What deterministically transforms it? → declared execution
3. What comes out?                       → schema
```

Then one development proof — **does the same admitted input still produce the same intended
result?** — then delete the displaced code. The six-class classification in §2.1 is the fuller
instrument for the decisions inside those questions; it is not a second process.

### 5.4 Observability becomes projection

Cleaning B1–B7 accumulates the canonical state vocabulary that B8 will consume. The named states
below are proposed and must be admitted through normal schema admission, reusing existing contracts
(`execution-request.schema.json`, `scenario-execution.schema.json`) where they already exist:

```text
B1  CliInvocationRequest
B2  AdmittedInvocation
B3  ResolvedCommand / ResolvedExecutionAuthority
B4  ScenarioExecutionRequest
B5  provider invocation (effect crossing)
B6  ExecutionResult
B7  AdmittedOutcome / DeliveredResult
```

B8 then does not ask "what should be instrumented in this code?" It asks **which already-defined
states and transitions an observation profile wants to reveal** — semantic, execution, or protocol
views over the same governed circuit. The profile law still holds: the profile determines what
testimony is projected, not what execution occurs.

Native mechanics remain for timestamping, correlation IDs, testimony emission, evidence
storage/reference, stream writes, and budget enforcement. They become *stupid mechanics*: they
carry facts and enforce bounds; they decide nothing about execution meaning.

---

## 6. The boundary pattern (the repeatable unit)

### 6.1 The cell

Every boundary in the invocation-to-observability chain reduces to the same cell:

```text
┌──────────────────────────────────────────────┐
│ BOUNDARY                                     │
│                                              │
│  input state  ──▶  input contract            │
│  admitted movement: declared map/select/     │
│                     invoke (or event)        │
│  output contract ◀──  output state           │
│  physical effect ──▶ port / provider binding │
│  native mechanic ──▶ language resolver floor │
└──────────────────────────────────────────────┘
```

Cells compose because the output contract of A is the admitted input contract of B:

```text
Contract A → Cell A → Contract B → Cell B → Contract C → Cell C → Contract D
```

This composition law is what makes the walk scale: you stop reading control flow and start
connecting valid states.

### 6.2 The boundary pattern card

One card per boundary, per language. The card is the work order; it is also the receipt. Fill it in
before touching code and close it only when the debt column reads zero and the ledger is updated.

```text
BOUNDARY PATTERN CARD
─────────────────────────────────────────────────────────────
Boundary:                 <name, e.g. B1 physical CLI invocation>
Language / files:         <paths with line refs>
Revision:                 <commit>

Input state:              <what physically arrives>
Input contract:           <declared identity or OWED>
Admitted movement:        <declared transformation / selection / graph>
Output contract:          <declared identity or OWED>
Physical effects:         <ports + provider bindings>
Native mechanics kept:    <the irreducible floor only>
Starting output shape:    <the shape that crosses this boundary today>
Ending output shape:      <the shape that crosses it after the slice>

Decisions classified:
  CONTRACT:        n   (destination)
  TRANSFORMATION:  n   (destination)
  SELECTION:       n   (destination)
  EFFECT:          n   (destination)
  NATIVE MECHANIC: n   (justification)
  TECHNICAL DEBT:  n   <list each with destination authority>

Decisions before → after:    native n → n   declared n → n
Native lines before → after: n → n

Successor authority:      <named, matching the K032 ledger successor>
Proof:                    <same admitted input corpus; same output corpus;
                           digest/behavior parity; denial cases;
                           disposition = BEHAVIOR PRESERVED>
Deletion:                 <what was removed>
Ledger update:            <file / lines before → after>
```

### 6.3 Recognition heuristics

The "why is this code?" question, in the field:

| What you see | Ask | If the answer is | Destination |
| --- | --- | --- | --- |
| `parseArgs`-style option switch; hand-rolled positional grammar | Is the vocabulary a closed set known at runtime? | yes | declared command operations / input contract |
| `if (mode === ...)` chain over modes | Do the modes have names a declaration could carry? | yes | declared operation rows / lifecycle graph |
| Fixed stage sequence (`prepare, dry-run, preflight, install, verify`) | Is the order semantic? | yes | declared lifecycle graph |
| Hardcoded capability-id or delivery-key string | Does it name a capability or binding? | yes | binding / authority row |
| Regex for identity/locale/key shape | Is this admissible shape? | yes | schema (`pattern`, `format`) |
| Null guard, DTO validation, property copying, defaults | contract / transformation | yes | schema / declared map |
| `switch` on outcome/status | selection from admitted data | yes | declared variant / edge |
| `for`/`map`/`filter` over admitted data | collection mechanic | yes | declared map/filter/aggregate |
| HTTP/SQL/file/network call | physical effect | yes | provider port |
| retry/backoff/timeout/circuit breaker | execution policy | yes | declared policy |
| Key-preserving truncation, budget arithmetic | Is this policy already declared? | yes → delete the host restatement | declared observability contract |
| Per-capability branch, special case, or formatter | identity resolution / projection | yes | authority / declared delivery |

### 6.4 Anti-patterns (recognize and refuse)

- **Moving the entry point without moving the meaning.** An operation named
  `evaluate-kernel-acceptance` that calls the old evaluator has moved an address, not authority
  (`docs/semantic-executable-json-migration-plan-2026-09-19.md:391-395`).
- **Relocating code under the resolver boundary** and calling it progress.
- **Generating JSON without retiring native policy.** "More admitted authority with unchanged
  duplication fails the test" (`:368-373`).
- **A new abstraction that itself decides.** If the new component branches/selects/fallbacks, it
  must be classified before it is built; otherwise it is new debt with better marketing.
- **A new hand-authored measurement platform** built before any behavior moves. Instrumentation is
  itself a projection/capability obligation, not a bootstrap exception.
- **The self-certifying loop.** A candidate cannot change the verifier, fixtures, approval rules,
  or expected results used to admit itself (`:322-357`).
- **Evidence on the experience lane.** Evidence and receipts must not travel through the same
  interface/port as outcomes/experience; heavy data lives behind references
  (`docs/dynamic-execution-graph-trace-plan-review-2026-09-23.md:385-399`).

---

## 7. The invocation-to-observability boundary map

Boundary order is outside-in. One boundary per slice; do not skip inward until the outer card
closes. "Destination" names the authority that should own the decisions; "owed" means the authority
does not exist yet and must be admitted first.

### B1 — Physical CLI invocation

- **Surface:** `languages/typescript/src/kernel/bootstrap/entry.mjs:120-218` (`parseArgs` options,
  positional grammar), `:302-365` (`executeKernelCommand`), `:367-483` (`runKernelEntry`);
  `languages/csharp/src/ScenarioKernel/bootstrap/KernelEntry.cs`; `.../entry.py`.
- **Destination:** the CLI invocation contract (`cli-invocation-request.v1` +
  `cli-invocation-contract.v1`, §10) over the declared command operations row; resolver-0 ground
  facts (resolver installation, provider add) become declared operations, not host branches.
- **Native floor retained:** OS argv/env acquisition, process exit, stream write.
- **First move:** the C1–C5 contract turn in §10 — author the contract, drive the carriers from it,
  delete the literals, prove parity. The resolver-0 command list follows once the install lifecycle
  graph is declared.
- **K032 successor for `entry.mjs`:** "declared command carrier graph (`execution-pattern.v1`
  sequence/selection/broadcast/failure) resolved by the admitted pattern interpreter" — note that
  moving literals is only the first stage; the end state is the declared graph.

### B2 — Invocation admission and binding

- **Surface:** envelope construction and identity/regex checks (`entry.mjs:16-26,425-438`),
  `invocation-boot.mjs`, `InvocationBoot.cs`, `invocation_boot.py`.
- **Destination:** invocation contract + SEJ envelope projection; identity admission is schema,
  not host regex.
- **Native floor retained:** clock and process facts via declared effect ports.
- **K032 successor:** admitted SEJ envelope projection executed by the shared transformation
  engine.

### B3 — Command resolution and validation

- **Surface:** `command-carrier.mjs:46-58` (operation load), `:189-243` (validation), `:484`
  (execution class), `:65,70` (literals); `CommandCarrier.cs`; `command_carrier.py`.
- **Destination:** the database row already owns vocabulary; the remaining literals
  (`requestFields`, format styles, default class, kernel capability ids) move to the operation
  schema/rows.
- **Native floor retained:** the pinned DB read session and the declared-read provider.

### B4 — Declared graph execution

- **Surface:** `declared-operation-carrier.mjs`, `admitted-consumer-platform.mjs:108-127,155-321`,
  `scheduler.js`, and equivalents.
- **Destination:** already declared (graph + mechanic registry). The boundary's debt is the
  hand-authored composition in the carriers, whose K032 successor is
  `declared-change-conveyor.v1` / declared graphs.
- **Native floor retained:** scheduler, token dispatch, pattern resolvers, schema admission.

### B5 — Effect crossing

- **Surface:** provider modules (HTTP, filesystem, credentials, LLM, artifact store, repository
  observation, etc.), `governed_effect_ports`.
- **Destination:** port declarations + mechanic registry + provider bindings (already declared).
  Provider bodies are admitted primitive surface for now; any provider that branches on domain
  meaning is debt.
- **Native floor retained:** the physical primitive only.

### B6 — Outcome classification and disposition

- **Surface:** `disposition-resolver.ts` / `DispositionResolver.cs` / `disposition_resolver.py`,
  delivery-phase emission in the carrier.
- **Destination:** outcome contract + declared disposition authority. Disposition sets are already
  schema enums; delivery-phase classification is currently host code.
- **Native floor retained:** value classification primitive.

### B7 — Output projection and delivery

- **Surface:** `display-output.mjs:8,50-91,137-155`, `DisplayOutput.cs`, `display_output.py`,
  command-output SEJ.
- **Destination:** `command-output.sej.bundle.v1.json` + display-presentation profile. The
  declared display already drives labels; the remaining debt is the generic emitter's block-type
  switch and hardcoded glyphs.
- **Native floor retained:** stdout/stderr write and terminal encoding.

### B8 — Observation projection (last, by design)

- **Surface:** `command-carrier.mjs:307-429` filter, `entry.mjs:409-423` emitter,
  `KernelObservation.cs:129-277`, `observation.py:145-325`.
- **Destination:** `read-observation-telemetry-authority` + the observation-filter corpus
  (`conformance/corpus/kernel/observation-filter.v1.json`). Allowlist, shapes, budgets, and
  payload-ref rules are declared; the filter arithmetic is the boundary's native interpreter.
- **Sequencing:** do not start B8 before B1–B7 are clean (§5). By then B8 projects the canonical
  states those boundaries established rather than inferring meaning from implementation.
- **Defects to close here:** evidence/experience lane split at the kernel, budget reconciliation,
  honest retention, and profile selection over canonical states (F5, §5.4).

### B9 — Host ingestion and transport

- **Surface:** `services/sda-api/src/observation.ts`, `buffer.ts:82-111,156-190`,
  `supervisor.ts`, `server.ts:57-112`, `authority.ts`.
- **Destination:** `interfaces/sda-api/sda-api-v1.authority.json` (lane rules already declared).
  The route table, wire prefixes, submission-member list, and scope list are still host literals.
- **Native floor retained:** process spawn, HTTP server/client, stream framing.

### B10 — Evidence and reference

- **Surface:** `buffer.ts` evidence refs, `types.ts`, evidence resolver (stub).
- **Destination:** the declared evidence-reference contract (`ref,digest,mediaType,size,producer`)
  plus an admitted evidence storage provider. Today every resolution returns 501
  `EVIDENCE_PROVIDER_NOT_CONFIGURED`; there is no durable registry.
- **Native floor retained:** digest computation and storage I/O.

### B11 — Presentation and experience

- **Surface:** UI runtimes, `consumer-ui-authority`, circuit view, React/WPF/Avalonia/AppKit/
  WinUI/SwiftUI/Compose presentation providers.
- **Destination:** declared UI authority and presentation profiles; the circuit-view work already
  demonstrates a generic renderer lighting capabilities with zero per-capability code.
- **Native floor retained:** framework rendering primitives.

---

## 8. Scaling the walk (patterns that generalize)

The pattern scales because every boundary produces and consumes the same artifacts: a boundary
card, a classified-decision inventory, a named successor authority, a proof corpus, a deletion, and
a ledger delta.

```text
                  ONE PATTERN, EVERY BOUNDARY

  classify ──▶ declare ──▶ prove ──▶ delete ──▶ ledger
     ▲                                              │
     └──────────── next boundary inward ◀───────────┘
```

### 8.1 Scaling rules

- **R1 — Outside-in, one boundary per slice.** The outer contract is the proof harness for the
  inner boundary; do not descend before the outer card closes.
- **R2 — Parallelize by authorization boundary, not habit.** Shared semantic law fans out to all
  applicable languages; a target-specific physical defect gets one target owner; a host defect gets
  one host owner; rows-only authority changes get one estate author; docs/tooling gets one bounded
  owner (`docs/next-wave-focus.md:338-379`).
- **R3 — If a decision would repeat in every language, it must be authority.** The decisive metric
  is how many subsequent behavior changes require **zero resolver changes**
  (`docs/semantic-executable-json-migration-plan-2026-09-19.md:436-442`).
- **R4 — If a literal names meaning, it must be a reference.** Capability ids, field names, status
  labels, delivery keys, and scope names are references to authority, never literals in a body
  (K031 proposed law; `docs/kernel-domain-leakage-remediation-strategy-2026-09-19.md:32-36`).
- **R5 — Delete on promotion.** A slice is complete when the superseded native body is gone and
  the ledger line count has moved down, not when a declaration was added.
- **R6 — The candidate cannot own its verifier.** Pin the previously admitted proof route; a
  changed candidate needs new evidence (`docs/semantic-executable-json-migration-plan-2026-09-19.md:322-357`).
- **R7 — Every turn ends with a crossing output shape.** Name the starting shape, the ending shape,
  and the proof command; this is an output-contract rule, observed by corpus and diff, not a demand
  for new telemetry (`docs/deterministic improvement that crosses the observability-telemetry boundary.md:474-533`).
- **R8 — Observation determines projection, not execution.**
  (`docs/deterministic improvement that crosses the observability-telemetry boundary.md:442-456`).
- **R9 — Evidence travels by reference, never on the experience lane.**
  (`docs/dynamic-execution-graph-trace-plan-review-2026-09-23.md:385-399`).
- **R10 — Parity is proved by shared corpora and digest equality across targets**, never by
  reading each language's code (`docs/semantic-executable-json-migration-plan-2026-09-19.md:643-652`).
- **R11 — Parity is equality of declared meaning and canonical behavior, not implementation size.**
  The least-debt embodiment is evidence, not a template to copy
  (`docs/deterministic-execution-observability.md`).
- **R12 — A boundary is not closed until a subsequent authority-only change to its contract needs
  zero resolver changes in every ready target** (the deepest proof, §9.5).

### 8.2 Triage: where the next card comes from

Pick the next boundary by, in order:

1. It is the next boundary inward on the current path (R1).
2. The destination authority **already exists** (move meaning without inventing machinery).
3. The same decision is duplicated across the most languages (R3 leverage).
4. The surface is small enough to classify and prove in one bounded slice.
5. Deletion is unambiguous (the successor body can be removed, not merely bypassed).

The recorded `revisitTrigger` values in the K032 ledger already sequence much of this:
`sej-slice-2-envelope-construction` → `sej-slice-3-boot-and-command-behavior` →
`sej-slice-4-declared-change-workflow` → `sej-slice-6-tooling-and-projector-retirement`.

### 8.3 Metrics

| Metric | Source | Direction |
| --- | --- | --- |
| Class C files / lines inside boundaries | K032 ledger | shrink-only |
| Classified decisions per boundary by class | boundary cards | debt → declared |
| Resolver changes needed for the next behavior change | slice receipt | toward zero |
| Duplicated decision sites across languages | classification inventory | shrink-only |
| Hand-authored files outside declared boundaries | ADR-0013 sterility scan | zero |
| Corpus cases proving behavior before deletion | conformance/ | must exist before delete |
| Ledger amendments for upward moves | K032 policy | named successor + trigger required |
| Contract parity per boundary | target authority references | all targets consume the same authority |
| Behavioral parity per boundary | shared corpus + canonical outcome digest | identical result and disposition |
| Resolver-floor parity | boundary cards (NATIVE MECHANIC justifications) | every native body justified, sizes may vary |
| Interpretation remaining per boundary × language | debt heat map (§9.3) | collapse toward the resolver floor |
| Next semantic change at a cleaned boundary | slice receipt | zero resolver changes |

---

## 9. Cross-language parity: the adversarial test

The multi-language estate is not overhead in this refactor; it is the proof instrument. Contract
and behavior parity is what the walk converges, not source, class, or line-count parity.

### 9.1 Three kinds of parity

| Parity | Meaning | How proved |
| --- | --- | --- |
| Contract parity | All targets consume the same input contract, transformation authority, selection authority, and output contract | Authority digests referenced by each target's binding/profile |
| Behavioral parity | Same admitted input produces the same canonical result and disposition in every target | Shared corpus + canonical outcome digest + denial cases (R10) |
| Resolver-floor parity | Every remaining native body has the same semantic justification, not the same size | Boundary cards: NATIVE MECHANIC rows carry a justification; sizes may differ |

The invariant: **parity is equality of declared meaning and canonical behavior, not equality of
implementation size.** Never normalize a target by adding machinery to match another target.

### 9.2 Asymmetry is evidence

Debt levels differ per language. That is architecturally informative: the least-debt embodiment
shows what the others may be doing accidentally. Inspect why, then converge on the shared contract
rather than matching implementations:

```text
Node debt ───┐
C# debt   ───┼──▶ canonical contract ──▶ shared behavior
Python    ───┘
```

### 9.3 The debt heat map

Classify B1–B7 across the languages as "where interpretation still lives" (not a score):

```text
                Node    C#    Python   Java   Go
B1 CLI           ████   ███    ██       ░      ░
B2 Admission     ████   ████   █        ░      ░
B3 Resolution    ███    ███    █        ██     ██
B4 Graph         ██     ██     ██       ██     ██
B5 Effects       █      █      █        █      █
B6 Disposition   ███    ███    ██       ██     ██
B7 Delivery      ████   ███    ██       ░      ░
```

Each reduction collapses a block toward one remaining square: the irreducible native mechanic.
That floor is the target.

### 9.4 Debt removal as a cross-language experiment

Each boundary slice records the same shape across targets:

```text
B2 — Invocation Admission

Canonical authority:
  invocation-request.v1
  invocation-envelope.sej.v1
  invocation-result.v1

BEFORE                     AFTER
Node    23 decisions       Node     4 native
C#      27 decisions       C#       4 native
Python  11 decisions       Python   4 native

Declared: 19 shared decisions
Input corpus: same       Canonical graph: same
Outcome digest: same     Denial cases: same
Language-specific code: different physical mechanics only
```

### 9.5 The deepest proof

After a boundary is clean across targets, change the authority at that boundary — for example add
`correlationPurpose` to the invocation request contract — and observe:

```text
Authority change        1
Node resolver changes   0
C# resolver changes     0
Python resolver changes 0
Behavior                correct in all targets
```

This is the adversarial test for whether meaning actually moved into contracts or code was merely
reorganized. It is also the strongest form of R3's metric: the next behavior change at a cleaned
boundary requires zero resolver changes.

---

## 10. First slice: the CLI invocation contract (data-driven, one turn)

B1 is a contract boundary, not a refactor project. The turn authors the CLI invocation contract,
makes the entry path read it, deletes the hard-coded debt, and proves the same behavior. Nothing
else is on the critical path: no classification study, no ledger tooling, no new abstraction.

### C1 — Request schema (authored)

`kernel/schemas/cli-invocation-request.v1.schema.json` governs the admissible shape of the request
member the carriers admit: closed object; `object` and `verb` required; `subject`, `namespace`,
`query`, `scenario`, `format`, and `as` non-empty strings; `input` bounded only by the selected
operation row's required/rejected declaration; `display` boolean; `observationAltitudes` a
non-empty, unique string array. Vocabularies are values, not shape: the schema embeds none, so a
vocabulary change is one contract edit, not a schema or code edit.

### C2 — Contract (authored)

`kernel/schemas/cli-invocation-contract.v1.schema.json` governs the contract document;
`kernel/contracts/cli/cli-invocation-contract.v1.json` is the admitted instance carrying:
`deliveryType` and the closed delivery member set; `requestSchemaId` and the request schema itself
(the contract is self-contained: one authority read resolves the whole invocation surface);
`operationsAuthorityId` (`sda-kernel-command-operations.v1`); `requestFields`; `inputTypes`;
`observationAltitudes`, `defaultObservationAltitudes`, `traceObservationAltitudes`; `formatStyles`;
and `identityPatterns` (capability, media, provider). The default delivery timeout and the
standard-input byte bound stay boot constants because they must be known before any authority read
(resolver floor, C3).

The estate installs the same document as authority row `sda-kernel-cli-invocation-contract.v1`,
served by the existing `provider-authority` read (`command-carrier.mjs:18-19,31-40`). Until the row
is present the kernel fails closed with `CLI_INVOCATION_CONTRACT_NOT_DECLARED`. The install is a
rows-only authority change (R2).

### C3 — Drive and delete

Node lane (`entry.mjs`, `command-carrier.mjs`):

- `parseCarrier` reads input types, default/trace altitude sets, identity patterns, and timeout
  bounds from the contract instead of `OBSERVATION_ALTITUDES`, `INPUT_TYPES`, `CAPABILITY_IDENTITY`,
  `MEDIA_IDENTITY`, `PROVIDER_IDENTITY`, and `DEFAULT_TIMEOUT_MS` (`entry.mjs:16-26`).
- `validateDatabaseCommand` validates the request against the request schema and reads
  `requestFields`, the delivery member set, and `formatStyles` from the contract instead of the
  `requestFields` literal, `DECLARED_FORMAT_STYLES`, and the hand-rolled enum checks
  (`command-carrier.mjs:65,70,189-243`).
- Delete the literals. Per-operation applicability stays where it belongs: the selected operation
  row of `sda-kernel-command-operations.v1` (`spec.subject`, `spec.query`, `spec.views`,
  `spec.formats`, `spec.display`, `spec.inputType`, `spec.observationAltitudes`, `spec.input`,
  `spec.scenario`). Every refusal code and default is preserved byte-for-byte.

C# and Python mirror the same contract digest in the same turn (shared law change, R2):
`KernelEntry.cs` / `CommandCarrier.cs`, `entry.py` / `command_carrier.py`.

Landed on the Node lane (2026-09-25): the contract loader and schema seam is
`languages/typescript/src/kernel/bootstrap/cli-invocation-contract.mjs`, recorded as primitive
interpreter surface in K032; `entry.mjs` and `command-carrier.mjs` read the contract and the
literal groups are deleted. The turn replaces literals with contracted references; it does not
claim a Class C line reduction (the carriers' own composition retires later through their recorded
successors).

### C4 — Prove parity

- Author `conformance/corpus/kernel/cli-invocation-contract.v1.json`: accept and refuse vectors for
  each rule the literals encoded — unknown member, bad `inputType`, bad or duplicate altitude,
  format not offered, subject identity per object, required/rejected input, timeout bounds,
  delivery member set, and per-operation option applicability.
- Run the command-surface corpus (`languages/typescript/test/conformance/command-surface.test.mjs`)
  and each language suite. Same inputs, same outputs, same refusal codes; no digest drift.
- Retain the receipt: native decisions and lines removed, literals replaced by authority
  references, disposition `BEHAVIOR PRESERVED`.

Landed on the Node lane (2026-09-25): the corpus and
`languages/typescript/test/conformance/cli-invocation-contract.conformance.test.mjs` are wired into
`npm test`; the full Node suite passes 450/450. C# and Python must consume the same corpus against
the same contract document; that mirror follows the CLI-3/CLI-4 turns below.

### C5 — Ledger and next

The new seam is recorded as primitive interpreter surface in the K032 ledger; the F1 reconciliation
is still owed and no line-count reduction is claimed this turn. Retain the receipt and declare CLI-3
(command resolution) as the next contract turn, then CLI-4 (invocation binding); the Node chain
reaches the graph before the C#/Python mirror. The estate installs the
`sda-kernel-cli-invocation-contract.v1` row before the next kernel release; the Node kernel fails
closed with `CLI_INVOCATION_CONTRACT_NOT_DECLARED` until then.

### CLI boundaries before the graph (sequencing)

The Node CLI chain reaches the execution graph before any language mirror. Four boundaries, each
with an input contract and an output contract; every output contract is the next boundary's
admitted input (the composition law, §6.1):

| # | Boundary | Input contract | Output contract | Status |
| --- | --- | --- | --- | --- |
| CLI-1 | Physical invocation / request acquisition | argv, env, stdin + `cli-invocation-contract.v1` | `cli-invocation-request.v1` | Node landed |
| CLI-2 | Invocation admission | `CliInvocationRequest` + `sfx-command-delivery.v1` + contract | `AdmittedInvocation` (admitted envelope and request) | Node landed |
| CLI-3 | Command resolution | `AdmittedInvocation` + `sda-kernel-command-operations.v1` | `ResolvedCommand` (operation row, execution class, view/reader, format, input mode, stop) | owed; the operation authority has no schema |
| CLI-4 | Invocation binding (graph gateway) | `ResolvedCommand` + interface authority (`readCliConfiguration`) + delivery authority (`readExecutionDelivery`) + input value | `ScenarioExecutionRequest` (`{capabilityId, namespaceId?, scenarioId?, target, input}` plus the assembled graph source) | owed; the request shape is implicit in `command-carrier.mjs:495-596` |
| — | Execution graph admission | `ScenarioExecutionRequest` + graph authority | compile admission → `cell-execution-protocol.v1` (`admit-cell-input`) | declared |

CLI-3's missing artifact is the schema for the operation authority document itself (its row fields
are currently read observationally: `subject`, `query`, `views`, `formats`, `display`, `inputType`,
`observationAltitudes`, `input`, `scenario`, `reader`, `readers`, `execution`, `stopWhen`,
`subjectField`, `readerInputProjection`, `viewInputProjection`, `request`). CLI-4's missing artifact
is the canonical execution-request contract the graph admits.

### Observer ledger: CLI-1..CLI-4 line assessment (2026-09-25)

Measured by function-span sums over the Node bootstrap at `cde689a` (tests, help text, the
observation filter (B8), and the boot session excluded). The reduction has not started: this turn
replaced literals with contracted references and added the contract seam, so the chain is larger,
not smaller. Roughly half of it is the DTO stitching and orchestration the transformation targets.

| Segment | Lines | Class | Destination |
| --- | ---: | --- | --- |
| `entry.mjs` CLI subset (options, `parseCarrier`, stdin/input, envelope, dispatch) | ~380 | argv/stdin floor + orchestration | floor stays; parse/dispatch retire into the declared command carrier graph |
| `cli-invocation-contract.mjs` | 102 | declared-contract interpreter (schema engine, vocabularies) | stays (primitive surface) |
| `command-carrier.mjs` CLI subset (loaders, helper block, admission, execution preamble) | ~465 | ~124 DTO stitching, ~66 admission, ~235 orchestration | helpers → SEJ ops; admission stays; preamble → declared binding + execution request |
| `invocation-boot.mjs` input binding (`readCliConfiguration` .. `canonicalInputValue`) | ~130 | DTO stitching | one declared input-binding transformation |
| `delivery-read.mjs` | 17 | declared-authority read | stays |
| **CLI-1..CLI-4 total (Node)** | **~1,100** | ~550-620 reducible | ~250-300 native floor + declared documents |

The declared mechanics needed to retire the reducible half already exist and are vector-proven
across five targets (`conformance/execution-graph/mechanics`: `if`, `let`, `path`, `object`,
`merge`, `map`, `filter`, `find`, `equals`, `format`, `join`, `array`, and more). Concretely:
`declaredOperation` and `namedPresentationOperation` are `find`/`path`; `declaredReader` and
`deriveReading` are `if` + `path`; `applyInputProjection`, `declaredReaderInput`,
`executedTestimonyRequest`, `buildCanonicalInput`, `bindJsonInput`, and `setInputPath` are
`object`/`merge`/`path`/`literal` compositions; option applicability is declared selection.
`readCliConfiguration`, `deriveReading`, and `loadExpressionEvaluator` are already duplicated
across `command-carrier.mjs` and `invocation-boot.mjs` (~60 lines): the duplication is the first
deletion target. The C#/Python equivalents carry ~4,100 lines of the same shape (K032 entries) and
inherit the same reduction when mirrored.

**CLI-3 first turn (2026-09-25):** the operation authority document is now admitted against its own
declared schema (`sda-kernel-command-operations.v1.schema.json`, embedded in the contract), and
`(object, verb)` resolution is the contract's declared transformation
(`resolution.resolveOperation`, executed by the shared transformation engine) in both `entry.mjs`
and `command-carrier.mjs`. The duplicated helper trio was removed. Node native lines:
`command-carrier.mjs` 808 → 757, `entry.mjs` 504 → 502, `cli-invocation-contract.mjs` 102 → 135
(the admission/resolution seam); net native −20, with the contract now carrying declared shapes
(350 lines of data, not code). Node suite 531/531 green. Remaining reducible: option-applicability
adjudication, presentation/reader/reading selection, and the input-binding DTO builders. The generic
input binding is blocked on `bind-path`: it has a declared contract and a conformance reference
(`conformance/execution-graph/mechanics/bind-path.v1`) with no vectors and no embodiment, so that
move needs the mechanic or compiler-emitted static expressions.

### Parallel hygiene (not on the critical path)

Ledger reconciliation (F1), binding boundary declarations (F2), classifier disposition (F6), and
the README truth fix (F3) remain owed; none blocks C1–C4.

### Non-goals for the turn

No resolver-0 or `project` changes (separate resolver floor and boundary); no B8 observability work;
no classifier tooling; no new vocabulary invented in code; no behavior change.

---

## 11. Risks and guardrails

| Risk | Guardrail |
| --- | --- |
| The walk becomes a code-motion exercise | Every card ends in deletion and a ledger delta (R5) |
| New measurement machinery becomes new debt | The classifier decision (§10, parallel hygiene) requires admission or harness-only receipts |
| Boundaried work collides with Wave F | Wave F worktrees own their surfaces; this plan touches none |
| Instrumenting mechanics about to be deleted | Observation projection is deferred to B8 (§5); walk evidence is human/corpus parity |
| Cross-language normalization by size | Parity is meaning + behavior, not size (§9.1); the least-debt target is evidence, not a template |
| ADR-0013 §3 tension (CLI inside Class C) | Class C is a recorded shrink-only exception; the ledger's named successors are the exit, not permission |
| "Less code" is asserted without proof | Corpus + digest parity before deletion (R6, R10) |
| Per-language drift | Shared corpus and vectors; fan-out only on shared law (R2, R10) |

---

## 12. Evidence index

**Recorded (existing, cited above):**

- `docs/deterministic-execution.md` — target model and boundary law.
- `docs/decisions/0013-hand-authored-surface-is-language-resolvers-only.md` — resolver law.
- `docs/transistor-model.md` — 0/1 binary and native floor.
- `docs/kernel-architecture-achieved.md` — boot, carrier, authority-as-rows record.
- `governance/resolver-class-c-baseline.policy.v1.json` — debt ledger and named successors.
- `governance/workspace/governance-rules.json` — K001–K032.
- `governance/workspace/k029-k031-enforcement-disposition.v1.json` — enforcement removed.
- `governance/statement-authority.policy.v1.json` — K031 ground (18 statements, shrink-only).
- `governance/resolver-boundary-vocabulary.policy.v1.json` — K030 denied domain vocabulary.
- `docs/semantic-executable-json-migration-plan-2026-09-19.md` — SEJ flywheel, proof layers,
  zero-resolver-change metric.
- `docs/deterministic improvement that crosses the observability-telemetry boundary.md` — output
  boundary law, profile law.
- `docs/dynamic-execution-graph-trace-plan-review-2026-09-23.md` — evidence/experience separation.
- `docs/next-wave-focus.md` — Wave 2 scope and fan-out rule.
- `docs/handoff/sidefx-protocol-layer-wave-f/wave-f-brief.md` — in-flight scope and locks.
- `docs/deterministic-execution-observability.md` — observation doctrine, human-first sequencing,
  cross-language parity as proof.
- `conformance/corpus/kernel/observation-filter.v1.json`, `conformance/corpus/sej/command-*.v1.json` —
  proof corpora for the first boundaries.
- `interfaces/sda-api/sda-api-v1.authority.json` — interface and lane authority.

**Proposed (this plan):**

- Resolver-boundary declarations in each language binding.
- Ledger reconciliation and freeze; K032 policy amendment naming the classification successor.
- Boundary pattern cards and classification receipts under `governance/`.
- CLI invocation contract: `kernel/schemas/cli-invocation-request.v1.schema.json`,
  `kernel/schemas/cli-invocation-contract.v1.schema.json`, and
  `kernel/contracts/cli/cli-invocation-contract.v1.json` (authored and consumed on the Node lane;
  C#/Python mirror and estate row install owed).
- CLI-3 contract: schema for the `sda-kernel-command-operations.v1` authority document plus the
  resolved-command output shape.
- CLI-4 contract: the canonical execution-request contract the graph admits.
- Declared homes for the remaining CLI literals listed in F4.
