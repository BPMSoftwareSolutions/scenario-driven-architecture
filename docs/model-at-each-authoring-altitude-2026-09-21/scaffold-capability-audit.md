# Capability audit: `generate-executable-capability-scaffold`

Read-only research, 2026-09-21. Repos: `C:\lab\repos\sfx-embody` (estate, git 7b31091), `C:\lab\repos\scenario-driven-architecture` (SDA), adjacent `C:\lab\repos\content-creation-mission` (source capsules). No edits, no commits. Commands run from the estate so `sfx.config.json` selected the `database-memory` delivery (KernelEntry.exe, snapshot `sha256:1a770ac0795d10665a88166f8d8c968dc5b2d030fdfab2b837aa6071d135f9e9`).

## 1. Identity and provenance

| Fact | Value | Evidence |
| --- | --- | --- |
| capability id | `generate-executable-capability-scaffold` | `sfx capability reveal ... --json` stdout |
| namespace | `sidefx:capabilities` | reveal `.namespaceId` |
| pks (caller-supplied) | capability_pk 86, semantic_object_pk 3258, feature_pk 164, namespace 3 | not present in any repo text; runtime DB pks. No SQL file references them (grep `3258|capability_pk|feature_pk` in `sql/` finds only generic procedure text) |
| root scenario | `generate-executable-capability-scaffold` (terminal) | reveal `.rootScenarioId`, `.graphSource.scenarios[]` |
| contract ids | `executable-scaffold-request.v1` (input), `executable-capability-scaffold.v1` (outcome), `scaffold-derivation-carrier.v1` (unit carrier) | reveal `.contractIds`, `.graphSource.scenarios[]` |
| snapshot | `sha256:1a770ac0...` (same snapshot as SDA conveyor audit 2026-09-21) | reveal `.snapshotId`; `scenario-driven-architecture/docs/conveyor-authoring-readiness-2026-09-21/conveyor-declaration-audit.md:12` |
| source capsule | `capabilityDigest sha256:1964af7a...`, estateManifest `0b02db7e...`, status `NEEDS_DIRECTION`, userStory/experience null | `content-creation-mission/data/capsule-evidence/capabilities/generate-executable-capability-scaffold.json:2-4`; `content-creation-mission/declarations/capability-content/generate-executable-capability-scaffold.json:1-38` |
| source feature | `content-creation-mission/data/source-features/generate-executable-capability-scaffold.feature` (17,487 B); full text also embedded in reveal `.documents[]` entry `capability.feature` | reveal; glob |
| declared in SQL? | **No.** The only SQL mentions are acceptance-fixture strings (`sql/migrations/declare-read-demo-acceptance.sql:65,211`). It enters the model by source capture/derive, not `model.scaffold_capability` | grep `generate-executable-capability-scaffold` in `sql/` = 2 matches, both acceptance rows |
| definition digest (installed) | `sha256:ea352038b7606054f966aa43e177c804fd999171fdad5d2c78c192864260289a`, shape `PURE_TRANSFORMATION` | `evidence/capability-wiring-audit-20260919/capability-statuses.json` entry |
| declared docs | 13 embedded documents: `capability.authority.json`, `capability.feature`, `consumer-workspace.authority.json`, `contracts/contract-catalog.json`, `contracts/{executable-scaffold-request,executable-capability-scaffold,scaffold-derivation-carrier}.v1.schema.json`, `execution-authorities.authority.json`, `fixtures.authority.json`, `interfaces.authority.json`, `projection-authorities.authority.json`, `semantic-graph.authority.json`, `semantic-transformation.authority.json` | reveal `.documents[].entry_id` |
| fixtures | 11 declared fixtures; `consumerIntegration: not-established-by-this-audit`; `declaredIssues: []` | `capability-statuses.json` entry |

The capability retains **no user story, no experience and no observable conditions** (`docs/capability-command-surface.md:60-62`; source `declarations/capability-content/...json:28-38` has `humanProblem: null`, `experience: null`, `claims: []`). It is one of the 4 declared capabilities without a `userStory` (`docs/capability-command-surface.md:60-62`).

## 2. How it is invoked

