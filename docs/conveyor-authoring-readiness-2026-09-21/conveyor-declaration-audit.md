# Conveyor declaration audit - `author-capability-scenario-conveyor`

Read-only audit, 2026-09-21. No edits, no commits. Sources are the installed kernel's declared read
(`sfx capability reveal author-capability-scenario-conveyor --json`, invoked from `C:\lab\repos\sfx-embody`)
plus the frozen estate capsule captured in `C:\lab\repos\content-creation-mission`, the SDA compiler,
and the estate retirement migration `sql/migrations/compose-declared-projection-chain-bindings.sql`.

## 0. Method and the two declaration surfaces

| Surface | Where | Snapshot / digest | What it is |
| --- | --- | --- | --- |
| Live declared read | `C:\Users\SIDNEY~1\AppData\Local\Temp\opencode\conveyor-research\reveal-author-capability-scenario-conveyor.json` | `snapshotId sha256:1a770ac0795d10665a88166f8d8c968dc5b2d030fdfab2b837aa6071d135f9e9` | The kernel's current `analysis.v_capability_graph_source` output plus the 12 declared documents and the 2 contract authorities. This is the authority the installed kernel executes. |
| Frozen capsule (richest projection) | `content-creation-mission/data/capsule-evidence/capabilities/author-capability-scenario-conveyor.json` (13,039 B) | `sourceGeneration 0b02db7ee691898d499cb9046737dce3f7c34aa8e1e3d6ca4908afeb823fb802`; `capsuleDigest sha256:10e1ed2d...`; capability `definitionDigest sha256:a518ad7fe50fcd854433edd053210f1bcfcbe1d7ed4c310523253840accda667` (`content-creation-mission/outputs/estate-circuits/index.json`, entry `definitionPk 642`) | The re-authored conveyor (Pilot 3 in `scenario-driven-architecture/docs/single-geometry-execution-graph-implementation-plan.md:44-79, 852-873`): 40 declared transitions, 15 edge groups, one bounded recurrence, 44-node/56-edge blueprint, 233-cell node plan. |

`sfx capability reveal <id> --as meaning` (without `--json`) returns `OPTION_NOT_APPLICABLE`: the launcher injects
`display=true` and the selected authority offers no display for `reveal` (`run-findings.md:7`). `--json` returned the
full 210,278-byte meaning document on which this audit is built.

Graph-source assembly is declared in `sql/schema/assemble-capability-graph-source.sql:19-88`:
`analysis.v_capability_graph_source` reads the root scenario (`:23-25`), each scenario's input/event/outcome (`:26-53`),
execution authorities from `execution-authorities.authority.json` (`:54-57`), interface authority (`:58-61`),
semantic transformations (`:62-65`) and declared transitions through `analysis.capability_declared_transitions` (`:75-83`).

The two surfaces differ materially. In the live snapshot the conveyor declares **30 scenarios with no transitions at
all** (`graphSource.transitions` is an empty array), **no projection bindings** (`interfaceAuthority.projectionBindings`
empty; `projection-authorities.authority.json` is `{"authorityType":"projection-authorities.v1","projectionAuthorities":[]}`), and **41 of its 71
transformations are unbound** - including every route projection (`proj-*`) and `transform-scenario-request`. In the
frozen capsule the same capability declares the full route topology. The live kernel therefore executes only the root
unit; the frozen capsule shows what the capability was re-authored to do.

## 1. Declared identity and contract

- `capability.authority.json` (capsule entry `cceac391...-0bc734a63bd7af8b.json`): capabilityId `author-capability-scenario-conveyor`,
  name "Author a capability through a scenario-scoped conveyor", `mode: [feature, capability]`, root scenario
  `author-capability-scenario-conveyor`.
- User story: actor "downstream authoring circuit"; intent "author one canonical capability feature through a
  deterministic scenario conveyor"; outcome "a closed projectable capability bundle with complete lineage and no manual
  source".
- Promised experience `deterministic-single-scenario-advancement-and-closure-without-context-widening` with observable
  conditions `deterministic-scenario-ordering`, `immutable-fragment-admission`, `zero-handwritten-code`.
