# Revised, leverage-first plan for LLM authoring tools

**Date:** 2026-09-22. **Read-only research**; this file is the only artifact created. No DB writes, no commits.
**Repos:** `C:\lab\repos\sfx-embody` (`E:`, HEAD `a4ce21c` = P0 committed) and
`C:\lab\repos\scenario-driven-architecture` (`SDA:`, HEAD `c095941`, P0 schemas untracked).
**Consumed:** `SDA:docs/llm-authoring-tools-2026-09-21/` (all five files),
`SDA:docs/model-at-each-authoring-altitude-2026-09-21/` (analysis, altitude-model-map, candidate-admit-pipeline,
failure review), `SDA:docs/conveyor-authoring-readiness-2026-09-21/` (all four files),
`SDA:docs/observability-capability-coverage-2026-09-21/`, `E:sql/migrations/declare-model-tool-registry.{sql,commit.sql}`,
`E:sql/migrations/declare-capability-candidate-filing.sql`, `E:config/sfx.commands.json`,
`SDA:kernel/schemas/`, and the two MCP capability declarations/evidence.

**Thesis verified in this pass.** The estate already owns nearly every mechanism: the live structured-generation
lane, declared reads, contracts-as-rows in the boot authority, provider add, candidate filing, and the declared-change
executor. The prior plan's real defect is not tool coverage; it is **schema drift**: it published estate-domain,
tool-loop shapes as kernel schema files and duplicated the tool catalog as both a `model-tool-catalog.v1`
authority and 31 `TOOL` definitions. The correction is withdrawal plus rows, not new machinery.

**Live-state record (repository evidence, not re-queried).** P0 is installed per the commit message
`E:a4ce21c`: `tool-registration-change` kind, three reads (`list-tools`, `admit-tool-call`,
`admit-tool-registration-change`), `model-tool-catalog.v1` seeded with 31 entries, and 31 `TOOL` definitions under
`sidefx:tools`; replay `already_declared`; executable counts unchanged (capabilities 324, contracts 831,
scenarios 958, ports 1140). `capability-candidate` filing is live (three admitted kinds). First inspect step of the
plan below confirms the live rows.

---

## 1. What to delete / withdraw

The prior plan published the same shapes twice: as untracked/committed kernel schema files and as estate authority
`changeContracts` rows. The kernel schema plane is for kernel-owned envelopes and the projected boot authority
(`SDA:kernel/schemas/README.md:14-46`); domain tool/candidate/alignment contracts are estate rows. Dispositions:

