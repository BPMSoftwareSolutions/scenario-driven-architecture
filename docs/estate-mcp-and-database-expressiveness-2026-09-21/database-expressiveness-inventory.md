# Database expressiveness inventory — is "database-only" limiting?

**Date:** 2026-09-21
**Scope:** read-only inspection of `E:` = `C:\lab\repos\sfx-embody` and `S:` = `C:\lab\repos\scenario-driven-architecture`.
**Question settled:** is the prior claim — "JSON contracts/schemas are unnecessary without code" — myopic?

**Verdict:** yes, the claim was too narrow. The estate already declares JSON Schema documents, change
documents, tool descriptors, change families, declared reads, view/TVF-backed derivations, command and
protocol vocabularies, fixtures, projection authority, telemetry allowlists and kernel acceptance criteria
as rows, and the installed kernel validates them with AJV / procedure guards at runtime. New JSON
contracts and schemas are rows, not files. Code is required at exactly four seams — new platform
mechanics, new `sourceKind` resolvers, new expression/SEJ vocabulary, and new transport/projection
targets — plus the irreducible three (frontdoor/loader, DB connection, bootstrap installer).

---

## 1. Contract machinery as rows (declaration → selection → runtime validation)

### 1.1 How a schema/contract is declared as a row

`model.declare_contract` (`E:sql/schema/declare-scenario.sql:37-66`) does four row writes:

1. **Schema bytes → `source.content_object`** — the JSON document is UTF-8 encoded and inserted
   content-addressed by `HASHBYTES('SHA2_256', …)` (`E:sql/schema/declare-scenario.sql:44-47`).
2. **Schema registration → `model.schema_object`** — digest, dialect from `$."$schema"`, and the
   `content_object_pk` (`:48-53`).
3. **Semantic envelope → `model.semantic_object_definition`** via `model.put_semantic_definition`
   (`:54-56`); the envelope carries `schema_digest` + `schema_id` (`:54-55`), and its own address/
   format/digest is built by `put_semantic_definition` (`:20-31`).
4. **Contract identity → `model.contract` + `model.contract_version`**, the latter joining
   `schema_object_pk`, `definition_digest`, `schema_reference_state='RESOLVED'` (`:57-65`).

The same declaration is re-issued in `E:sql/migrations/include-declared-schema-references.sql:23-53`
(where the migration also installs `analysis.fn_contract_schema_closure` at `:695`), and the JSON
authoring surface `model.declare_capability_document` (`E:sql/migrations/declare-json-authoring-surface.sql:81`)
accepts `contracts:[{id,schema}]` and routes each one through `model.declare_contract`
(`E:sql/migrations/declare-observation-telemetry-authority.sql:60-87` is a worked example).

**Schema references (`$ref`) are also rows.** `analysis.fn_contract_schema_closure`
(`E:sql/schema/contract-schema-closure.sql:4-52`) walks `$ref` values across schema documents by
scanning `source.content_object` (`:17-18`) and joining the model's contract/schema rows for siblings
and absolute references (`:31-37,40-47`); `include-relative-schema-references.sql:26-57` extends it for
relative references. The assembly unions the transitive closure per capability
(`E:sql/migrations/include-declared-schema-references.sql:784-796`), so an N-document schema family is
still entirely database-resident.

### 1.2 How the contract is selected

- Globally: `analysis.v_selected_semantic_definition` returns the **highest
  `semantic_object_definition_pk` per semantic object** — later definitions supersede earlier ones
  (`E:sql/schema/select-one-definition-per-declared-id.sql:23-38`).
- Per capability: the assembly picks one contract version per `(capability, contractId)` ordered by
  scenario version then contract version (`E:sql/schema/assemble-execution-declarations.sql:53-67`).

### 1.3 How the kernel validates at runtime

Two distinct validators consume rows:

