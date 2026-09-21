# Model at each authoring altitude — what it takes

**Date:** 2026-09-21
**Status:** Deep-research synthesis; uncommitted. Three stream reports are preserved as appendices.
**Anchor capability:** `generate-executable-capability-scaffold` (capability_pk 86, semantic_object_pk 3258, feature_pk 164).
**Goal:** an admitted model provider at every authoring altitude — feature, capability, scenario, Input→Event→Outcome, semantic authority, AST, execution authorities/ports, interface, fixtures, evaluation — with all writes as database work.

**Appendices**

- [`scaffold-capability-audit.md`](scaffold-capability-audit.md) — what the scaffold capability actually does, live status, unit classification.
- [`altitude-model-map.md`](altitude-model-map.md) — the altitude × model placement × contract × writer × status table.
- [`candidate-admit-pipeline.md`](candidate-admit-pipeline.md) — declared-change write machinery, missing kinds, bundle/receipt proposal, phased plan.

Prior context: [`conveyor-authoring-readiness-2026-09-21`](../conveyor-authoring-readiness-2026-09-21/analysis.md) (complete authoring entity map and conveyor audit) and [`observability-capability-coverage-2026-09-21`](../observability-capability-coverage-2026-09-21/analysis.md) (lane coverage).

## 1. What the scaffold capability is today

It is a **pure derivation engine with no write seam and a blocked graph**:

- Its root transformation derives slots against a supplied estate inventory/mechanic catalog and emits **8 proposed artifacts**: `capability.authority`, `blueprint.authority`, `interfaces.authority`, `execution-authorities`, `semantic-graph`, `projection-authorities`, `contract-catalog`, `semantic-transformation` — plus findings, a work queue, an embodiment proof, a completeness level and a `SCAFFOLD_READY | SCAFFOLD_INCOMPLETE | HELD` disposition. The transformation root `expression` is `null`.
- 16 scenarios / 16 ports (all `sda-authority-transformation-port.v1`) / 31 operations; one real root transformation and 15 identity `*-preserve` children; `graphSource.transitions` is `[]`.
- It is declared by **no SQL migration** — it enters via source capture from the content-creation-mission capsule; no repository SQL references its pks.
- **It does not generate an executable capability.** It withholds contract schemas and the root expression, and its live run fails before the root cell: exit 4, `UNDECLARED_EDGE_BINDING_MECHANIC: 'binding:invoke-return:…operation.16'` (same as the 2026-09-19 audit). The lane showed 15 completed child cells/edges and zero provider shapes; the root port never ran. `reveal --as meaning` fails estate-wide with `OPTION_NOT_APPLICABLE`; `--json` works.
- Intended seam (not built): a host materializes the artifacts, hand-authors schemas and the root expression, and translates them into a migration calling `model.scaffold_capability` / `declare_scenario` / `declare_capability_document`.

**Keep from it:** the pure derivation, work queue, conditioning/embodiment proof, unresolved-meaning guard, and `SCAFFOLD_*` dispositions. **Add around it:** the model children, the write seam, and the missing downstream authors.

## 2. Model placement per altitude (summary)

| Altitude | Model placement | Current status | Smallest missing declaration |
| --- | --- | --- | --- |
| 1. Intent/feature parse | agent lane (`request-capability-from-objective` → Gemini) | text live; feature parser absent; deterministic feature-resolution port admitted, overlay binding missing | fix resolution binding + install parsed feature |
| 2. Capability meaning | projected model child (`obtain-scenario-meaning-testimony`) | retired (`compose-declared-projection-chain-bindings.sql:203344`) | re-declare child or bind connector + candidate-install writer |
| 3. Scenario I/E/O | `obtain-one-scenario-authority-fragment-testimony` | retired; conveyor `model-invoker-port` is a no-op transformation | bind port to admitted connector + install path |
| 4. Contracts/schemas | model produces a contract candidate | absent; writers `declare_contract`/`configure_contract` live | contract-candidate carrier + authoring unit |
| 5. `$.semantics` envelope | wrapper procedure binding model `normalizedResponse` | no model placement | wrapper/DML into `put_semantic_definition` |
| 6. Transformation AST | solution model port + mechanical repair unit | retired (`:203345`); curate is identity | restore model port, add one AST unit |
| 7. Execution authorities/ports | candidate document + existing writers | absent; `declare_scenario` writers live | re-declare solution port + candidate install |
| 8. Providers/bindings/overlays | provider-extraction flywheel (model proposes; estate grades) | six-stage flywheel live but model-free; proposal capability undeclared | publish `provider-binding-change.v1` schema + proposal capability on the connector |
| 9. Interface/CLI display | candidate document member | partial static; `configure_interface` live | CLI member + digest-gated install |
| 10. Fixtures/proof | model fixtures as candidate members | deterministic writers live; model fixtures absent | fixture member in candidate install |
| 11. Alignment/convergence | evaluation capability over candidates | absent (no dimensions, distance, receipt) | evaluation capability + result contract + receipt writer, then concurrent broadcast |