- `sfx capability reveal <id> --json` — **works** (exit 0, 724,560 B compact JSON here; stderr 0).
- `sfx capability reveal <id>` / `--as meaning` / `--as circuit` — **fails today**: exit 4, `OPTION_NOT_APPLICABLE: OPTION_NOT_APPLICABLE`. Reproduced for `list-capabilities` and `read-capability-meaning` too, so it is an estate-wide human-display-lane regression, not specific to this capability. SDA's run-findings reached the same conclusion: "in this environment every human-mode (non-`--json`) CLI invocation fails with `OPTION_NOT_APPLICABLE` (the launcher injects `display=true`; the selected authority does not offer display for `list`/`reveal`)" (`scenario-driven-architecture/docs/observability-capability-coverage-2026-09-21/run-findings.md:7`, gap 5 at `:103`). Note `docs/capability-command-surface.md:368-372` records these commands as exit 0 against this same snapshot, so the doc predates the regression.
- `sfx capability observe <id> --input @file --json` — the live lane; exit 4 (see section 5).
- `--as/--format/--scenario/--observation-altitude/--trace` are declared as options in `sfx capability reveal --help`, but the human/display projection is what currently refuses.

Required input contract (`contracts/executable-scaffold-request.v1.schema.json`, embedded in reveal) is `anyOf`:
1. `{contractId:"executable-scaffold-request.v1", payload:{capabilityId, featureDigest, declaredScenarios[], terminalNodes[], declaredCapabilitySlots[], declaredProviderSlots[], estateInventory{supplied,capabilities[]}, mechanicCatalog{supplied,mechanics[]}, declaredTopology{supplied,edges[],provenance{kind}}}}` — all nine payload members required; optional `canonicalBlueprint{nodes[],edges[],blueprintAuthority,sourceAuthority,projectionAuthorities,...}`.
2. A downstream carrier re-admission: `{contractId: executable-capability-scaffold.v1|scaffold-derivation-carrier.v1, executionShell:{}, disposition: SCAFFOLD_READY|SCAFFOLD_INCOMPLETE|HELD}`.

`payload.featureDigest` must match `^sha256:[0-9a-f]{64}$`. No attempt budget / retry field exists in the contract.

## 3. Declared graph (reveal `--json`)

**Root execution authority** `generate-executable-capability-scaffold.v1` has 16 operations: 1 `invoke-port` + 15 `invoke-scenario` (all 15 other declared scenarios, in declaration order). Each of the 15 child scenarios has its own execution authority with exactly one `invoke-port`. Total 31 operations across 16 scenarios (`capability-statuses.json`: `operationCount: 31`).

