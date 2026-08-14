# Fully Declarable UI Through Authority-Projected Presentation

Status: research recommendation for team review | Date: 2026-08-12 | Scope: scenario-driven-architecture and the adjacent agentic-harness

## Executive determination

The proposed direction is feasible, and the smallest safe implementation seam is the one identified in the design discussion:

~~~text
Declared UI Authority
        |
        v
resolve-declared-ui-presentation
        |
        v
Canonical Semantic Presentation
~~~

That capability should be the first new piece of the UI platform. It should admit declarative UI meaning, prove the lineage of every proposed user-observable element, reject anything without semantic justification, and produce one framework-neutral semantic presentation. It must not render, choose a framework, select controls, or invent visual style.

The complete circuit then becomes:

~~~text
Declared UI Authority
        |
        v
resolve-declared-ui-presentation
        |
        v
Canonical Semantic Presentation
        |
        v
compile-semantic-presentation
        |
        v
Normalized Presentation IR
        |
        v
resolve-ui-embodiment-requirements
        |
        v
Required UI Capability Vector
        |
        v
plan-ui-embodiment
        |
        v
Immutable Embodiment Plan + Digest
        |
        v
materialize-ui-embodiment
        |
        v
Native Presentation
        |
        v
observe-ui-embodiment
        |
        v
Canonical Presentation Testimony
        |
        v
prove-ui-experience-conformance
        |
        v
Experience Conformance
~~~

This is a substantial but bounded platform evolution. It does not require redesigning every UI framework at once. It requires:

1. one canonical source capability and its contracts;
2. a successor presentation IR and immutable plan protocol;
3. generated, compilable protocol bindings for all eight language ecosystems;
4. generic framework providers whose only authority is target mechanics;
5. deterministic closure, native-proof, and cross-target parity gates; and
6. two controlled authoring profiles in agentic-harness: one for consumer presentation authority and one for provider-mechanic authority.

The principal architectural conclusion is:

> Fully declarable means no consumer or presentation decision is hidden in executable code. It does not mean eliminating native mechanics code. Operating-system event loops, widget construction, accessibility APIs, focus plumbing, and rendering ABIs remain provider mechanics, projected from an immutable plan and admitted once through evidence.

The durable proof object is not an ignored receipt file. It is the physical,
version-controlled capability workspace containing the semantic source, every
required generated native target, and a hash-complete projection manifest.
Run reports, model responses, workbenches, and standalone attestations remain
diagnostic testimony; none can substitute for those projected bytes.

## Recommended decision

Adopt the following as the implementation starting point:

~~~text
capabilities/sda-platform/
└── resolve-declared-ui-presentation/
    └── capability.feature
~~~

Do not begin with a broad refactor of React, WPF, or the other runtimes. Do not add more presentation recipes to the existing consumer UI authority. Close the root scenario first, let its admitted outcome become the input to the next bounded capability, and build the circuit one deterministic transition at a time.

The existing frozen consumer authority and v2 presentation protocol should remain available as directional compatibility inputs, but they should stop being the architecture's center of gravity. The zero-opinion semantic model needs a new contract identity because the current v2 contract structurally requires opinions that the new model must permit to be absent. The successor normalized IR should receive its final identity only after an ADR decides whether it is genuinely the next version of the current IR lineage or a distinct contract family.

## What fully declarable means

The term needs a strict definition so that generated markup is not mistaken for declarative authority.

A UI path is fully declarable when:

- every user-observable element has admitted semantic lineage;
- information, actions, input, navigation, feedback, accessibility, adaptation, and presentation characteristics originate in authority;
- an undeclared characteristic remains absent or is resolved by an explicitly admitted system-default policy;
- consumer concepts do not appear in target provider code;
- providers receive a content-addressed embodiment plan and apply it without reinterpreting consumer meaning;
- language models and dispatch registries are generated from the protocol, not manually mirrored;
- native testimony proves the projected UI, rather than generated files being treated as proof;
- changing only consumer authority can change the consumer UI without changing SDA platform source; and
- deleting authority removes its surface and lineage, leaving no zombie UI.

This is stronger than data-driven UI, generated UI, or a shared schema. Those approaches can still hide layout choices, copy, visual status algorithms, empty states, accessibility behavior, and adaptation policy in target code.

### The zero-opinion rule

The semantic canvas begins empty:

~~~text
P0 = empty set
~~~

No region, control, label, color, type scale, navigation affordance, layout, decorative mark, or empty-state copy exists until authority justifies it.

The physical host is not semantic input. A browser body, native window, scene, view controller, or application object may exist as mechanical substrate, but it does not justify user-visible content.

An explicit authority such as native-system-defaults.v1 may delegate selected physical characteristics to the native platform. That is still declared policy. An implicit provider choice is not.

### The no-unjustified-surface law

For every user-observable element e:

~~~text
presentable(e)
if and only if
lineage(e) resolves to admitted semantic authority
~~~

Permitted origins include:

- a scenario obligation;
- a promised experience;
- declared information or a relationship among information;
- an action, input, selection, or navigation obligation;
- feedback, validation, progress, or availability state;
- accessibility or adaptation authority; and
- an admitted presentation-profile rule.

Absent lineage produces UNJUSTIFIED_PRESENTATION_ELEMENT and fails presentation closure.

### Semantic and mechanical containers

A semantic container is observable or meaningful: a related group, independently navigable region, persistent context, document section, dialog, or other relationship users can perceive.

A mechanical container exists only because a target framework needs a host, panel, item wrapper, scene root, or measurement boundary. It does not need independent consumer authority, but it must trace to the semantic element or admitted provider mechanic that necessitated it. A provider may add mechanical structure; it may not add observable meaning.

## Repository baseline

This assessment is grounded in the repository as it exists on 2026-08-12.

### Existing strengths

The repository already contains several important pieces of the intended circuit:

- [ADR 0007](decisions/0007-ui-semantic-presentation-protocol-and-deterministic-embodiment-planning.md) establishes normalized IR, deterministic provider selection, immutable embodiment plans, and evidence-producing providers.
- [ADR 0008](decisions/0008-language-ecosystems-own-runtime-and-presentation-providers.md) makes language ecosystems the owners of their runtime and presentation embodiments.
- [The current UI authority and parity model](ui-authority-and-parity.md) defines parity in terms of information, action, state, validation, accessibility, presentation, adaptation, and experience rather than pixel identity.
- [The presentation protocol Phase 0/1 record](adr-sda-ui-presentation-protocol-phase-0-1.md) already treats React v2 as a reference seam rather than a final universal protocol.
- [The connascence analysis](sda-ui-presentation-connascence-and-coupling-analysis-2026-08-11.md) identifies target branching and consumer-domain leakage as architecture defects.
- The UI claimant catalog already distinguishes declared implementation from native-proof admission.