Reuse inventory: the live text→intent lane; `author-one-scenario-candidate`/`-solution` model children (retired projections, but their carriers/outcomes are the templates); the admitted Gemini connector with vault credentials; the provider-extraction flywheel; the concurrent-dispatch graph-v2 broadcast for multi-model authoring; the `declare_capability_document` JSON surface and the family authoring procedures as writers.

Dependency order (from the map): **0** admitted candidate write seam (the gate) → **1** feature resolution binding → **2/3** restore meaning/scenario model children + conveyor routes → **4/5/6** contract/envelope/AST candidates → **7/8** authorities, then providers → **9/10** interface + fixtures → **11** alignment last.

## 3. The write pipeline (all database work)

- **Declared changes can commit today**, through exactly two admitted kinds: `provider-binding` (route/AST/authority/blueprint/provider-slot rows of an **existing** capability) and `scenario-registration` (one non-root scenario with pinned port/contracts/fixtures). Admission must return `ADMITTED`; otherwise `HELD` installs nothing. The executor is safe but narrow: contract-checked documents, exactly one kind/policy/installer/parameter/guard grant, guard observe/disable/restore, result-contract assertion. The guard set is explicitly empty and refuses trigger inventory changes.
- **Nine altitudes have no admitted write kind**: feature binding, capability identity/meaning, contract, general scenario authoring, transformation/AST, execution authorities/ports, provider identity, alignment evaluation, candidate registration/decision.
- **Minimal new kinds proposed:** executable — `capability-authoring`, `contract-change`, `scenario-authoring`, `transformation-change`, `execution-authority-change`, `feature-binding-change` (each reusing existing procedures); receipt-only — `capability-candidate`, `alignment-evaluation`, `candidate-decision`.
- **Candidate shape proposed:** one reviewable `capability-candidate-bundle.v1` per model authoring run — candidate id, source digest, author provider/model/invocation digest, and one sub-document per altitude (each with its own contract and preflight input/expected). Filed as `declared-change.v1` with `changeKind: capability-candidate`; altitude sub-documents are the admission/install units.
- **Receipt shape proposed:** `capability-candidate-receipt.v1` stored as an AUTHORITY definition under `sidefx:candidates`, carrying the bundle digest, per-altitude admissions, alignment result (convergence distance), install chain and review decision. Replay is idempotent; receipts never route.
- **Phasing (migrations/contracts only):** (1) publish altitude/receipt/alignment contracts (SDA schemas + estate `changeContracts`) with no new write powers; (2) declare the non-executable `capability-candidate` filing kind and receipt writer — model bundles become fiable, replayable, HELD-able; (3) declare executable contract/scenario/capability/interface/feature kinds reusing existing procedures; (4) declare AST, execution-authority/ports and provider-route kinds; (5) add `alignment-evaluation` + `candidate-decision` and require an ACCEPTED matching receipt before any install; (6) decide publication parity (guard identities + workshop path, or a declared BUILDING-generation `validate_model`/`publish_model` path) and retire the trusted direct-migration path for authoring.

## 4. Risks

1. **Write-path widening is the gate.** A general `changeKind` without per-altitude admission can install whatever a document describes; each kind needs its own admission conditions and verification.
2. **Proof can be weaker than commit.** Install currently needs no preflight receipt, and preflight proves one pinned session only — not concurrency, composition or publication.
3. **Publication/guard decision is an estate choice.** With an empty guard set and absent `validate_model` bodies, candidate installs can bypass integrity gates; secret-shape refusal is name-based (it misses `x-rapidapi-key`).
4. **Retired projection bytes live in no commit.** Restoring meaning/AST/model children requires recovering database-side declarations that no repository migration reconstructs.
5. **`modelResponse` is not first-class** yet — the model answer rides inside `responseShape.body` base64; fix before evaluation depends on it.
6. **Credential exposure** through prompts and candidate documents: redact at acquisition, widen denylists, keep material out of change documents.

## 5. Bottom line

Achieving "a model at each altitude" is not a kernel feature; it is a **database authoring program**: fix the scaffold's execution (one edge binding), restore the model children, declare a candidate write seam with per-altitude change kinds and receipts, place the admitted model connector at the eleven altitudes, and make alignment/convergence the last gate. The scaffold capability already contributes the pure derivation and artifact set; everything around it is undeclared or retired, and the single load-bearing decision is how candidate writes are admitted (item 3) rather than executed by the model itself.