| # | Artifact (current state) | Disposition | Home instead / why |
| --- | --- | --- | --- |
| 1 | `SDA:kernel/schemas/governed-tool-call.v1.schema.json` (untracked) | **Delete file.** | The call is the model proposal inside `normalizedResponse.structuredValue`, shaped by the lane's `responsePolicy.schema` and validated against the tool's own declared input contract; call identity already exists on `governed-model-response-evidence.v1` (`requestId`, `requestHash`, `responseHash`, `effectLineage`). If a compiled call shape is ever needed, publish it as an authority `changeContracts` row (estate data), never a kernel file. |
| 2 | `SDA:kernel/schemas/governed-tool-result.v1.schema.json` (untracked) | **Delete file.** | The result is the invoked capability's outcome document plus the kind's `change-admitted.v1` admission row plus its receipt. No new result shape is needed. |
| 3 | `SDA:kernel/schemas/model-tool-catalog.v1.schema.json` (untracked) | **Delete file.** | The catalog is declared data: `TOOL` semantic definitions plus the `list-tools` read. Schematizing non-wire declared data is drift; it also encouraged a duplicate 31-entry catalog seed. |
| 4 | `SDA:kernel/schemas/capability-candidate-bundle.v1.schema.json`, `capability-candidate-receipt.v1.schema.json`, `alignment-evaluation.v1.schema.json` (committed in `SDA:170a11e`) | **Withdraw from `kernel/schemas/` (git rm).** | All three are already estate `changeContracts` rows in `sda-kernel-boot-data-access.v1` (`E:sql/migrations/declare-capability-candidate-filing.sql:13-14,111-115`). The executor compiles payload and result contracts from the authority (`SDA:languages/typescript/src/kernel/bootstrap/declared-change.mjs:14-20,38-62`), so the kernel files are duplication. |
| 5 | Estate: `model-tool-catalog.v1` AUTHORITY definition + its `changeContracts` key (`E:sql/migrations/declare-model-tool-registry.sql:279,292,306`) | **Withdraw by re-mint.** | Duplicate of the 31 `TOOL` rows. One source: `TOOL` definitions. The old definition may remain as unselected history; stop reading it and remove the contract key. |
| 6 | Estate: `tool-registration-change` kind + `admit-tool-registration-change` read + admission/operation rows + `tool-registration-change.v1`/`-installed.v1` contracts + `model.install_tool_registration_change` (`:246-274,288-289,333`) | **Withdraw by re-mint; drop the installer (or leave unreachable if drop cost is high).** | Registry changes are trusted migrations; the model loop must never hold a registration path. A second registration route has no consumer and widens the write surface. |
| 7 | Proposed but never declared: `TOOL_CALL`/`TOOL_RESULT` object kinds and `model.record_tool_call`/`record_tool_result` (`SDA:docs/llm-authoring-tools-2026-09-21/tool-registry-and-write-sql.md` §3.2-3.3) | **Never declare; unnecessary.** | The candidate receipt plus the (now emitted) `modelResponse` and failure testimony carry the sequence; no ledger is needed for the first loop. |
| 8 | P0 registry seeds to keep: 31 `TOOL` rows, `list-tools`, `admit-tool-call`; kernel observation emission from `SDA:170a11e` / `E:f9abee3` | **Keep.** | `TOOL` + `list-tools` is the model-visible catalog; `admit-tool-call` is the call admission. Observation emission is kernel testimony against the estate-declared telemetry authority, not a domain schema. |

No MCP artifact is withdrawn: the two MCP capabilities are declared, installed delivery projections and are untouched.
No kernel code is deleted; the withdrawn items are schema files and estate rows.

---

## 2. Leverage map

Rule: each row names the mechanism that already provides the capability, and the **rows** (never code) that must be
newly declared. `Change kind` means one payload contract in `changeContracts`, one observation admission read, one
granted wrapper around an existing installer, and one declared verification recipe.

### 2.1 Shared tools (S1-S9)

| Tool | Existing mechanism today | Newly declared (rows only) |
| --- | --- | --- |
| **S1 `inventory.read`** | Declared reads `list-capabilities`, `list-providers`, `read-provider-configuration`; SQL `model.inspect_capability`; boot read `mechanic-definitions`; P0 `list-tools` | Optional read row wrapping `mechanic-definitions`; bind each `TOOL` row to its `capabilityId` (see S1 gap under P0: seeded rows carry none) |
| **S2 `capability.search`** | `list-capabilities` find scenario (literal substring); semantic pipeline retired, corpus frozen (`SDA:.../altitude-tool-catalog.md:73`) | None. Fix the empty-result find bug as a statement/row fix, not a new tool |
| **S3 `capability.read`** | Declared reads `read-capability-meaning`, `read-scenario-authority`, `read-declared-authority`, `read-declared-capability-document`, `read-retained-publication`; `sfx capability reveal` | None |
| **S4 `contract.read`** | SQL inspection only; no declared inventory | One statement-only read row (contract id, version, schema digest, owner) over `model.contract`/`contract_version`/`schema_object` |
| **S5 `preflight.run`** | Declared-change executor; recipes `capability-invocation`, `capability-fixtures` (`SDA:languages/typescript/src/kernel/bootstrap/change-verification.mjs:12-78`) | Per-kind verification recipe is a row in the kind; no new recipe code |
| **S6 `candidate.file`** | Live `capability-candidate` kind + `admit-capability-candidate` read + `model.register_capability_candidate`; receipt under `sidefx:candidates` (`E:sql/migrations/declare-capability-candidate-filing.sql:40-76`) | None. Use as the only durable propose path |
| **S7 `candidate.read`** | No declared reader | One statement-only read row over `analysis.v_selected_semantic_definition` (`object_kind='AUTHORITY'`, `namespace_id='sidefx:candidates'`) |
| **S8 `observation.read`** | `sfx capability observe`; declared telemetry authority; failure + `modelResponse` emission landed (`E:f9abee3`, `SDA:170a11e`) | None. Live re-check is a phase inspect step |
| **S9 `capability.document.install`** | `model.declare_capability_document` (one document to all rows, digest-idempotent, proven 95 s T0 to verified) | Only the `capability-authoring` kind rows that make the surface model-reachable through admission |

