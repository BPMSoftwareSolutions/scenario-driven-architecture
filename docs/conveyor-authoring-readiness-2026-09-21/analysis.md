# Conveyor authoring readiness

**Date:** 2026-09-21
**Status:** Deep-research synthesis; uncommitted. Three independent stream reports are preserved as appendices.
**Question:** What does it take to author a complete feature/capability in the estate database, and is `author-capability-scenario-conveyor` set up for that work?

**Answer: the conveyor is not set up for end-to-end authoring.** Its frozen capsule declares 30 authoring scenarios, but the live snapshot has no transitions and no projection bindings, so only the root cell runs (verified: `status: null`, no candidate). The units that would author feature/capability/scenario/contracts/AST do not exist or are identity no-ops, and the model invoker is dormant. This document records what complete authoring requires and the exact gaps.

**Appendices**

- [`authoring-entity-map.md`](authoring-entity-map.md) — complete entity/row map, procedures, gates, minimum path.
- [`conveyor-declaration-audit.md`](conveyor-declaration-audit.md) — unit-by-unit audit of the conveyor against the authoring stages.
- [`admission-and-input-audit.md`](admission-and-input-audit.md) — description→request path, model connector status, write mechanisms, guards, driver verdict.

## 1. What complete authoring takes (minimum path)

Ordered steps, each with its writer (from the entity map; every step is a database write, not a file):

1. Fix the model basis (`source.current_model`, `estate_model`, snapshot, rules) — estate boot.
2. Identity/definition plumbing (`identity_namespace`, `semantic_object`, `semantic_object_definition`, `content_object`, `estate_definition`) — `model.put_semantic_definition`.
3. Capability shell (feature/scenario/port/authority/contracts/faces defaults) — `model.scaffold_capability`.
4. Contracts/schemas (`schema_object`, `contract`, `contract_version`) — `model.declare_contract` / `configure_contract`.
5. Scenario faces (`scenario_input/event/outcome/outcome_contract`, `execution_authority` + operations + port invocations, `outcome_variant`, `capability_scenario/root`) — `model.declare_scenario`.
6. Transformation AST (`json-expression-tree.v1` + root/node/child) — `put_semantic_definition 'TRANSFORMATION'` + `normalize_transformation_expression`.
7. Routing (`$.semantics.routing` + new `capability_version`, re-pin scenario links) — migration DML; no procedure.
8. CLI/display (`$.semantics.cli`) — `model.configure_interface`.
9. Capability meaning (user story/experience) — `model.author_capability_meaning`.
10. Feature membership (parsed feature profile, `feature_scenario`, `estate_capability_feature`) — `model.declare_capability_feature`.
11. Proof fixtures — `model.add_example`.
12. Providers/ports/overlays — `model.add_provider`/`bind_provider` + binding tables + `$.configuration.overlayBindings` by DML.
13. Canonical feature binding (`estate_capability_feature` CANONICAL + `capability.feature_pk`) — scaffold/declare; `model.capability_feature` has no procedure.
14. Lineage — only if publishing (`source.source_lineage`, required by gate `G_LINEAGE_MEMBER`).
15. Dry run → uncommitted preflight → `sfx capability invoke` verify.

**All altitudes** are authored through steps 5 and 12: the scenario/mechanic/provider/physical cell altitudes come from scenario faces, execution authorities, ports and providers; outcome variants and semantic addresses from the scenario definitions.

**Known unknowns recorded by the research:** no DDL for `model`/`source` exists in either repo (generated externally); `validate_model`/`publish_model` bodies and guard triggers are named but absent; the conveyor's declaration is authored by no repo migration (only its child binding and digest refreshes exist), so its baseline cannot be reconstructed from repository SQL — it lives in the database; there is no feature/Gherkin parser anywhere (declare_capability_feature only pins already-declared scenarios); routing, overlay and provider-slot authoring have no procedures.

## 2. Is the conveyor set up? Stage-by-stage