**(a) Scenario/outcome contracts.** `analysis.v_capability_graph_source` pivots the declared
contract catalog against the declared `contracts/<id>.schema.json` documents into a
`consumer-contract-authorities.v1` document at `$.contractAuthorities`
(`E:sql/migrations/expose-contract-authorities-in-graph-source.sql:46-69,134-135`; the assembly that
produces the catalog + schema-document rows is `E:sql/schema/assemble-execution-declarations.sql:194-208`).
The SDA compiler forwards it as `contractCatalog` (`S:languages/typescript/runtimes/node/semantic-execution-graph/plan-v3.js:3,19`),
the graph executor resolves admission from it (`S:languages/typescript/runtimes/node/semantic-execution-graph-execution-provider.mjs:138-144,155`),
and the Node kernel compiles every contract with **AJV 2020-12**, verifying each
`schemaDigest` before compiling, and throws `CONTRACT_ADMISSION_FAILED` on failure
(`S:languages/typescript/runtimes/node/schema-contract-admission-provider.mjs:69-97`). Consumer-plan
tests use the same path (`S:languages/typescript/runtimes/node/admitted-consumer-platform.mjs:560,771-774`).
When a scenario declares a mechanic binding for `sda-schema-contract-admission.v1`, the schemas arrive
in `binding.configuration.contractAuthorities` (`S:languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs:177`;
a DB-authored example with full schemas inline: `E:sql/migrations/compose-declared-consumer-bindings.sql:180-338`).

**(b) Change-document contracts.** The boot data-access authority has an open `changeContracts`
member whose values *are* JSON Schema documents (schema: `S:languages/typescript/src/kernel/bootstrap/sda-kernel-boot-data-access-authority.v1.schema.json:150-155`).
The kernel compiles them with AJV at admission time (`S:languages/typescript/src/kernel/bootstrap/declared-change.mjs:14-20`)
and rejects a change whose payload fails either the kind payload contract or the admission result
contract (`:43-45,59`). Migrations inject contracts by string surgery on the authority body:
`E:sql/migrations/declare-model-tool-registry.sql:288-292` adds
`tool-registration-change.v1`, `governed-tool-call.v1`, `governed-tool-result.v1`,
`model-tool-catalog.v1`; `E:sql/migrations/declare-capability-candidate-filing.sql:111-116` gates on
four candidate contracts.

**Answer to the framing question:** no new JSON file is needed for a new contract on the invocation or
change path. Declaration is a row write (`declare_contract` or a `changeContracts` member); validation
is AJV over row bytes, digest-checked before use. A file is only warranted as the migration *carrier*
(the `.sql` that performs the row write).

---

## 2. Capability table — what the estate declares as data today

