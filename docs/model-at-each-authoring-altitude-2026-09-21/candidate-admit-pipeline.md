# Candidate admission pipeline: model-authored altitudes -> admitted rows

Research performed 2026-09-21 (read-only; no edits, no commits to either repo).
Repos read: `C:\lab\repos\sfx-embody` (cited `E:`) at HEAD `7b31091`; and
`C:\lab\repos\scenario-driven-architecture` (cited `SDA:`) at HEAD `cabb181`.
Every factual claim cites `file:line`; inference is marked **[INFERENCE]**.

Scope: the all-database-work pipeline that turns model-authored authoring outputs
(feature, capability, scenario, Input->Event->Outcome, contracts, semantic authority,
AST, execution authorities/ports, interface, fixtures, alignment evaluation) into
admitted rows, safely and reviewably. No CLI tools are proposed; only migrations,
procedures and change-kind declarations.

---

## A. Current write machinery facts

### A.1 The declared-change executor

The executor is `SDA:languages/typescript/src/kernel/bootstrap/declared-change.mjs`.
An install selection is a closed envelope:

```json
{ "contractId": "declared-change.v1", "changeKind": "<kind>", "payload": { "contractId": "<payload contract>" } }
```

The envelope is the only caller-controlled install selection; a request cannot
supply SQL, privileges, a changeId, or parameters
(`declared-change.mjs:29-37`). The transport is `declared-change-request.v2`, which
carries the change plus `authorityDigest`, `parametersDigest`, `modelId` pins
(`execute-declared-change.mjs:9-11,18-23`).

`data-access.mjs:110-121` implements prepare/admit/execute:

- `prepareChange` -> `prepareDeclaredChange` resolves exactly one kind, its
  `ADMITTED` policy, matching payload contracts, the granted procedure/parameter,
  the granted guard sets and a valid verification recipe, and compiles the payload
  schema, the admission payload schema and the result contract with Ajv
  (`declared-change.mjs:14-62,67-118`).
- `admitChange` executes the kind's declared observation read and requires exactly
  one recordset with exactly one row whose `disposition` is `ADMITTED`, validated
  against `change-admitted.v1`; otherwise it throws
  `DECLARED_CHANGE_ADMISSION_HELD:<kind>:<reason>` before any guard or installer
  call (`data-access.mjs:111-118`).
- `executePreparedChange` asserts its own physical session state (exactly one
  serializable transaction: `@@TRANCOUNT=1`, `XACT_STATE()=1`,
  `transaction_isolation_level=SERIALIZABLE`), observes each declared guard
  (object id, parent id, definition digest, enabled state), disables only declared
  guards, binds the payload as a driver parameter, calls the named procedure,
  re-asserts scope, validates `returnValue === 0` and the declared result
  contract, then restores every guard and re-observes it. Any guard divergence or
  restore failure prevents commit (`declared-change.mjs:127-202`).

### A.2 Modes: can a declared change COMMIT rows today?

`SDA:languages/typescript/src/kernel/bootstrap/run-declared-change.mjs:9-31`
supports five modes:

| Mode | What it does | Terminal disposition |
| --- | --- | --- |
| `prepare` | pins model + authority digest + parameter digest; resolves admission and contracts; writes nothing | `PREPARED` (rollback) |
| `dry-run` | executes the prepared change inside one serializable transaction, then rolls back | `ROLLED_BACK` |
| `preflight` | `invoke-from-transaction` applies the change uncommitted, executes the kind's declared verification recipes on the same connection, then rolls back | `ROLLED_BACK` |
| `install` | same executor path with `commit: true` | `COMMITTED` |
| `verify` | pins the committed estate, runs the declared verification recipe, rolls back | `VERIFIED` |

**Yes: a declared change COMMITS rows today.** `install` is reachable and has
committed real estate rows (provider route, scenario registration and their
receipts): `E:sql/migrations/install-finance15-equity-fallback.sql:146,210`
(installer called inside a migration ending `COMMIT TRANSACTION;`);
`SDA:docs/declared-change-family-2026-09-19.md:117-121` records the live commit
and replay. The executor never drops or recreates triggers; guard suspension is
disable/restore by declared identity only (`declared-change.mjs:153-160,168-198`).

Important: the lower-level `install` mode does not require a preflight receipt or
automatically execute preceding stages; stage order is only enforced by the
`provider add` command (`SDA:docs/declared-change-family-2026-09-19.md:96-100`;
`SDA:languages/typescript/src/kernel/install/provider-add.mjs:246-298`).

### A.3 Which tables/kinds are admitted today

The selected authority `sda-kernel-boot-data-access.v1` (installed body quoted
from `E:sql/migrations/declare-change-family-admission.sql:87`; also present in
`E:sql/migrations/declare-data-access-provider-change.sql:25`) declares exactly
two change kinds. Extracted rows:

```json
{
  "changeKinds": [
    {"changeKind":"provider-binding","payloadContract":"provider-binding-change.v1",
     "admissionId":"provider-binding-admission.v1",
     "install":{"changeId":"install-provider-binding-change","parameterName":"document"},
     "verification":{"kind":"capability-invocation","capabilityPath":"capabilityId",
       "inputPath":"preflight.input","expectedPath":"preflight.expected",
       "dispositionPath":"route.resolvedDisposition"}},
    {"changeKind":"scenario-registration","payloadContract":"scenario-registration-change.v1",
     "admissionId":"scenario-registration-admission.v1",
     "install":{"changeId":"install-scenario-registration-change","parameterName":"document"},
     "verification":{"kind":"capability-fixtures","capabilityPath":"capabilityId",
       "scenarioPath":"scenario.scenarioId","fixturesPath":"fixtures"}}
  ],
  "changeAdmissions": [
    {"admissionId":"provider-binding-admission.v1","lifecycle":"ADMITTED",
     "payloadContract":"provider-binding-change.v1",
     "payloadAdmissionContract":"provider-binding-admission.v1",
     "changeId":"install-provider-binding-change","parameterName":"document",
     "readId":"admit-provider-binding-change","resultContract":"change-admitted.v1",
     "privileges":{"executeProcedure":{"sourceKind":"tsql",
       "name":"model.install_provider_binding_change"},"suspendGuardSets":["model-write-guards"]}},
    {"admissionId":"scenario-registration-admission.v1","lifecycle":"ADMITTED",
     "payloadContract":"scenario-registration-change.v1",
     "payloadAdmissionContract":"scenario-registration-admission.v1",
     "changeId":"install-scenario-registration-change","parameterName":"document",
     "readId":"admit-scenario-registration-change","resultContract":"change-admitted.v1",
     "privileges":{"executeProcedure":{"sourceKind":"tsql",
       "name":"model.install_scenario_change"},"suspendGuardSets":["model-write-guards"]}}
  ],
  "changeOperations": [
    {"changeId":"install-provider-binding-change","sourceKind":"tsql","classification":"effect",
     "operation":{"kind":"procedure","name":"model.install_provider_binding_change"},
     "parameters":[{"name":"document","contract":"provider-binding-change.v1",
       "binding":"parameter","encoding":"json"}],
     "resultContract":"provider-change-installed.v1",
     "scope":{"transaction":"required","isolation":"serializable"},
     "preconditions":[{"declaredGuardSuspension":"model-write-guards","restoreRequired":true}]},
    {"changeId":"install-scenario-registration-change","sourceKind":"tsql","classification":"effect",
     "operation":{"kind":"procedure","name":"model.install_scenario_change"},
     "parameters":[{"name":"document","contract":"scenario-registration-change.v1",
       "binding":"parameter","encoding":"json"}],
     "resultContract":"scenario-change-installed.v1",
     "scope":{"transaction":"required","isolation":"serializable"},
     "preconditions":[{"declaredGuardSuspension":"model-write-guards","restoreRequired":true}]}
  ],
  "guardSuspensions": [
    {"guardSetId":"model-write-guards","guards":[],
     "description":"The inspected estate has no model/source DML triggers. This explicitly empty set does not recreate previously removed guards. Add exact schema/table/trigger identities here when estate guard policy changes."}
  ]
}
```

The family migration itself prints the admitted list:
`N'provider-binding,scenario-registration' AS admitted_kinds`
(`E:sql/migrations/declare-change-family-admission.sql:98`).

**provider-binding** (`E:sql/migrations/declare-provider-binding-change-install.sql:40-487`):

- Requires an existing capability and root authority
  (`CAPABILITY_ROOT_AUTHORITY_ABSENT`, `EXECUTION_AUTHORITY_ABSENT`, `:111-126`).
- May write: `model.transformation` + `transformation_version` (route ASTs,
  `:245-279`); `model.port` + `port_version` (`:281-329`); a new
  `model.execution_authority_version` + `execution_operation` +
  `operation_port_invocation` (`:350-380`); `source.content_object`,
  `model.semantic_object_definition`, `model.estate_definition` (`:360-366`);
  an UPDATE of `model.scenario_event.execution_authority_version_pk` for the
  equity event (`:382-383`); and the provider-slot/blueprint rows
  (`blueprint_version`, `blueprint_node`, `provider_slot`,
  `slot_port_requirement`, `provider_slot_operation`,
  `slot_profile_requirement`, `provider_binding_scope`,
  `provider_port_implementation`, `provider_binding`,
  `binding_port_implementation`, `:386-481`). It may upsert a new provider
  identity through `model.add_provider` (`:99-109`).
- Idempotent: if the route's binding port already appears in the current
  authority operations it returns `already_installed` and writes nothing
  (`:137-142`). Blueprint path still carries equity-shaped assertions
  (`EQUITY_BLUEPRINT_ABSENT`, `EQUITY_WORKING_EXECUTION_DIVERGED`, `:389,403`).

**scenario-registration** (`E:sql/schema/install-scenario-change.sql:4-67`):

- Requires `@@TRANCOUNT=1`/`XACT_STATE()=1` and
  `$.contractId = scenario-registration-change.v1` (`:10-12`).
- Reuses the exact admitted port/transformation bytes; a changed port digest is
  refused (`ADMITTED_PORT_CHANGED`; `declare-change-family-admission.sql:87`,
  read body). Calls `model.declare_scenario` (scenario + version + faces +
  execution authority + ports + `outcome_variant` + `capability_scenario` /
  `capability_root_scenario`; `E:sql/schema/declare-scenario.sql:68-251`), then
  writes one `FIXTURE` definition and `model.fixture` row per declared fixture
  (`:46-63`), then writes the installed document as an `AUTHORITY` receipt with
  declared id `<scenarioId>.change.v1` (`:64-66`). Replay of identical bytes
  returns `already_installed`; a revision throws
  `SCENARIO_CHANGE_REVISION_NOT_ADMITTED` (`:18-28`).
- Admission pins capability to `say-hello-world`, contracts to
  `hello-world-request.v1` / `hello-world-greeting.v1`, the scenario id pattern,
  the exact existing port digest, event/operation identity, and fixture id
  ownership (`declare-change-family-admission.sql:87` read
  `admit-scenario-registration-change`; summarized in
  `SDA:docs/conveyor-authoring-readiness-2026-09-21/admission-and-input-audit.md:309-315`).

### A.4 HELD/ADMITTED semantics

- The only accepted admission observation is a single row with
  `disposition = 'ADMITTED'` and a non-empty `reason`; the result contract
  `change-admitted.v1` is exactly
  `{"type":"array","minItems":1,"maxItems":1,"items":{"type":"array","minItems":1,"maxItems":1,"items":{"type":"object","additionalProperties":false,"properties":{"disposition":{"const":"ADMITTED"},"reason":{"type":"string","minLength":1,"maxLength":400}},"required":["disposition","reason"]}}}`
  (extracted from `changeContracts` in
  `E:sql/migrations/declare-change-family-admission.sql:87`).
- `HELD` never reaches a write: `admitChange` throws with the read's `reason`
  (`data-access.mjs:114-117`); the authoring read itself returns
  `PROVIDER_CHANGE_HELD` + field-named findings and `provider add` stops with
  `disposition: PROVIDER_CHANGE_HELD, installed:false` before any workspace
  request is prepared (`provider-add.mjs:200-215`;
  `SDA:docs/provider-extraction-flywheel-2026-09-20.md:20-29`).