- Interface: exactly one declared interface, `cli-conveyor`, kind `cli`, platformCapabilityId `sda-json-cli.v1`
  (live `interfaces.authority.json`).
- Contract authorities (live reveal `graphSource.contractAuthorities`):
  - `capability-scenario-authoring-conveyor-request.v1` - required `capabilityId`, `attemptBudget` (integer, 1..256);
    optional `featureBytes`, `executionStatus`, `targetScenarioId`, `slots` (array of string).
  - `capability-scenario-authoring-conveyor-evidence.v1` - required `capabilityId`; optional `status`, `lineageDigest`.
- Consumer workspace (live) declares projectionTargets `[node, python, csharp]`; the frozen blueprint receipt corrects
  this to `[node]` only (`blueprint-cell-authoring.receipt.json`, declarationCorrections; csharp/python nominated N9).

## 2. Driver / state-machine semantics (`capability-scenario-authoring-conveyor-request.v1`)

How a caller drives a run, exactly as declared:

1. Caller submits `capabilityId` (required), `attemptBudget` (required, 1..256), `featureBytes`, and an
   `executionStatus` string. `executionStatus` is not an enum in the schema; the declared graph treats it as the root
   route selector. The fixture set (`fixtures.authority.json`, 5 fixtures) shows the intended values:
   `INITIALIZING` -> nominal closed route; `INVALID_SOURCE` -> source rejection; `LOCAL_DEFECT` -> curation route;
   `PROVIDER_TIMEOUT` -> failed attempt -> switch model -> retry; `OUT_OF_ORDER` -> invalid integration rejection.
2. Optional `targetScenarioId` and `slots` address one unit: transformation `transform-scenario-request` builds
   `{capabilityId, scenarioId: targetScenarioId, fragmentSlots: slots}`. In the live snapshot this transformation is
   **unbound** - no port or projection references it - so `targetScenarioId`/`slots` have no declared consumer.
3. Root evidence is produced by `transform-conveyor-evidence` (`semantic-transformation.authority.json`, `:5`):
   `{capabilityId: input.capabilityId, status: input.executionStatus, lineageDigest: sha256(input.featureBytes)}`.
   This is why a live run returns only `{capabilityId, lineageDigest, status}` (163 B stdout, `run-findings.md:26-30`)
   and `status:null` when `executionStatus` is absent (`conveyor-evaluation-trial-2026-09-21.md:21-23`).
4. Advancement is route-governed. The frozen capsule declares 40 transitions in 15 `edgeGroups` plus
   `recurrence-author-capability-scenario-conveyor`:
   - `continuationVariant NEXT_SCENARIO_AUTHORIZED`; continuation variants
     `[NEXT_SCENARIO_AUTHORIZED, FAN_OUT_AUTHORIZED, BOUNDED_RETURN_AUTHORIZED, SWITCHED, REGENERATE]`;
   - `stopVariant TERMINAL_REACHED`; `maximumIterations 256`;
   - budget contract `capability-scenario-authoring-conveyor-request.v1`, `budgetValuePath /attemptBudget`;
   - `cancellationPolicy route-cancelled`; `replacedContinuationVariants [WORK_REMAINS]`, `replacedStopVariant CLOSED`.
5. The declared route selection is delegated: `resolve-authorized-scenario-continuation` invokes
   `delegate-scenario-route-resolution-port` -> projected child `resolve-governed-scenario-route`, then
   `bind-authorized-scenario-continuation-port`; `invoke-authorized-scenario-invocation-set` branches on the resolved
   disposition and the recurrence re-enters `select-next-eligible-capability-scenario`.
6. Named expected sequences (fixture `expected.scenarioSequence`): nominal is 13 units
   (root -> initialize -> select-root -> construct -> obtain -> inspect -> admit -> integrate -> retain-route-state ->
   resolve-continuation -> invoke-set -> assemble -> hand-off); provider-switch recurses construct/obtain;
   local-defect inserts curate; invalid source, invalid integration end in rejection terminals.
7. In the live snapshot none of (4)-(6) exists: transitions `[]`, projection bindings `[]`, and the one projected child
   is retired (see section 4). A caller cannot advance a run through the installed declaration; it must invoke each
   scenario separately, and even then only the root unit is reachable from the root scenario.