- **Ports**: 16, every one bound to `sda-authority-transformation-port.v1` (`.graphSource.interfaceAuthority.portBindings`); interface authority declares one CLI interface `generate-executable-capability-scaffold-cli` -> `sda-json-cli.v1`; `projectionBindings: []`.
- **Transformations**: `transform-generate-executable-capability-scaffold` is a single, large real expression (a `let` over 30+ bindings: node/edge derivation, slot resolution, findings, artifact emission, disposition, work queue). The other 15 are `<scenario>-preserve` whose expression is literally `{"op":"path","from":"input","path":""}` (identity). No provider/model/HTTP/fs port is bound anywhere.
- **Transitions**: `.graphSource.transitions` = `[]` (empty). Composition order comes only from the root execution authority operations.
- **Output document** `executable-capability-scaffold.v1` requires exactly: `contractId, capabilityId, blueprintAuthorityRef, carrierDigest, executionShell, mechanicSlots, capabilitySlots, providerSlots, evidenceObligations, authoringWorkQueue, disposition, findings, authoredArtifacts, conditioning, embodiment, completenessLevel`; `disposition` enum `SCAFFOLD_READY | SCAFFOLD_INCOMPLETE | HELD`.
- **Outcome semantics** (from the root expression in reveal `.graphSource.semanticTransformations[]`):
  - `executionShell` = fixed 10-step vocabulary `admit-input, validate-input-contract, resolve-event-authority, resolve-required-mechanics, resolve-capability-dependencies, resolve-providers, execute, collect-testimony, admit-outcome, evaluate-disposition` with `disposition: GENERATED`.
  - `authoredArtifacts` = proposed estate paths + documents: `capability.authority.json`, `blueprint.authority.json` (only when no canonical blueprint is supplied), `interfaces.authority.json`, `execution-authorities.authority.json`, `semantic-graph.authority.json`, `projection-authorities.authority.json`, `contracts/contract-catalog.json`, `semantic-transformation.authority.json` (root transformation `expression: null` plus `unresolvedTransformationIds`).
  - Slot derivation: mechanic slots from each scenario's `eventAuthorityId`; capability slots from `payload.declaredCapabilitySlots` (or blueprint provider/responsibility nodes); provider slots from `declaredProviderSlots` or blueprint `provider-slot` nodes; each `FOUND`/`NOT_FOUND` against the supplied inventory/catalog; missing inventory yields `ESTATE_INVENTORY_UNSUPPLIED` / `MECHANIC_CATALOG_UNSUPPLIED` findings (never silent absence).
  - Evidence obligations: one `evidence:{terminalNode}` per declared terminal.
  - `authoringWorkQueue`: one obligation per unresolved slot — `AUTHOR_CAPABILITY`, `RESOLVE_MECHANIC`, `BIND_PROVIDER`, plus `AUTHOR_SEMANTIC_TRANSFORMATION` for the root transformation.
  - `conditioning`: when `canonicalBlueprint` is supplied, scenarios/terminals/topology/ordinates/observability/binding authority/projection authorities are read from it, contradictions become `BLUEPRINT_CONDITIONING_CONTRADICTED`, digest missing -> `BLUEPRINT_DIGEST_UNBOUND`; candidate blueprint allowed, recorded `CANDIDATE_CONDITIONED`; mode `BLUEPRINT_CONDITIONED` vs `SCENARIO_DECLARED`.
  - `embodiment`: counts declared vs embodied cells/edges/terminals; `BLUEPRINT_CELL_UNEMBODIED`, `UNDECLARED_EXECUTABLE_TOPOLOGY` findings; `completenessLevel` = highest of `SCENARIO_ONLY | TOPOLOGY_RESOLVED | INTERFACES_RESOLVED | COMPOSITION_RESOLVED` actually satisfied.
  - Other finding codes in the expression: `EVIDENCE_OBLIGATION_MISSING`, `SHELL_VOCABULARY_ESCAPED`, `BLUEPRINT_TOPOLOGY_NOT_DECLARED`, `ARCHETYPE_TOPOLOGY_MUTATED`, `ARCHETYPE_NO_LONGER_FITS`, `CONTRACT_ID_NOT_JSON_SAFE`, `SEMANTIC_MEANING_FABRICATED` (feature text guard).
  - `disposition` = `HELD` if any finding, else `SCAFFOLD_INCOMPLETE` if any unresolved slot, else `SCAFFOLD_READY`.
- **Attempt budgets / state**: none. There is no numeric budget, recurrence, or route/state machine; replay is a check (`replay-scaffold-generation`, byte-identical replay, `SCAFFOLD_REPLAY_DIVERGED` in feature text) but the child unit realizing it is an identity passthrough — the digest check is inside the root expression.

The full feature text (embedded as document `capability.feature`) states the intent explicitly: "The generation is pure. It consumes the exact declarative carrier bytes it is given plus a supplied estate inventory and mechanic catalog. It reads no filesystem, invokes no provider, performs no external effect, authors no capability, admits no authority, and repairs no blueprint. A scaffold is testimony about what remains to be resolved; it is never itself an admission." (`docs/deriving-contract-schemas.md:121-124` quotes the same).
## 4. What it does today, step by step

1. `readExecutionDelivery` + three restricted reads (`capability-authority`, `capability-closure`, `mechanic-definitions`) — the invocation path reads authority only; the docs call it "direct invocation performs three restricted reads and executes in memory" (`docs/scaffold-invocation-rapidapi.md:192-195`).
2. Graph compile (`declared-port:run-declared-graph-compile`, 1.26 s in our run), then graph execute (`declared-port:run-declared-graph-execute`).
3. The 15 child scenario cells execute (identity passthrough of the request carrier), then the composed root's last invoke-return edge is traversed and the scheduler throws `UNDECLARED_EDGE_BINDING_MECHANIC`. The root port transformation — the one that actually derives the scaffold — **never executes**, so stdout is empty.
4. On the paths where it did run (2026-09-09, before the current snapshot), it returned the outcome document on stdout with `authoredArtifacts` embedded; it wrote nothing anywhere. "The artifacts come back **inside the outcome payload** … `artifactPath` is a *proposed* estate path … If the invocation's stdout is not captured, the scaffold is gone." (`docs/deriving-contract-schemas.md:119-132`.)