### 2.2 Authoring altitudes (A1-A11)

| Altitude | Existing mechanism today | Newly declared (rows only) |
| --- | --- | --- |
| **A1 Intent / feature parse** | Live text lane: `request-capability-from-objective` -> structured generation (Gemini, proven 2026-09-21) -> declared read resolution -> declared route (`E:sql/migrations/declare-agent-capability.sql:37,56-99,164-166,211-212`); `analysis.capability_relevance`; admitted `sda-canonical-capability-feature-resolution-port.v1` | Feature-resolution consumer overlay binding (fixes `SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING`, `SDA:.../run-findings.md:14`); `TOOL.capabilityId` bindings. `feature-binding-change` kind only if parsed-feature persistence is wanted; otherwise `model.declare_capability_feature` rides `capability-authoring` |
| **A2 Capability identity / meaning** | `model.author_capability_meaning` + `model.declare_capability_document` + `model.scaffold_capability` (writers live) | `capability-authoring` kind (contract + admission read + grant of `declare_capability_document` guarded to a new id + `capability-fixtures` recipe) |
| **A3 Scenario I->E->O** | `model.declare_scenario` + `model.install_scenario_change`; admitted `scenario-registration` pinned to `say-hello-world` | `scenario-authoring` kind generalizing the pinned admission; candidate members already ride filing |
| **A4 Contracts / schemas** | `model.declare_contract` / `model.configure_contract`; admitted platform capability `sda-schema-contract-admission.v1` (`SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:427-441`) | `contract-change` kind rows; S4 read row |
| **A5 `$.semantics` envelope** | `model.put_semantic_definition` (kind-free) + `sidefx-semantic-definition.v1`; kind installers already call it | None standalone. The prior plan's thin wrapper is unnecessary; the per-altitude kind installers write the envelope |
| **A6 Transformation AST** | `model.put_semantic_definition 'TRANSFORMATION'` + `model.normalize_transformation_expression`; provider-route transforms already installed by `install_provider_binding_change` | `transformation-change` kind rows. `ast.repair` unnecessary in v1: a repair is a new candidate, not a new unit |
| **A7 Execution authorities / ports** | `model.declare_scenario` authority/port sections; `model.bind_provider`; `model.scaffold_composed_capability` | `execution-authority-change` kind rows, or fold into `scenario-authoring` since the same writer covers both |
| **A8 Providers / bindings / overlays** | Six-stage `provider add`; admitted `provider-binding` + `model.install_provider_binding_change`; `sfx provider set` / declared provider reads; HELD writes nothing | A proposal capability (port binding to placement B/A, outcome `provider-binding-change.v1`) so the model can produce the document; no new kind. Overlay rows stay target DML; no overlay kind in v1 |
| **A9 Interface / CLI display** | `model.configure_interface`; `cli` member of the one-document surface | Rides `capability-authoring`; no standalone kind |
| **A10 Fixtures / proof** | `model.add_example`; fixture block of `model.install_scenario_change`; contract `consumer-capability-fixtures.v1`; `capability-fixtures` recipe | Fixture member rides `capability-authoring`/`scenario-authoring`. Proof-obligation writer: deferred, unnecessary (alignment dimension only) |
| **A11 Alignment / convergence** | Receipt placeholder in `capability-candidate-receipt.v1`; `alignment-evaluation.v1` already in `changeContracts`; concurrent dispatch graph v2 tested | `alignment-evaluation` + `candidate-decision` receipt-only kinds (installer = `put_semantic_definition`), plus either a declared read or an SEJ pure declaration for convergence distance |