## 3. Unit inventory (30 declared scenarios)

All 30 units declare the same in-contract `capability-scenario-authoring-conveyor-request.v1` and the same
out-contract `capability-scenario-authoring-conveyor-evidence.v1`. "Write?" = does the unit touch any effect port
(credential/HTTP/vault are the compiler's `KNOWN_EFFECT_PORT_IDS`, `compiler.js:46-50`) or an estate store? **No unit
does**; every mechanism is `sda-authority-transformation-port.v1` (identity resp. small expression) or the one retired
projected capability invocation. Stage tags are from section 4.

| # | Unit (scenario) | Declared mechanism / port | Binding / transformation | Variants | Term. | Write? | Stage |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | author-capability-scenario-conveyor (root) | `conveyor-engine-port` | transformation `transform-conveyor-evidence` (`{capabilityId,status,lineageDigest}`) | CONVEYOR,SINGLE_SCENARIO,RESUME,REPLAY,EXPERIENCE | no | no | b, j |
| 2 | initialize-capability-scenario-authoring-ledger | `observe-initialize-...-port` | identity (`*_preserve`, `path ""`) | INITIALIZED,SOURCE_REJECTED | no | no | a, j |
| 3 | reject-invalid-capability-scenario-authoring-source | `observe-reject-invalid-...-port` | identity | - | yes | no | h |
| 4 | author-single-scenario-capability-through-conveyor | `observe-author-single-...-port` | identity | - | yes | no | b/c, h |
| 5 | select-root-capability-scenario-first | `observe-select-root-...-port` | identity | SELECTED,NO_ELIGIBLE_UNIT | no | no | c, j |
| 6 | select-next-eligible-capability-scenario | `observe-select-next-...-port` | identity (route variant `select-next-...v1` declared but unbound) | SELECTED,NO_ELIGIBLE_UNIT | no | no | c, j |
| 7 | hold-capability-scenario-selection-with-no-eligible-unit | `observe-hold-...-port` | identity | - | yes | no | h, j |
| 8 | construct-bounded-scenario-authoring-request | `observe-construct-bounded-...-port` | identity; result identity `bounded-scenario-authoring-model-request` | CONSTRUCTED,SCOPE_EXPANSION | no | no | c |
| 9 | reject-scenario-authoring-context-scope-expansion | `observe-reject-scope-...-port` | identity | - | yes | no | h |
| 10 | obtain-one-scenario-authority-fragment-testimony | `observe-obtain-...-port`; dormant `model-invoker-port` also exists | identity; **no model connector** (no `sda-governed-http-exchange-port.v1`, no projected model child) | OBTAINED,ATTEMPT_FAILED | no | no | c, e, f |
| 11 | retain-unsuccessful-scenario-authoring-attempt | `observe-retain-unsuccessful-...-port` | identity | SWITCH_ELIGIBLE,TERMINAL_HOLD | no | no | j |
| 12 | switch-scenario-author-model-after-declared-failure | `observe-switch-...-port` | identity (no provider authority is switched) | SWITCHED | no | no | f, j |
| 13 | inspect-one-scenario-authority-fragment | `observe-inspect-...-port` | identity | CONFORMS_FOR_SCENARIO_ADMISSION,LOCAL_DEFECT,BROADLY_UNUSABLE,OVERREACH | no | no | e, h |
| 14 | reject-cross-scenario-or-whole-capability-testimony | `observe-reject-cross-...-port` | identity | - | yes | no | h |
| 15 | curate-bounded-scenario-authority-fragment-defect | `observe-curate-...-port` | identity (no repair is performed) | CURATED | no | no | e, h |
| 16 | require-new-scenario-attempt-for-broadly-unusable-fragment | `observe-require-new-...-port` | identity | REGENERATE | no | no | j |
| 17 | admit-one-scenario-authority-fragment | `observe-admit-...-port` | identity | ADMITTED,CONFLICT | no | no | h |
| 18 | reject-scenario-fragment-conflicting-with-admitted-authority | `observe-reject-conflict-...-port` | identity | - | yes | no | h |
| 19 | integrate-admitted-scenario-authority-fragment | `observe-integrate-...-port` | identity | INTEGRATED,INVALID_INTEGRATION | no | no | d, h |
| 20 | reject-unadmitted-duplicate-stale-or-out-of-order-fragment-integration | `observe-reject-unadmitted-...-port` | identity | - | yes | no | h |
| 21 | resume-capability-scenario-authoring-conveyor | `observe-resume-...-port` | identity | - | yes | no | j |
| 22 | stop-capability-scenario-authoring-on-budget-cancellation-or-rejection | `observe-stop-...-port` | identity (budget/cancel are evidence, not act) | - | yes | no | j |
| 23 | assemble-closed-capability-source-bundle-from-scenario-fragments | `observe-assemble-...-port` | identity; result identity `closed-capability-source-bundle` | ASSEMBLED,PREMATURE_CLOSURE | no | no | d, h |
| 24 | reject-premature-or-incomplete-capability-authoring-closure | `observe-reject-premature-...-port` | identity | - | yes | no | h |
| 25 | preserve-capability-scenario-authoring-deterministic-replay | `observe-preserve-replay-...-port` | identity | - | yes | no | i, j |
| 26 | preserve-stable-capability-authoring-user-experience | `observe-preserve-ux-...-port` | identity | - | yes | no | g |
| 27 | hand-off-closed-capability-bundle-for-independent-projection | `observe-hand-off-...-port` | identity; result identity `projectable-capability-source-bundle-handoff` | - | yes | no | h (publish absent) |
| 28 | retain-conveyed-route-state | `retain-conveyed-route-state-port` | real expression (`let`, 3,465 B) computing immutable route snapshot; **not persisted** | - | no | no | j |
| 29 | resolve-authorized-scenario-continuation | `delegate-scenario-route-resolution-port` + `bind-authorized-scenario-continuation-port` | projected child `resolve-governed-scenario-route` (**retired**) + real bind expression (1,559 B) | - | no | no | j (retired) |
| 30 | invoke-authorized-scenario-invocation-set | `invoke-authorized-scenario-invocation-set-port` | real expression (1,429 B) branching on resolved disposition | NEXT_SCENARIO_AUTHORIZED,FAN_OUT_AUTHORIZED,BOUNDED_RETURN_AUTHORIZED,CONVERGENCE_PENDING,TERMINAL_REACHED,ROUTE_REJECTED | no | no | j, h |

Blueprint cell identities (frozen capsule `blueprint.authority.json`, 44 nodes / 56 edges) confirm each unit is a
`first identity -> energized authority -> result identity + variants` cell, e.g. `inspect-one-scenario-authority-fragment`
is `scenario-authority-fragment-inspection-request -> inspect-one-scenario-authority-fragment.v1 ->
scenario-authority-fragment-inspection-evidence` with variants
`CONFORMS_FOR_SCENARIO_ADMISSION|LOCAL_DEFECT|BROADLY_UNUSABLE|OVERREACH`.

## 4. Stage classification and what is missing / retired

- **(a) Parse/specify feature - partial.** `initialize-...-ledger` and `reject-invalid-...-source` evaluate the source,
  but no unit parses a feature into capability/scenario structure. `featureBytes` is only hashed
  (`transform-conveyor-evidence`); `transform-scenario-request` is unbound. No `sda-canonical-capability-feature-resolution-port.v1`
  (the sibling `author-capability-candidate-from-feature-reference` declares one).
- **(b) Author capability identity/meaning - partial.** Root/`capability.authority.json` declare the shell; no unit
  authors or mutates a capability identity. `author-single-scenario-capability-through-conveyor` is the only identity
  authoring route and is an identity transformation.
- **(c) Author scenarios and Input/Event/Outcome - declared but inert.** `construct-bounded-scenario-authoring-request`
  builds the model request identity; `obtain-one-scenario-authority-fragment-testimony` is the would-be authoring unit,
  but its port is `*-preserve` (identity) - no model is called, no candidate can exist. The blueprint shows the intended
  Input->Event->Outcome cells, all statically declared.
- **(d) Author contracts/schemas - absent.** The two contracts exist as static authority documents; no unit authors a
  contract or schema; `integrate`/`assemble` only carry ledger evidence.
- **(e) Author transformations/AST - absent.** No unit writes a transformation or AST; `inspect`/`curate` are identity.
  The conveyor's own 71 transformations are declared inputs, not products. Sibling `author-one-scenario-solution` is
  explicitly chartered to author "execution authority, operations, transformations, and port requirements".
- **(f) Author execution authorities/ports/providers - absent.** `switch-scenario-author-model-after-declared-failure`
  does not touch a provider; there is no port/provider authoring unit. `model-invoker-port` is declared in
  `interfaces.authority.json:67-73` but is **dormant**: bound to the no-op `transform-conveyor-evidence`, and not
  referenced by any execution authority (15 such legacy ports: ledger-init, source-validator, scenario-selector,
  request-builder, scope-guard, model-invoker, evidence-retention, provider-switch, fragment-inspector, defect-curator,
  fragment-admission, fragment-integration, bundle-assembler, replay-engine, bundle-handoff).
- **(g) Author interface/display - partial/evidence only.** One interface (`cli-conveyor`); one unit
  (`preserve-stable-capability-authoring-user-experience`) preserves presentation evidence. No unit authors an interface,
  display, or consumer surface.
- **(h) Validate/admit/publish - partial.** Rejection/hold/conflict/scope/premature-closure guards and
  inspect/admit/integrate/assemble/hand-off exist as ledger dispositions; none writes estate authority. The "closed
  projectable bundle" handed off is never produced because no fragment is authored; `hand-off` is identity.
- **(i) Evaluate alignment/quality - absent.** No alignment unit, no convergence distance, no ten-dimension evaluation
  (`docs/capability-authoring-evaluation-circuit.md:82-95`). `preserve-deterministic-replay` emits replay evidence only.
- **(j) Resume/state machine - declared richly, unwired in live snapshot.** Frozen capsule: 40 transitions, 15 edge
  groups, bounded recurrence (max 256, `/attemptBudget`), SWITCHED/REGENERATE continuations, route-cancelled boundary.
  Live: `transitions: []`, projection bindings empty, 41/71 transformations unbound, and the only projected child retired.

Retired/held items:
- `delegate-scenario-route-resolution-port` -> `resolve-governed-scenario-route` is retired by
  `sql/migrations/compose-declared-projection-chain-bindings.sql:203343`; the retirement loop removes
  `configuration.bindingRef`/`bindingBase` (`:203419-203420`) so invocation "fails closed on the missing declaration"
  (header `:23-30`). The live declaration document still names the bindingRef; the projected bytes are gone.
- `route-aware-consumer-execution-surface` had the same child retired (`:203393`).
- Siblings' projections retired in the same list: `author-capability-candidate-from-feature-reference`
  `invoke-projectable-capability-candidate-author-port` -> `author-tooling-capability-candidate` (`:203342`);
  `author-one-scenario-candidate` `obtain-scenario-meaning-testimony` -> `obtain-governed-model-response` (`:203344`);
  `author-one-scenario-solution` `obtain-scenario-solution-testimony` -> `obtain-governed-model-response` (`:203345`);
  `construct-capability-author-delegate-request` `observe-delegate-canonical-feature-port` -> `observe-governed-repository`
  (`:203346`).
- Wiring audit status before the trial: "Not exercised - Declaration read; effects, required context and consumer
  integration have not been verified" (`evidence/capability-wiring-audit-20260919/report.md:77`).
- Live execution evidence: only the root cell runs (`run-findings.md:23-34`; `analysis.md:45`); the trial of the
  evaluation circuit answered "no" (`conveyor-evaluation-trial-2026-09-21.md:5`).

## 5. Sibling comparison

| Sibling | Scenarios / transitions / recurrences | Distinct declared mechanisms | Stages it covers that the conveyor lacks | Its retired projection |
| --- | --- | --- | --- | --- |
| author-one-scenario-candidate | 5 / 0 / 0 | 5 transformations + projected model child `obtain-governed-model-response` | Model-authored scenario meaning candidate (input/event/outcome) | `obtain-scenario-meaning-testimony` (SQL:203344) |
| author-one-scenario-solution | 4 / 0 / 0 | 4 transformations + projected model child `obtain-governed-model-response` | Model-authored execution authority, operations, transformations, port requirements | `obtain-scenario-solution-testimony` (SQL:203345) |
| author-capability-candidate-from-feature-reference | 7 / 0 / 0 | `sda-canonical-capability-feature-resolution-port.v1` + 7 transformations + projected author child | Feature resolution/parsing, blueprint-cell selection, lineage verification, cell candidate binding | `invoke-projectable-capability-candidate-author-port` (SQL:203342) |
| author-tooling-capability-candidate | 19 / 26 / 2 | 20 transformations; full authoring pipeline (context admission, profile, ledger, readiness, envelope, testimony, admission, classification, repair uniqueness/application, integration, closure) | Structured artifact authoring, mechanical repair, convergence and closure proof | none of its own (it is the retired target of `author-capability-candidate-from-feature-reference`) |
| construct-capability-author-delegate-request | 5 / 4 / 0 | 5 transformations + `sda-filesystem-artifact-store.v1` publish + projected repository observer | Published connector-ready request and artifact store output; constructs model request but declares modelInvoked:false | `observe-delegate-canonical-feature-port` (SQL:203346) |
| author-capability-scenario-conveyor | 30 / 0 live (40 frozen) / 1 frozen | 30 transformations + 1 projected route child | Orchestration/state machine only | `delegate-scenario-route-resolution-port` (SQL:203343) |

What the conveyor has that the siblings lack: the 30-unit deterministic single-scenario orchestration contract, route
ownership (`retain-conveyed-route-state`), continuation resolution/invocation-set branching, and the bounded recurrence
authority. What it lacks against them: feature resolution, a live model child, artifact publication, and every
authoring product (candidate, contracts, transformations, authorities, interfaces, alignment).
## 6. Gap table - authoring stage -> conveyor coverage -> what must be declared/wired

| Stage | Coverage verdict | Declared unit(s) | What would have to be declared / wired to complete it |
| --- | --- | --- | --- |
| (a) Parse/specify feature | Partial | initialize-ledger, reject-invalid-source | A feature-resolution port (as in `sda-canonical-capability-feature-resolution-port.v1`) that parses `featureBytes` into capability shell, scenario connectors, contracts, dependencies; bind `transform-scenario-request` so `targetScenarioId`/`slots` reach a unit. |
| (b) Author capability identity/meaning | Partial | root, capability.authority, initialize-ledger | A unit that derives/updates the capability identity and experience from the parsed feature; currently only a static declared shell exists. |
| (c) Author scenarios and Input/Event/Outcome | Declared but inert | construct-bounded-request, obtain-testimony | Replace the `*-preserve` identity port on `obtain-one-scenario-authority-fragment-testimony` with a live authoring mechanism (model or deterministic producer) emitting `bounded-scenario-authoring-model-request` -> candidate fragment; wire `model-invoker-port` or an admitted model connector. |
| (d) Author contracts/schemas | Absent | inspect/admit/integrate/assemble (evidence only) | Declare units that author/validate contract and schema documents for each fragment; bind them into inspection/admission; the request/evidence schemas are currently fixed for the conveyor itself only. |
| (e) Author transformations/AST | Absent | inspect/curate (identity) | Declare a transformation/AST authoring unit (sibling `author-one-scenario-solution` charters this) and a mechanical repair unit; `curate` must apply a declared repair rather than identity. |
| (f) Author execution authorities/ports/providers | Absent | switch-model (identity), dormant `model-invoker-port` | Declare units that emit execution authorities, ports and provider bindings; bind `model-invoker-port` to an admitted connector (`sda-governed-http-exchange-port.v1` or a projected model child); make `switch-...` actually rebind a provider. |
| (g) Author interface/display | Partial (evidence only) | preserve-stable-ux, cli-conveyor static interface | Declare interface/display authoring for the authored capability and a consumer projection surface; today only presentation evidence is preserved. |
| (h) Validate/admit/publish | Partial | 11 guard/admission/integration/assembly/handoff units | Wire the route topology so inspection/admission/integration actually run; add a real estate-write or publish path (filesystem artifact store or DB change) and a publication unit - currently the bundle is never produced and handoff is identity. |
| (i) Evaluate alignment/quality | Absent | none (replay evidence only) | Declare the ten-dimension alignment evaluation plus convergence distance and correction receipt (`docs/capability-authoring-evaluation-circuit.md:82-115`), as a new capability consuming candidates. |
| (j) Resume/state machine | Declared, unwired live | 12 state/route units; frozen 40 transitions, 15 edge groups, recurrence max 256 | Restore/replace `resolve-governed-scenario-route` and rebind `delegate-scenario-route-resolution-port`; re-declare transitions/edgeGroups/recurrenceAuthorities and `projectionBindings`/projection authorities in the live estate so the 30 units are reachable and the recurrence advances. |

The three most load-bearing missing declarations:

1. **Route topology + route-resolution child.** With `transitions: []`, `projectionBindings: []` and the retired
   `delegate-scenario-route-resolution-port` (SQL:203343), the 30-unit graph is disconnected: only the root scenario
   cell executes (227 events, 1 cell - `run-findings.md:29-31`). Until the route capability is re-declared/rebound and
   the 15 edge groups plus recurrence authority are live, no caller can advance a run.
2. **A live authoring mechanism for the fragment units.** Every port except `retain-conveyed-route-state`,
   `bind-authorized-scenario-continuation` and `invoke-authorized-scenario-invocation-set` is an identity
   `*_preserve` transformation; `model-invoker-port` is dormant and bound to the no-op evidence transform. A declared
   connector (admitted HTTP exchange or projected model child) is needed before any candidate scenario exists. The
   evaluation trial's answer is literally "no candidate produced" (`conveyor-evaluation-trial-2026-09-21.md:5, 21-23`).
3. **Products and evaluation: contracts/schemas, transformations/AST, execution authorities/ports, interface, and the
   alignment circuit.** Even with routes and a model, the conveyor declares no unit that authors or publishes those
   artifacts, and no alignment/convergence evaluation. This requires new declared units (or composition with the
   sibling authoring capabilities) plus an estate-write/publish path.

## 7. What the SDA compiler produces for this declaration

- `semantic-execution-graph-compilation-provider.mjs:43-54` compiles the declared sources (the reveal `graphSource`
  shape) into `canonicalGraph` + digest; `semantic-execution-graph-execution-provider.mjs:48-50` maps graph v1 -> plan
  v3 and graph v2 -> plan v4.
- `semantic-execution-graph/compiler.js` emits one `cell:scenario:<id>` per scenario (`:93-130`), one
  `cell:mechanic:<scenario>.operation.N` per execution-authority operation (`:132-201`), and inline
  `:expression` sub-cells for each bound transformation (`:209-236`). Provider cells exist only for effect port ids
  (`:46-50`, `:237`); all conveyor ports are `sda-authority-transformation-port.v1` or
  `sda-projected-capability-invocation-port.v2`, so the frozen 233-cell plan contains 197 provider bindings that are
  30 `node:sda-authority-transformation-port.v1` + 1 projected invocation + 166 expression mechanics - no model, HTTP,
  vault or filesystem provider. Live, only the root scenario cell is scheduled because there are no transitions.
- Frozen plan facts (`runtime.execution-plan.node.v3.json`): 233 cells (203 mechanic, 30 scenario), root
  `cell:scenario:author-capability-scenario-conveyor`, `effectPolicy {graphIssuedContextRequired, providerTestimonyRequired}`,
  `executionPolicy {scheduler: graph-token-scheduler.v1, undeclaredControlFlow: reject}`.
- The re-authoring record (`blueprint-cell-authoring.receipt.json`) admits 33 transitions (31 PRESERVED, 2 REPLACED),
  11 new routes, collapses CLOSED/WORK_REMAINS into INTEGRATED, and records inherited defect N10
  `EDGE_BINDING_AUTHORITY_MISSING` (23 of 31 transitions name a binding authority the admitted plan does not declare;
  5 of 6 projected fixtures fail identically before and after).

## 8. Source index

Live reveal (this audit): `C:\Users\SIDNEY~1\AppData\Local\Temp\opencode\conveyor-research\reveal-author-capability-scenario-conveyor.json`
(snapshotId `sha256:1a770ac0...`; decoded capsule entries under `...\conveyor-research\entries\`).

| Fact | Citation |
| --- | --- |
| Graph-source assembly from declared rows | `sfx-embody/sql/schema/assemble-capability-graph-source.sql:19-88` |
| 58 dangling projections retired; fail closed | `sfx-embody/sql/migrations/compose-declared-projection-chain-bindings.sql:1-35, 203338-203346, 203419-203420` |
| Conveyor child retired | same file `:203343` |
| Sibling children retired | same file `:203342, 203344, 203345, 203346`; route-aware surface `:203393` |
| `model-invoker-port` dormant binding | live `interfaces.authority.json` portBindings (reveal; capsule entry `c0c1df75...`); no SQL/plan reference |
| 30 units, ports, variants, contracts | live reveal `graphSource`; capsule `execution-authorities.authority.json`, `interfaces.authority.json`, `semantic-graph.authority.json` |
| Frozen 40 transitions / 15 groups / recurrence 256 / budget attemptBudget | capsule `semantic-graph.authority.json` (entry `86d9c1b6...`) |
| Blueprint 44 nodes / 56 edges, cell identities | capsule `blueprint.authority.json` (entry `77e9e957...`) |
| 33 admitted transitions, 11 new routes, variant collapse, N10 | capsule `blueprint-cell-authoring.receipt.json` (entry `1c2e9893...`) |
| Driver request/evidence contracts | live reveal `graphSource.contractAuthorities`; capsule `contracts/input.schema.json`, `contracts/outcome.schema.json` |
| Fixture route sequences | capsule `fixtures.authority.json` (entry `8f088a15...`) |
| definitionDigest a518ad7f, definitionPk 642 | `content-creation-mission/outputs/estate-circuits/index.json` (same key in `outputs/estate-topology/index.json`) |
| Live execution: 1 cell, 227 events, 163 B | `scenario-driven-architecture/docs/observability-capability-coverage-2026-09-21/run-findings.md:23-34`; `analysis.md:45` |
| Trial answer "no candidate produced" and required work | `.../conveyor-evaluation-trial-2026-09-21.md:5, 21-49` |
| Declaration audit: 30 scenarios, 28+1 ports, model via transformations, retired child | `.../expected-findings.md:69-89` |
| Alignment dimensions / convergence distance | `sfx-embody/docs/capability-authoring-evaluation-circuit.md:82-129` |
| Conveyor re-authoring (33 transitions, 3 recurrence, 2 cancellation) | `scenario-driven-architecture/docs/single-geometry-execution-graph-implementation-plan.md:44-79, 852-873` |
| Compiler cell production / effect-port gate | `scenario-driven-architecture/languages/typescript/runtimes/node/semantic-execution-graph/compiler.js:46-50, 93-130, 132-201, 209-237` |
| Compile boundary and plan versions | `.../semantic-execution-graph-compilation-provider.mjs:43-54`; `.../semantic-execution-graph-execution-provider.mjs:48-50` |
| Not exercised status | `sfx-embody/evidence/capability-wiring-audit-20260919/report.md:77` |

## 9. Bottom line

The conveyor is declared as a 30-scenario deterministic orchestration ledger whose contract says it authors "a closed
projectable capability bundle with complete lineage and no manual source". Unit by unit, however, no unit authors a
capability, scenario, contract, transformation, execution authority, port, provider or interface: every mechanism is an
authority transformation, and the majority are identity `*-preserve` transforms. The only real computation is route
state retention/binding and invocation-set branching, and the only projected child that could advance a scenario is the
retired `resolve-governed-scenario-route`. In the installed live snapshot the route topology itself is absent, so the
installed conveyor executes one root cell and returns the request echoed as evidence. It is therefore **not set up to
author a full feature/capability**; it is the orchestration/state-machine skeleton of an authoring circuit that depends
on (and currently lacks) a live model authoring mechanism, route authority, and product/evaluation units.