**Does it generate an executable capability today? No.** It emits (when the root executes) *mechanical authoring artifacts* for another capability, but (a) execution is currently blocked, and (b) even when it ran it withheld the two things admission needs: contract schemas and the root semantic transformation expression. The 2026-09-09 acceptance produced `SCENARIO_DECLARED | TOPOLOGY_RESOLVED | SCAFFOLD_INCOMPLETE` and a `HELD` blueprint-conditioned run (`docs/research/scaffold-projection-gap/undefined-literal-repair-decision.md:126-133`; `docs/scaffold-invocation-rapidapi.md:21-57`).

## 5. Live-run result (2026-09-21, one observe run)

Input: the estate's own declared fixture for this capability, `evidence/capability-wiring-audit-20260919/generate-executable-capability-scaffold.fixture-input.json` (2,639 B, `scaffold-a-fully-resolved-design`, satisfies the request contract).

```
cmd /c "sfx capability observe generate-executable-capability-scaffold --input @<fixture> --json"
EXIT: 4          STDOUT: 0 bytes          STDERR: 202 bytes          WALL: 4,685 ms
stderr: {"error":{"code":"UNDECLARED_EDGE_BINDING_MECHANIC",
         "message":"UNDECLARED_EDGE_BINDING_MECHANIC: 'binding:invoke-return:cell:mechanic:generate-executable-capability-scaffold.operation.16'"}}
```

The estate's 2026-09-19 wiring audit records the same failure for the same fixture (`generate-executable-capability-scaffold.run-meta.json`: `exitCode 4`, `wallMilliseconds 7809`; `.run.json` 0 B). So the regression predates today and is reproducible.

**Observation-lane events** (read back from the live sink at `http://localhost:8787/events`, process `demo/dispatch-pair/observe-server.mjs` PID 19120; window 23:19:54.717–23:19:58.737Z, 248 events):

| Event shape | Count | Notes |
| --- | --- | --- |
| `command-timing.v1` | 208 | launcher + kernel spans: `declared-read:capability-authority`, `declared-read:capability-closure`, `declared-read:mechanic-definitions`, `declared-port:run-declared-graph-compile` (1264.5 ms), `declared-port:run-declared-graph-execute` (352.2 ms), `database-session`, `command-delivery`, `kernel-command` |
| `delivery-phase` | 8 | `readExecutionDelivery completed`, `readAuthority completed`, `executeDeclaredGraph started -> failed` (1750 ms), `session-teardown started/completed`; no `delivery-finalization` |
| `cell-execution-testimony.v1` | 15 | one per child scenario, all `disp=completed`; first child `in=executable-scaffold-request.v1 payload(1784B) out=scaffold-derivation-carrier.v1 payload(1784B)`, rest `in/out=scaffold-derivation-carrier.v1 payload(1784B)`; per-cell `dur` 0.05–0.09 ms |
| `edge-execution-testimony.v1` | 15 | `edge:return:<scenarioId>` / `edge:return:<scenarioId>` all `disp=admitted` |
| `run-start` / `run-end` | 1 / 1 | `run-end exitCode=4` |
| `provider-exchange-shape.v1`, model, HTTP, vault, fs | 0 | pure authority transformation; no effect ports |
| root cell testimony | **0** | the root port never executed; no `cell:scenario:generate-executable-capability-scaffold` event exists |

The blocking mechanism is in SDA: the graph compiler synthesizes an `invoke-return` edge for nested scenario invocation and adds `bindingAuthorityId: binding:invoke-return:<operationCellId>` when the child exit contract differs from the parent cell contract (`scenario-driven-architecture/languages/typescript/runtimes/node/semantic-execution-graph/compiler.js:358-370`); the scheduler refuses when no `projectBinding` resolver offers that authority (`.../scheduler.js:362-364`, same throw in every language runtime). The estate snapshot offers no binding for root `operation.16` (the last/terminal child invocation), so all 15 children run and the composed root return fails. The 2026-09-09 repair records it merely as an open data finding (`CONTRACT_ID_NOT_JSON_SAFE`), which was true then; the invoke-return binding gap is a later snapshot regression.

**Observability summary for the units**: at the default scenario altitude each realized unit emits `cell-execution-testimony.v1` + `edge-execution-testimony.v1` carrying `cellId`, `semanticAddress`, `disposition`, `inputShape`/`outcomeShape` (contract id + payload size or payloadRef digest), `durationMilliseconds`. Failures after `readAuthority` surface only as `delivery-phase executeDeclaredGraph status=failed` + stderr native error; the failure code is not on the lane. No human display exists for this capability (`--as meaning` refuses estate-wide).