**Shared-tools count that needs new rows: 3 reads (S1 partial, S4, S7) and 1 kind (S9).** Every authoring altitude
needs at most one kind plus one read; all writers exist.

---

## 3. Tool surface decision

| Option | Evidence | Verdict |
| --- | --- | --- |
| **(a) MCP tools via the two existing MCP capabilities** (`deliver-capability-change-mcp`, `deliver-capsule-estate-mcp`) | They are declared delivery projections of the capability-change lifecycle (open/seal/publish/observe) with their own carriers (`E:docs/research/scenario-experiences/scenario-inventory.md:198-208`; `E:docs/implementation-plan-next-wave.md:16-24`). Their routing/effect ports were retired, so they fail closed (CD-D6, `E:docs/implementation-plan-capability-demand-flywheel.md:287`). No MCP server exists in either repo (searches: no server/protocol code, only capability declarations). External-client wiring and a server run are explicitly deferred (`E:docs/implementation-plan-next-wave.md:63-68`). | **Reject as the model loop's transport.** It would add hand-authored server code, carries only change-lifecycle tools, and today fails closed. Keep as the external-agentic-client projection once a client exists. |
| **(b) Structured-generation propose -> platform execute lane** | Live and proven: text -> relevance read -> Gemini structured generation -> declared read resolution -> declared route -> declared execution (`E:sql/migrations/declare-agent-capability.sql:37,56-99,164-166,211`; live receipt `SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:84`). The connector request is closed structured generation with no `tools` member (`SDA:docs/llm-authoring-tools-2026-09-21/model-tool-substrate.md` A.2). P0 already installed `list-tools` and `admit-tool-call` for exactly this lane. | **Recommend.** Only substrate that is live, needs no connector or kernel change, and already has its catalog read installed. The change is two declared transformations: generalize `{capability,input}` to `{tool,arguments}` and replace the literal admission predicate with a registry lookup. |
| **(c) A new declared-read tool surface** | Declared reads execute through `sda-embodiment-plan-port.v1` + `semantic-execution-graph-declared-read-provider.mjs:6-22`; reads are how the platform executes read/derive tools. But there is no model-facing mid-loop read invocation, no conversation identity, and no `sfx` command path for declared reads yet (P0 commit `E:a4ce21c`). | **Not a separate option.** Reads are the *implementation* of (b)'s read/derive tools, not an alternative transport. Reject "new surface"; use rows. |

**Recommendation: (b), with (c)'s declared reads and authority transformations as the executors and MCP (a) deferred
to external clients.**

**Transport / invocation path.** `sfx capability invoke request-capability-from-objective --input ... --json` runs
the lane inside the estate: the declared request builder emits `governed-model-invocation-request.v1`, the governed
HTTP exchange calls Gemini, and the platform resolves and routes the proposal. `sfx` **does not** invoke the MCP
capability (no command maps to it), and there is **no MCP server in the estate or kernel**. The tool catalog reaches
the model through the system prompt rendered from `list-tools` and a `{tool,arguments}` schema, exactly as the
relevance filter renders the visible set today (`E:sql/migrations/declare-agent-relevance-filter.sql:146-187`).
The model never executes: the route selects a declared scenario/port.

**Correction to the prior tool definitions.** P0 and `tool-to-altitude.v1.json` do not bind tools to capabilities;
the seeded `TOOL` rows carry no `capabilityId` (`E:sql/migrations/declare-model-tool-registry.sql:307-319`), and 21
of 31 input contracts do not resolve (P0 commit). A tool that cannot resolve to a selected capability cannot be
routed. The registry must either bind each eligible row to `capabilityId` + target scenario/input path, or mark it
`toolEligible:false`; `list-tools` must report callable status from resolution, not a static boolean.

---

## 4. Validation without new schemas