- Installer result contracts: `provider-change-installed.v1`
  (`result_set in {provider_change_installed,already_installed}`, plus
  provider_id, capability_id, route_id, `sha256:` endpoint digest) and
  `scenario-change-installed.v1` (`scenario_change_installed|already_installed`
  plus ids). Both require exactly one row
  (`declare-change-family-admission.sql:87` changeContracts).

### A.5 Guards, rollback and the direct trusted path

- The declared guard set is explicitly empty because the inspected estate has no
  model/source DML triggers; any trigger appearing makes the bootstrap migrations
  refuse with `GUARD_INVENTORY_CHANGED_REDECLARE_EXPLICIT_SET`
  (`E:sql/migrations/declare-data-access-provider-change.sql:1-15`;
  `E:sql/migrations/declare-change-family-admission.sql:10-11`).
- A declared change never drops a trigger: the executor only disables/restores
  the declared identities, and only if `restoreRequired:true`
  (`declared-change.mjs:98-113,168-198`).
- The trusted direct path still exists and is not a declared change: author one
  migration, dry run through `run-migration.mjs` (which runs the file's own
  batches without wrapping a transaction, `SDA:.../run-migration.mjs:7-52`),
  preflight uncommitted through `invoke-from-transaction.mjs`, install by
  flipping `ROLLBACK` to `COMMIT`, then verify through a live invocation
  (`E:sql/README.md:33-63`). Every authoring migration in `E:sql/migrations/`
  drops `guard%`/`%immutable%` triggers at the top (e.g.
  `E:sql/migrations/work-order-002-edit-equity.sql:19-21`), and the reusable
  procedures do the same inside `scaffold_capability`
  (`E:sql/schema/authoring-procedures.sql:146-151`). The procedures never call
  `source.validate_model` / `source.publish_model` and never create a new
  generation (`authoring-procedures.sql:17-18`).
- Invocation is read-only: the pinned session always rolls back; the only
  in-loop durable write in the estate is the vault
  (`SDA:docs/conveyor-authoring-readiness-2026-09-21/admission-and-input-audit.md:217-219`).

### A.6 Verdict

**Yes, declared changes write model/source tables today** - exactly two kinds:
`provider-binding` (existing capability route/authority/blueprint/provider-slot
writes; `install` commits) and `scenario-registration` (one non-root terminal
scenario on `say-hello-world` plus fixtures and an AUTHORITY receipt). Everything
else a model can author at the other altitudes has no admitted change kind
(section B).

---

## B. Missing change kinds: altitudes with no admitted write

### B.1 Altitude outputs vs. admitted coverage

