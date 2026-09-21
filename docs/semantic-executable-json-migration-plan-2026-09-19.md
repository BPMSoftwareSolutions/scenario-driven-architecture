# SEJ migration plan and acceleration flywheel

**Status:** Acceptance pilot implemented on 2026-09-20; remaining slices are planned. See the [implementation and evidence record](sej-acceptance-pilot-2026-09-20.md).

**Date:** 2026-09-19

**Code baseline inspected:** `440a650c7658a2fb043e07d4e13f49a67f078d20` — declared-change step 3 implemented.

**Scope:** Shared behavior in language homes, declared-change execution, and the related tooling/projection obligations.

## 2026-09-21 proposed concurrency slice

The [declaration-controlled concurrency design](declaration-controlled-concurrency-design-2026-09-21.md)
records the next generic execution extension: consumer database authority chooses
serial or bounded concurrent independent branches; shared SEJ owns admission and
scheduling policy; C#, Node, Python, Java, and Go bind native start/completion and
cancellation mechanisms. It includes source evidence, proposed versioned
contracts, temporal conformance, ASCII sketches, and the installed database-only
demonstration plan.

This is proposed work. Current five-target graph parity includes serial dispatch;
it does not establish concurrent branch execution or a live subscription port.
The new feature requires proof in all five targets before that parity is claimed.

The 2026-09-21 review is incorporated into that design: invocation-wide ready
ordering, atomic host capacity leases, settlement-based joins, concrete effect
concurrency profiles, acknowledged ownership for unknown settlement, and shared
causal canonicalization. Their proposed closure cases must pass in the shared
SEJ corpus before native scheduler changes; public feature admission remains
held until all five native paths also pass.

## 2026-09-20 implementation checkpoint

The [output-experience slice](sej-output-experience-2026-09-20.md) adds the next
configurable flywheel: declare profiles and projection requirements once,
resolve them in five languages, bind native CLI mechanisms, and retain installed
output/performance receipts. The default complete human display and execution
testimony are preserved while full overlay/story construction becomes optional.
Its record distinguishes five-target semantic parity from the three available
native CLI bindings and the installed C# measurement.

The first turn now has one shared acceptance authority, pinned pure-profile
loaders in Node, Python, C#, and Go, and native corpus/adapter tests. The three
acceptance hosts call that authority; their old decision bodies are removed.
Process launch, credentials, clocks, and receipt persistence remain native.
The [pilot record](sej-acceptance-pilot-2026-09-20.md) records compatibility
corrections, performance cost, source changes, and the exact verification scope.

The live-estate review exposed a real `SEJ_LIMIT_EXCEEDED` failure: acceptance
inspected the entire delivery before projecting it. The correction declares
document bindings and selection paths in SEJ, gives document transport its own
byte/nesting bounds, and applies the existing value/work bounds to selected
values. The C# live acceptance now passes; retained evidence includes the failure
and the corrected run, rather than excluding it from the recipe.

The Java profile checkpoint and native CI route are complete. All five targets
resolve the unchanged 120-case corpus. The command-envelope obligation is also
implemented: eight shared cases, three production acceptance hosts rebound, old
builders removed, and no new policy primitives. Shared timing policy adds ten
cases on the same foundation. See the [command observability follow-up](sej-command-observability-2026-09-20.md)
for source accounting, effect-registry changes, installed CLI evidence, measured
bottlenecks, and remaining lifecycle work.

## Priority: Java, Go, Python, and Node reach C# kernel parity

The user-selected parity group is **C#, Java, Go, Python, and Node**. C# supplies
the current kernel capability inventory and behavior to characterize. Shared
contracts and independently captured cases establish the portable semantics;
incidental C# implementation details and defects do not become requirements.
C++ is outside this immediate catch-up group; Kotlin/Swift presentation support
does not stand in for a kernel binding.

The language percentage chart measures repository source volume. Equal source
shares would say little about behavior: syntax, generated code, tests, platform
adapters, and repeated policy all affect the totals. Report parity by declared
capability and evidence, with five named targets as the visible denominator.

The `0bdcbd7` baseline plus the verified 2026-09-20 follow-up establish:

| Target | Current acceptance SEJ profile | Kernel lifecycle | Next required proof |
| --- | --- | --- | --- |
| C# | 120 shared cases; bounded loader and document selection | Install/verify/switch/provision/accept bodies and provider-add command present; retained live acceptance passed | Capture the remaining portable behavior and refusals as shared contracts/cases |
| Node | Same 120 shared cases; shared envelope and timing declarations consumed | Install/verify/switch/provision/accept and provider-add/declared-change surfaces present | Differential lifecycle and effect proof against the declared C# baseline; command coverage must be audited separately |
| Python | Same 120 shared cases; shared envelope/timing and production effect bindings consumed | Install/verify/switch/provision/accept and provider-add/declared-change surfaces present | Differential lifecycle, command, and effect proof; existing entry points are not a full parity certificate |
| Go | Same 120 shared cases | Kernel/graph/provider implementations present; no corresponding installer/acceptance host | Consume shared lifecycle semantics through native host/effect bindings and earn installed acceptance |
| Java | Same 120 shared cases plus eight envelopes and ten timing vectors; native CI route present | No corresponding installer/acceptance host | Consume shared lifecycle semantics with native effects and earn installed acceptance |

The pure SEJ result is now **5/5 priority targets proven**; native CI includes Java.
All five also resolve the shared envelope and timing declarations. Full kernel
lifecycle parity remains open. The four-target initial pilot is historical
proof; current obligations and runtime claims use the five-target denominator.
Go and Java still need native lifecycle/effect and installed acceptance proof.