All validation below uses rows that exist or the kinds' own admissions. No kernel schema is added.

| Altitude | Model output validated by | Consumer |
| --- | --- | --- |
| A1 Intent | Lane `responsePolicy.schema` (`{tool,arguments}` after C2); declaration existence via the resolution read; route decision; `admit-tool-call` for registry/contract match | Agent lane route (`decide-agent-route`) |
| A1 Feature | `capability-feature-authoring-request.v1` -> `canonical-capability-feature.v1` through the admitted resolution port; pinning checked by `declare_capability_feature` | Feature-resolution port + `feature-binding-change` admission (if declared) |
| A2 Meaning | Candidate member contract in `changeContracts` at `prepare`; candidate admission read; then `capability-authoring` admission (new-id, references resolve, no secret-shaped values) + procedure guards | `admit-capability-candidate`; `capability-authoring` installer |
| A3 Scenario | `$.scenario`/`$.operations`/`$.port_bindings` contract; `model.declare_scenario` guards (`SCENARIO_FACES_REQUIRED`, `SCENARIO_CONTRACT_NOT_DECLARED`, `SCENARIO_OPERATION_BINDING_NOT_DECLARED`); `capability-fixtures` | `scenario-authoring` admission + preflight recipe |
| A4 Contracts | `contract-change` payload schema at `prepare`; `sda-schema-contract-admission.v1` compiles the schema and validates payloads at graph compilation; `capability-invocation` | `contract-change` installer; graph compiler / preflight |
| A5 Envelope | `sidefx-semantic-definition.v1` envelope shape; selected-definition resolution; the owning kind's admission | Candidate admission; kind installer |
| A6 AST | `transformation-change` admission (valid expression tree, input paths exist, output emits outcome contract); `model.normalize_transformation_expression`; `capability-invocation` | `transformation-change` admission + preflight |
| A7 Authority / ports | `execution-authority-change` admission (every operation resolves to a port or selected scenario; effect ports name a platform capability); graph compilation in preflight | `execution-authority-change` / `scenario-authoring` admission + compiler |
| A8 Providers | `author-provider-configuration-change` field-by-field grading (named findings); HELD installs nothing; installer re-validates mapping, endpoint digest, credential reference shape | `sfx provider set` / provider add; `provider-binding` admission |
| A9 Interface | `cli` member contract in the candidate bundle; digest-guarded `model.configure_interface`; `capability-fixtures` | `capability-authoring` installer; preflight |
| A10 Fixtures | Fixture contract `consumer-capability-fixtures.v1`; executed by the `capability-fixtures` recipe (terminal scenario, sequence, outcome assertions) | Preflight/verify |
| A11 Alignment | Ten-dimension evaluation document contract; receipt-only kinds; convergence distance is review data (declared read or SEJ pure program) | Reviewer decision; ACCEPTED-receipt digest gate on executable kinds |

Two honest caveats, both already visible in the live rows: (1) the filing admission currently admits every altitude
member with a fixed reason and does not validate sub-documents
(`E:sql/migrations/declare-capability-candidate-filing.sql:63-67`) - real validation arrives with each executable
kind's admission read; (2) the filing kind's verification recipe invokes the claimed capability, so a brand-new
capability is filed only after the executable kinds exist or with an uncommitted-install fixture recipe
(`SDA:docs/llm-authoring-tools-2026-09-21/tool-execution-and-write-path.md:266-274`). Treat both as phase
preconditions, not defects.

---

## 5. Revised phase plan

Database/declaration-only after C0; no kernel code. Every phase exits through `prepare`, `dry-run`, uncommitted
`preflight`, `install`, byte-identical replay, and `verify` (`SDA:run-declared-change.mjs:9-31`).