The current claimant catalog records five admitted targets and three implemented targets awaiting native proof:

| Language ecosystem | Target | Current catalog disposition |
|---|---|---|
| C++ | AppKit | ADMITTED / NATIVE_PROOF_ADMITTED |
| C# | WPF | ADMITTED / NATIVE_PROOF_ADMITTED |
| Java | JavaFX | ADMITTED / NATIVE_PROOF_ADMITTED |
| Kotlin | Android Compose | DECLARED / IMPLEMENTED_AWAITING_NATIVE_PROOF |
| Swift | SwiftUI | DECLARED / IMPLEMENTED_AWAITING_NATIVE_PROOF |
| TypeScript | React | ADMITTED / NATIVE_PROOF_ADMITTED |
| TypeScript | browser DOM/HTML | ADMITTED / NATIVE_PROOF_ADMITTED |
| C# | Avalonia | DECLARED / IMPLEMENTED_AWAITING_NATIVE_PROOF |

These are useful proofs of projection mechanics. They are not yet proofs of a zero-opinion semantic source.

### Gaps that make a successor protocol necessary

The current [v2 presentation IR schema](../capabilities/sda-platform/ui-presentation-protocol/contracts/sda-ui-presentation-ir.v2.schema.json) is intentionally tied to the frozen consumer-ui-authority.v1 compatibility path. It:

- requires an application and nonempty title;
- requires at least one required feature;
- requires a start view, state bindings, actions, and operations;
- requires at least one presentation view;
- requires a complete token, color, typography, spacing, shape, and elevation profile;
- fixes the source authority and adapter identities; and
- retains application-shaped state, operation, and presentation recipes.

Those constraints are incompatible with a semantic canvas that may legitimately be empty and in which undeclared profile characteristics remain absent.

The current [provider registry schema](../capabilities/sda-platform/ui-presentation-protocol/contracts/ui-embodiment-provider-registry.v1.schema.json) also fixes providerKind to a browser module shell. The current [provider registry](../capabilities/sda-platform/ui-presentation-protocol/provider-registry.json) therefore contains only the React v2 provider and cannot be the universal native-provider contract.

The existing language generation is descriptive rather than executable. [language-model-definition.json](../capabilities/sda-platform/ui-presentation-protocol/language-model-definition.json) produces metadata descriptors for TypeScript, C#, Java, Kotlin, and Swift. It omits C++, Go, and Python, and it does not produce compilable protocol types or dispatch registries.

Finally, some current runtimes still contain consumer-shaped presentation behavior: target-owned recipes, calculated status concepts, application chrome, initials, promises, and empty-state copy. Those must move upward into authority or disappear; they must not be generalized as provider behavior.

### Eight ecosystems, not eight equivalent targets

The repository has eight language roots:

~~~text
cpp
csharp
go
java
kotlin
python
swift
typescript
~~~

All eight need protocol bindings. They do not all need identical presentation frameworks or simultaneous admission. A language can support the protocol before one of its native providers earns admission.

The current practical target portfolio is:

| Ecosystem | Target providers for the program | Treatment |
|---|---|---|
| C++ | AppKit; WinUI 3 | Preserve AppKit proof; bring the existing WinUI work into the universal registry |
| C# | WPF; Avalonia | Share generated protocol/state/event infrastructure; keep target mechanics separate |
| Go | Fyne candidate | Add only after accessibility and native automation feasibility pass |
| Java | JavaFX | Migrate the admitted provider to plan application |
| Kotlin | Android Compose | Complete native proof, then migrate to plan application |
| Python | PySide6 / Qt Quick candidate | Recommended new provider because it has models/views, declarative composition, and accessibility integration |
| Swift | SwiftUI | Complete native proof, then migrate to plan application |
| TypeScript | React; browser DOM | Use as the first vertical slice, while removing React-specific semantics from the protocol |

This is eleven target providers across eight language ecosystems. Go/Fyne and Python/Qt are research candidates, not admitted claims.

## The first canonical capability

### Responsibility

resolve-declared-ui-presentation has exactly one responsibility:

> Given admitted declarative UI authority, resolve the semantic presentation required to make its declared experience observable and operable.

It does:

- source admission;
- semantic-lineage resolution;
- rejection of unjustified surface;
- semantic composition;
- interaction and feedback obligation resolution;
- accessibility and adaptation intent resolution;
- optional presentation-profile association; and
- canonical ordering and canonical serialization.

It does not:

- select React, WPF, HTML, JavaFX, SwiftUI, Compose, AppKit, WinUI, Avalonia, Qt, or Fyne;
- select buttons, text boxes, check boxes, grids, stacks, CSS, XAML, QML, or modifiers;
- choose colors, spacing, fonts, density, or decorative chrome without authority;
- create native controls;
- perform I/O or native observation; or
- decide whether a target provider supports the resulting requirements.

### Proposed root feature

The first authoring input to agentic-harness should be a feature close to:

~~~gherkin
@capability:resolve-declared-ui-presentation
@root-scenario:produce-canonical-semantic-presentation
Feature: Resolve declared UI presentation

  User-interface presentation is derived only from admitted declarative
  UI authority. Nothing becomes part of the semantic presentation unless
  it is justified by declared information, interaction, experience,
  accessibility, adaptation, or presentation authority.

  The capability is independent of any programming language, UI framework,
  markup language, rendering toolkit, operating system, or physical layout
  mechanism.

  @scenario:produce-canonical-semantic-presentation
  @input:declared-ui-authority
  @input-contract:declared-ui-authority.v1
  @event:resolve-declared-ui-presentation
  @event-authority:resolve-declared-ui-presentation.v1
  @outcome:canonical-semantic-presentation
  @outcome-contract:sda-ui-semantic-presentation.v1
  Scenario: Produce canonical semantic presentation
    Given admitted declarative UI authority
    When its presentation is resolved
    Then one canonical semantic presentation is available
~~~

The scenario is deliberately small. Its outcome is an authority-bearing semantic model, not a render tree.

### Child scenario circuit

The root event should close through narrow child capabilities:

| Order | Child scenario | Input | Outcome | Key invariant |
|---:|---|---|---|---|
| 1 | admit-declared-ui | declared-ui-authority.v1 | admitted-declared-ui.v1 | Only schema-valid, identity-bound, digest-bound input enters |
| 2 | resolve-ui-presentation-lineage | admitted-declared-ui.v1 | ui-presentation-lineage.v1 | Every observable declaration resolves to admitted origin |
| 3 | reject-unjustified-presentation | ui-presentation-lineage.v1 | justified-presentation-set.v1 | No semantic origin means no presentation |
| 4 | resolve-semantic-presentation-composition | justified-presentation-set.v1 | semantic-presentation-composition.v1 | Relationships are meaning, not target mechanics |
| 5 | resolve-semantic-interaction-presentation | admitted interactions plus composition | semantic-interaction-presentation.v1 | Every observable action/input/navigation/feedback obligation is represented |
| 6 | resolve-adaptive-presentation | composition plus adaptation intent | adaptive-semantic-presentation.v1 | Permitted changes preserve experience |
| 7 | resolve-declared-presentation-profile | adaptive presentation plus optional profile | profile-resolved-presentation.v1 | No profile means no invented visual semantics |
| 8 | produce-canonical-semantic-presentation | admitted child outcomes | sda-ui-semantic-presentation.v1 | Stable ordering and digest; no target data |

Whether these become eight separately admitted capabilities or child scenarios inside an initial bounded capability should be decided by existing SDA capability-size rules. Their contracts should remain independently testable either way.

### Canonical output

The minimum sda-ui-semantic-presentation.v1 shape should contain only meaning:

~~~text
CanonicalSemanticPresentation
├── identity and source digests
├── promised-experience references
├── semantic elements
│   ├── information obligations
│   ├── interaction obligations
│   ├── feedback obligations
│   └── accessibility obligations
├── semantic roles
├── relationships
│   ├── hierarchy
│   ├── order
│   ├── importance
│   ├── continuity
│   └── navigation
├── state and event references
├── adaptation intent
├── optional presentation-profile references
├── lineage for every observable element
└── canonical digest
~~~

Examples of semantic composition vocabulary are primary, supporting, leading, persistent, on-demand, grouped, related-to, follows, contains, and independently-navigable.

Grid.Column, display:flex, VStack, BorderPane, DockPanel, and equivalent mechanics do not belong in this contract.

### Empty presentation semantics

An empty graph is a necessary authoring state, but it is not automatically a valid shippable application.

The rules should be:

1. If no UI interface is bound, no UI provider is selected and no native presentation is materialized.
2. During authoring, declared-ui-authority.v1 may contain an empty semantic presentation graph.
3. If authority promises an observable or operable experience, an empty or incomplete graph fails with MISSING_PRESENTATION_FOR_EXPERIENCE.
4. A UI-bound empty graph closes only when authority explicitly promises no observable presentation.
5. Providers may not invent an empty state, title, navigation region, or helpful copy to close the gap.

This preserves both the zero-opinion canvas and experience closure.

## Authority model

The model should separate independent kinds of decision instead of putting a rich application document directly in every renderer.

| Authority family | Owns | Must not own |
|---|---|---|
| Experience authority | What must be observable, operable, understandable, and continuous | Framework or control choice |
| Semantic read-model contract | Information and relationships available for presentation | Placement or visual styling |
| Semantic presentation authority | Which information, actions, feedback, and relationships become observable | Native controls and target syntax |
| Event/state/effect authority | Semantic events, state transitions, validation, and requested effects | Target event handlers or OS calls |
| Adaptation authority | Permitted changes under declared contexts and invariants to preserve | Media-query or size-class implementation |
| Presentation-profile authority | Optional semantic tokens, tone, density, brand, and exact constraints | Implicit theme values |
| Provider capability authority | Mechanics a provider can realize and evidence | Consumer concepts or application recipes |

The declared UI input can be a manifest over these authorities rather than one monolithic document. Admission resolves their identities and digests into admitted-declared-ui.v1.

### Bounded declarative vocabulary

The source language must be closed enough to validate and project deterministically. It should not allow arbitrary target scripts, arbitrary expression languages, framework names, or executable callbacks.

The initial vocabulary should cover:

- information: scalar content, related groups, collections, documents, and media references;
- interaction: activate, input, choose, select, navigate, dismiss, and request-effect;
- feedback: validation, error, progress, completion, availability, and status;
- composition meaning: hierarchy, order, importance, grouping, continuity, persistence, and independent navigation;
- adaptation: wide, compact, constrained, text scale, contrast, reduced motion, input modality, locale direction, and platform capability;
- accessibility: names, descriptions, relationships, reading order, focus order, live feedback, value/state, and input alternatives;
- policy references: semantic token roles, density, motion, tone, brand, and native-system-default delegation; and
- deterministic conditions and repetitions over admitted read-model fields.

Composition mechanics such as flow, stack, grid, split, scroll, and overlay should enter only in normalized IR after semantic composition has closed. This keeps the source about meaning while giving provider planning a small orthogonal mechanic vocabulary.

### State and event discipline

The semantic presentation graph may reference declared state and events. It should not contain target callbacks.

The runtime circuit is:

~~~text
native observation
    -> canonical semantic event
    -> admitted state transition or requested effect
    -> canonical state patch
    -> provider applies patch
    -> new native observation
~~~

Every native event maps to one declared semantic event or to an admitted mechanical event that has no consumer-visible effect. Every consumer-visible state change traces to an admitted transition. This prevents providers from implementing hidden application behavior.

## Downstream capability circuit

The root capability is only the first transistor. The platform needs the following bounded capabilities in order.

| # | Capability | Pure/effectful | Authoritative output |
|---:|---|---|---|
| 1 | resolve-declared-ui-presentation | Pure | sda-ui-semantic-presentation.v1 |
| 2 | compile-semantic-presentation | Pure | successor normalized presentation IR; identity pending |
| 3 | prove-presentation-closure | Pure | presentation-closure-evidence.v1 |
| 4 | resolve-ui-embodiment-requirements | Pure | ui-capability-vector.v1 |
| 5 | resolve-ui-embodiment-provider | Pure | provider-resolution.v1 |
| 6 | plan-ui-embodiment | Pure | ui-embodiment-plan.v1 plus digest |
| 7 | generate-ui-protocol-bindings | Pure | generated language bindings and registries |
| 8 | materialize-ui-embodiment | Effectful | native UI plus materialization testimony |
| 9 | observe-ui-embodiment | Effectful | canonical native-presentation testimony |
| 10 | prove-ui-experience-conformance | Pure over admitted testimony | conformance evidence and disposition |

prove-presentation-closure may be a gate within the root capability initially, but it should have an explicit evidence contract because downstream admission depends on it.

### Semantic contract and successor protocol identities

The new semantic contract should have an identity distinct from the current presentation IR. Recommended logical and contract names are:

~~~text
declared-ui-authority.v1
admitted-declared-ui.v1
sda-ui-semantic-presentation.v1
successor normalized presentation IR (identity pending)
ui-capability-vector.v1
ui-embodiment-provider-registry.v2
ui-embodiment-plan.v1
ui-presentation-testimony.v2
ui-experience-conformance.v1
~~~

The logical outcome of resolve-declared-ui-presentation remains canonical-semantic-presentation. Its preferred contract identity is sda-ui-semantic-presentation.v1, making the difference between semantic meaning and normalized realization mechanics visible in every reference.

Do not pre-commit the successor IR to v3. There are two legitimate outcomes for the identity ADR:

1. If the successor normalized IR has the same responsibility and lineage as the current sda-ui-presentation-ir.v2, name it sda-ui-presentation-ir.v3.
2. If the current v2 is fundamentally a migration-era embodiment object and the successor has a materially different responsibility, assign a new contract family and begin it at v1.

The semantic contract does not depend on that choice. This is precisely why it belongs above the IR.

The compiler from canonical semantic presentation to the successor IR should be the sole owner of orthogonal mechanic normalization. Providers should consume the plan, not the source authority and not consumer recipes.

### Directional compatibility

Compatibility should move legacy inputs toward the new center:

~~~text
consumer-ui-authority.v1
        |
        v
legacy authority compatibility compiler
        |
        v
sda-ui-semantic-presentation.v1

sda-ui-presentation-ir.v2
        |
        v
legacy IR importer / normalizer
        |
        +--> sda-ui-semantic-presentation.v1, when semantic origin is provable
        |
        +--> successor presentation IR, when only mechanical facts are provable
~~~

New authoring must travel only through:

~~~text
declared-ui-authority.v1
        |
        v
sda-ui-semantic-presentation.v1
        |
        v
successor normalized presentation IR
~~~

This is not a permanent peer relationship among v1, v2, and the new contracts. Legacy formats remain accepted inputs during migration, while new semantics are added only to the new authority and protocol families.

The compatibility converter must preserve evidence boundaries. Physical structure is not automatically semantic truth. A v2 element located in a sidebar does not prove a navigation role; a green value does not prove a success state; a heading-sized font does not prove information importance. Conversion must emit one of:

| Disposition | Meaning |
|---|---|
| LOSSLESS | Every converted semantic fact has admitted legacy origin and no meaning was invented |
| ADMITTED_WITH_LEGACY_PRESENTATION_FACTS | Physical or visual facts are preserved explicitly as legacy facts without being promoted to semantic truth |
| SEMANTIC_ORIGIN_UNRESOLVED | One or more required semantic origins cannot be proved; manual authority repair is required |
| INCOMPATIBLE | The legacy input cannot enter the successor circuit without loss or invention |

Compatibility evidence must enumerate every preserved, omitted, unresolved, and repaired fact. It must never silently upgrade coordinates, containers, control types, visual tokens, or target recipes into semantic roles.

### Capability projection

The normalized IR references feature identities, not frameworks:

~~~text
composition.flow.v1
composition.split.v1
composition.scroll.v1
interaction.activate.v1
interaction.input-text.v1
state.apply-patch.v1
feedback.live-region.v1
accessibility.named-region.v1
adaptation.recompose.v1
media.image.v1
~~~

Provider manifests declare, for each feature:

- supported version range;
- mechanic identity;
- supported adaptation contexts;
- accessibility evidence capability;
- observation capability;
- known constraints;
- deterministic priority and compatibility data; and
- provider and artifact digests.

Requirement resolution derives the exact vector from the successor IR. Provider resolution is a pure registry operation. It fails on missing, ambiguous, incompatible, or unproved features. It never silently downgrades semantics.

The immutable embodiment plan pins:

- source and canonical-presentation digests;
- IR digest;
- target profile;
- provider catalog digest;
- selected provider and version;
- every feature-to-mechanic binding;
- adaptation and accessibility obligations;
- observation requirements; and
- plan digest.

The provider receives only the plan and admitted state/event interfaces needed to apply it. It must not load rich consumer authority.

## Language and provider projection

The protocol model must generate real, compilable types for all eight language roots. Metadata descriptors alone are insufficient because hand-written protocol mirrors create change amplification and semantic drift.

Common generated artifacts should include:

- closed enums or tagged unions for semantic and IR node kinds;
- immutable value types for contracts;
- canonical serialization and digest helpers;
- schema/version identity constants;
- provider-feature manifest types;
- event and state-patch types;
- visitor or dispatch registries;
- admission hooks; and
- conformance fixture loaders.

Target providers then implement only the generated mechanic interfaces.

| Ecosystem | Projection shape | Provider boundary |
|---|---|---|
| TypeScript | Discriminated unions, immutable objects, generated visitors/registries | Shared headless plan interpreter; React and DOM materializers; CSS variables and container queries only where the plan requests them |
| C# | Records, enums, generated registries, shared event/state runtime | WPF and Avalonia materializers map mechanic identities to native elements, bindings, automation peers, and resources |
| Java | Records/sealed interfaces, generated registries, canonical serializers | JavaFX materializer uses properties, scene graph, CSS, accessibility APIs, and native observation |
| Kotlin | Sealed models and a recursive generic Composable interpreter | Hoisted state and semantics tree; no consumer-specific composables |
| Swift | Codable enums/value models and generated dispatch | Generic SwiftUI view interpreter, centralized state/event store, accessibility and environment adaptation |
| C++ | Generated value types, tagged variants, lookup tables, canonical serializers | Separate AppKit and WinUI 3 mechanic registries and dynamic native-tree builders |
| Python | Dataclasses/enums, generated validation and dispatch | Generic PySide6/Qt Quick materializer, item models, signals, and accessibility integration |
| Go | Structs/enums-by-constant, generated validation and registry tables | Fyne candidate using data binding, layouts, theme roles, and driver/native observation subject to proof |

### Irreducible native code

Fully projected presentation still needs a small amount of admitted provider code for:

- application and window lifecycle;
- OS event-loop integration;
- native control or view construction;
- measurement, focus, and input plumbing;
- accessibility API integration;
- native resource loading;
- state-patch application;
- screenshot, accessibility-tree, and event observation; and
- platform packaging and launch.

This code is reusable framework infrastructure. It must contain no resume, job, proof-circuit, sidebar, opportunity, supported/gap, or other consumer domain knowledge. It also should not contain high-level consumer presentation recipes.

### Framework-specific risks