| Artifact | Declared as (row/table) | Consumer | Validated by | Code needed for a new one? |
|---|---|---|---|---|
| JSON Schema contract (scenario input/outcome) | `source.content_object` → `model.schema_object` → `model.contract`/`contract_version` (`E:declare-scenario.sql:37-66`) | `analysis.v_capability_graph_source` → compiler `contractCatalog` → graph scheduler | AJV in kernel (`S:schema-contract-admission-provider.mjs:69-97`), schema digest check `:75-76`; DB digest gate `E:declare-scenario.sql:23` | **No** |
| Referenced sub-schema (`$ref`) | Additional `content_object`/`schema_object` rows, closure-joined | Assembly includes closure documents (`E:include-declared-schema-references.sql:784-796`) | `analysis.fn_contract_schema_closure` (`E:contract-schema-closure.sql:4-52`) + AJV once compiled | **No** |
| Change payload/result contract | `changeContracts.<id>` object in the `sda-kernel-boot-data-access.v1` AUTHORITY row (`E:declare-model-tool-registry.sql:288-292`, `E:declare-capability-candidate-filing.sql:111-116`) | Kernel declared-change executor | AJV compile at admission (`S:declared-change.mjs:14-20`) | **No** |
| Capability envelope (`$.semantics.meaning/cli/routing/authority`) | `model.semantic_object_definition` → `source.content_object` (`E:declare-scenario.sql:2-35`; `E:emit-declared-routing.sql:80-117`) | `analysis.capability_execution_declaration`, `analysis.capability_graph_source`, boot read `capability-authority` | Content digest + selected-definition rule; routing expanded by TVF | **No** |
| Interface authority (`kind cli`) | Assembled per capability from envelope + PORT rows (`E:assemble-execution-declarations.sql:148-161`) | SDA compiler reads `interfaceAuthority.portBindings` (`S:compiler.js:77`); runtime loader | `consumer-interface-authority.v1.schema.json` (`S:kernel/schemas/consumer-interface-authority.schema.json:8-105`) | **No** for new cli interfaces |
| Interface binding (`kind mcp/api/sdk/…`) | Not held in estate rows today; kind vocabulary is schema data (`S:kernel/schemas/interface-binding.schema.json:13`; `…v2:13`) | Canonical surface binding (kernel/consumer contract) | Schema enum | Row-level once a delivery mechanic exists; the transport is code (see §5) |
| Port declaration | `model.port`/`port_version` (`E:declare-scenario.sql:104-126`); config = platform mechanic id, or `{statement,resultColumn}` declared read (`E:declare-read-authority-data.sql:18-22`) | Assembly, compiler port bindings, mechanic registry | `SCENARIO_OPERATION_BINDING_NOT_DECLARED` guard (`E:declare-scenario.sql:146-148`), port version selection | **No** (declared read/mechanic binding) |
| Execution authority + operations | `model.execution_authority(_version)`, `execution_operation`, `operation_port_invocation` (`E:declare-scenario.sql:127-155`) | `execution-authorities.authority.json` (`E:assemble-execution-declarations.sql:103-120`) → compiler | `SCENARIO_OPERATION_BINDING_NOT_DECLARED`, authority profile `execution-authorities.v1` | **No** |
| Transformation (SEJ expression tree) | `model.transformation`/`transformation_version`, profile `json-expression-tree.v1` (`E:declare-agent-capability.sql:128-143`; `E:restore-equity-normalize-expression.sql:24`) | `sda-semantic-value-graph-provider.v1` / authority-transformation mechanic | `model.normalize_transformation_expression`; kernel evaluator at runtime | **No** for new expression instances; **yes** for a new operator |
| Fixture | `model.fixture`, profile `consumer-capability-fixtures.v1` (`E:assemble-execution-declarations.sql:236-253`) | `fixtures.authority.json` → projected conformance tests (`S:admitted-consumer-platform.mjs:725-760`) | Fixture contract validator; `FIXTURE_OUTCOME_ASSERTION_DIVERGED` (`S:node-mechanic-registry-loader.mjs:130-141`) | **No** |
| Projection authority | AUTHORITY row `registered-projection-authority-set.v1` in `sidefx:authorities`, authority_kind `PROJECTION` (`E:declare-consumer-execution-embodiment-plan.sql:279-290`) | Compiler/plan projection; provider selection | Authority profile + digest | Row for selection; **code** for a new projection target provider |
| Tool descriptor (`model-tool-catalog.v1`) | AUTHORITY row `sidefx:tools/model-tool-catalog.v1` (`E:declare-model-tool-registry.sql:306`), with per-tool entries + changeContracts | Declared read `list-tools` (`:223-231`), `admit-tool-call`, `admit-tool-registration-change`; kernel change kind | AJV (`changeContracts`), read `resultMapping` recordset check (`:230`), procedure guards | **No** |
| Candidate bundle/receipt | Change kind `capability-candidate` + four `changeContracts`; receipt written as AUTHORITY row under `sidefx:candidates` by `model.register_capability_candidate` (`E:declare-capability-candidate-filing.sql:40-76`) | Kernel `admitChange`/`executeChange` then installer procedure (`S:data-access.mjs:110-121`) | AJV admission + result contract (`S:declared-change.mjs:43-45,59,114`); procedure `@@TRANCOUNT`/digest guards (`E:declare-capability-candidate-filing.sql:46-48`) | **No** |
| Observation telemetry authority | Capability + two contracts + declared-read port whose **statement is the authority** (`E:declare-observation-telemetry-authority.sql:50-87`) | Observation/display seam applies the field allowlist | `sda-schema-contract-admission.v1` at boundaries; self-test executes the statement (`:124-133`) | **No** |
| Observation projection read | Capability whose port statement joins plan/testimony (`E:declare-observation-projection.sql:432-436`); `read-invocation-timing` likewise (`E:declare-invocation-timing-reading.sql:82-90`) | `sfx capability observe` / projection readers | Declared-read dispatch + contract admission | **No** |
| Kernel acceptance suite | AUTHORITY row + declared read `read-kernel-acceptance-suite` (`E:declare-kernel-acceptance-suite.sql:1-16,42-45`) | Installed kernel's `kernel-acceptance.mjs` evaluator | Suite validated by SEJ program (`S:kernel-acceptance.mjs:34-58,74`); new invocations are document changes `:6-8` | **No** for new invocations; **yes** for new condition vocabulary |
| Boot data-access authority + read ids | AUTHORITY row `sidefx:authorities/sda-kernel-boot-data-access.v1`, bytes retained (`E:declare-kernel-boot-authority-rows.sql:40-58`) | Kernel ground read (`S:data-access.mjs:15-23,64-92`) | Content digest + JSON parse `:69-76`; shape schema in kernel | **No** for new `tsql` reads; **yes** for new `sourceKind` |
| Command-operation vocabulary | AUTHORITY row `sda-node-command-operations.v1`, updated in place by migration (`E:declare-provider-command-operations.sql:59-77`) | Kernel carrier's verb table | Content digest + declared JSON checks `:64-73`; "a new entity is a row, not a grammar branch" `:13-14` | **No** |
| Provider transport | `$.semantics.transport` on PROVIDER rows (host/method/endpoint authorities) (`E:declare-provider-command-reads.sql:82-100`) | Provider reads + governed HTTP mechanic | Declared read statements; endpoint authority digest | Row for host/method; **code** for a new protocol mechanic |
| SDA authority files (data-access, command-operations) | Ingested byte-for-byte as `source.content_object` + AUTHORITY definitions; source files removed (`E:declare-kernel-boot-authority-rows.sql:8-17,40-58`) | Kernel boot | Digest gates `:45-49` | **No** (files are carriers, not runtime inputs) |