**C0 - Withdraw the drift (files + one re-mint).**
Delete the three untracked kernel schemas; `git rm` the three committed candidate/alignment kernel schemas.
Re-mint `sda-kernel-boot-data-access.v1` with a `.sql`/`.commit.sql` pair modeled on
`declare-model-tool-registry.sql`: remove the `model-tool-catalog.v1` contract key, the
`tool-registration-change` kind/admission/operation rows, the `admit-tool-registration-change` read, and the
`tool-registration-change*` contracts; keep `TOOL` rows, `list-tools`, `admit-tool-call`; update the fixed-point
digest guard.
*Inspect:* SDA `git status` clean; OPENJSON of authority `reads`/`changeKinds`/`changeContracts`; `TOOL` definition
count (31); `list_tools_summary` still returns input 10 resolved / 21 NULL; executable counts unchanged.
*Exit:* re-mint replays; `list-tools` unchanged; no registration kind reachable.

**C1 - Make the registry executable (rows only).**
Re-seed the 31 `TOOL` definitions with `capabilityId`, target scenario/input path, and derived `toolEligible`:
eligible only when both contracts resolve to selected `CONTRACT`s and the owning capability is selected. Register
the read/derive subset only.
*Inspect:* `list-tools` - every eligible row joins a selected capability; contract resolution counts rise; a PROPOSED
tool is `toolEligible:false`; `admit-tool-call` HELDs unknown tool/contract mismatch.
*Exit:* the catalog equals the callable surface; no eligible row is unresolvable.

**C2 - Project the catalog into the lane and generalize the route (rows only).**
Re-declare `build-agent-model-request`: schema `{tool,arguments}`, eligible tools rendered into the system prompt,
catalog hash bound in lineage (relevance-filter pattern). Replace `decide-agent-route`'s literal equality with a
registry lookup that still returns exactly one route.
*Inspect:* `sfx capability invoke request-capability-from-objective`; `sfx capability observe` shows `modelResponse`
plus cell in/out shapes; a non-registered tool refuses.
*Exit:* one model call selects a registered read tool, the declared read executes, and the invocation returns an
outcome; zero writes.

**C3 - Candidate filing as the propose path (live rows).**
Declare the `candidate.read` read row (S7). File one existing-capability bundle end to end.
*Inspect:* receipt definition under `sidefx:candidates`; byte-identical replay `already_installed`; revised bundle
`CANDIDATE_REVISION_NOT_ADMITTED`; HELD findings.
*Exit:* model run -> candidate receipt chain; no executable row changes.

**C4 - First executable kind.**
Recommended `capability-authoring` (covers A2/A3/A4/A9 through one proven document surface, `capability-fixtures`
recipe); fallback `contract-change` if the new-id/reference admission is not affordable this wave. Declare payload
contract + admission read + granted wrapper reusing `model.declare_capability_document` + verification recipe; add
the ACCEPTED-receipt digest join at the same time.
*Inspect:* prepare/dry-run/preflight/install/replay for the new kind; preflight applies uncommitted and invokes the
new capability through the kernel's declared reads on the same connection; guard observe/restore; no matching
ACCEPTED receipt -> HELD.
*Exit:* one filed candidate installs a complete non-provider capability whose fixtures pass in preflight and verify
after commit.

**C5 - Content kinds on demand.**
`scenario-authoring` (generalize the pinned admission), `transformation-change`, `execution-authority-change`; each
one payload contract, one admission read, one grant of the existing writer, one recipe. No new executable semantics.
*Inspect:* the C4 inspect set per kind; graph compilation runs all cell altitudes in preflight.
*Exit:* a candidate bundle authors AST + ports + a provider route; the installed capability reaches the provider.

**C6 - Provider proposal and alignment (last).**
Declare the provider proposal capability (placement B/A, outcome `provider-binding-change.v1`); then
`alignment-evaluation` + `candidate-decision` receipt-only kinds. Multi-model runs use concurrent dispatch. The
convergence distance is a declared read first; SEJ only if a second consumer or language needs it.
*Inspect:* provider HELD path returns field-named findings and installs nothing; evaluation receipt is readable; the
ACCEPTED-digest gate HELDs installs without a decision.
*Exit:* propose -> grade -> evaluate -> decide -> install with a receipt chain.