Close the gap in this order:

1. **Java joins the shared semantic substrate (complete).** Implement generic profile/bundle
   admission, missing operations, resource bounds, and the native corpus runner.
   Reuse the existing Java engine and JSON infrastructure. Keep acceptance paths,
   policies, diagnostics, and expected outputs in the existing shared documents.
2. **Extract the remaining common lifecycle behavior.** The envelope constructor
   is complete. Next characterize and declare manifest/receipt shaping,
   validation, routing, transition decisions, and failure behavior. All five
   resolvers consume the same authority. SEJ defines effect sequencing where the
   admitted execution model supports it; process, filesystem, database, vault,
   and network operations remain explicit native effect ports.
3. **Add the missing Go/Java hosts and close Node/Python differences.** Bind the
   shared lifecycle to native build, artifact, credential, and execution ports.
   Audit C#'s provider-add route and declared-change stages as part of command
   parity. Extend language-bearing manifest/receipt contracts together with
   working adapters and their proof. Adding an enum value alone proves nothing.
4. **Require behavioral parity for every claimed capability.** Run identical
   success/refusal cases, verify effect ordering and cleanup, then retain actual
   installed acceptance receipts for each applicable target/environment. Preserve
   per-kind admission, bound parameters, authority/estate pins, and guard-state
   restoration. Report unavailable environments and unsupported effects explicitly.

```text
 C# capability + failure behavior
                |
                v
     shared contract / SEJ / corpus
                |
      +---------+---------+---------+---------+
      v         v         v         v         v
     C#       Java       Go      Python     Node
   resolver + admitted native host/effect bindings
      |         |         |         |         |
      +---------+---------+---------+---------+
                |
                v
     five-target capability evidence
                |
                +--> missing mechanism --> next shared obligation
```

Each capability row must retain its contract/profile version, bundle digest,
required cases, native command, and result for every target. Distinguish
**proven**, **implemented but unverified**, **unimplemented**, and **environment
unavailable**. Pure semantics, command coverage, effects, installation, and live
acceptance are separate proof layers; aggregate test counts do not substitute
for this matrix. This is the required reporting/completion model; the complete
lifecycle matrix and its automatic gate are still work to implement.

[ADR-0015](decisions/0015-remove-the-hand-authored-tooling-surface.md) supersedes
the earlier tooling-projection assumptions in this plan. The removed trees are
not prerequisites. Native suites and retained `kernel/`, `conformance/`, and
`governance/` artifacts carry this pilot. Historical measurements below remain
dated research, not current enforcement claims. Repository-wide K029-K032
scanner enforcement is not restored by this change.

## Decision and next turn

Move language-independent decisions, transformations, and workflow definitions
into admitted semantic executable JSON (SEJ). Each language implements the
generic semantics and its necessary native effects. A new language should consume
the same acceptance, envelope, routing, and lifecycle definitions rather than
receive another handwritten copy of them.

**The first implementation turn establishes the migration flywheel through one
bounded pilot: extract the pure kernel acceptance evaluator into shared SEJ and
replace its Node, C#, and Python decision bodies. Retain the obligation,
verification recipe, and replacement evidence as the reusable route for the next
migration. Prove the same declaration also executes in Go.** Go is the
initial expansion target because it already has a transformation engine and graph
scheduler; this does not require building a complete Go kernel installation home.

Begin that turn by fixing the semantic contract and demonstrating that the
required operations are expressible. Admit narrowly justified primitive additions
where composition is insufficient. Keep process execution and credential
isolation native. Finish with replacement and deletion, not a fourth evaluator
beside the first three.

This pilot is independent of further write-fabric generalization. The declared
installer and second change kind already exist; rebuilding them is no longer the
next step. Their safety properties become requirements for the later lifecycle
migration.

## 1. Baseline: what exists and what the research does not prove