---

## 3. Dynamic surfaces — views, TVFs, declared reads, and installation without kernel code

### 3.1 The `analysis.*` objects (all IDW, all installed by migration)

`CREATE OR ALTER` objects found across `E:sql/`:

- Functions/TVFs: `analysis.capability_execution_declaration`,
  `analysis.capability_graph_source`, `analysis.capability_declared_transitions`,
  `analysis.capability_relevance`, `analysis.fn_contract_schema_closure`,
  `analysis.fn_estate_provider_semantics` (grep of `E:sql`; e.g. install at
  `E:emit-declared-routing.sql:80` and `E:bound-capability-invocation-reads.sql:42`).
- Views: `v_capability_execution_declaration`, `v_capability_graph_source`,
  `v_capability_keyword_index`, `v_capability_fixture_owner_drift`,
  `v_estate_provider_resolved_port_semantics`, `v_provider_slot_candidate`,
  `v_provider_slot_resolution`, `v_selected_semantic_definition`,
  `v_target_capability_provider`, `v_target_provider_implementation`,
  `v_target_provider_profile`.

### 3.2 Installation pattern (idempotent, no kernel involvement)

Every migration drops the model/source guard triggers, opens its own transaction, and
`CREATE OR ALTER`s the object (`E:emit-declared-routing.sql:52-66`; the guard-restore proof is
`E:bound-capability-invocation-reads.sql:10-40`). Adding a derivation is therefore:

1. write the view/TVF in a migration;
2. (optional) point a declared read at it by editing the boot authority body and re-declaring the
   AUTHORITY row — exactly what `E:declare-data-access-provider-change.sql:25-37` did when it replaced
   the inline `capability-authority` statement with `analysis.capability_graph_source(...)`;