## 6. Unit inventory and classification (16 declared units / 16 ports / 31 operations)

| # | Unit (scenario) | Port / transformation as declared | What it could author | Status today |
| --- | --- | --- | --- | --- |
| 1 | `generate-executable-capability-scaffold` (root, terminal) | `generate-executable-capability-scaffold-port` / real `transform-...` let-expression | whole scaffold: feature/blueprint carrier, capability authority, interfaces, execution authorities, semantic graph, projection authorities, contract catalog, evidence obligations, work queue, findings, embodiment, completeness, unresolved root transformation | **live computation, currently blocked at return** (exit 4; never emits stdout) |
| 2 | `generate-standard-execution-shell` | `...-port` / `...-preserve` identity | fixed 10-step execution shell | **live but identity/no-op**; shell is computed by root |
| 3 | `reject-business-meaning-in-execution-shell` | identity | shell vocabulary guard | **identity/no-op**; guard is a root finding code |
| 4 | `derive-mechanic-slots-from-circuit` | identity | mechanic slot set | **identity/no-op**; slots computed by root |
| 5 | `derive-capability-slots-from-dependencies` | identity | capability slot set | **identity/no-op**; computed by root |
| 6 | `derive-provider-slots-from-altitude-descents` | identity | provider slot set | **identity/no-op**; computed by root |
| 7 | `derive-evidence-obligations-from-outcomes` | identity | evidence obligations | **identity/no-op**; computed by root |
| 8 | `resolve-slots-against-admitted-estate` | identity | FOUND/NOT_FOUND against inventory | **identity/no-op**; computed by root |
| 9 | `emit-next-bounded-authoring-obligation` | identity | bounded work queue | **identity/no-op**; computed by root |
| 10 | `replay-scaffold-generation` | identity | byte-identical replay proof | **identity/no-op**; digest is computed by root |
| 11 | `derive-blueprint-carrier-from-declared-scenarios` | identity | blueprint/nodes/edges from feature topology | **identity/no-op**; root derives nodes/edges |
| 12 | `emit-mechanical-authoring-artifacts` | identity | all 8 authored artifact documents | **identity/no-op**; root emits them |
| 13 | `preserve-semantic-transformation-as-unresolved` | identity | root transformation with null expression | **identity/no-op**; root emits unresolved authority |
| 14 | `condition-scaffold-on-admitted-blueprint` | identity | blueprint conditioning + contradictions | **identity/no-op**; root conditions |
| 15 | `prove-blueprint-embodiment` | identity | embodiment receipt | **identity/no-op**; root computes counts/findings |
| 16 | `resolve-scaffold-completeness-level` | identity | completeness level | **identity/no-op**; root resolves level |

Classification in one line: **1 live root derivation (blocked), 15 live-but-identity child units, 0 retired, 0 independent authoring mechanisms.** Every child is declared with real input/event/outcome faces and real Gherkin, so they are *declared semantics awaiting realization*, not dead rows; but as executables they are passthroughs today. The audit status file agrees structurally: `shape PURE_TRANSFORMATION`, `platformCapabilities ["sda-authority-transformation-port.v1"]`, 16 ports, 0 declared issues.
## 7. Relationship to the estate authoring machinery (write seam)

Search results:

- `generate-executable-capability-scaffold` itself: **no SQL declaration**; the only `sql/` matches are acceptance-fixture strings in `sql/migrations/declare-read-demo-acceptance.sql:65,211`.
- `model.scaffold_capability` (`sql/schema/authoring-procedures.sql:33`): registers the capability shell/identity rows; called by ~20 migrations for other capabilities (e.g. `declare-compile-declared-authority-capability.sql:30`, `declare-json-authoring-surface.sql:137`), never for this one.
- `model.declare_scenario` (`sql/schema/declare-scenario.sql:68`): writes scenario/version/face rows; called by migrations and by `model.install_scenario_change` (`sql/schema/install-scenario-change.sql:37`).
- `model.install_scenario_change` (`install-scenario-change.sql:4`): bound installer for a **`scenario-registration-change.v1`** document with `capabilityId`, `scenario`, `operations`, `portBindings[0].portId`, `fixtures`; idempotent by receipt id; called from a caller-owned serializable transaction. The scaffold does **not** emit this contract.
- The declared JSON write seam: **`model.declare_capability_document`** (`sql/migrations/declare-json-authoring-surface.sql:81`) takes one `sidefx-capability-authority.v1` document and calls `scaffold_capability` (only if absent), `declare_contract`, `declare_scenario`, `author_capability_meaning`, `configure_interface`. It writes rows only through those procedures and uses the document's SHA2_256 as its idempotency gate (`:103-126`). This is the intended destination for authored artifacts — but the scaffold emits **separate** artifact documents (`capability.authority.json` etc.), not the unified authoring document.
- The installed pipeline as documented: objective -> find -> compose -> `model.declare_capability_document` -> **scaffold** -> converge/refine -> migration lifecycle -> proof -> admission -> declared change (`docs/implementation-plan-capability-demand-flywheel.md:175-183`). Two seams matter: the declared change lifecycle is retired/fails closed, and "the migration lifecycle ... is the thing that actually installs rows — and no capability names it" (`:187-193`).