| Authoring stage | Coverage today (appendices §2) |
| --- | --- |
| Parse/specify feature | **PARTIAL** — `featureBytes` is hashed only; no feature-resolution unit; `transform-scenario-request` unbound |
| Capability identity/meaning | **PARTIAL** — static shell declared; no authoring unit mutates identity |
| Scenarios + Input→Event→Outcome | **DECLARED BUT INERT** — request construction exists; testimony ports are identity `*-preserve` transforms |
| Contracts/schemas | **ABSENT** — two static contracts; no unit authors one |
| Transformations/AST | **ABSENT** — inspect/curate are identity; nil AST authoring |
| Execution authorities/ports/providers | **ABSENT** — `model-invoker-port` dormant (bound to a no-op, unreferenced); `switch-scenario-author-model-after-declared-failure` is identity |
| Interface/display | **PARTIAL** — one interface; preserve-UX unit only |
| Validate/admit/publish | **PARTIAL** — ledger dispositions only; no estate write; handoff returns an unproduced bundle |
| Alignment evaluation | **ABSENT** — no dimensions, no convergence distance |
| Resume/state machine | **DECLARED BUT UNWIRED** — frozen capsule has 40 transitions / 15 groups / 1 bounded recurrence; live snapshot has `transitions: []`, `projectionBindings: []`, so only the root cell runs |

All 30 units are `in=…-request.v1` / `out=…-evidence.v1`; there are 30 transformation-bound ports, one retired projected child, 15 dormant legacy ports, and **zero effect/HTTP/vault/store writes**. The sibling authoring capabilities cover pieces (feature resolution; live model children; artifact authoring/repair; artifact publish) but all of their projected children are retired in the same SQL list.

## 3. Input, model and write path

- **Text → request: live but single-target.** Typed text binds `agent-objective-request.v1`, a declared relevance filter computes the visible set, `build-agent-model-request` calls `obtain-governed-model-response` (Gemini structured generation), and `decide-agent-route` admits only `resolve-equity-market-price-evidence`; anything else is refused by absence.
- **Voice: none.** No transcription/STT path exists in either repo; the estate's speech side is TTS output only, and a voice carrier is projected/planned.
- **Model connector:** the generic LLM connector is admitted and works live on Node (Gemini 200, `gemini-2.5-pro`); credentials are `LOC_GEMINI_API_KEY` / `LOC_OPENAI_API_KEY` in the vault. The authoring capabilities' model ports are retired/fail closed; the conveyor's is a pure transformation, so no model is called.
- **Write path:** authoring is written by SQL migrations and the authoring procedures only; there is no CLI write surface; `provider add` can add routes/transformations/authority/ports to an **existing** capability only; invocations are read-only pinned sessions. New capability/feature/contract/AST candidates have **no admitted change kind** — only the trusted migration dry-run/preflight/install/verify path. Guard triggers are currently an explicitly empty set (and any appearance is refused), so historical publication-forcing guards are not the blocker; validation gates remain a publication concern.
- **Driver:** repeated `sfx` invocations cannot advance `executionStatus` — it is an input passthrough in a rolling-back session — and no outer composition can add a write seam today.

## 4. What must be built to make the conveyor the author

1. **Restore the live topology and route child.** Redeclare the conveyor's transitions/edgeGroups/recurrence/projectionBindings and replace the retired `resolve-governed-scenario-route` projection so scenarios can advance. This baseline exists only in the database today; capture it before changing it.
2. **Wire the model.** Point `model-invoker-port` (and the sibling authoring model ports) at the admitted generic LLM connector with vault credentials, so model requests/responses — and the declared `modelResponse` shape on the observation lane — become real.
3. **Declare the write seam.** Add an admitted change kind (or formalize the trusted migration path) for candidate feature/capability/scenario/contract/AST/authority writes, and have the conveyor produce a reviewable candidate bundle rather than an unproduced one. This is the difference between "ledger" and "author".
4. **Author the missing units**: feature parser (`featureBytes` → structured feature profile), capability/meaning, scenarios + Input→Event→Outcome, contracts/schemas, transformation AST, execution authorities/ports/providers, interface/display — using the procedures and DML from §1, covering every altitude.
5. **Declare the alignment evaluation** (ten dimensions + convergence distance + receipt); multi-model authoring is a concurrent broadcast, already supported by the concurrent-dispatch work.
6. **Define the driver semantics** for `executionStatus` advancement and a durable append mechanism, with `sfx` remaining the only entry point.
7. **Finish the lane/tooling**: stream failure testimony, promote `modelResponse` to a first-class event, and make the demo server run-scoped (no ring replay to per-run viewers).

## 5. Bottom line

The conveyor today is a frozen authoring ledger with an unwired state machine, unmetered model invoker, no write seam, and no authoring units for contracts, AST, authorities or providers. It takes a user description and returns `status: null`. Achieving the authoring-evaluation circuit from [`capability-authoring-evaluation-circuit.md`](../../../sfx-embody/docs/capability-authoring-evaluation-circuit.md) means building items 1–6 above; item 3 (the write seam) is the architectural decision, because authoring must produce admitted database rows while the model remains a candidate proposer, not an authority.