| Altitude output | Existing writer (estate) | Admitted change kind today |
| --- | --- | --- |
| Feature text / parsed feature profile (`parsed-feature-declaration.v1`) | `model.declare_capability_feature` (`E:sql/schema/declare-scenario.sql:253-286`); pins already-declared scenarios, does not parse Gherkin (`SDA:...authoring-entity-map.md:322-327`) | None |
| Capability identity + meaning + experience | `model.scaffold_capability` (`authoring-procedures.sql:33-496`), `model.author_capability_meaning` (`:1722-1773`), one-document surface `model.declare_capability_document` (`E:sql/migrations/declare-json-authoring-surface.sql:81-230`) | None |
| Scenario + Input -> Event -> Outcome + outcome variants | `model.declare_scenario` (`declare-scenario.sql:68-251`) | Only `scenario-registration`, pinned to `say-hello-world` and to two contracts |
| Contracts + JSON schemas | `model.declare_contract` (`declare-scenario.sql:37-66`), `model.configure_contract` (`authoring-procedures.sql:1314-1428`) | None |
| Semantic authority envelopes / identity + definition + membership rows | `model.put_semantic_definition` (`declare-scenario.sql:2-35`) | None independently; written through the two admitted installers only |
| AST / transformations (`json-expression-tree.v1` + normalized root/node/child) | `put_semantic_definition 'TRANSFORMATION'` + `model.normalize_transformation_expression` (`authoring-procedures.sql:1046-1110`); `model.add_mechanic` (`:1121-1215`) | None - the family doc excludes mechanic registration explicitly (`SDA:docs/declared-change-family-2026-09-19.md:69-72`) |
| Execution authorities, operations, ports | `model.declare_scenario`; ports also `model.bind_provider` (`authoring-procedures.sql:958-1036`); composition `scaffold_composed_capability` (`:1581-1710`) | None (provider-binding appends to an existing capability's authority only) |
| Interface / CLI display | `model.configure_interface` (`authoring-procedures.sql:677-741`) | None (only inside the scaffold/JSON surface) |
| Fixtures | `model.add_example` (`authoring-procedures.sql:749-801`) | Only for the pinned scenario-registration kind |
| Alignment evaluation (10 dimensions + convergence distance + receipt) | No writer, table or object kind exists (`SDA:...conveyor-declaration-audit.md:212`; `SDA:...analysis.md:51,70`) | None |
| Routing (`$.semantics.routing` + new capability_version) | Hand JSON_MODIFY + re-pin; no procedure (`authoring-entity-map.md:335-339`) | None |
| Provider identity / provider definition | `model.add_provider` / `model.configure_provider` (`authoring-procedures.sql:812-944`) | Only an optional upsert inside `provider-binding` (`declare-provider-binding-change-install.sql:99-109`) |
| Canonical feature binding `model.capability_feature` | No authoring procedure writes it (`authoring-entity-map.md:328-334`) | None |

The prior audit states it plainly: "Arbitrary capabilities, ports, root
replacement and mechanic registration are not admitted by this policy"
(`SDA:docs/declared-change-family-2026-09-19.md:69-72`); "No declared change kind
accepts those entities" for new capability/feature/contract/AST
(`SDA:docs/conveyor-authoring-readiness-2026-09-21/admission-and-input-audit.md:321-326`);
and "Add an admitted change kind ... for candidate feature/capability/scenario/
contract/AST/authority writes" (`SDA:...analysis.md:68`).

### B.2 Proposed minimal set of new change kinds

Design rules applied (all from existing convention): one kind = one payload
contract = one granted installer procedure = one observation admission read =
one verification recipe; the envelope never carries SQL, changeId or privileges;
a HELD admission writes nothing. The kinds below reuse the already installed
procedures; no new executable semantics are introduced.

| # | changeKind | payload contract (input) | installer procedure / what it may write | admission conditions (new observation read) | verification recipe |
| --- | --- | --- | --- | --- | --- |
| 1 | `capability-authoring` | `capability-authoring-change.v1`: one `sidefx-capability-authority.v1` document (capabilityId, meaning, optional cli, contracts[], scenarios[] with operations/portBindings) | `model.declare_capability_document` guarded to a *new* capability id (refuse REPLACE unless an accepted candidate receipt authorizes it). Writes capability shell, meaning, embedded contracts, scenarios/I->E->O, interface. | capability id unowned; >=1 scenario; contracts each uniquely identified; every operation bound by a portBinding; authority/port/contract references resolve; no secret-shaped keys or values; optional accepted candidate receipt digest must equal the payload bundle digest | `capability-fixtures` (bundle supplies terminal scenarios + fixtures) |
| 2 | `contract-change` | `contract-change.v1`: `{contractId, schema, faceBindings[]}` | wraps `model.declare_contract` / `model.configure_contract`; writes `source.content_object`, `model.schema_object`, `model.contract(_version)`, and re-points `scenario_input.input_contract_version_pk` / `scenario_outcome_contract.contract_version_pk` | schema compiles and is self-consistent (`$id`, required payload); the contract is not declared by two different schemas in the same request; no existing selected face loses a required field without an explicit revision marker | `capability-invocation` with an input fixture for the changed face |
| 3 | `scenario-authoring` | `scenario-authoring-change.v1`: capabilityId, scenario face document, operations[], portBindings[], fixtures[] | `model.declare_scenario` + `model.add_example`/fixture block + AUTHORITY receipt `<scenarioId>.authored.v1`. Writes scenario/version/faces/authority/ports/outcome variants/capability_scenario/root/fixtures. Generalizes `scenario-registration` beyond `say-hello-world`; revision of an existing scenario id requires an accepted candidate receipt. | capability selected; contracts selected; every operation has exactly one port binding; eventAuthority = `<scenarioId>.v1`; no identity already owned unless authorized revision; fixture ids owned by the scenario | `capability-fixtures` (single terminal scenario, sequence, outcomeAssertions) |
| 4 | `transformation-change` | `transformation-change.v1`: namespace, transformationId, expression (AST), optional outputField/mechanic binding | `model.put_semantic_definition 'TRANSFORMATION'` + `model.normalize_transformation_expression` (and optionally `model.add_mechanic` for a registered mechanic). Writes transformation, transformation_version, expression tree; no capability_version mint. | expression is a valid JSON expression tree; referenced input paths exist in the owning scenario input contract; output object carries the scenario outcome contractId; a mechanic id collides only on authorized revision | `capability-invocation` through the owning scenario with `preflight.input`/`preflight.expected` |
| 5 | `execution-authority-change` | `execution-authority-change.v1`: authorityId, owningScenarioId, operations[] (invoke-port portId | invoke-scenario targetScenarioId), port bindings[] | `model.declare_scenario` authority/port section, or `model.bind_provider` + `put_semantic_definition 'PORT'`. Writes execution_authority/version/operation, operation_port_invocation or operation_scenario_invocation, port/port_version; scenario_event authority update. | every operation resolves to a declared port or a selected scenario; operation kind in {invoke-port, invoke-scenario}; effect ports carry a declared platformCapabilityId; composition targets selected in the estate | `capability-invocation` + declared fixtures; graph compilation must succeed in preflight |
| 6 | `feature-binding-change` | `feature-binding-change.v1`: capabilityId, feature bytes digest/text, scenario pins[] | `model.declare_capability_feature`. Writes feature bytes to `source.content_object`, `model.feature_version` (retained + parsed profiles), `feature_scenario`, `estate_capability_feature`. | feature bytes decode UTF-8; every tag/pin names a scenario already owned by the capability (no parser exists today; the kind must not claim to parse Gherkin); no duplicate canonical pin for the same capability | fixture-based: run the pinned scenarios; assert the canonical feature binding profile row exists |
| 7 | `capability-candidate` | `capability-candidate-bundle.v1` (section C) | `model.register_capability_candidate`: writes only CANDIDATE/AUTHORITY receipt definitions (no capability, contract, scenario, AST, port or provider rows). This is the model's filing kind. | each altitude sub-document carries a known contractId; candidate id unowned or byte-identical replay; author (provider/model/invocation digest) declared and admitted; no secret-shaped material; required altitudes present for the requested profile | none (observation); the receipt records HELD/ADMITTED findings |
| 8 | `alignment-evaluation` | `alignment-evaluation.v1`: candidateDigest, dimensions{intent, scenario, semantic-altitude, estate, topology, authority, provider, proof, novelty, admission}, convergenceDistance, findings[], evaluatorAuthorityId | `model.put_semantic_definition 'ALIGNMENT_EVALUATION'` (new object kind) + receipt. Writes evaluation definition only. | candidate exists and digest matches; all ten dimensions present; evaluator authority declared; convergence distance equals the sum of named repair counts (or carries an explanation) | none (observation); the review decision kind reads it |
| 9 | `candidate-decision` | `candidate-decision.v1`: candidateId, bundleDigest, decision {ACCEPTED|REPAIR|REJECTED}, reviewerAuthorityId, note | `model.put_semantic_definition 'CANDIDATE_DECISION'` + updates the acknowledgement definition. Writes decision/receipt definitions only. | candidate receipt exists and is the current one for the candidateId; decision transition is legal (PENDING -> ACCEPTED/REPAIR/REJECTED); reviewer authority is declared and distinct from the authoring provider | none (observation) |

Kinds 7-9 are non-executable (receipts/decisions only) and are the review seam.
Kinds 1-6 are the executable altitude kinds. `interface` rides kind 1
(`configure_interface` is called by the same document surface); fixtures ride
kinds 1/3; provider identity rides the existing `provider-binding` kind.

**[INFERENCE]** A smaller alternative is one `capability-bundle` kind whose
installer fans out to all six executable procedures. That is simpler to declare
but turns one admission failure into all-or-nothing and gives the general write
path the strategy document warns about ("Generalising changeKind without
generalising admission would produce a mechanism that installs anything a
document describes", `SDA:docs/declared-change-flywheel-strategy-2026-09-19.md:375-380`).
The per-altitude set above keeps each grant narrow and lets a candidate be
repaired and re-admitted one altitude at a time.

### B.3 What each new kind requires before it can be declared

- A `changeContracts` entry (payload JSON Schema) and an admission payload schema
  in the selected authority body; today those schemas exist only inside the
  estate authority JSON, not as kernel schema files
  (`SDA:docs/provider-extraction-flywheel-2026-09-20.md:113-120`).
- A `changeAdmissions` row with `lifecycle:"ADMITTED"`, the granted
  procedure/parameter, the observation `readId` (classification `observation`),
  the result contract `change-admitted.v1`, and the guard set.
- A `changeOperations` row (`classification:"effect"`, `sourceKind:"tsql"`,
  `scope:{transaction:"required",isolation:"serializable"}`,
  `preconditions:[{declaredGuardSuspension:"model-write-guards",restoreRequired:true}]`).
- A `changeKinds` row with the verification recipe (only two recipe shapes exist
  today: `capability-invocation` and `capability-fixtures`,
  `SDA:languages/typescript/src/kernel/bootstrap/change-verification.mjs:12-53`).
- The authority body is content-addressed; re-minting it is a trusted bootstrap
  migration with the digest guard updated (precedent:
  `E:sql/migrations/declare-data-access-provider-change.sql:16-38`).

---

## C. Candidate / receipt shape proposal

### C.1 One bundle, per-altitude sub-documents

Recommendation: **one reviewable bundle document** as the transport/review unit,
whose altitude members are themselves contract-identified sub-documents. This
matches the existing conventions (declared-change envelope with `contractId`,
JSON authoring surface with `document`, scenario receipt storing the exact
document) and the audited intent: "have the conveyor produce a reviewable
candidate bundle" (`SDA:...analysis.md:68`).

```json
{
  "contractId": "capability-candidate-bundle.v1",
  "candidateId": "<capabilityId>.<attemptId>",
  "capabilityId": "<capabilityId>",
  "source": {
    "objective": "<the human intent text>",
    "requestDigest": "sha256:<digest of the agent-objective request>",
    "authoringContextDigest": "sha256:<corpus/precedent/mechanic context>"
  },
  "author": {
    "providerId": "<declared provider id>",
    "modelId": "<resolved model id>",
    "invocationDigest": "sha256:<governed model invocation evidence>"
  },
  "altitudes": {
    "feature":              { "contractId": "feature-binding-change.v1",       "...": "..." },
    "capability":           { "contractId": "capability-authoring-change.v1",  "document": { "document": "sidefx-capability-authority.v1", "...": "..." } },
    "contracts":            [ { "contractId": "contract-change.v1",             "...": "..." } ],
    "scenarios":            [ { "contractId": "scenario-authoring-change.v1",   "...": "..." } ],
    "transformations":      [ { "contractId": "transformation-change.v1",       "...": "..." } ],
    "executionAuthorities": [ { "contractId": "execution-authority-change.v1",  "...": "..." } ],
    "ports":                [ { "contractId": "execution-authority-change.v1",  "portId": "...", "...": "..." } ],
    "interface":            { "contractId": "interface-change.v1",              "cli": { "...": "..." } },
    "fixtures":             [ { "contractId": "fixture-change.v1",              "...": "..." } ]
  },
  "alignment": { "contractId": "alignment-evaluation.v1", "evaluationId": "...", "...": "..." },
  "preflight": { "scenarioId": "<terminal scenario>", "input": { "...": "..." }, "expected": { "...": "..." } },
  "review": { "requestedProfile": "G2", "reviewerAuthorityId": "..." }
}
```

Filed as the payload of the existing envelope:

```json
{ "contractId": "declared-change.v1", "changeKind": "capability-candidate", "payload": <bundle> }
```

Rules preserved from existing convention:

- Each altitude member is a document with its own `contractId`; the bundle
  admission validates each member against its contract, and the installer may
  only call the procedure granted for that member's kind. Unknown member
  contractIds are refused (`DECLARED_CHANGE_CONTRACT_NOT_DECLARED` precedent,
  `declared-change.mjs:14-20`).
- `preflight.input` / `preflight.expected` are payload paths, not executable
  commands; the verification recipe names paths
  (`change-verification.mjs:12-31`).
- No secrets: the author-stage denylist is name-based and misses spellings such
  as `x-rapidapi-key` (`SDA:docs/provider-extraction-flywheel-2026-09-20.md:223-316`).
  **[INFERENCE]** Candidate admission must therefore also refuse any header or
  mapping value that is an opaque token shape and any `allowedRequestHeaders`
  entry ending `-key`, `-token` or `-secret`, rather than relying on the
  existing key-name search.

### C.2 Receipt shape

Receipts follow the scenario precedent: the installed/accepted document is
retained as an `AUTHORITY` definition (`$.semantics.document`), keyed by the
candidate id, in a dedicated namespace, so current-definition selection decides
what is current and replay is byte-comparable
(`E:sql/schema/install-scenario-change.sql:18-28,64-66`).

```json
{
  "contractId": "capability-candidate-receipt.v1",
  "candidateId": "<capabilityId>.<attemptId>",
  "capabilityId": "<capabilityId>",
  "bundleDigest": "sha256:<digest of exact bundle bytes>",
  "modelId": "<estate_model_pk pinned at prepare>",
  "authorityDigest": "sha256:<pinned data-access authority>",
  "parametersDigest": "sha256:<pinned envelope incl. kind + verification>",
  "admissions": [
    { "altitude": "capability", "admissionId": "<read id>", "disposition": "ADMITTED|HELD", "reason": "...", "readDigest": "sha256:..." }
  ],
  "alignment": { "evaluationId": "...", "convergenceDistance": 4, "evaluationDigest": "sha256:..." },
  "install": {
    "disposition": "CANDIDATE|INSTALLED|HELD|REPLAYED|SUPERSEDED",
    "resultContract": "<per-altitude result contract>",
    "altitudeReceipts": [ { "kind": "scenario-authoring", "declaredId": "...", "definitionDigest": "sha256:..." } ]
  },
  "review": { "decision": "PENDING|ACCEPTED|REPAIR|REJECTED", "reviewerAuthorityId": "...", "decidedAt": "..." }
}
```

Store as `AUTHORITY` namespace `sidefx:candidates`, declared id
`<candidateId>.receipt.v1`. Replay of byte-identical bundle -> `already_installed`;
different bytes -> `CANDIDATE_REVISION_NOT_ADMITTED` (new attempt id required),
mirroring `SCENARIO_CHANGE_REVISION_NOT_ADMITTED`.

### C.3 Review flow

1. **Author (observation only).** A declared read `admit-capability-candidate`
   performs the altitude checks and returns `ADMITTED` or `HELD` with
   field-named findings; `HELD` installs nothing (`provider add` precedent,
   `provider-add.mjs:200-215`).
2. **Review (governance).** A reviewer reads the receipt + alignment evaluation
   through `analysis.v_selected_semantic_definition`; the existing admission
   capability's verdict contract `capability-authority-admission-result.v1`
   (APPROVE/HOLD line; `E:docs/implementation-plan-capability-demand-flywheel.md:180-183`)
   can be referenced by the decision. Authority scope follows the G0-G5 profiles:
   "deterministic gates remain authoritative", G5 admission participation is
   "extremely restricted" (`E:docs/capability-authoring-evaluation-circuit.md:224-256`).
   Receipts never route; no invocation writes capability rows
   (`E:docs/implementation-plan-capability-demand-flywheel.md:405-410`).
3. **Commit.** Executable altitude kinds require an `ACCEPTED` decision whose
   `bundleDigest` equals the payload digest (section E phase 5).
4. **Verify.** Preflight runs the declared fixture recipe from the uncommitted
   transaction and rolls back; after install, `verify` runs the same recipe
   against the committed estate (`run-declared-change.mjs:14-18,22-30`;
   `change-verification.mjs:55-78`). The workspace request/receipt is the
   retained evidence (`provider-add.mjs:232-260`).

---

## D. Validation inventory

### D.1 What can be validated today

| Gate | Mechanism | Evidence |
| --- | --- | --- |
| Envelope structure | `declared-change.v1` JSON Schema (closed object: contractId/changeKind/payload only) | `SDA:kernel/schemas/declared-change.v1.schema.json:1-18`; `declared-change.mjs:34-37` |
| Payload + admission schema | Ajv compile of `changeContracts[payloadContract]` and `changeContracts[payloadAdmissionContract]` from the pinned authority; unknown contract -> `DECLARED_CHANGE_CONTRACT_NOT_DECLARED` | `declared-change.mjs:14-20,43-45` |
| Exactly-one kind/policy/instrument | one matching `changeKind`, `ADMITTED` lifecycle, matching contracts, granted installer + parameter, granted guard sets, observation-classification admission read, valid (non-overridable) verification recipe | `declared-change.mjs:38-61`; `SDA:docs/declared-change-family-2026-09-19.md:34-39` |
| Admission observation | single row `disposition=ADMITTED` with reason, validated against `change-admitted.v1`; else HELD throw | `data-access.mjs:111-118`; quote in A.3 |
| Physical transaction scope | executor observes its own session: `@@TRANCOUNT=1`, `XACT_STATE()=1`, `SERIALIZABLE` | `declared-change.mjs:127-133`; statement enumerated K031 `node-declared-change-scope-assertion` (`SDA:governance/statement-authority.policy.v1.json:73-79`) |
| Guard integrity | observe identity/parent/digest/enabled before, disable only declared, restore, re-observe; failure prevents commit | `declared-change.mjs:136-198` |
| Installer result | `returnValue===0` plus installer result contract recordsets | `declared-change.mjs:172-177`; result contracts in A.3 |
| Dry run | SQL batches execute; printed result sets are the proof (no assertions) | `run-migration.mjs:24-52`; `E:sql/README.md:44-45` |
| Uncommitted preflight | experiment or declared change applied uncommitted; capability read/invoked through the kernel's declared reads on the same connection; declared-change mode additionally executes the kind's verification recipes before rollback | `invoke-from-transaction.mjs:58-146` |
| Declared verification recipes | `capability-invocation` (input/expected/disposition paths) and `capability-fixtures` (single terminal scenario, scenario sequence, equality outcome assertions); unsupported assertions fail admission | `change-verification.mjs:12-53,55-78` |
| Graph compilation | invocation compiles assembled graph sources through the admitted `sda-semantic-execution-graph-compilation-port.v1` (node ADMITTED; python/csharp native providers registered) | `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:427-441`; `SDA:kernel/semantic-authority/consumer/python-mechanic-registry.authority.v1.json:156-163`; `.../csharp-mechanic-registry.authority.v1.json:164`; `SDA:docs/handoff/semantic-execution-graph-compilation-python-csharp.md:13-56` |
| Contract admission at invocation | `sda-schema-contract-admission.v1` admitted node/python/csharp | `SDA:docs/handoff/...:18-20` |
| Cross-target graph digest parity | `canonicalGraphDigest` / `realizedGraphDigest` compared by the estate compiler | `SDA:docs/handoff/...:53-56` |
| Authority integrity | ground read verifies content digest before parsing; malformed/diverged authority fails | `data-access.mjs:64-78` |

### D.2 What is missing / needs declaring

| Missing validation | Why | What must be declared |
| --- | --- | --- |
| Altitude payload contracts | `provider-binding-change.v1` has no kernel schema; shapes are asserted only by the author-stage SQL, so a model cannot be constrained locally | Kernel schemas under `SDA:kernel/schemas/` and `changeContracts` bodies in the authority (section E phase 1) |
| Feature parsing / Gherkin | No feature parser exists in either repo; `declare_capability_feature` only pins already-declared scenarios | Either a declared resolution port/capability or explicitly restrict `feature-binding-change` to pinning (no parse claim) |
| AST semantic checking beyond normalization | `normalize_transformation_expression` builds the tree but does not type-check paths against the input contract or output contract fields | Admission rules in `transformation-change` (paths exist; output field emits the outcome contractId) |
| Capability novelty / estate reuse | No writer or gate for "reuse before inventing identity" | Alignment dimension `estate` in `alignment-evaluation`, plus an admission finding when a new contract/scenario duplicates an existing declared id |
| Alignment evaluation | Absent entirely (`conveyor-declaration-audit.md:212`) | New object kind + contract + evaluation capability (phase 5) |
| Secret-shape refusal in model documents | The current author read searches seven quoted key names only; `x-rapidapi-key` passes (`provider-extraction-flywheel-2026-09-20.md:223-316`) | Admission rule: value-shape scan + deny `allowedRequestHeaders` ending `-key`/`-token`/`-secret` |
| `source.validate_model` gates | Publication gate only; bodies are not in either repo; authoring procedures never call it; gate names are `G_LINEAGE_MEMBER`, `G_CAPABILITY_CANONICAL_FEATURE`, `G_FEATURE_SCENARIO_OWNER`, `G_FEATURE_VERSION_OWNER`, `G_FEATURE_VERSION_PIN`, `G_ROOT_IN_FEATURE`, `G_FEATURE_BYTES_BOUND`, `G_FEATURE_TAG_OWNER`, `G_SCENARIO_AUTHORED` | A declared publication kind/path (phase 6) or an explicit decision to keep the workshop/current_model path with an exact guard set |
| Concurrency / composition | Preflight proves one pinned session; it does not prove two concurrent changes or change-on-change composition | Either a declared locking/isolation rule in admission or an explicit "single writer" declaration |
| Routing / overlay / provider-slot authoring | No procedures exist; hand JSON_MODIFY patterns only (`authoring-entity-map.md:335-339`) | Dedicated kinds or explicit exclusion from the first candidate profiles |
| Statement scanning (K031) | Policy remains but its scanner was removed with the tooling tree; enforcement is `DOCUMENTATION_ONLY` | Not required for this pipeline in SQL, but any future enforcement must be native per language or a declared capability (`SDA:governance/README.md:52-58`; `SDA:governance/workspace/k029-k031-enforcement-disposition.v1.json:1-10`) |

---

## E. Phased plan (database-only work; no new CLI tools)

Every phase is installed through the existing trusted lifecycle
(`run-migration.mjs` dry run -> `invoke-from-transaction.mjs` uncommitted preflight
-> flip to COMMIT -> live `sfx capability invoke` verify,
`E:sql/README.md:33-63`) or through an already admitted declared change. No phase
builds a command, driver or resolver.

### Phase 1 - Publish the altitude contracts and schemas (no new write powers)

- **Estate** (`sql/migrations/`): one migration re-mints
  `sda-kernel-boot-data-access.v1` adding `changeContracts` entries for
  `capability-candidate-bundle.v1`, the altitude payload contracts, the receipt
  and `alignment-evaluation.v1`; update the digest guard list
  (`KERNEL_BOOT_AUTHORITY_CHANGED_REBASE_DECLARATION` precedent,
  `E:sql/migrations/declare-data-access-provider-change.sql:16-38`). No
  `changeKinds`/`changeAdmissions`/`changeOperations` rows yet -> no new write.
- **SDA kernel contracts** (`kernel/schemas/`): the same schemas as files so the
  model can be constrained locally; `declared-change.v1` is unchanged.
- **Must be true before:** current authority content digest recorded; guard set
  explicitly empty (or exact identities recorded); existing two kinds replay
  (`already_installed`); dry run + preflight pass.
- **Exit:** `prepare` compiles the new contracts; the two existing kinds and the
  authority ground read still verify; nothing executable changed.

### Phase 2 - Candidate filing and receipts (non-executable kind 7)

- **Estate:** declare `capability-candidate` + `alignment-evaluation` placeholder
  reads if needed; installer procedure `model.register_capability_candidate`
  writes only receipts/candidate definitions via `put_semantic_definition`
  (AUTHORITY namespace `sidefx:candidates`); admission read returns
  ADMITTED/HELD with findings; no result contract that implies an install.
- **SDA:** none (the executor and runner already exist).
- **Must be true before:** Phase 1 contracts admitted by `prepare`; a declared
  observation read exists and returns exactly one ADMITTED/HELD row; the
  installer writes no capability/contract/scenario/AST/port/provider row.
- **Exit:** a model-authored bundle is filed, replayed byte-identically, and
  refused on revision; HELD returns field-named findings; install changes
  nothing executable.

### Phase 3 - Executable generic altitude kinds (contracts, scenarios, capability/interface/feature)

- **Estate:** admission reads + installer grants for `contract-change`,
  `scenario-authoring`, `capability-authoring`, `feature-binding-change`,
  reusing `declare_contract`/`configure_contract`, `declare_scenario` +
  `add_example`, `declare_capability_document` (new-ID guarded), and
  `declare_capability_feature`. Verification recipe `capability-fixtures`.
  Generalize `scenario-registration`'s grants (or declare `scenario-authoring`
  beside it and leave the pinned kind as history).
- **SDA:** no code change; recipe vocabulary already covers fixtures
  (`change-verification.mjs:12-53`). If a new verification shape is required it
  must be declared as data first (see Phase 4 note).
- **Must be true before:** Phase 2 receipt path works; the uncommitted preflight
  exercises the whole candidate (apply -> graph compile -> invoke -> fixtures
  -> rollback) with no guard divergence; capability/contract procedure gates
  (`SCENARIO_FACES_REQUIRED`, `SCENARIO_CONTRACT_NOT_DECLARED`,
  `SCENARIO_OPERATION_BINDING_NOT_DECLARED`, `CAPABILITY_DOCUMENT_*`) hold.
- **Exit:** a candidate bundle installs a complete non-provider capability whose
  declared graph answers `sfx` invocation and whose fixtures pass in preflight,
  then verify passes after commit.

### Phase 4 - AST, execution authority/ports, provider route kinds

- **Estate:** declare `transformation-change` (grant
  `put_semantic_definition 'TRANSFORMATION'` + `normalize_transformation_expression`
  + optional `add_mechanic`) and `execution-authority-change` (grant the
  authority/port sections; reuse `bind_provider`); keep `provider-binding` for
  endpoints. Verification recipe `capability-invocation` with
  `preflight.input`/`preflight.expected`.
- **SDA:** declare the graph-compilation provider rows for the targets the
  candidate must execute (node is ADMITTED today,
  `sda-platform-capabilities.semantic-authority.json:427-441`; python/csharp
  providers exist but their estate rows depend on registry ingest).
- **Must be true before:** Phase 3 green; normalized expression trees compile;
  provider-slot blueprint path no longer carries equity-shaped assertions (the
  current installer refuses without them,
  `declare-provider-binding-change-install.sql:389,403`).
- **Exit:** one candidate bundle authors AST + ports + a provider route and the
  installed capability reaches the provider; graph compilation runs every cell
  altitude in preflight.

### Phase 5 - Alignment evaluation, review decision, install gate

- **Estate:** `alignment-evaluation` object kind + `candidate-decision` kind with
  a declared reviewer authority identity; every executable kind's admission read
  additionally joins the current `ACCEPTED` receipt for the exact `bundleDigest`
  (one recordset, one row, `change-admitted.v1` semantics preserved).
- **SDA kernel contracts:** alignment + decision + receipt schemas.
- **Must be true before:** Phase 4; a declared reviewer identity exists and is
  distinct from the authoring provider; convergence distance is recorded; the
  ten dimensions are complete.
- **Exit:** installing any altitude kind fails with a held admission unless an
  ACCEPTED candidate receipt with the matching bundle digest exists; every
  install leaves an altitude receipt chain.

### Phase 6 - Publication parity and the end state

- **Estate:** decide and declare the zero-trigger workshop path versus the
  publication path: either declare the exact guard identities and keep the
  current-model path, or add a `generation-publication` declared path that runs
  the `validate_model` gates against a BUILDING generation and selects it with
  `publish_model`. Lineage writes are only declared if publication is validated.
- **SDA kernel contracts:** none beyond Phase 5 (the compiler/port row is data).
- **Must be true before:** Phase 5; the guard-set policy is decided; the actual
  `validate_model` gate behaviour has been observed by experiment (its body is
  not in either repo and authoring procedures never call it,
  `E:sql/schema/authoring-procedures.sql:17-18`;
  `SDA:...authoring-entity-map.md:306-311`).
- **Exit:** model proposes at each altitude -> candidate bundle -> validate ->
  review -> commit -> executable capability, with receipts, on a guard-bearing
  estate; the trusted direct migration path is retired for authoring (it remains
  bootstrap for authority/schema changes).

**Ordering rule:** each phase's kinds must pass prepare, dry-run, uncommitted
preflight, install and byte-identical replay before the next phase widens the
write surface. A kind whose admission read cannot return one ADMITTED row
without a write is not ready to commit.

---

## F. Top risks

1. **A general write path.** Widening `changeKind` without per-altitude
   admission installs anything a document describes
   (`declared-change-flywheel-strategy-2026-09-19.md:375-380`). The per-altitude
   kinds and the existing exactly-one installer/parameter/guard grants are the
   mitigation; a single bundle kind with a fan-out installer would remove it.
2. **Review and proof are weaker than the commit path.** `install` does not
   require a preflight receipt; preflight proves only one pinned serializable
   session, not concurrency, composition or publication
   (`declared-change-family-2026-09-19.md:96-100`;
   `declared-change-flywheel-strategy-2026-09-19.md:387-390`). Phase 5's
   accepted-receipt gate and the fixture + graph-compile preflight are the
   minimum; anything less makes model-authored rows trusted on the strength of
   their own schema.
3. **Guards and publication are an estate decision, not a given.** The declared
   guard set is explicitly empty and refuses any trigger inventory change; the
   `validate_model`/`publish_model` bodies are absent and are not invoked by
   authoring. On a guard-bearing or publication-governed estate a candidate
   install either refuses or bypasses the integrity gates unless Phase 6 is
   taken. Secret-shape handling in model-authored bundles is part of this risk:
   the existing refusal is name-based and misses the RapidAPI spelling
   (`provider-extraction-flywheel-2026-09-20.md:223-316`).

---

## G. Source index (primary)

- Executor: `SDA:languages/typescript/src/kernel/bootstrap/declared-change.mjs`
  (resolve/prepare 34-118, execute 161-202); `execute-declared-change.mjs:8-59`;
  `run-declared-change.mjs:9-31`; `data-access.mjs:110-121`;
  `change-verification.mjs:12-78`; `run-migration.mjs:24-52`;
  `invoke-from-transaction.mjs:58-146`;
  `kernel/schemas/declared-change.v1.schema.json`.
- Estate authority + installers: `E:sql/migrations/declare-change-family-admission.sql`
  (installer 20-83, authority body 87, admitted kinds 98);
  `E:sql/migrations/declare-provider-binding-change-install.sql`;
  `E:sql/migrations/declare-data-access-provider-change.sql`;
  `E:sql/migrations/install-finance15-equity-fallback.sql`;
  `E:sql/schema/install-scenario-change.sql`; `E:sql/schema/authoring-procedures.sql`;
  `E:sql/schema/declare-scenario.sql`; `E:sql/migrations/declare-json-authoring-surface.sql`;
  `E:sql/README.md`.
- Prior research: `SDA:docs/conveyor-authoring-readiness-2026-09-21/analysis.md`,
  `authoring-entity-map.md`, `admission-and-input-audit.md`,
  `conveyor-declaration-audit.md`; `SDA:docs/declared-change-family-2026-09-19.md`;
  `SDA:docs/declared-change-flywheel-strategy-2026-09-19.md`;
  `SDA:docs/declared-change-flywheel-conformance.md`;
  `SDA:docs/provider-extraction-flywheel-2026-09-20.md`;
  `E:docs/capability-authoring-evaluation-circuit.md`;
  `E:docs/sidefx-architecture-decision-rubric.md:273-298`.
- Governance/validation: `SDA:governance/statement-authority.policy.v1.json`;
  `SDA:governance/README.md:52-58`;
  `SDA:governance/workspace/k029-k031-enforcement-disposition.v1.json`;
  `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:427-441`;
  `SDA:kernel/semantic-authority/consumer/{node,python,csharp}-mechanic-registry.authority.v1.json`;
  `SDA:docs/handoff/semantic-execution-graph-compilation-python-csharp.md`;
  `SDA:docs/decisions/0014-admit-one-versioned-execution-graph-bootstrap-compiler.md`.