Verdict: **(d) only produces ledger evidence — plus (a) a scaffold artifact set in its outcome.** It does not build a `scenario-registration-change.v1` change document, does not call any authoring procedure, and writes zero rows. Its write seam is a *human/host step*: capture stdout -> materialize `authoredArtifacts` (`docs/deriving-contract-schemas.md:133-156` documents the JS loop) -> hand-author contract schemas and the root transformation -> translate into `sidefx-capability-authority.v1` / migrations -> `model.declare_capability_document` or `model.install_scenario_change` under the migration lifecycle. Nothing consumes the scaffold today.

## 8. Comparison with the prior authoring capabilities

Live status of the six from SDA's 2026-09-21 run (`scenario-driven-architecture/docs/observability-capability-coverage-2026-09-21/run-findings.md` and `analysis.md:44-49`):

| Capability | Live result 2026-09-21 | Stage it owns |
| --- | --- | --- |
| `author-capability-candidate-from-feature-reference` | exit 4, 0 B stdout, `SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING: 'sda-canonical-capability-feature-resolution-port.v1'`; 0 cells | feature resolution/parsing, blueprint-cell selection, lineage, cell candidate binding |
| `author-capability-scenario-conveyor` | exit 0, 163 B, 1 root cell; 30 units, route child retired; `attemptBudget:4`, frozen 40 transitions/15 edge groups/recurrence 256 | orchestration, state machine, resume, bounded recurrence |
| `author-one-scenario-candidate` | exit 0, 93 B `CELL_EXECUTION_FAILED/PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`; model child retired | model-authored scenario meaning (input/event/outcome candidate) |
| `author-one-scenario-solution` | exit 0, same failure; model child retired | model-authored execution authority, operations, transformations/AST, port requirements |
| `author-tooling-capability-candidate` | exit 4, `GRAPH_COMPILER_INVALID_SCENARIO_EVENT`; 0 cells | full tooling authoring pipeline: context admission, profile, ledger, readiness, envelope, testimony, admission, classification, repair, integration, closure |
| `construct-capability-author-delegate-request` | exit 0, 986 B delegate request; filesystem publish port | constructs connector-ready model request from a feature reference; declares `modelInvoked:false` |

Full stage coverage vs these siblings: SDA's gap table rates stages (a) feature parse partial, (b) identity/meaning partial, (c) scenarios "declared but inert", (d) contracts/schemas **absent**, (e) transformations/AST **absent**, (f) execution authorities/ports/providers **absent**, (g) interface partial, (h) validate/admit/publish partial, (i) evaluation absent, (j) resume unwired (`conveyor-declaration-audit.md:200-229`).

**Unique to the scaffold capability** (none of the six does this):
1. Zero-effect pure derivation; it is the only one that *emits an entire mechanical artifact set* for a target capability (8 documents) without calling a model or provider.
2. Automatic completeness accounting: slot derivation + FOUND/NOT_FOUND against a supplied estate inventory and mechanic catalog, findings that refuse silent absence.
3. The bounded **authoring work queue** (`AUTHOR_CAPABILITY`/`RESOLVE_MECHANIC`/`BIND_PROVIDER`/`AUTHOR_SEMANTIC_TRANSFORMATION`) — the next obligation is derived, not asserted.
4. Blueprint conditioning with digest binding, contradiction findings, candidate-vs-admitted distinction, and **embodiment proof** (declared vs generated cells/edges/terminals/slots; refuses `UNDECLARED_EXECUTABLE_TOPOLOGY`).
5. Meaning refusal: emits the root transformation with `expression:null` + `unresolvedTransformationIds` and refuses `SEMANTIC_MEANING_FABRICATED`; contract catalog emitted without schemas.
6. Replay/completeness dispositions (`SCAFFOLD_READY|SCAFFOLD_INCOMPLETE|HELD`; `SCENARIO_ONLY|TOPOLOGY_RESOLVED|INTERFACES_RESOLVED|COMPOSITION_RESOLVED`).