3. optionally expose it through a capability with `sda-embodiment-plan-port.v1` and a statement
   (`E:declare-read-authority-data.sql:18-22`) and the JSON authoring surface
   (`E:declare-json-authoring-surface.sql:81`).

**Can the estate add a read/derivation without kernel code? Yes, for `sourceKind:"tsql"`.** Evidence:
`declare-data-access-provider-change.sql` switched the boot read to a TVF with no kernel edit; the
tool registry added reads `list-tools`, `admit-tool-call`, `admit-tool-registration-change` purely by
body surgery (`E:declare-model-tool-registry.sql:153-244`); `declare-observation-projection.sql` and
`declare-provider-command-reads.sql` install multi-hundred-line read statements as port configuration.
Declared-read dispatch is by read id → `sourceKind` (`S:data-access.mjs:94-109`); the kernel comment
states a new source kind *of resolver* — e.g. a JSON-document reader — is registered, not hard-coded
per read (`S:data-access.mjs:47-57`), but only `tsql` is registered today (`:59-62`).

### 3.3 Declared reads as capabilities

Reads are also declared as capabilities, so they gain contracts, scenarios, interface rows and
invocation surfaces without code: `read-authority` (`E:sql/migrations/declare-read-authority-data.sql`),
`read-projected-bodies` (`E:sql/migrations/declare-read-projected-bodies.sql:98-125`),
`read-observation-projection` (`E:sql/migrations/declare-observation-projection.sql:432-436`),
`read-invocation-timing` (`E:sql/migrations/declare-invocation-timing-reading.sql:82-93`),
`read-declared-capability-document` (`E:sql/migrations/declare-read-declared-capability-document.sql`),
`list-capabilities` (`E:sql/migrations/declare-list-capabilities.sql:99-113`), `list-providers` /
`read-provider-configuration` (`E:sql/migrations/declare-provider-command-reads.sql`).

### 3.4 Change documents as data

A change family is declared as rows too: `changeKinds`, `changeAdmissions`, `changeOperations`,
`changeContracts`, `guardSuspensions` and the admission read all live in the boot authority
(schema `S:sda-kernel-boot-data-access-authority.v1.schema.json:118-176`). Admission is itself a
declared read returning `ADMITTED`/`HELD`; the kernel runs it, checks the disposition and validates the
result against the declared result contract before any guard is suspended
(`S:data-access.mjs:110-121`; `S:declared-change.mjs:64-118`). Installer code is a stored procedure
declared in SQL (`E:declare-change-family-admission.sql:20-83`; `E:declare-capability-candidate-filing.sql:40-76`),
reached only through the declared operation row.

---

## 4. Admission/validation — DB-side vs kernel-side