| Area | Inspected state | Consequence for this plan |
| --- | --- | --- |
| SEJ transformations | The [transformation schema](../kernel/schemas/semantic-transformation-authority.schema.json) declares 32 operations, with native evaluators in six language targets. | Reuse this vocabulary; prove required operation semantics across targets before claiming a portable carrier. |
| Execution patterns | The [pattern schema](../kernel/schemas/execution-pattern.v1.schema.json) declares ten patterns and execution/code-generation modes. Node, C#, and Python registries list all ten. Go, Java, and C++ lack that registration member but already have graph scheduler/provider declarations and implementations. | Missing registrations are a coverage question, not proof that the scheduler must be written from scratch. Audit the required execution path and reuse existing resolution. |
| Acceptance | Node, C#, and Python separately implement observation projection, condition evaluation, alternative selection, and delivery classification. Suite and receipt schemas already exist. | A pure, bounded first extraction with a useful compatibility oracle. The implementations have differences that require decisions. |
| Declared changes | `declared-change.v1`, mandatory per-kind admission, provider-binding and bounded scenario-registration, restoring guards, and authority/model/request pins are implemented. | Preserve the [current family](declared-change-family-2026-09-19.md). Historical passages about `RenderMigration` and a missing write path describe the starting state. |
| Data access | The current executor has change admission/result contracts. The proposed complete data-access authority schema, general read-result contracts, and portable effect family are still unfinished. | Complete those contracts before exposing a generalized data-access family to additional languages. A Node `sourceKind` hook is not cross-store conformance. |
| Language evidence | The retained [2026-09-18 execution-vector result](../artifacts/conformance/cross-language.conformance-result.json) reports five passing vectors for Node, C#, Go, and Java; Python and C++ are `NOT_READY` in that artifact. | This is dated, narrow evidence, not a fresh SEJ-parity run or full kernel-host readiness. Kotlin and Swift have no kernel binding in the inspected baseline. |
| Tooling governance | [K029's scanner](../tools/src/adapters/workspace/node-workspace-governance-repository.ts) covers selected projected roots. The [central projector freeze](../governance/projector-surface-freeze.policy.v1.json) remains `BLOCKED`. K031 is a proposal in the blocking paper. | Record actual gate scope. Do not treat proposed rules as enforced or a successful pilot as permission to expand frozen tooling. |

The research's roughly 50% declarative / 17% mixed / 33% native classification
of the C# home is a prioritization estimate by file role. Its line counts and the
capability paper's 509 digest discrepancies are historical measurements, not
recounts performed for this plan. Refresh them against a named revision before
using them as acceptance budgets. Existing declared-change SQL evidence proves
that pilot, not cross-language SEJ equivalence.

## 2. The acceleration flywheel

The flywheel is **a governed native-to-SEJ replacement loop whose outputs become
the machinery and evidence for the next replacement**. The declared-change
flywheel supplies the precedent: candidate data, scoped admission, verification,
installation, and live proof. Here the unit of change is a bounded behavior and
its consumers, not an unrestricted rewrite of a language home.

The loop is:

**Declare a migration obligation → capture a behavior corpus → author SEJ →
prove equivalence and admission → promote and delete native copies → publish
reusable semantics and coverage → select the next newly enabled obligation.**

The proposed loop, read clockwise:

```text
+---------------------+   +---------------------+   +---------------------+
| 1. DECLARE          |-->| 2. CHARACTERIZE     |-->| 3. AUTHOR SEJ       |
| Bounded obligation  |   | Corpus + contracts  |   | Candidate + pins    |
+---------------------+   +---------------------+   +---------------------+
           ^                                                   |
           |                                                   v
+---------------------+   +---------------------+   +---------------------+
| 6. PUBLISH + REUSE  |<--| 5. PROMOTE + DELETE |<--| 4. PROVE + ADMIT    |
| Components, proofs, |   | Bind consumers;     |   | Equivalence, denial,|
| target coverage     |   | retire native copies|   | cost, native effects|
+---------------------+   +---------------------+   +---------------------+
           |
           +--> More obligations become eligible for the next turn.

Failed proof --> Hold candidate --> Repair --> Prove again
                 (No promotion or retirement on failed evidence.)
```

The accelerating asset is the growing set of admitted transformations, verification
recipes, target profiles, and reusable effect bindings. Each turn should need less
new machinery and fewer language-specific edits. Generating more JSON without
retiring native policy or reducing the next turn's work is not acceleration.

### What one turn consumes and produces

| Stage | Durable input/output | Enforcement and owner |
| --- | --- | --- |
| Select | A migration obligation names source bodies at a revision, behavioral contracts, consumers, target languages, required mechanics, native effects that remain, and completion/deletion criteria. | Harness selects from the declared queue; SDA checks its contracts and references. Start with one pure responsibility. |
| Characterize | A versioned corpus records valid behavior, boundary cases, malformed-input rejection, known disagreements, and effect constraints. | Existing implementations and independent expected results supply evidence. Characterization does not automatically canonize a bug. |
| Author | A candidate contains the shared authority, dependency digests, target requirements, and proposed removal/rebinding changes. | Harness authors; SDA admits the executable vocabulary. An unmet primitive requirement becomes an explicit dependency obligation, not a hidden native helper. |
| Verify | A reusable recipe executes the same candidate through each required resolver, compares results, exercises denial cases, checks entry points, and records performance. | Existing conformance/effect mechanisms execute it. Candidate metadata cannot waive a required test or change its expected outcome. |
| Promote and retire | An admitted authority/projection set, consumer bindings, proof bundle, and removal ledger identify the superseded bodies. | Ordinary capability promotion and repository gates apply. All required evidence binds to the exact candidate and source base; a changed candidate needs new evidence. |
| Feed back | The registry records reusable components and proven target coverage; dependent obligations become eligible and the cost of the next turn is measured. | Harness reprioritizes from evidence. Missing effect or primitive support stays visible instead of being copied into each language. |

Propose a closed `sej-migration-obligation.v1` record and a migration proof/recipe
contract through normal schema admission. These names describe work to build,
not existing APIs. The minimum record includes identity, source revision and
body/file digests, input/output contracts, candidate/dependency digests, required
targets and mechanics, effect grants, compatibility decisions, verification
recipe, replacement/deletion scope, and evidence references. Completion requires
proved consumption and removal; merely adding an authority file cannot close it.

Use the existing Harness capability conveyor and SDA conformance mechanisms to
carry this record. The first turn can have explicit reviewed steps around those
mechanisms. It must retain reusable declarations and evidence rather than author
a new handwritten migration platform before any behavior moves. Repeated queue
selection, report assembly, and proof classification are themselves later SEJ
candidates once their contracts are established.

### Why acceptance starts the loop

The acceptance pilot produces both a migrated behavior and reusable condition,
observation, and decision transformations. Through an admitted fixture adapter,
those transformations can evaluate declared expectations for the next envelope
or carrier migration. The adapter and proof contract must keep kernel installation
acceptance distinct from general migration proof; reusing predicates does not
make the existing acceptance receipt a universal admission certificate.

The compounding sequence is concrete:

1. **Acceptance** establishes shared value semantics, the cross-target fixture
   route, and condition/decision components. The first obligation closes only
   after native decisions are deleted.
2. **One envelope family** reuses that route and contributes named projection,
   omission, and receipt-construction transformations. It should need no new
   target-native policy code when it uses already supported primitives.
3. **Command/boot behavior** reuses those transformations and contributes proved
   routing and lifecycle graphs over existing native effects.
4. **The migration process's own repeated decisions** reuse those graphs for
   eligibility, proof aggregation, and promotion readiness in the Harness. Native
   repository/process access remains a declared effect; governance gates remain
   authoritative.
5. **Further language and tooling migrations** consume the accumulated library
   and proof routes. A primitive implemented and proved once per target unlocks
   every queued obligation that depends on it.

What compounds between turns:

```text
TURN 1: ACCEPTANCE
  Retire duplicated decisions in Node / C# / Python; prove reuse in Go.
  Leave: shared value semantics + fixture route + decision components.
                                |
                                v  reuse those assets
TURN 2: ONE ENVELOPE FAMILY
  Retire duplicated envelope construction.
  Add: projection + omission + receipt transformations.
                                |
                                v  reuse both turns' assets
TURN 3: COMMAND / BOOT BEHAVIOR
  Retire handwritten routing and stitching.
  Add: proved routing + lifecycle graphs over native effects.
                                |
                                v  reuse the accumulated library
LATER: MIGRATION DECISIONS / TOOLING / MORE LANGUAGES
  Consume existing semantics; implement only missing generic resolution
  and necessary native effects in each target.

Each turn: native policy copies DOWN | reusable admitted behavior UP
Proof of acceleration: the next turn needs less new native policy work.
```

Keep a dependency-aware queue. Prefer the next bounded responsibility with many
duplicate consumers, few unsupported mechanics, and components that unlock other
obligations. Source size alone is a poor priority: a small shared projection or
comparison can remove more future work than a large OS-specific module. Record
which obligations each primitive/component enables so this claim is testable.

### Guard against a self-certifying loop

A candidate must not change the verifier, fixtures, approval rules, or expected
results used to admit itself. Pin the previously admitted verification route and
retain independent golden outcomes and legacy comparisons. When migrating the
verifier itself, use those independent checks plus cross-target negative cases;
running the new verifier on its own report is not proof. Corrections to expected
behavior require a separately reviewable contract decision and new evidence.

The verification boundary stays outside the candidate's control:

```text
  Candidate SEJ + dependency pins       Independent, pinned evidence
                 |                     - Golden outcomes
                 |                     - Agreed legacy behavior
                 |                     - Negative cases + effect constraints
                 |                                  |
                 +----------------+-----------------+
                                  v
                 +----------------------------------+
                 | PREVIOUSLY ADMITTED PROOF ROUTE  |
                 | Required targets + fixed rules   |
                 | Candidate cannot rewrite these   |
                 +----------------------------------+
                                  |
                  +---------------+---------------+
                  |                               |
                 FAIL                            PASS
                  |                               |
                  v                               v
           Hold and repair                Promotion gates
           Re-run the proof               Exact candidate + evidence
                                                  |
                                                  v
                                          Bind + retire + publish
```

Repository source replacement also differs from estate installation. The current
declared-change executor is an estate transaction mechanism, not an authorized
generic repository writer. Use the existing capability/projection and repository
change process for source retirement. If installing SEJ authority in the estate
needs another `changeKind`, first admit its narrow payload, privileges, and
verification route; never add a catch-all file/SQL execution kind. There is no
implicit atomic transaction across Git artifacts and the estate: any slice that
touches both must declare compatible deployment order and failure recovery.

**The flywheel takes off when the second migration reuses the first turn's
verification and loading path, removes another duplicated body, and needs no
new native policy implementation for supported semantics.** Track authoring and
review effort, reused versus newly introduced mechanics, language-specific files
edited, bodies retired, and newly enabled obligations per turn. More admitted
authority with unchanged duplication or growing bespoke helpers fails this test.

## 3. What moves, what each language still resolves

| Responsibility | Shared executable authority | Necessary native resolution |
| --- | --- | --- |
| Acceptance | Project observations; evaluate declared predicates; select the first matching alternative; construct the decision report. | Parse/serialize according to the admitted value semantics; launch and isolate the tested process; enforce timeout and credential scrubbing. |
| Envelopes and receipts | Field selection, renaming, omission/null rules, conditional fields, merge precedence, deterministic receipt structure. | Generic JSON/value mechanics; obtain time, process facts, and file content through declared effects. |
| Invocation and commands | Resolve declared command grammar and bindings; choose routes; apply transformations; declare failure, cancellation, and delivery flow. | CLI entry and OS argument acquisition; generic pattern scheduling; process, console, file, and network mechanics. |
| Declared changes | Select the admitted kind and verifier; validate candidate shape and grants; describe lifecycle order and required evidence; construct requests/results. | Bound database calls; lock and transaction ownership; same-session reads; impersonation; guard observation and restoration; mandatory cleanup. |
| Configuration and credentials | Declare precedence, required references, and policy decisions over non-secret facts. | Vault/OS integration and secret handling. Expose handles or attestations, not secret values, to general semantic evaluation. |
| Tooling | Source classification, governance decisions, projection plans, compatibility transforms, and emission decisions that are not target-language realization. | Filesystem access, admitted parser bindings, target syntax realization, and bounded compiler/interpreter primitives. |

Use three existing layers: transformation ASTs for pure values; execution
patterns/graphs for flow; declared platform capabilities for effects. The target
profile states supported mechanics and binds native providers. It must not embed
another version of acceptance or command policy.

The test for a legitimate native body is whether it resolves a reusable semantic
operation or a necessary platform interaction. An operation called
`evaluate-kernel-acceptance` that calls the existing evaluator has moved the
entry point but none of the meaning. Likewise, relocating carrier code under a
resolver boundary does not count as progress.

### Authority and ownership

- **SDA owns** generic semantic contracts, interpreter/pattern laws, admitted
  native boundaries, and platform capabilities. Author the acceptance candidate
  through the existing capability lifecycle, using the established
  `semantic-transformation.authority.json` form; do not invent a parallel DSL.
- **Agentic Harness owns** model invocation, candidate authoring, and conveyor
  families under [ADR-0013](decisions/0013-hand-authored-surface-is-language-resolvers-only.md).
  SDA supplies the generic execution and effect contracts. A shared install
  workflow does not authorize moving the authoring harness into SDA.
- **The estate owns** its installed data-access and change authority and trusted
  schema migrations. Retain digest-addressed review evidence of selected
  authority; do not silently create a second writable repository source of truth.
- **Projection owns** generated target artifacts and provenance. Human edits go
  to canonical authority or admitted resolver primitives, not generated copies.

The proposed interpretation of ADR-0013/0014 is that existing interpreters loading
admitted SEJ are resolver execution, not a second bootstrap. Record that reading
and the pilot's exact resolver/loader boundaries in its admission evidence before
promotion. This plan does not grant a new exception. The historical closed
bootstrap file list is lineage evidence, not a live exemption for those paths.

For central projector self-hosting, the current freeze still applies: extend the
sole admitted lineage through the governed decision and reproducible proof
required by [ADR-0014](decisions/0014-admit-one-versioned-execution-graph-bootstrap-compiler.md).
Its existing closure includes a native graph-compilation boundary; it does not
prove every compiler algorithm already lives in SEJ. Audit that boundary's actual
meaning rather than treating its name as proof of completed migration.

## 4. First slice: acceptance decisions from one declaration

### Review every new native string and branch

Before implementing behavior in a language home, ask whether the same string or
decision would have to be implemented in the other languages. If it names a
domain field, condition, default, diagnostic, workflow stage, or policy, put the
meaning in shared authority and add shared expected-output/refusal cases. Reuse
the existing operations before proposing another native primitive. Moving a
literal to four language-specific constant files does not remove duplication.

Native code may resolve the generic vocabulary (`path`, `document-select`, JSON
types and operand names), enforce interpreter admission/resource ceilings, or
perform a language/host effect. For a new primitive, record the missing generic
mechanism, its contract and cross-language cases, and the later migrations that
can reuse it. The useful measurement is how many subsequent behavior changes
require **zero resolver changes**.

The delivery correction is an example: `standardOutput`, `disposition`,
`errorCode`, `outcome`, observation paths, and acceptance decisions live in the
SEJ declaration. Native `document-select` binds a named text document, resolves
declared selectors, and admits their values. It knows none of those acceptance
names. It is reusable for another document without another native policy body.

### Contract and vocabulary check

The extraction targets `projectObserved`, `evaluateCondition`,
`evaluateExpectations`, and the pure part of `evaluateDelivery` in the
[Node evaluator](../languages/typescript/src/kernel/install/kernel-acceptance.mjs),
with their equivalents in
[C#](../languages/csharp/src/ScenarioKernel/Install/KernelAcceptance.cs) and
[Python](../languages/python/src/scenario_kernel/kernel/install/kernel_acceptance.py).

Input is an admitted invocation specification and a process-delivery observation.
Output is the existing decision shape: observed/expected values, matched status,
matched expectation, and failure information. Keep process launch, credential
scrubbing, elapsed-time acquisition, suite retrieval, and receipt persistence
outside this pure function. Parsing stdout and classifying delivery are generic
parse/value operations within the shared semantics, with an explicit BOM policy.

Reuse the [acceptance-suite schema](../kernel/schemas/sfx-kernel-acceptance-suite.v1.schema.json)
and the invocation-report shape in the
[receipt schema](../kernel/schemas/sfx-kernel-acceptance.v1.schema.json). Admit a
separate pure input/output contract where needed rather than duplicating the
suite vocabulary. The receipt's `kernelLanguage` enum currently permits only
Node, C#, and Python: running a pure vector in Go must not masquerade as an
accepted Go kernel installation. Extend receipt/binding contracts deliberately
when full host support is added.

| Required meaning | Existing support or gap | Pilot action |
| --- | --- | --- |
| Alternative selection, all conditions, report assembly | `find`, `every`, `map`, `if`, `object`, `merge`, `let` exist. | Express these as compositions; prove ordering and short-circuit/failure behavior. |
| A projection path supplied as input data | Current `path` has a literal path string and named scope. | Prove a composition or admit a bounded dynamic-path primitive with explicit missing/null and object/array rules. Never use host `eval`. |
| Observed fields whose names come from suite data | Current `object` declares static field names. | Prove a composition or admit generic key/value object construction, with deterministic duplicate-key and dangerous-key handling. |
| Structural equality for arrays and objects | Current `equals` explicitly rejects non-primitives. | Define portable JSON equality; prove a canonicalization composition or admit a distinct structural-equality primitive. Do not silently widen existing `equals`. |
| `present`, `empty`, and numeric comparison | Existing operators have deliberately restricted operand domains. | Specify types, absent/null/empty distinctions, finite numbers, and booleans. Add only the missing generic type/value operations. |
| Executable AST admission | The outer transformation schema does not fully constrain every nested operation's shape. | Enforce operation-specific operands recursively, references, and bounded depth/work before execution; unsupported operations fail closed. |

Primitive names and extensions above are proposals, not already available APIs.
Each extension needs semantic laws, positive and negative vectors, and resolver
implementations in the pilot targets. Avoid adding a domain-specific primitive
to make the extraction appear smaller.

### Resolve differences before selecting an oracle

The C# evaluator skips a non-object condition in an alternative; Node and Python
evaluate it as a failure. All three should reject such input through the admitted
suite contract before evaluation. Empty or missing condition arrays likewise
must not accidentally become a vacuous success through a permissive entry point.
Specify duplicate projection names, unknown observation references, malformed
stdout, wrong delivery shape, non-finite numbers, and numeric representation.

Characterize the valid common behavior first. Treat disagreement as a contract
decision, not a vote for whichever implementation runs first. Preserve published
valid-input behavior and diagnostics; where correction changes a supported
contract, retain explicit version/compatibility evidence. Structured failure
codes and context can improve parity, but introducing them must not silently
break existing report consumers or snapshot expectations.

### Pilot work package and completion evidence

1. Declare the first migration obligation and retain the current valid-behavior
   corpus and negative admission cases with input/schema digests. Record the ADR
   reading, required primitives, and native boundary list. Set performance limits
   from the baseline before switching.
2. Admit the pure evaluation contract and recursive AST checks. Resolve the
   vocabulary gaps with composition first and minimal generic extensions second.
3. Author one capability/SEJ body and vectors. Execute that same admitted digest
   in Node, C#, Python, and Go; Go must resolve it locally, without calling Node
   or a remote reference evaluator.
4. Wire the three existing acceptance hosts to that body. Their native shells
   acquire observations and persist results; they no longer choose acceptance
   policy. Exercise each real host's existing acceptance path.
5. Promote through the required feature, provenance, cross-target, legacy
   equivalence, and repository-gate evidence. Delete the superseded decision
   bodies and any duplicate policy tables. Temporary comparison execution is
   test-only; no silent production fallback survives promotion.
6. Retain the reusable verification recipe, target coverage, and replacement
   evidence. Declare the next envelope obligation against these components,
   making clear what it can now reuse and which new mechanics, if any, it needs.

**Pilot done:** one admitted behavior digest, four local resolvers producing the
same canonical pure decision, three existing hosts using it, no duplicate native
decision body, measured resource/performance limits met, and a reusable route
with the next obligation ready. An ordinary new
acceptance case or composition of existing predicates then changes authority and
vectors only; introducing a genuinely new primitive still requires resolver work.

## 5. Delivery sequence and dependencies

These are migration slices with deletion evidence, not a requirement to rebuild
all infrastructure before the first extraction.

| Slice | Deliverable | Depends on | Exit evidence |
| --- | --- | --- | --- |
| 0. Establish the pilot baseline | First migration obligation, pinned source/artifact inventory, semantic contract decisions, native boundary list, scoped gates, performance baseline, and ADR reading. | Current checkout and existing policies. | Every pilot source file and required primitive accounted for; proposed versus enforced gates distinguished. |
| 1. Acceptance | The work package above and the first reusable migration verification route. | Slice 0 and its admission/primitive work. | Shared execution in four languages; old Node/C#/Python decisions deleted; next obligation declared against retained components. |
| 2. Envelope construction | Shared transformations for the repeated invocation, outcome, receipt, observation, and optional-field shapes. | Slice 1's value semantics and loading/provenance path. | First proof that the loop accelerates: existing verification reused, shapes and omission behavior preserved, duplicated constructors removed. |
| 3. Boot and command behavior | Declared routing, configuration precedence, command grammar, delivery flow, and error policy through transformations/patterns. | Slice 2 plus conformance for each used pattern/effect. | Same commands delivered through existing native hosts; cancellation/timeouts proven; handwritten routing and stitching retired. |
| 4. Declared-change workflow | Shared preparation, admission, verification selection, and lifecycle definitions, retaining the current effect executor's guarantees. | Proven patterns; complete authority/read/result contracts for the exposed data-access family; commit-evidence design below. | Both existing change kinds use the same workflow; invalid phase/grant/pin attempts fail; transactional fault tests pass. |
| 5. Additional language hosts | Consume the shared bodies; implement only missing generic mechanics and native effects. | The relevant slices and each target's conformance profile. | Local resolution without delegation to another language; existing behavior reused without a native policy port. |
| 6. Tooling and projector retirement | Shared semantic tooling capabilities, full lineage validation, and governed projector self-hosting. | Ordinary capability admission; sole-bootstrap extension where required. | Actual handwritten surface removed; regeneration and full provenance gates pass. |

Slices 0 and 1 are the next turn. Go's pure pilot runs in slice 1, so language
reuse is demonstrated early. Further language onboarding and provenance repair
can proceed alongside later slices; full CLI/effect/installation support depends
on the corresponding proven shared bodies. Central projector closure is its own
obligation and does not block interpreting the admitted acceptance body through
existing resolvers.

For slice 2, start with a single repeated envelope family and expand only after
its consumers pass. Define merge precedence, absent versus explicit null,
array ordering, and ownership of values. Replacing dozens of clones with one
unversioned catch-all merger would conceal contract differences.

For slice 3, extract decisions in `InvocationBoot`, `CommandCarrier`, and
`KernelEntry` by responsibility. Keep their necessary platform bindings.
Register only proven pattern support: a profile must state which patterns, modes,
failure/cancellation semantics, and effects it can honor.

## 6. Declared-change safety is part of the shared semantics

The current installer is the precedent. Moving its decisions into SEJ must retain:

- Closed `declared-change.v1` envelopes, an admitted discriminator, narrowed
  per-kind payload contracts, exact installer/parameter/guard grants, result
  validation, and trusted verification routes. Unknown or held policies fail
  before any write. Scenario registration remains bounded; JSON generality
  grants no additional estate permissions.
- Model, whole selected authority, and candidate/request digest pins across
  preparation and execution; drift yields re-preparation, including
  `DECLARED_CHANGE_AUTHORITY_CHANGED_REPREPARE`. Bind values as parameters;
  never interpolate the change document into SQL or permit a raw-statement field.
- One native owner for the locked transaction and its live connection. Preflight
  applies uncommitted, reads through the production route on that same connection,
  and rolls back. Do not serialize session/transaction handles into SEJ or reopen
  a connection at every graph node.
- `restoreRequired: true`, enumerated schema/table/trigger identities, observed
  prior guard state, and verified restoration. Restoration failure prevents
  commit. Native scope cleanup remains mandatory on exceptions, cancellation,
  malformed graphs, and early return; a caller must not be able to omit a final
  graph node to escape it.
- Downgrade refusal: retiring the old `changes` catalogue prevents v1 executors
  from bypassing per-kind policy. A new shared loader must preserve that property
  and refuse unsupported semantic/authority versions rather than fall back.

The shared graph states the intended lifecycle and required evidence; the native
effect scope enforces its resource and commit invariants independently. SEJ must
not expose an unrestricted `commit` or guard-disable primitive to arbitrary input.
Identifier realization needed by an admitted driver boundary must remain limited
to exact authority-granted identifiers and correct native quoting. This narrow
exception is distinct from value interpolation and wildcard guard discovery.

### A required addition before autonomous lifecycle reuse

The current generic runner accepts `install` as a mode. Its pins and repeated
admission do **not** by themselves prove that this candidate previously passed
preflight. Before promoting a generally reusable autonomous conveyor, require a
trusted phase/evidence contract at the commit boundary. Bind successful preflight
to the kind, full candidate, model, authority/dependency digests, verifier and
scope; reject caller-asserted success, missing evidence, drift, and phase bypass.
An evidence receipt needs verifiable provenance, not merely matching JSON fields.

Preflight and install may observe different mutable estate state even when
authority pins match. Where verification depends on that state, compare a
declared estate revision/read-set digest under the install lock, or repeat the
required verification inside the installing transaction. A stale successful
receipt must not substitute for a valid safety argument at commit time.

Complete the data-access schema and general read-result contracts before making
the effect family portable. Declare store capabilities such as same-session
read-your-writes, rollback, locks, and restoring guards. Reject a store that
cannot provide them; an HTTP or file provider is not equivalent to SQL merely
because it implements the same method names. Observation/effect classification
alone never licenses replay, reordering, or parallel reads across snapshots.

Whether historically removed estate triggers should be reinstated remains a
separate estate product decision. The migration preserves and restores actual
prior state; it does not invent guard definitions.

## 7. Conformance, provenance, and efficiency evidence

### Executable-authority admission

Require schema and recursive AST validity; closed operation/effect references;
resolved dependency digests; explicit target requirements; admitted effect
grants; and bounded depth, work, collections, and output. Validate semantic laws
that JSON Schema cannot express. Untrusted invocation data must not select new
host modules, code strings, shell commands, SQL, or undeclared effect bindings.
The evaluator's trusted primitive registry and loader are explicit native ground.

Use one admitted authority digest across targets and retain the dependency
closure, interpreter semantic version/digest, binding/profile digest, and any
emitter generation. Cache only against that complete identity. Mutable database
handles and scoped admission decisions must not survive their native lifetime
because an execution plan was cached.

### Evidence by layer

| Layer | Required proof |
| --- | --- |
| Pure semantics | Shared positive/negative vectors; canonical output equality; explicit JSON number, Unicode/string-length, key ordering, missing/null, and error semantics. Hash equality alone is insufficient unless the canonicalization contract is shared. |
| AST/pattern resolution | Invalid operands and references rejected; bounded loops/work; selection and failure order; cancellation and cleanup. A schema enum or registry entry is not a passing implementation. |
| Native effects | Driver/provider integration tests for real resource behavior, including cleanup and credential isolation. Use fixed injected observations for pure parity; normalize host timestamps/PIDs/paths only through a declared comparison contract. Never normalize away pins, privileges, effect order, or failure facts. |
| Declared changes | Per-kind denial, tampered/downgraded request, authority/model drift, phase bypass, failed verification, concurrent estate change, and guard restoration faults. Retain a test that the restored guard actually rejects an unscoped write. |
| Replacement | Legacy comparison on admitted valid inputs, explicit corrections for disagreements, production entry-point checks, no fallback, and proof the old semantic bodies were deleted. |
| Projection | Canonical input and output digests, target profile and emitter/runtime identity, reproducible output, and atomic artifact/manifest updates. Validate all declared manifests, not a convenient subset. |

SQL tests remain explicitly gated against a selected test estate. A default test
run that skips them must report that limitation; it cannot claim native
transactional equivalence. Documentation-only work such as this plan does not
refresh any retained runtime evidence.

### Measure the efficiency claim

Baseline and retain, per slice and language:

- Handwritten semantic bodies removed and remaining, measured across language
  homes, native helpers, and `tools/`; separately count necessary resolver/effect
  bodies, generated seams, fixtures, and shared authority. Moving code between
  these locations is not a reduction.
- Native implementation edits needed for the next target and for the next
  behavior change. The decisive demonstration is a new composition consumed by
  every ready target without another handwritten policy implementation.
- Supported primitive/pattern/effect coverage and passing vectors. Report partial
  target readiness by layer, not one aggregate green language label.
- Cold and warm latency, p50/p95 invocation overhead, allocation/memory, authority
  load/parse/compile cost, cache behavior, and native call count. Set numerical
  regression budgets from the measured baseline before promotion.

Start with interpretation. If the declared budget fails, first remove redundant
loading/compilation and measure again. Use projected specialization/code generation
only through the admitted lineage, from the same authority and conformance corpus.
Its performance advantage must not create a separately authored semantics body.
The research estimate is an opportunity, not a promised percentage or fixed native
line budget for every language.

## 8. Tooling, source governance, and language rollout

Record a machine-readable scope/evidence inventory for the migration: each
executable root, its owner/boundary, applicable admission and provenance checks,
baseline violations, and whether the gate actually runs and fails closed. This
is proposed work, not an already enforced new rule. Extend coverage with an
explicit baseline, refuse new growth in covered scope, and burn down retained
obligations; do not silently waive old findings or introduce a global red gate
without accounting for them.

Keep four related tracks explicit:

1. **Shared language behavior:** the acceptance-to-carrier sequence above. Inspect
   SEJ itself for misplaced domain policy so leakage does not simply change address.
2. **Tooling retirement:** completed under ADR-0015. New verification belongs in
   native suites or admitted declarations; no tooling projection is owed.
3. **Statement authority:** operationalize the blocking paper's proposed K031
   with an enumerated bootstrap/identifier ground and bound values. Prove denial
   through executable cases; a keyword scan alone cannot establish provenance.
4. **Projection integrity:** reproduce the reported digest drift at a pinned
   revision, then repair from trusted inputs and emitter lineage. Never update
   hashes merely to bless drift. Preserve legitimate thin generated seams and
   explicitly inert fixtures; relocating them is optional and not a pilot blocker.

The initial pilot chose Node/C#/Python for replacement proof and Go for reuse.
The priority above now makes Java, Go, Python, and Node reaching C# kernel parity
the required catch-up work. Java joins the current pure corpus first; new shared
behavior names all five required targets. For Go/Java, inventory existing graph
schedulers, providers, and execution modes before adding registrations. Further
C++/Kotlin/Swift kernel expansion is outside this immediate priority. Do not port
the old carrier first or promise a complete kernel host merely because pure SEJ
resolves.

The older [tooling promotion policy](../governance/projected-tool-capability.policy.v1.json)
does not recreate a retired projector obligation. Under ADR-0015 this pilot uses
native conformance, pinned authority/profile bytes, independent baseline cases,
and production adapter/effect checks. Capture what each run covered; pure Go
conformance is not a Go installation certificate, and this pilot's tests are not
a repository-wide governance gate.

## 9. Completion criteria and retained deliverables

The migration is complete for a selected responsibility when its admitted SEJ is
the sole source of behavioral meaning, supported targets consume the same digest,
native code contains only the required generic resolution/effects, and the old
policy bodies are removed. New behavior expressible in existing semantics then
costs authority, vectors, and admission rather than a port to every language.

Retain for each promoted slice: the authority and contracts; required target
profile; dependency/projection provenance; compatibility decisions; pure and native
test results with actual scope; performance comparison; source-reduction ledger;
and removed-body references. Update this plan with revision and evidence links as
slices land. No additional `changeKind`, store, or language is implied to be
admitted by the plan itself.

## Source papers and governing decisions

- [SEJ resolver opportunity research](semantic-executable-json-resolver-opportunity-research-2026-09-19.md): candidate responsibilities and historical estimates.
- [Tools hand-authored surface research](tools-hand-authored-surface-research-2026-09-19.md): tooling growth, partial gate coverage, and projector obligations.
- [Capabilities declared-layer research](capabilities-declared-layer-executable-surface-research-2026-09-19.md): legitimate executable seams, fixtures, and lineage/digest problems.
- [Statement authority and violation blocking](statement-authority-and-violation-blocking-strategy-2026-09-19.md): enforceable statement provenance and proposed blocking gates.
- [Declared-change flywheel strategy](declared-change-flywheel-strategy-2026-09-19.md): lifecycle reuse and per-kind admission requirements.
- [Provider pilot implementation](declared-change-provider-pilot-2026-09-19.md): bound execution, guard restoration, and pinned authority precedent.
- [Data-access fabric design](data-access-fabric-design-2026-09-19.md): store capability boundaries and remaining contract work.
- [Declared-change family implementation](declared-change-family-2026-09-19.md): current discriminator, second kind, grants, and verification scope.
- [ADR-0013](decisions/0013-hand-authored-surface-is-language-resolvers-only.md) and [ADR-0014](decisions/0014-admit-one-versioned-execution-graph-bootstrap-compiler.md): authoring boundaries, projection evidence, and the sole bootstrap lineage.