**C7 - External MCP (trigger only).**
Only when an external agentic client is admitted: repair/re-point `deliver-capability-change-mcp` ports and run an
MCP server outside the repo. The model lane stays on C2.
*Inspect:* one governed change round-trips through MCP or the surface is recorded as deferred with a trigger.
*Exit:* the external client sees exactly the declared change tools.

---

## 6. Open questions (builder decisions, at most five)

1. **Withdrawal scope.** Remove the registration kind and catalog definition now (one re-mint; clean surface), or
   keep them inert (no migration; drift and an unreachable second write path remain). Recommended: remove.
   *Consequence:* one authority re-mint with a digest-guard rebase; the P0 commit's validation queries must be rerun.
2. **First executable kind.** `capability-authoring` (broadest altitude coverage; new-id and reference-resolution
   admission is more complex) versus `contract-change` (smallest; `sda-schema-contract-admission.v1` already
   validates at invocation) versus both in one phase. Recommended: `capability-authoring` with `contract-change` as
   fallback. *Consequence:* choosing the fallback first delays scenario/meaning authoring by one phase but lowers
   admission risk.
3. **Tool-to-capability binding.** Bind each `TOOL` row to a capability and target scenario/input path (route lookup
   executes), or keep `TOOL` as catalog metadata and declare a separate tool-route authority. Recommended: bind on
   the row, one source. *Consequence:* re-seeding 31 rows; the catalog becomes executable truth and must be
   re-seeded whenever a capability is renamed.
4. **Filing validation timing.** Leave the permissive receipt admission as the propose gate until each executable
   kind lands, or require an ACCEPTED receipt digest from the first executable kind (C4). Recommended: gate from C4.
   *Consequence:* earlier governance, but every install now needs a reviewer identity and a decision row.
5. **Alignment home.** Declared read (SQL, estate-only, cheap) versus SEJ pure declaration (portable, requires a
   kernel declaration file and shared resolver support that Go/Java still lack) versus defer. Recommended: declared
   read first; SEJ only when a second language consumes it. *Consequence:* deferring leaves convergence distance
   a review number, not a computed one; SEJ first would put a kernel artifact ahead of its consumer.

---

## 7. Citation index (primary)

- P0 registry: `E:sql/migrations/declare-model-tool-registry.sql` (reads 223-245, kind 246-274, contracts 275-279,
  catalog seed 122-124,306, TOOL seed 307-332, rollback 414); install record `E:a4ce21c`.
- Candidate filing: `E:sql/migrations/declare-capability-candidate-filing.sql` (contracts 13-14,111-115, installer
  40-76, permissive admissions 63-67).
- Lane and placement B: `E:sql/migrations/declare-agent-capability.sql:37,56-99,164-166,211-212`;
  `E:sql/migrations/declare-agent-relevance-filter.sql:146-187,260-268`;
  `SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:84`.
- Executor and recipes: `SDA:languages/typescript/src/kernel/bootstrap/declared-change.mjs:14-20,29-62,127-202`;
  `run-declared-change.mjs:9-31`; `change-verification.mjs:12-78`.
- Reads: `SDA:languages/typescript/runtimes/node/semantic-execution-graph-declared-read-provider.mjs:6-22`;
  `sda-embodiment-plan-port.v1` binding at `E:sql/migrations/declare-agent-capability.sql:166`.
- Writers: `E:sql/schema/authoring-procedures.sql:33-1773`; `E:sql/schema/declare-scenario.sql:2-286`.
- Contract admission: `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:427-441`.
- MCP: `E:docs/research/scenario-experiences/scenario-inventory.md:198-208`;
  `E:docs/implementation-plan-next-wave.md:16-24,59-68`; CD-D6 `E:docs/implementation-plan-capability-demand-flywheel.md:287`.
- Kernel schema law: `SDA:kernel/schemas/README.md:14-46`.
- Prior research: `SDA:docs/llm-authoring-tools-2026-09-21/*`,
  `SDA:docs/model-at-each-authoring-altitude-2026-09-21/*`,
  `SDA:docs/conveyor-authoring-readiness-2026-09-21/*`.