- React and DOM are the fastest reference slice but can disguise browser defaults as semantic choices. Default elements, CSS, landmarks, copy, and responsive behavior need lineage or explicit provider policy.
- WPF and Avalonia can share .NET protocol and state infrastructure, but XAML templates and styles must be mechanics selected by plan features rather than independent application definitions.
- Compose and SwiftUI encourage declarative target code, but target declarative syntax is still executable provider implementation. It does not replace canonical authority.
- JavaFX and Qt offer strong observable/model mechanisms; their CSS/QML layers must remain downstream mechanics.
- AppKit and WinUI require more explicit lifecycle and accessibility work, making them good tests of whether the plan is genuinely target-neutral.
- Fyne is a plausible Go target, but accessibility and native automation maturity are admission risks. Go protocol support should not be made contingent on premature Fyne admission.

## Presentation closure and conformance

### Deterministic findings

At minimum, the new circuit should emit the following canonical findings:

| Finding | Meaning |
|---|---|
| UNJUSTIFIED_PRESENTATION_ELEMENT | User-observable surface has no admitted semantic origin |
| MISSING_PRESENTATION_FOR_EXPERIENCE | A promised observable or operable experience is not closed |
| UNRESOLVED_READ_MODEL_BINDING | Presentation references information not admitted by its read model |
| UNBOUND_SEMANTIC_EVENT | An interaction obligation has no admitted event |
| UNRESOLVED_TOKEN_ROLE | A requested presentation characteristic cannot be resolved |
| IMPLICIT_PRESENTATION_DEFAULT | A provider introduced an undeclared semantic or visual choice |
| NOT_SUPPORTED_UI_FEATURE | No admitted target mechanic satisfies a required feature |
| AMBIGUOUS_UI_PROVIDER | Registry resolution has more than one equally valid provider |
| TARGET_SEMANTIC_REINTERPRETATION | Native realization changes consumer meaning or invents meaning |
| ZOMBIE_PRESENTATION_ELEMENT | Surface remains after its authority or lineage was removed |
| CHANGE_AMPLIFICATION_VIOLATION | Authority-only change required hand edits in platform or target source |
| PRESENTATION_CLOSED | All declared obligations and all presented elements close bidirectionally |

### Closure proof

Presentation closure is bidirectional:

~~~text
every promised observable/operable obligation
    -> at least one justified semantic presentation path

every user-observable presentation element
    -> exactly one admitted lineage path
~~~

The evidence should report counts and identities for:

- promised experience obligations;
- closed information obligations;
- closed interaction and feedback obligations;
- presentation elements with lineage;
- semantic regions and relationships;
- accessibility obligations;
- adaptation rules;
- presentation-profile references;
- unresolved obligations;
- orphan or zombie elements; and
- target-owned semantic decisions, which must be zero.

### Gate stack

Promotion should require:

1. source schema, identity, digest, and reference admission;
2. semantic-lineage completeness;
3. no unjustified, orphaned, or zombie surface;
4. event, state, validation, and feedback wiring closure;
5. explicit default and presentation-profile closure;
6. exact provider capability support;
7. deterministic provider selection and repeatable plan digest;
8. projected-only executable origin and generated-artifact sterility;
9. native accessibility, focus, input, adaptation, and observation proof;
10. cross-target information, interaction, adaptation, accessibility, and experience parity;
11. deletion and mutation tests that prove monotonicity; and
12. change-amplification proof showing authority-only consumer changes require no platform source edits.

Screenshots can support review but are not sufficient testimony. Canonical observation should include semantic/accessibility trees, focus traversal, actions, state transitions, adaptation contexts, and user-observable content.

### Monotonicity tests

The circuit should narrow ambiguity at every transition:

~~~text
DECLARE -> ADMIT -> JUSTIFY -> COMPOSE -> ADAPT
        -> NORMALIZE -> REQUIRE -> RESOLVE -> PLAN
        -> MATERIALIZE -> OBSERVE -> PROVE
~~~

Required negative tests include:

- empty authority produces no invented surface;
- adding one justified information obligation adds only its lineage-bound surface;
- removing an obligation removes its surface in every target;
- removing an action removes its native affordance and event binding;
- omitting a profile does not produce brand or status semantics;
- an unsupported feature fails before materialization;
- changing registry ordering does not change selection when priorities are equal only by accident;
- a provider-invented label, region, color meaning, or empty state fails testimony; and
- equal canonical input and catalogs produce byte-identical IR and plan digests.

## Using agentic-harness safely

The adjacent harness is well suited to accelerating the authority authoring, but its output must remain candidate testimony.

The governing workflow is:

~~~text
canonical .feature
    -> bounded authoring profile
    -> immutable raw model request/response
    -> scaffolded candidate authority
    -> deterministic source admission
    -> contract/fixture findings
    -> lineage-bound repair workbench
    -> deterministic gates
    -> admitted authority
    -> SDA projection
~~~

The model may propose complete declarative scaffolds. It may not claim source admission, semantic closure, provider support, native proof, parity, acceptance, or promotion. Those remain deterministic outcomes.

The operational entry point must be a package-owned CLI rather than an undocumented direct invocation of a generated file. From the SDA repository, the command is:

~~~sh
npm --prefix ../agentic-harness run --silent capability:author -- ../scenario-driven-architecture/capabilities/sda-platform/resolve-declared-ui-presentation/capability.feature
~~~

The harness package owns argument parsing and root-identity extraction, then delegates to the projected author-tooling-capability-candidate capability. The CLI must not duplicate authoring, admission, projection, or promotion policy.

### Consumer-presentation authoring profile

Add a bounded profile derived from the harness's existing fixed artifact-slot approach. Its required outputs should be fixed by profile authority, not chosen by the model:

- capability.authority;
- consumer-workspace.authority;
- experience authority references;
- semantic read-model contract;
- declared-ui-authority;
- semantic presentation graph;
- semantic event/state/effect authority;
- adaptation authority;
- optional presentation-profile authority or an explicit absence declaration;
- fixtures and negative vectors;
- input and outcome schemas;
- contract catalog;
- semantic graph; and
- experience-coverage expectations.

Optional media and localization slots should be enabled only by a profile-selected variant. Arbitrary extra files should fail the authoring profile.

### Provider-mechanic authoring profile

A separate profile should cover one bounded native mechanic at a time:

- UI feature capability authority;
- provider mapping authority;
- target mechanic contract;
- admitted legacy or current behavior as oracle;
- fixtures;
- native observation contract;
- testimony schema; and
- conformance expectations.

It should not ask a model to write executable framework code and then treat that code as projected authority. Existing native provider implementations can serve as migration oracles while deterministic SDA projection remains the sole executable production path.

### Pure and effectful separation

The following are suitable pure candidates for the ordinary controlled migration flow:

- source admission;
- lineage resolution;
- unjustified-surface rejection;
- semantic composition;
- IR compilation;
- requirement derivation;
- provider resolution;
- plan construction;
- protocol binding generation; and
- testimony evaluation.

The following require dedicated effect authority:

- native materialization;
- application launch;
- UI automation;
- screenshot capture;
- accessibility-tree observation;
- native input injection; and
- packaging or platform resource operations.

Mixing these into a nominally pure authoring batch would weaken the authority boundary.

### Repair discipline

Repairs should be driven only by deterministic findings. Preserve the raw model response and request immutably, copy candidate artifacts into a lineage-bound workbench, record before/after digests and findings, and apply the smallest semantic repair. Never hand-edit a projected executable or rewrite a candidate merely to make it resemble a preferred target framework.

## Incremental delivery plan

### Ratified correction — WPF proof through semantic capabilities, not WPF tooling

ADR-0011 refines the research sequence, and ADR-0012 fixes the authoring method.
Phases H and I are not a target-by-target
implementation queue. WPF is the sole vertical closure pilot: every active
presentation responsibility must first become a target-neutral capability
feature. The Agentic Harness authors its semantic candidate, deterministic
repair and admission govern it, and the ordinary generic capability projector
regenerates the provider from semantic data plus a data-only target-binding
profile. The real application must cut over, and the handwritten provider must
leave the active language tree and build graph. React, browser DOM,
Avalonia, and the other targets remain protocol and oracle evidence until that
physical WPF capability projection is version controlled, manifest-complete,
and admitted.

This correction distinguishes generated consumer code from semantic provider
closure. A generated XAML shell that depends on a handwritten WPF runtime is
consumer-zero-code, but it is not a fully declarable presentation system.
Likewise, a WPF-specific generator or migration script is replacement code, not
semantic closure. It is prohibited even when its output is generated.

Implementation rule: no presentation replacement code is authored before its
target-neutral capability feature and semantic candidate are admitted. The next
increment begins in `features/` and the adjacent Agentic Harness authoring
workbench, not in `tools/`, `languages/csharp/`, or a WPF-specific projected
workspace. Existing target-specific projection experiments are frozen
calibration evidence and must be retired before closure.

### Phase A — Freeze v1/v2 and baseline

Deliverables:

- record current v1/v2 contract, registry, provider, claimant, and native-proof digests;
- inventory all consumer-domain concepts and target-owned presentation decisions in current runtimes;
- preserve current admitted claimants and parity evidence;
- prohibit conceptual growth in consumer-ui-authority.v1 and sda-ui-presentation-ir.v2;
- record direct legacy authoring and interpretation paths that will later be deprecated; and
- select one small, deterministic fixture corpus.

Exit criterion: the team can prove that the successor work has not silently changed existing admitted behavior.

### Phase B — Introduce the semantic-presentation contract

Deliverables:

- sda-ui-semantic-presentation.v1;
- a canonical empty instance with no shell, regions, actions, operations, views, profile, colors, typography, layout, or navigation;
- canonical serialization and digest rules;
- semantic-lineage and presentation-closure evidence contracts; and
- empty, minimal, deletion, and unjustified-surface fixtures.

The zero-opinion acceptance vector is:

~~~text
Given no declared UI semantics
When semantic presentation is resolved
Then the canonical presentation contains:
  0 visible regions
  0 interactions
  0 styling decisions
  0 implicit actions
  0 implicit layout
  0 default presentation profile
Disposition: VALID_EMPTY_PRESENTATION
~~~

Exit criterion: the contract admits the empty semantic canvas without needing a renderer, legacy adapter, application shell, or profile.

### Phase C — Close declared UI to semantic presentation

Deliverables:

- capability.feature for resolve-declared-ui-presentation;
- declared-ui-authority.v1;
- admission, lineage, justification, composition, interaction, adaptation, and profile child scenarios;
- canonical findings and presentation-closure evidence;
- the consumer-presentation authoring profile in agentic-harness.

Recommended first fixture: one information obligation, one activation obligation, one feedback obligation, one compact/wide adaptation rule, and no visual profile. This is large enough to exercise the seam without importing application recipes.

Exit criterion: repeated pure projection yields the same canonical semantic presentation digest, and all negative mutations fail with the expected findings.

### Phase D — Define the successor presentation IR

Deliverables:

- an ADR deciding whether the successor is sda-ui-presentation-ir.v3 or a new v1 contract family;
- the selected successor IR contract;
- normalized flow, stack, grid, split, scroll, overlay, order, visibility, event-binding, and token-reference mechanics;
- a proof that the IR contains normalized mechanics but no target frameworks or consumer concepts; and
- canonical fixtures lowered by hand only as non-production design vectors until the compiler exists.

Exit criterion: the team can clearly answer which facts belong to semantic meaning, normalized mechanics, and target embodiment without overlap.

### Phase E — Compile semantic presentation to normalized mechanics

Deliverables:

- compile-semantic-presentation;
- deterministic lowering rules from sda-ui-semantic-presentation.v1;
- compiler findings for unresolvable composition, adaptation, accessibility, and profile intent;
- canonical successor-IR serialization and digest; and
- semantic-to-IR mutation tests.

Exit criterion: semantic input deterministically produces one normalized IR without loading a target framework or registry.

### Phase F — Build deterministic embodiment planning and protocol bindings

Deliverables:

- ui-capability-vector.v1 and requirement derivation;
- provider-registry.v2;
- deterministic provider resolution;
- ui-embodiment-plan.v1; and
- repeatability, ambiguity, unsupported-feature, and catalog-mutation tests;
- one canonical protocol model;
- generators for TypeScript, C#, Java, Kotlin, Swift, C++, Python, and Go;
- compilable generated contract types and registries;
- round-trip canonicalization tests in every language;
- cross-language fixture digest equality; and
- sterility checks preventing hand-authored protocol mirrors.

Exit criterion: canonical input plus target profile plus provider catalog deterministically produces one digest-pinned plan without loading a target framework, and all eight language roots compile or type-check generated bindings that produce identical canonical digests for the shared fixtures.

### Phase G — Add directional legacy compatibility

Deliverables:

- consumer-ui-authority.v1 to sda-ui-semantic-presentation.v1 compatibility compiler;
- v2 IR importer capable of targeting the semantic contract or successor IR according to provable facts;
- LOSSLESS, ADMITTED_WITH_LEGACY_PRESENTATION_FACTS, SEMANTIC_ORIGIN_UNRESOLVED, and INCOMPATIBLE dispositions;
- per-fact conversion lineage and repair workbenches; and
- proof that adapters do not infer semantic meaning from controls, layout, coordinates, colors, or recipes.