| Validation | Side | Evidence |
|---|---|---|
| Content-address of every definition/schema/document | DB | `HASHBYTES` on insert (`E:declare-scenario.sql:22-25,44-51`); digest/identity gates that refuse divergence (`E:declare-model-tool-registry.sql:104-116`, `E:declare-capability-candidate-filing.sql:87,108`) |
| Contract is JSON and schema `$schema`/`$id` readable | DB | `ISJSON` + `JSON_VALUE` (`E:declare-scenario.sql:43,50-51`) |
| Operation↔port binding complete | DB | `THROW SCENARIO_OPERATION_BINDING_NOT_DECLARED` (`E:declare-scenario.sql:146-148`) |
| Variant form/classification/id | DB | `THROW SCENARIO_VARIANT_*` (`E:declare-scenario.sql:223-228`) |
| Change installer preconditions | DB | `@@TRANCOUNT<>1` / `XACT_STATE()` guards (`E:declare-change-family-admission.sql:26`; `E:declare-capability-candidate-filing.sql:46`) |
| Idempotency / revision refusal | DB | byte-identical replay returns `already_installed`, revised bytes throw (`E:declare-capability-candidate-filing.sql:57-62`) |
| Guard inventory present / suspension explicit | DB + kernel | migrations refuse a non-empty guard inventory (`E:declare-change-family-admission.sql:10-11`); kernel observes and restores triggers (`S:declared-change.mjs:127-151,161-199`) |
| Transaction scope/isolation (serializable, one transaction) | Kernel asserted against SQL session | `SELECT @@TRANCOUNT, XACT_STATE(), isolation_level` (`S:declared-change.mjs:127-133`) |
| Change payload/result contracts | Kernel (AJV) | `S:declared-change.mjs:14-20,43-45,59,93-94,114,177` |
| Scenario input/outcome contracts | Kernel (AJV) | `S:schema-contract-admission-provider.mjs:69-97`; `S:semantic-execution-graph-execution-provider.mjs:138-144` |
| Admission read disposition + result contract | Kernel over DB read | `S:data-access.mjs:111-119` |
| Read result shape (`resultMapping.recordsets`) | Kernel over DB read | `S:data-access.mjs:35-45`; declaration `E:declare-model-tool-registry.sql:230` |
| Interface authority / plan structure | Kernel compiler | `S:compiler.js:77`; consumer-interface-authority schema |
| Model publications (`source.validate_model` gates, e.g. `G_LINEAGE_MEMBER`) | DB bootstrap (outside both repos) | referenced at `E:docs/sidefx-architecture-decision-rubric.md:274,284`; `E:sql/schema/authoring-procedures.sql:17` |
| Table invariants (UNIQUE keys, FK) | DB DDL (outside both repos) | observed key cited in `E:sql/migrations/declare-json-authoring-surface.sql:20` |

Nothing in this table needs a *source* change to add a contract, kind, read, tool, suite invocation or
vocabulary row. The DB does the addressing and gating; the kernel does schema-driven admission.

---

## 5. Protocol surfaces (MCP, HTTP, SDK, CLI)

- **Kind vocabulary exists as schema data.** `interface-binding.schema.json:13` admits
  `semantic, cli, api, sdk, ui, mcp, agent, message, rpc, other` (v2 normalizes `http`→`api`;
  `interface-binding.v2.schema.json:13-14`). `consumer-interface-authority.schema.json:30` admits
  `cli, api, mcp, agent, sdk, ui` for interfaces.
- **What the estate actually assembles today:** one `kind:"cli"` interface per capability with
  `platformCapabilityId:"sda-json-cli.v1"` (`E:sql/schema/assemble-execution-declarations.sql:148-161`;
  also `E:sql/migrations/bound-capability-invocation-reads.sql:226`).
- **MCP/API delivery capabilities exist as rows but are not live.** `deliver-capability-change-mcp`,
  `deliver-capability-change-api` and `-cli` are declared capabilities whose projection-chain bindings
  were explicitly retired/re-pointed as dangling (`E:sql/migrations/compose-declared-projection-chain-bindings.sql:203347-203358`).
  MCP is a named surface (`E:consumer-interface-authority` kind), not a declared transport row.
- **HTTP transport for providers is declared as rows.** `$.semantics.transport.host/method` plus
  endpoint authorities (urlPrefixes, methods, header allowlists, credential reference/injection rule)
  are provider/port rows read by `list-providers`/`read-provider-configuration`
  (`E:sql/migrations/declare-provider-command-reads.sql:82-120`); the exchange itself is the platform
  mechanic `sda-governed-http-exchange-port.v1`.
