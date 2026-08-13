# The portable environment roadmap

## On-demand, database-driven, portable environment projection onto OS substrates, at zero-code

**Status:** Proposed delivery roadmap, version 0.2; Phase 4 sequencing ratified by ADR-0011
**Date:** 2026-08-12
**Repository baseline:** `e0ab06f41541f622dcc7c059202f4cd32ec4b01b` (`main`)
**Audience:** SDA architecture, platform engineering, capability owners, the agentic-harness self-authoring program
**Origin:** Formalizes the [convergence note](sda-north-star.md#convergence-note--on-demand-database-driven-portable-environment-projection-onto-os-substrates) in `sda-north-star.md`, which grounds this north star in currently accepted authority. This document sequences the work; it does not restate the grounding.

> **North-star statement**
> Canonical capability authority is composed once as a portable environment, durably registered, and projected — at zero hand-authored code — onto whichever admitted OS substrate, runtime, and physical realization policy the moment requires.

SDA is the architecture and governance model. SideFX is the product name for the platform that realizes it. This document refers to SDA throughout, since it specifies authority, schemas, and conformance gates; it names SideFX only where that distinction matters to a reader outside the architecture.

```text
CAPABILITY AUTHORITY
        ↓
INTENTIONAL ENVIRONMENT           (compose once)
        ↓
DURABLE REGISTRATION              (database-driven)
        ↓
REALIZATION POLICY: ON_DEMAND     (activate only when needed)
        ↓
TARGET / OS-SUBSTRATE RESOLUTION  (Windows, macOS, Linux, cloud, ...)
        ↓
ZERO-CODE PROJECTION              (no hand-authored embodiment)
        ↓
PHYSICAL EMBODIMENT
        ↓
EXPERIENCE
```

## Normative language

The terms MUST, MUST NOT, SHOULD, SHOULD NOT, and MAY are used as defined in RFC 2119 to express requirements of this roadmap. They describe what a phase or its exit evidence requires; they do not imply that the current repository already satisfies the requirement.

## Decision requested

Adopt this roadmap as the sequencing plan for closing the five gaps identified in the convergence note, subject to the following constraints:

1. No phase MAY introduce authority that duplicates or competes with an existing ADR. Where a phase requires new authority, that authority MUST be named explicitly and queued as a decision to ratify; it MUST NOT be implemented silently.
2. Phases are ordered by dependency, not by convenience. A phase MUST NOT claim an exit condition that a prior phase's exit evidence has not produced.
3. This roadmap does not restart or duplicate the two delivery plans it depends on: `enterprise-capability-operating-system.md` (the Kubernetes-as-provider-operating-system roadmap) and `intent-based-realization-api-implementation-strategy.md` (the intent-realization delivery plan). It references their phases by name and adds only the increments not already scoped elsewhere.
4. The agentic-harness self-authoring conveyor is the delivery mechanism for each capability-reprojection step in this roadmap. No second migration mechanism is proposed.

## Scope and non-claims

This roadmap does not claim that:

- `Intentional Environment` authority, a durable registry, or cross-substrate semantic restore exist today. Per the convergence note, all three are absent or reserved.
- five OS substrates are production-admitted. Two (WPF, React) are cross-apply proven; three more (HTML, JavaFX, C++ AppKit) are natively admitted but not yet cross-apply proven against each other; two (SwiftUI, Android Compose) are declared only.
- the 44-item SDA tooling-capability inventory will reach zero by a fixed date. It is throughput work with a monotonic direction, not a committed schedule.
- reprojecting presentation-layer providers, the increment past ADR-0008's current boundary, is already ratified. It is proposed here as a decision to ratify, not assumed.

## Current foundation

Restated briefly from the convergence note; see that document for full evidence and citations.

| Gap | Disposition today |
| --- | --- |
| Zero-code | Proven law, enforced by conformance gates on every admitted capability |
| OS-substrate projection | 5 of 7 declared targets natively proven; WPF↔React cross-apply proven at 15/15 gates |
| On-demand realization | `sda-realization-policy.v1` authored and deterministically planned (ADR-0003); not yet physically applied to a real target |
| Portable environment | `Intentional Environment` authority reserved by name (ADR-0005); no schema, no reconciler |
| Database-driven persistence | Absent in code; every store is in-memory or a single admitted filesystem manifest |

```text
ZERO-CODE                      [PROVEN]
OS-SUBSTRATE PROJECTION        [5 OF 7 DECLARED TARGETS NATIVELY PROVEN]
ON-DEMAND REALIZATION          [PLANNED, NOT YET PHYSICALLY APPLIED]
PORTABLE ENVIRONMENT           [RESERVED BY NAME ONLY — NO SCHEMA, NO RECONCILER]
DATABASE-DRIVEN PERSISTENCE    [ABSENT — NO STORE, NO PROVIDER, NO SCHEMA]
```

## Phased delivery plan

Each phase states its deliverables, the evidence required to close it, and the existing document it draws from where applicable. Phases 1 through 3 are already scoped elsewhere and are tracked here only for sequencing. Phases 0 and 4 through 7 are the increments this roadmap adds.

### Phase 0 — Ratify the extended boundary

**Draws from:** ADR-0001 through ADR-0008 (already accepted); adds one new decision.

Deliverables:

- Team ratification of the decision proposed in [Decisions to ratify](#decisions-to-ratify): presentation-layer providers are a resting point, not a ceiling, and become reprojection candidates once Phase 4 demonstrates the pattern on one target.
- This document, cross-linked from `sda-north-star.md` and from agentic-harness's `docs/self-authoring-handoff-roadmap.md`.

Exit evidence:

- A recorded decision, promoted to ADR-0009 once accepted, that ratifies, narrows, or rejects the Phase 4 proposal before Phase 4 work begins.

### Phase 1 — Prove on-demand realization on one target

**Draws from:** `intent-based-realization-api-implementation-strategy.md`, Phase 3, "single-target realization and proof." Not duplicated here.

Deliverables (owned by the realization delivery plan; tracked here as a dependency):

- Durable parent/child realization repository and orchestrator.
- Local target-agent, projection, apply, readiness, retry, compensation, and eviction adapters.
- `ON_DEMAND` activation, explicit activation causes, cold-availability projection, and rehydration as a new fenced realization.

Exit evidence (defined by that plan):

- The Slice 1 simulation demonstration is repeatable from a clean checkout, produces a causal-lineage proof from physical workload back to intent, and shows eviction returning the still-registered capability to cold availability.

This phase is the gate that converts on-demand realization from authored policy into a demonstrated capability. Phase 4 MUST NOT begin composing realization policies into a portable environment before this phase's exit evidence exists; composing an unproven primitive relocates uncertainty rather than resolving it.

### Phase 2 — Extend OS-substrate projection past the reference slice

**Draws from:** ADR-0007 (UI Presentation Protocol v2), `ui-authority-and-parity.md`, `gaps-to-wpf-consumer-readiness.md`. Not duplicated here.

Deliverables:

- Migrate WPF, JavaFX, and C++ AppKit onto the v2 presentation protocol and `UiEmbodimentProvider` seam. Only the React reference slice currently uses v2.
- Close native execution proof for the two `DECLARED` targets, SwiftUI and Android Compose.
- Extend cross-apply parity proof, the 15-gate WPF↔React model, to at least one additional target pair.

Exit evidence:

- All seven declared targets in `capabilities/sda-platform/ui-embodiment/feature-capabilities.json` carry native execution proof rather than structural admission alone.
- At least three targets participate in a shared cross-apply parity run over one capability.

### Phase 3 — Complete the SDA tooling-capability migration

**Draws from:** agentic-harness `docs/self-authoring-handoff-roadmap.md`. Not duplicated here.

Deliverables:

- Continued conversion of the 44-item SDA tooling-capability inventory into pure semantic projections through the self-authoring conveyor: author, review, curate, admit, promote, repeat.
- Retirement of each frozen legacy oracle once its replacement proves exact behavioral equivalence.

Exit evidence:

- The tooling-capability inventory count trends to zero; each closed item's evidence bundle (request and response hashes, curation ledger, projection-conformance receipt) is retained per the conveyor's existing law.
- The SDA repository's hand-authored surface outside `languages/*/kernel` shrinks monotonically, measurable as a declining line or file count under `tools/src/` between successive baselines.

Phases 1 through 3 may proceed concurrently; none depends on the other two. Phase 4 depends on Phase 0's ratification and benefits from, without strictly requiring, progress on Phase 3.

### Phase 4 — Completely replace one presentation-layer provider (WPF pilot)

**Status:** WPF selected as proof target; semantic-only authoring accepted by ADR-0012.

Deliverables:

- Use `ScenarioKernel.Wpf` as the sole closure target before expanding presentation-mechanic projection to another framework. It is the most mature implementation and already has a full conformance corpus (`gaps-to-wpf-consumer-readiness.md`) available as the equivalence oracle.
- Express each observable mechanic — state, dispatch, cancellation, fixture loading, capability execution, query execution, and adaptation — first as a target-neutral `capability.feature`.
- Use the Agentic Harness to author complete declarative candidates, preserve raw testimony, and apply only deterministic semantic repair before admission.
- Project the admitted capabilities through the ordinary generic conveyor using a data-only WPF target-binding profile. Do not add WPF-specific projectors, generators, inventory tools, migration runtimes, or handwritten replacement code.
- Retain the handwritten `ScenarioKernel.Wpf` temporarily and only as the frozen oracle for exact-equivalence comparison.
- Prove that all semantic authority and target configuration survive canonical database round trip and can regenerate the native provider from an empty projected-output directory.
- Switch the real provider binding and remove `ScenarioKernel.Wpf` from the active language tree and build graph after equivalence closes.

```text
BEFORE                              AFTER WPF CLOSURE

C# language ecosystem              semantic capability authority
  ├── ScenarioKernel                         +
  │     language/kernel only        WPF target-binding profile
  └── ScenarioKernel.Wpf                      |
        handwritten mechanics                v
                                   ordinary generic capability conveyor
                                              |
                                              v
                                   capability-owned projected/WPF
                                      disposable native runtime

ScenarioKernel.Wpf is not in the active language tree or build after closure.
The frozen oracle exists only during comparison; immutable evidence and Git
history retain the migration record after cutover.
```

Exit evidence:

- The reprojected provider passes the full existing Job Market Intelligence conformance corpus — C# fixture proof, WPF build, cross-runtime lineage, inspectable queries, native UI Automation — with zero regression against the frozen oracle.
- `projection-conformance.json` for the new provider reports `PURE_PROJECTION_CONFORMS`.
- The projected provider has no runtime, compile, project, or provider-binding dependency on `ScenarioKernel.Wpf`.
- No WPF-specific executable migration tool, projector, or generator participates in authoring or projection.
- Every projected native artifact traces to a target-neutral feature, admitted semantic authority, and a data-only WPF binding profile.
- Canonical semantic authority round-trips through the planned database representation without digest change and regenerates the complete provider after projected output is deleted.
- The real application resolves the projected provider, `ScenarioKernel.Wpf` is absent from the active build and language tree, and governance rejects its reintroduction.
- An admitted WPF closure receipt authorizes horizontal projection to JavaFX, C++ AppKit, SwiftUI, Android Compose, and other targets through target-binding profiles over the same semantic authority.

This phase is a vertical semantic-closure pilot. No additional presentation framework migration may claim progress toward replacement until this phase proves that WPF can be regenerated completely from semantic authority and target-binding data.

### Phase 5 — Author Intentional Environment authority

**Draws from:** ADR-0005, whose own exit condition gates this phase. Schema and reconciler work are net new.

Precondition: ADR-0005 states that the reservation lifts once the two-target cross-apply proof closes — Phase 4 Slice 2 of `intent-based-realization-api-implementation-strategy.md`, in which unchanged authority is realized on two heterogeneous targets with proven cross-apply equivalence. That slice is independent of this roadmap's Phases 1 through 4 and MUST close first.

Deliverables:

- `sda-intentional-environment.v1` schema, composing by immutable reference the capability registrations, realization policies, environment profiles, and target scopes named in ADR-0005 and nothing beyond them.
- A reconciler that expands one composed Intentional Environment into per-target realization plans, reusing the deterministic planner from `intent-based-realization-api-implementation-strategy.md` rather than introducing a second planner.
- Disambiguation enforcement: schema validation MUST reject any Intentional Environment document that duplicates capability, scenario, or provider meaning instead of referencing it, per ADR-0005's requirement that it not duplicate semantic authority.

Exit evidence:

- One Intentional Environment, for example an "analyst desktop" profile, declaratively composes at least two registered capabilities and resolves without manual intervention to a deterministic multi-target realization plan.
- The three senses of "environment" — deployment-environment enum, realization-environment-profile class, and Intentional Environment — remain schema-distinct; a conformance test proves the absence of field collision.

### Phase 6 — Durable, database-backed persistence for environment state

**Draws from:** `enterprise-capability-operating-system.md` Phase 1 (registries) and `intent-based-realization-api-implementation-strategy.md` Phase 6 (durable production providers). This phase gives that already-scoped work its first concrete consumer rather than leaving it a generic adapter replacement.

Deliverables:

- Replacement of the in-memory and single-filesystem-manifest registry adapters with a durable, queryable store, scoped first to Intentional Environment, capability registration, realization plan, realization, and evidence records.
- Preservation of every existing immutability and content-addressing guarantee, including RFC 8785 canonicalization and SHA-256 digests. The store changes durability and queryability, not the trust model.

Exit evidence:

- An Intentional Environment's state — registrations, policies, provider preferences, evidence history — survives a process restart and answers a query without manual replay of filesystem artifacts.
- `CAPABILITY_REGISTRATION_CONFORMANT` and the realization lifecycle gates pass against the durable store with no behavioral change from the reference in-memory adapters, demonstrating that the migration is transparent to existing conformance.

### Phase 7 — Cross-substrate semantic restore (closing demonstration)

**Status:** Net new. This phase is the proof of the north-star statement.

```text
MACHINE A                            MACHINE B
Windows / WPF                        macOS / SwiftUI  (or Cloud / React)
     │                                     ▲
     ▼                                     │
compose Intentional Environment            │
     │                                     │
     ▼                                     │
persist to durable store (Phase 6)         │
     │                                     │
     │        same capability authority    │
     │        same obligations             │
     │        same promised experience     │
     │        digest-equal, not just       │
     │        "similar"                    │
     │                                     │
     └──────────► durable store ───────────┤
                                            │
                              resolve Intentional Environment
                                            │
                                            ▼
                              plan + project local embodiment
                              (Phase 5 reconciler, zero hand code)
                                            │
                                            ▼
                        prove cross-apply equivalence
                        (15-gate parity model, already proven WPF↔React)
                                            │
                                            ▼
                          EXPERIENCE — same meaning,
                          different physical embodiment
```

Deliverables:

- Compose one Intentional Environment on a machine using one OS substrate, for example Windows/WPF.
- Persist it to the Phase 6 durable store.
- Resolve and project the same Intentional Environment on a second machine using a different OS substrate, for example macOS/SwiftUI or a cloud/React target, with zero hand-authored code in either embodiment and no re-authoring of capability meaning.
- Prove cross-apply equivalence between the two embodiments using the same 15-gate parity model already proven for WPF↔React.

Exit evidence:

- Capability identity, scenario authority, promised experience, obligations, and evidence requirements are identical, digest-equal rather than merely similar, across both machines.
- Physical embodiment differs — different OS substrate, different local providers — while semantic identity does not.
- The full path, from compose through persist, resolve elsewhere, project, and prove, runs from a clean checkout with no manual repair step, matching the one-command unattended replay bar the self-authoring roadmap already holds itself to.

This phase restates the cross-machine restoration scenario described informally in the originating dialogue as an executable conformance target.

## Sequencing

```text
Phase 0  ratify boundary decision
   |
   +---------------+---------------+
   v                v               v
Phase 1          Phase 2         Phase 3
on-demand        OS-substrate    tooling
realization      extension       migration
(concurrent, independent of each other)
   |                |               |
   +-------+--------+               |
           v                        |
        Phase 4                     |
    reproject one                   |
  presentation provider             |
        (pilot)                     |
           |                        |
           +------------------------+
           v
  [external gate: realization
   delivery-plan Phase 4 Slice 2
   two-target cross-apply proof]
           v
        Phase 5
  author Intentional
  Environment authority
           v
        Phase 6
  durable, database-backed
  environment persistence
           v
        Phase 7
  cross-substrate
  semantic restore
```

## Risks and controls

| Risk | Control |
| --- | --- |
| Phase 4's pilot cannot remove handwritten WPF mechanics | Stop horizontal projection, record the missing semantic or projector boundary, and extend shared authority rather than hiding behavior in another target. |
| Intentional Environment authority grows ad hoc before Phase 5 | ADR-0005 already forbids inventing its behavior inside HTTP adapters, target agents, or realization policy. This roadmap adds no exception. |
| Database migration (Phase 6) silently changes trust semantics | Exit evidence requires content-addressing and immutability guarantees to remain unchanged; conformance gates must pass identically against old and new adapters. |
| The three "environment" senses collide once real schemas exist | Phase 5 exit evidence requires a conformance test proving field-level non-collision. |
| Roadmap drifts into duplicating `enterprise-capability-operating-system.md` or the realization delivery plan | Phases 1 through 3 are pointers, not restatements. Any deliverable already owned by another document remains owned there. |
| Tooling migration (Phase 3) is treated as blocking the whole roadmap | The sequencing diagram marks Phases 1 through 3 as concurrent and independent; only Phase 4 benefits from, without requiring, Phase 3 progress. |

## Non-goals

This roadmap does not seek to:

- replace or restate the Kubernetes-as-provider-operating-system roadmap in `enterprise-capability-operating-system.md`;
- replace or restate the delivery plan in `intent-based-realization-api-implementation-strategy.md`;
- commit every language ecosystem's presentation provider to reprojection before Phase 4's pilot produces evidence;
- claim a fixed schedule for the 44-item tooling migration;
- build a general-purpose infrastructure-as-code or device-management product;
- treat "database-driven" as license to introduce persistence wherever convenient. It is scoped to environment, registration, plan, realization, and evidence records, per Phase 6.

## Decisions to ratify

1. **Presentation-layer providers are projected capability artifacts.** ADR-0010 supersedes ADR-0008 for presentation mechanics. ADR-0011 selects WPF as the complete semantic-closure pilot and blocks horizontal target expansion until its closure receipt exists.
2. **Phase 5 does not start early.** Intentional Environment authoring waits on the realization delivery plan's own two-target cross-apply exit condition, per ADR-0005. No exception is requested here.
3. **Phase 6's database is scoped, not general.** The durable store is adopted for environment, registration, plan, realization, and evidence records specifically. Extending it to other subsystems is a separate decision.
4. **Phase 7 is the acceptance bar for the north-star statement.** No document should claim the portable-environment north star is reached before Phase 7's exit evidence exists.

## References

- [Convergence note](sda-north-star.md#convergence-note--on-demand-database-driven-portable-environment-projection-onto-os-substrates) — grounding for this roadmap
- [ADR-0001 through ADR-0008](decisions/README.md)
- [Enterprise Capability Operating System](enterprise-capability-operating-system.md)
- [Intent-based realization API implementation strategy](intent-based-realization-api-implementation-strategy.md)
- [UI authority and parity](ui-authority-and-parity.md)
- [WPF consumer readiness](gaps-to-wpf-consumer-readiness.md)
- [Consumer platform invariants](consumer-platform-invariants.md)
- agentic-harness [self-authoring handoff roadmap](../../agentic-harness/docs/self-authoring-handoff-roadmap.md)
- agentic-harness [eventual determinism](../../agentic-harness/docs/eventual-determinism.md)