Exit criterion: existing demonstrations remain available as compatibility inputs, but all new authoring uses declared-ui-authority.v1 and the new semantic center.

### Phase H — Close the WPF reference embodiment semantically

Use WPF as the single complete replacement pilot. Existing React and browser
DOM successor embodiments remain useful protocol evidence, but no further
horizontal mechanic migration precedes WPF closure.

Deliverables:

- target-neutral `capability.feature` files covering every observable
  presentation responsibility exposed by the frozen WPF oracle;
- Agentic Harness candidate testimony and deterministic repair lineage for each
  semantic capability;
- closed semantic authority for every presentation responsibility;
- a data-only WPF target-binding profile with no executable source or embedded behavior;
- canonical filesystem/database round-trip and digest identity;
- regeneration of the complete WPF provider through the ordinary generic
  capability projector, without a WPF-specific projector or migration tool;
- full fixture, state, command, cancellation, query, adaptation, accessibility, focus, lifecycle, and native UI Automation equivalence;
- real provider-binding cutover; and
- removal of `ScenarioKernel.Wpf` from the active language tree and build graph.

Exit criterion: deleting all projected WPF output and rerunning the admitted
generic capability conveyor restores a provider that passes the complete native corpus, has no
dependency on handwritten WPF presentation code, and is selected by the real
application binding. An admitted physical capability projection confirms that the legacy
provider is no longer active and no WPF-specific migration executable is on the
projection path.

### Phase I — Cross-apply the closed semantic presentation to other targets

Precondition: Phase H's physical WPF capability projection is version
controlled, manifest-complete, and admitted. Suggested sequence:

1. Avalonia through a new target-binding profile over the closed WPF-proven semantics;
2. React and browser DOM reprojection through the same authority;
3. JavaFX;
4. SwiftUI and Android Compose;
5. C++ AppKit and WinUI 3.

The order balances reuse with increasingly different native mechanics. Existing v1/v2 admission remains intact while each provider earns successor-protocol admission.

Exit criterion per target: an admitted target-binding profile plus the unchanged
semantic capability authority produces the native presentation, and native
testimony closes information, event wiring, focus, accessibility, adaptation,
and experience parity. Missing semantics extend the shared contract; they may
not be implemented as target-specific handwritten behavior.

After the retained native targets close, extend Phase I to the missing presentation ecosystems.

Deliverables:

- Python PySide6/Qt Quick provider candidate;
- Go Fyne feasibility spike;
- explicit Go accessibility/native-observation go/no-go decision;
- an alternative Go provider evaluation if Fyne cannot close the proof; and
- admission only after the same native gates used by existing targets.

Exit criterion: Python and Go have generated protocol support; each admitted presentation provider independently satisfies the native-proof bar. Protocol completeness does not require admitting an inadequate provider.

Provider-mechanic projection is a controlled workstream within Phases H and I.

Migrate provider mechanics one bounded capability at a time using the provider-mechanic authoring profile. Begin with three independent, deterministic mechanics such as text realization, activation observation, and simple flow composition before attempting effect-heavy application hosting or native automation.

Exit criterion: useful provider executable artifacts are produced only through the admitted SDA circuit, while legacy implementations remain evidence/oracles until retirement.

### Phase J — Deprecate direct legacy authoring and interpretation

Deprecate direct consumer-ui-authority.v1 and v2 authoring after cross-apply parity closes. Retire their adapters and v2-only provider paths only when every retained target has successor native proof, rollback artifacts remain available, and repository-wide searches show no consumer authority interpretation below the compiler boundary.

## Size and effort

The minimum program is approximately:

- 10 bounded platform capabilities;
- 1 new semantic source contract family;
- 1 successor IR and plan protocol;
- 8 real language-binding generators;
- 9 existing or in-repository provider migrations when WinUI 3 is included;
- 2 new provider candidates for Python and Go;
- 2 harness authoring profiles; and
- 1 cross-target conformance corpus with native adapters.

The work is dominated less by schema authoring than by semantic migration and native evidence. The highest-cost activities will be:

- removing target-owned application meaning without losing current experience;
- designing a bounded semantic vocabulary that is expressive but not executable;
- producing trustworthy accessibility and event testimony on every native platform;
- proving adaptation without relying on screenshots alone; and
- maintaining v1/v2 admission while successor-protocol providers arrive incrementally.

This should be funded as a platform program, not as a single UI refactor.

## Principal risks and mitigations

| Risk | Consequence | Mitigation |
|---|---|---|
| The semantic vocabulary becomes a universal UI framework | Authority accumulates target mechanics and becomes unstable | Keep source meaning separate from normalized IR mechanics; add vocabulary only through admitted scenarios |
| Providers reinterpret high-level recipes | Cross-target drift returns | Providers consume immutable feature-to-mechanic plans, not rich consumer authority |
| Implicit platform defaults reintroduce opinion | Different targets invent different semantics | Require explicit native-system-default policy and emit IMPLICIT_PRESENTATION_DEFAULT |
| Generated bindings are only descriptors | Hand-written mirrors drift | Generate compilable types, registries, serializers, and fixture loaders for all eight roots |
| Accessibility is treated as metadata | Native UI is visually present but not operable | Require native accessibility-tree, focus, action, and live-feedback testimony |
| The model is treated as an authority | Plausible scaffolds bypass admission | Preserve raw testimony; deterministic gates retain sole admission and promotion authority |
| Empty canvas is confused with valid experience | Required UI disappears without a failure | Separate authoring emptiness from experience closure |
| One weak framework blocks protocol completeness | Go or another ecosystem stalls the program | Separate language protocol conformance from provider admission |
| Compatibility migration becomes a flag day | Existing admitted consumers regress | Freeze v1/v2; use directional adapters; admit providers independently against successor contracts |
| Legacy conversion invents semantic meaning | Physical layout or style becomes false authority | Require per-fact lineage and explicit compatibility dispositions; unresolved origins enter a repair workbench |
| Screenshots become the parity oracle | Semantics, focus, and events drift invisibly | Canonical semantic/accessibility/event testimony is primary; screenshots are supplemental |

## Decisions needed from the team

The team can approve the starting point without settling every framework detail. The immediate decisions are:

1. Approve resolve-declared-ui-presentation as the root capability and sda-ui-semantic-presentation.v1 as its stopping point.
2. Approve the no-unjustified-surface law and the distinction between semantic and mechanical containers.
3. Approve a separately named semantic contract above the IR, and commission an ADR to decide the successor IR identity rather than assuming v3.
4. Approve the separation of language protocol conformance from target-provider admission.
5. Approve TypeScript React/DOM as the first successor-protocol vertical slice.
6. Approve PySide6/Qt Quick as the Python research target and Fyne as a conditional Go research target.
7. Approve directional legacy compatibility with explicit conversion dispositions and no inference of semantics from physical facts.
8. Approve the two harness profiles and the rule that model output is untrusted candidate testimony.

Framework primitive catalogs, detailed token syntax, and every adaptation rule do not need to be decided before Phases B and C. They should be pulled into existence by failing fixtures and the next unclosed scenario.

## Definition of done

The UI presentation program is complete when:

- all eight language roots consume real generated bindings from one admitted protocol model;
- every retained target is registry-discovered and has exact feature, adaptation, and evidence declarations;
- no target provider reads or interprets rich consumer authority;
- no consumer concept or high-level presentation recipe exists in provider code;
- every observable element has admitted lineage and every promised experience obligation is closed;
- undeclared profile characteristics remain absent or are resolved through an explicit admitted policy;
- native accessibility, focus, input, feedback, and adaptation are proved for every admitted provider;
- identical authority mutations produce experience-equivalent changes across targets;
- deletion removes lineage and native surface everywhere;
- consumer UI changes require authority changes only, with no SDA platform or target source edits; and
- all production executable artifacts below the authority boundary are projected, digest-bound, sterile, and evidence-backed.

The concise architectural test is:

> Languages may know how to create a native window, realize a scroll region, show text, observe activation, apply a state patch, and inspect native accessibility. They may not know what the consumer application means.

## External technical grounding

The design does not depend on frameworks being identical. It relies on mechanics that their official platforms already expose:

- React explicitly models UI as a component tree driven by state rather than direct imperative mutation: [Describing the UI](https://react.dev/learn/describing-the-ui) and [Managing State](https://react.dev/learn/managing-state).
- The web platform provides semantic accessibility patterns, custom property indirection, and container-based adaptation: [WAI-ARIA Authoring Practices](https://www.w3.org/WAI/ARIA/apg/), [WCAG 2.2](https://www.w3.org/TR/WCAG22/), [CSS custom properties](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Cascading_variables), and [container queries](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Containment/Container_queries).
- WPF provides data binding and data templates suitable for a generic plan applier: [Data binding overview](https://learn.microsoft.com/en-us/dotnet/desktop/wpf/data/) and [Data templating overview](https://learn.microsoft.com/en-us/dotnet/desktop/wpf/data/data-templating-overview).
- Avalonia exposes data binding, style selectors, and theme variants: [Data binding syntax](https://docs.avaloniaui.net/docs/data-binding/data-binding-syntax), [style selectors](https://docs.avaloniaui.net/docs/styling/style-selectors), and [theme variants](https://docs.avaloniaui.net/docs/styling/theme-variants).
- WinUI 3 exposes binding, templates, and accessibility mechanics: [Data binding overview](https://learn.microsoft.com/en-us/windows/apps/develop/data-binding/data-binding-overview), [XAML control templates](https://learn.microsoft.com/en-us/windows/apps/develop/platform/xaml/xaml-control-templates), and [Accessibility overview](https://learn.microsoft.com/en-us/windows/apps/design/accessibility/accessibility-overview).
- AppKit provides view hierarchy, stack-view, target/action, and accessibility mechanics: [View hierarchy](https://developer.apple.com/documentation/appkit/view-hierarchy), [NSStackView](https://developer.apple.com/documentation/appkit/nsstackview), [NSControl](https://developer.apple.com/documentation/appkit/nscontrol), and [Accessibility for AppKit](https://developer.apple.com/documentation/appkit/accessibility-for-appkit).
- JavaFX provides observables/binding, CSS, FXML, and node accessibility: [javafx.base](https://openjfx.io/javadoc/25/javafx.base/module-summary.html), [JavaFX CSS](https://openjfx.io/javadoc/26/javafx.graphics/javafx/css/package-summary.html), and [Introduction to FXML](https://openjfx.io/javadoc/16/javafx.fxml/javafx/fxml/doc-files/introduction_to_fxml.html).
- Jetpack Compose supports hoisted state/unidirectional flow, semantic trees, and adaptive application mechanics: [State and Jetpack Compose](https://developer.android.com/develop/ui/compose/state), [Semantics](https://developer.android.com/develop/ui/compose/accessibility/semantics), and [Adaptive apps](https://developer.android.com/develop/adaptive-apps).
- SwiftUI exposes modifier-based configuration, state/bindings, and accessibility modifiers: [Configuring views](https://developer.apple.com/documentation/swiftui/configuring-views), [State and bindings](https://developer.apple.com/tutorials/swiftui-concepts/driving-changes-in-your-ui-with-state-and-bindings), and [View accessibility](https://developer.apple.com/documentation/SwiftUI/View-Accessibility).
- Qt for Python and Qt Quick expose a viable Python-native declarative/provider seam with models/views and accessibility: [Qt for Python](https://doc.qt.io/qtforpython-6/), [Qt Quick](https://doc.qt.io/qtforpython-6/PySide6/QtQuick/index.html), [models and views](https://doc.qt.io/qtforpython-6.8/overviews/qtquick-modelviewsdata-modelview.html), and [Qt Quick accessibility](https://doc.qt.io/qt-6/accessible-qtquick.html).
- Fyne exposes data binding and layout mechanics for Go, but its accessibility/native-proof suitability still needs to be demonstrated: [Data binding](https://docs.fyne.io/binding/), [Layouts](https://docs.fyne.io/explore/layouts/), and the [official Fyne repository](https://github.com/fyne-io/fyne).
- The Design Tokens Community Group has published a stable interchange format that can inform semantic profile contracts, while explicitly noting that it is not a W3C Standards Track specification: [DTCG Format 2025.10](https://www.designtokens.org/tr/2025.10/format/) and [DTCG FAQ](https://www.designtokens.org/faq/).

These sources establish that the target ecosystems can apply plans through native binding, composition, state, style, adaptation, and accessibility mechanisms. They do not prove SDA provider admission; only repository-owned deterministic and native evidence can do that.

## Final recommendation

Proceed with the root capability and its fixture corpus before changing any target runtime:

~~~text
GIVEN admitted declarative UI authority
WHEN presentation meaning is resolved
THEN one justified, framework-neutral,
canonical semantic presentation exists
~~~

Once that outcome closes, use it as the sole input to the next bounded scenario. Continue until there is nothing hand-authored between declared UI meaning and a proved native experience except admitted, reusable target mechanics.