- **Conclusion for MCP:** an MCP exposure of an existing capability would be an interface row
  (`kind:"mcp"`) + a delivery capability/port binding + a platform mechanic that hosts the transport.
  The first two are data; the transport host is a platform mechanic and therefore kernel/platform code
  (per `E:docs/target-architecture.md:182`: "Adding a platform mechanic is a kernel/platform change;
  binding one is data").

---

## 6. Conclusion

### 6.1 Database-only can do more than the prior claim allowed

1. **Author any JSON Schema contract** for scenario inputs/outcomes, change payloads/results, tool
   calls and references — as `model.contract`/`schema_object`/`content_object` rows or as
   `changeContracts` entries. AJV validates them at runtime with digest enforcement. No files needed.
2. **Declare a whole change family** — kind, payload contract, admission read, installer operation,
   result contract, guard suspension — and have the generic kernel execute it without code.
3. **Add reads and derivations** — new `analysis.*` views/TVFs via `CREATE OR ALTER`, new `tsql` read
   ids in the boot authority, read capabilities whose SQL is port configuration.
4. **Declare operational vocabulary** — command verbs, tool catalog entries, kernel acceptance
   invocations, telemetry field allowlists, fixtures, projection authority sets, model tool calls.
5. **Ingest external JSON authority** (SDA kernel authority documents) as content-addressed rows and
   serve it back through the declared ground read.
6. **Author capabilities from JSON** through `model.declare_capability_document`, which writes the same
   normalized rows as the SQL surface (`E:sql/migrations/declare-json-authoring-surface.sql:1-12,81`).

### 6.2 Code is genuinely required for

1. **New platform mechanics** (e.g. a new transport, a new effect port) — per-language provider bodies;
   binding an existing one is data (`E:docs/target-architecture.md:174-182`).
2. **New `sourceKind` resolvers** beyond the built-in `tsql` (`S:data-access.mjs:53-62`).
3. **New expression operators / SEJ vocabulary** the kernel interprets (transformation instances are
   data; the operator set is not).
4. **New projection targets / consumer application providers.**
5. **The irreducible three**: frontdoor/loader, database connection/query runner, bootstrap installer
   (`E:docs/target-architecture.md:34-59`).
6. **Changing the kernel's own fixed ground read or its boot-authority shape schema** — the authority
   *document* is data, the reader and its structural schema are kernel-side
   (`S:data-access.mjs:15-23`; `S:.../sda-kernel-boot-data-access-authority.v1.schema.json`).

### 6.3 Corrected position

"JSON contracts/schemas are unnecessary without code" conflates *storage* with *validation*. In this
estate the contracts are already DB rows; the validation engines (AJV, procedure guards, SEJ
evaluators) are installed kernel/library code that is driven entirely by those rows. New contracts,
change kinds, reads, tools and vocabularies are database-only changes. The honest boundary is not
"contracts need code" but "**new interpreters need code; new instances are data**" — and the set of
interpreters is small and explicitly enumerated in `E:docs/target-architecture.md:34-59,174-182`.

---

## Appendix A — boot-declared read ids observed in migrations

`capability-authority`, `capability-closure`, `mechanic-definitions`, `provider-authority`,
`execution-delivery`, `scenario-resolver-map`, `admit-capability-candidate`,
`admit-provider-binding-change`, `admit-scenario-registration-change` (grep of
`E:sql/migrations/*.sql` for `"readId"`), plus tool-registry reads `list-tools`, `admit-tool-call`,
`admit-tool-registration-change` (`E:declare-model-tool-registry.sql:223-244`) and the machinery-read
`read-kernel-acceptance-suite` (`E:declare-kernel-acceptance-suite.sql`).

## Appendix B — selected SDA kernel files that interpret those rows

- `S:languages/typescript/src/kernel/bootstrap/data-access.mjs` — ground read, read dispatch, change admission.
- `S:languages/typescript/src/kernel/bootstrap/declared-change.mjs` — AJV over `changeContracts`, guard/transaction enforcement.
- `S:languages/typescript/runtimes/node/schema-contract-admission-provider.mjs` — AJV over `contractAuthorities`.
- `S:languages/typescript/runtimes/node/semantic-execution-graph-execution-provider.mjs` — `plan.contractCatalog` admission.
- `S:languages/typescript/src/kernel/install/kernel-acceptance.mjs` — declared acceptance-suite interpreter.
- Other language homes carry the same contract matrices: `languages/java/.../SemanticExecutionGraphExecutionProvider.java`,
  `languages/go/platform/graph_execution_provider.go`, `languages/cpp/graph/contract_catalog_admission.cpp`,
  `languages/python/src/scenario_kernel/adapters/semantic_execution_graph_execution_provider.py`.