**Pieces to reuse from each**:
- `construct-capability-author-delegate-request` — the front door: featureReference -> repository observation -> delegate request; its request shape is what should feed the scaffold's `declaredScenarios`/`declaredTopology` once feature resolution works.
- `author-capability-candidate-from-feature-reference` — parse a feature into capability shell, scenario connectors, contracts and dependencies; this is the missing producer of the scaffold request (`declaredScenarios`, `declaredTopology`, `terminalNodes`). Its overlay binding is itself missing, so this must be repaired first.
- `author-one-scenario-candidate` / `author-one-scenario-solution` — the model/authoring mechanisms that should fill scaffold child units 4-16 (slot derivation is deterministic and already in the root, but scenario meaning and execution authority/AST are exactly stages (c)/(e) that the scaffold leaves unresolved). Their projected model child is retired and currently fails closed.
- `author-tooling-capability-candidate` — the convergence/refinement and repair/closure half that must consume the scaffold outcome before migration; currently exits 4 at graph compile.
- `author-capability-scenario-conveyor` — route/state machine, attempt budget, resume/replay and lineage digest, for driving feature -> scaffold -> contract -> transformation -> admission as a bounded recurrence. Its route child is retired and only its root cell runs today.
- Keep from the scaffold itself: the pure derivation, work queue, conditioning/embodiment checks, and the explicit unresolved-meaning marker; add from the siblings: a real contract/schema author, a transformation/AST author, a model invocation child, a filesystem/artifact publication path, and an estate-write seam.

## 9. Position in a model-at-each-altitude authoring pipeline

The scaffold sits at the **capability altitude**, after an admitted (or candidate) design carrier and before convergence/refinement and the migration lifecycle. Its output already carries one artifact per lower altitude, with the lower ones deliberately unresolved:

| Altitude / artifact | Scaffold output today | Gap to executable capability |
| --- | --- | --- |
| Capability (identity/meaning) | `capability.authority.json` `{capabilityId, mode, name, rootScenarioId}`; no user story/experience | no `meaning`/`cli` for `declare_capability_document` |
| Design/blueprint | `blueprint.authority.json` (nodes/edges/terminals, `ADMITS: REQUIRES_CONFORMANCE_AND_HUMAN_BLUEPRINT_ADMISSION`), or bind supplied blueprint by digest | no authored admission |
| Scenario composition | `execution-authorities.authority.json` (root ops + 15 child authorities), `semantic-graph.authority.json` with `transitions: []` | routes/transitions are not derived (by design) and the terminal invoke-return binding is missing |
| Interface | `interfaces.authority.json` (one CLI interface, `sda-authority-transformation-port.v1` bindings) | no projection authorities |
| Contracts | `contracts/contract-catalog.json` only | **no schema files**; catalog aliases ids to `input/outcome/carrier.schema.json` (4 ids to 2 files) -> `CONTRACT_ID_NOT_JSON_SAFE` |
| Transformation/AST | `semantic-transformation.authority.json` with root `expression:null` + `unresolvedTransformationIds` | root expression + contract schemas are the hand-authored remainder (`docs/deriving-contract-schemas.md:363-373`) |
| Providers/ports | provider slots resolved against supplied inventory; no bindings authored | no provider binding authoring unit |
| Fixtures/evaluation | evidence obligations derived; no fixtures emitted | no fixture/evaluation authoring (stage i absent) |

So the pipeline placement is: feature/objective -> (missing) feature resolution -> scaffold request -> **scaffold** (this capability) -> contract derivation / schema authoring -> root transformation editor -> convergence -> migration lifecycle (`declare_capability_document` or `install_scenario_change`) -> proof -> admission. Today only the scaffold node exists, it is blocked, and everything downstream of it is hand work.

## 10. Top 5 gaps

1. **Root invoke-return edge binding missing -> graph execution fails (P0).** `binding:invoke-return:cell:mechanic:generate-executable-capability-scaffold.operation.16` is synthesized by the SDA compiler (`compiler.js:358-370`) and unresolvable by the scheduler (`scheduler.js:362-364`). Result: 15 child cells complete, root derivation never runs, exit 4, 0 B stdout. Reproduced 2026-09-19 (audit) and 2026-09-21 (this observe run).
2. **Contract schemas are not emitted.** `contracts/contract-catalog.json` names files but emits none, and 4 ids alias to 2 filenames (`docs/scaffold-invocation-rapidapi.md:151-168`; `docs/deriving-contract-schemas.md:62-66,164-165,277-292`). Nothing can be admitted, projected or invoked until schemas exist and each id resolves its own file.
3. **No write seam is used or produced.** Authored artifacts exist only in the outcome payload; the scaffold emits neither `sidefx-capability-authority.v1` (for `model.declare_capability_document`) nor `scenario-registration-change.v1` (for `model.install_scenario_change`). No capability names the migration lifecycle that actually installs rows (`implementation-plan-capability-demand-flywheel.md:185-196`). Landing artifacts is a caller script step only.
4. **15 of 16 units are identity passthroughs; no attempt budget/state machine.** All declared child semantics (shell, slot derivation, evidence obligations, replay, completeness) exist only as a single root let-expression; there is no route topology (`transitions: []`), recurrence, or retry budget, so convergence/repair cannot be driven by the declaration. The conveyor's 30-unit route/state machine with `attemptBudget:4` is the sibling that owns this and is itself unwired.
5. **Upstream/downstream producers are missing or retired.** Feature resolution (`author-capability-candidate-from-feature-reference`) fails `SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING`; model child ports for scenario meaning/solution are retired and fail closed (`PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`); the tooling pipeline fails `GRAPH_COMPILER_INVALID_SCENARIO_EVENT`; human-mode reveal/display is broken estate-wide (`OPTION_NOT_APPLICABLE`); the capability retains no user story, so it is invisible to intent-based discovery (`docs/implementation-plan-capability-demand-flywheel.md:166-171`).

## 11. Source index

| Fact | Citation |
| --- | --- |
| Declared graph, contracts, transformations, interfaces | `sfx capability reveal generate-executable-capability-scaffold --json` (live, exit 0); captures `C:\Users\SIDNEY~1\AppData\Local\Temp\opencode\altitude-research\reveal-scaffold*.json` |
| Human-lane failure, estate-wide | live runs 2026-09-21 (`--as meaning`, plain, `--as circuit`, `list-capabilities` all exit 4 `OPTION_NOT_APPLICABLE`); SDA `docs/observability-capability-coverage-2026-09-21/run-findings.md:7,103` |
| Live observe failure + lane events | our run, capture `...\altitude-research\observe-scaffold.err.txt` and sink SSE `...\sink-events.sse`; audit `evidence/capability-wiring-audit-20260919/generate-executable-capability-scaffold.{run-meta,run.stderr,fixture-input}.json` |
| Status/shape/ports | `evidence/capability-wiring-audit-20260919/capability-statuses.json` |
| Pure/zero-write statement | feature text embedded in reveal; `docs/deriving-contract-schemas.md:119-132`; `docs/scaffold-invocation-rapidapi.md:192-197` |
| Prior successful runs + findings | `docs/deriving-contract-schemas.md:60-165`; `docs/scaffold-invocation-rapidapi.md:9-57,151-179`; `docs/research/scaffold-projection-gap/undefined-literal-repair-decision.md:1-133` |
| Write seam | `sql/schema/authoring-procedures.sql:33`; `sql/schema/declare-scenario.sql:68`; `sql/schema/install-scenario-change.sql:4-37`; `sql/migrations/declare-json-authoring-surface.sql:4-9,55-81,128-186` |
| Pipeline placement | `docs/implementation-plan-capability-demand-flywheel.md:175-203`; SDA `docs/conveyor-authoring-readiness-2026-09-21/conveyor-declaration-audit.md:200-229` |
| Sibling live status | SDA `docs/observability-capability-coverage-2026-09-21/run-findings.md:9-79`, `analysis.md:44-49` |
| Compiler/scheduler blocker | SDA `languages/typescript/runtimes/node/semantic-execution-graph/compiler.js:358-370`, `scheduler.js:362-364`; same throw in C#/Java/Go/Python runtimes |
| Source capsule/declaration | `content-creation-mission/data/capsule-evidence/capabilities/generate-executable-capability-scaffold.json`; `content-creation-mission/declarations/capability-content/generate-executable-capability-scaffold.json`; `content-creation-mission/data/source-features/generate-executable-capability-scaffold.feature` |