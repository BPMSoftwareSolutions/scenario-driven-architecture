# SDA consumer UI presentation: connascence and coupling analysis

**Review date:** 2026-08-11
**Scope:** Scenario-Driven Architecture (SDA) consumer UI authority, semantic interpretation, target projection, runtime behavior, and parity evidence across WPF, React, HTML/DOM, JavaFX, SwiftUI, and Android Compose.
**Primary question:** Can an ordinary consumer UI change be made entirely through authority data, without changing the SDA kernel, tooling, or language runtimes?

## Executive conclusion

Not yet.

SDA has established the correct governing direction: consumers author framework-neutral UI authority, generated consumer code remains mechanically sterile, and target frameworks own native realization. That foundation is valuable and should be retained.

The implementation, however, is currently **consumer-data-driven but not platform-data-driven**. Ordinary presentation and interaction evolution still propagates into the SDA schema, hand-maintained semantic models, renderer branches, operation executors, conformance collectors, and tests. The result is high change amplification across the architecture.

The architecture should not pursue literal zero coupling. Every target renderer must couple to some presentation protocol. The correct target is:

> Consumer UI instances couple only to a stable semantic presentation protocol. SDA target adapters couple to that protocol once. Neither the scenario kernel nor unrelated target adapters change when a consumer rearranges, restyles, or recomposes a UI using already admitted primitives.

The immediate architectural pressure should therefore be to freeze the scenario kernel's knowledge of UI presentation, introduce a normalized semantic presentation intermediate representation (IR), make target mechanics registry-driven and capability-scoped, and replace monolithic target admission with feature-level vocabulary admission.

The architecture must also make the **Consumer Semantic Read Model** an explicit boundary. Consumer capabilities compute domain meaning; presentation authority binds that already-computed meaning to semantic presentation primitives. Renderers must not calculate coverage, alignment, proof status, resume sections, or any other consumer interpretation.

### Presentation Connascence Boundary

> Consumer UI authority may depend on a stable semantic presentation protocol. Target embodiments may depend on that protocol once. Ordinary consumer composition and interaction changes using admitted primitives must not propagate into the scenario kernel, central tooling, or unrelated target providers.

## Review basis

This analysis examined:

- the governing UI and consumer invariants;
- `consumer-ui-authority.v1` and its semantic object model;
- consumer projection and UI parity projectors;
- browser, WPF, JavaFX, SwiftUI, and Compose semantic models and runtimes;
- the generic consumer authority and the richer resume-tailoring consumer authority;
- recent UI-related Git history and the active worktree;
- parity, neutrality, sterility, and domain-isolation tests.

The worktree contained active UI changes during the review. Those changes were treated as architectural evidence and were not modified. No conclusion depends on generated binary artifacts.

### Observed change amplification

Three recent UI increments and the active worktree illustrate the current coupling:

| Change set | UI-related files changed | Additions | Deletions |
|---|---:|---:|---:|
| `ca989aa` | 11 | 166 | 21 |
| `3046f65` | 16 | 564 | 104 |
| `c7787b5` | 14 | 534 | 11 |
| Active worktree at review time | 15 | 131 | 12 |

The active change adds an input `commitOperationId` so that selecting a file can trigger an operation. That one semantic interaction crosses the kernel schema, browser semantic model, React renderer, WPF model, WPF ViewModel and native control, JavaFX model and renderer, WPF projector, conformance evidence, and tests. This is the exact change pattern the target architecture must eliminate for already-admitted interaction choreography.

## Governing law versus current realization

The intended law is already stated correctly:

- consumers author UI authority rather than views and ViewModels;
- presentation intent is framework-neutral;
- framework projectors map canonical meaning into native mechanics without adding domain or interaction meaning;
- mechanics live once in an admitted platform and are parameterized by authority data.

See:

- `docs/ui-authority-and-parity.md:26-65`
- `docs/consumer-platform-invariants.md:3-36`

The current realization falls short in four ways:

1. The canonical vocabulary is a closed, mutable list in the scenario kernel.
2. Every target manually reinterprets that vocabulary.
3. named presentation patterns contain layout and domain assumptions in code;
4. conformance proves selected examples and concept names, not complete vocabulary support.

## Current data path

The present implementation effectively follows this path:

```text
consumer UI JSON
  -> kernel-owned closed schema
  -> target-specific hand-written semantic model
  -> target-specific conditional renderer
  -> target-specific operation/state implementation
  -> target-specific testimony collector
```

This is declarative at the consumer boundary, but the interpretation below that boundary is duplicated. A new semantic value therefore causes a coordinated multi-target code change.

## Connascence assessment

Connascence identifies what multiple components must know or change together for the system to remain correct.

| Connascence | Current manifestation | Strength | Consequence |
|---|---|---:|---|
| **Name** | `semanticKind`, `inputIntent`, `feedbackIntent`, `presentationIntent`, state-source names, operation kinds, region roles, and target names recur in the schema and every target runtime. | High | Renames or additions require synchronized edits across languages. |
| **Type** | JavaScript, C#, Java, Swift, and Kotlin maintain separate representations of the same semantic graph. | High | Schema evolution can silently drift from one or more target models. |
| **Meaning** | `status`, `supported`, `partial`, `gap`, `executions`, `scenarioId`, document block kinds, and fallback messages carry undeclared shared meaning. | Critical | Domain or view-specific conventions become platform behavior. |
| **Algorithm** | workspace placement, metrics aggregation, proof rendering, title formatting, state resolution, validation, and operation execution are repeated. | Critical | Fixes and feature changes must be cross-applied by hand. |
| **Position/convention** | roles such as `navigation`, `summary`, `document`, and `proof` map to fixed grid rows and columns in each renderer. | High | Changing composition requires platform code rather than authority data. |
| **Timing/execution** | file selection must update state, update native binding state, and then invoke a commit operation in the correct order. | High | Interaction choreography leaks into every target control implementation. |
| **Value** | colors, dimensions, labels, fallback text, breakpoints, and native defaults are duplicated beside token-driven values. | Medium to high | Visual changes have inconsistent effects and can bypass authority. |

The strongest and most dangerous forms are connascence of meaning and algorithm because they can remain invisible to schema validation while still forcing code to evolve in lockstep.

## Findings

### P0 — Consumer-domain behavior has entered the SDA UI platform

`tools/src/ui-parity/application/ui-input-resolution.ts` contains candidate-document parsing, resume experience extraction, skill detection, job-description acquisition, requirement extraction, and resume document composition. Examples include:

- candidate document validation and messages at lines 45-55;
- resume structure and experience extraction at lines 77-171;
- job description and opportunity extraction at lines 180-232;
- resume-specific semantic document construction at lines 240-261;
- hard-coded primitive dispatch at lines 275-307.

React, WPF, and JavaFX also contain the consumer-specific empty-state text `Available after resume tailoring.`

This violates the stated invariant that UI delivery is an interface over the same scenario circuit and is not an escape hatch for application logic. It is also directly inconsistent with the domain-isolation rule, whose banned terms include `resume` and `job` and whose scan includes `tools/src/ui-parity` and the UI runtimes.

**Required action:** Move resume/job parsing and semantic document composition into consumer-owned scenario/transformation capabilities. The generic UI platform may offer admitted mechanics such as file acquisition, document decoding, HTTP acquisition, schema admission, and operation dispatch, but it must not own the consumer's interpretation of those inputs.

### P0 — Presentation composition is nominally semantic but physically hard-coded

The schema declares layout and role data:

- view layouts: `stack`, `row`, `column`, `split`, `workspace`;
- region layouts: `group`, `stack`, `row`, `column`, `primary-action-region`, `supporting-information`;
- roles: `navigation`, `hero`, `context`, `summary`, `primary-content`, `document`, `assurance`, `proof`, `actions`.

See `kernel/schemas/consumer-ui-authority.schema.json:310-345`.

The richer resume authority uses `assurance-workspace`, a `workspace` view, role-labelled regions, and compact/standard/wide region orders. See `capability/resume-tailoring/ui/resume-tailoring.ui-authority.json:420-520` in the `agentic-tailored-resume` repository.

The renderers then assign those roles to physical locations in code:

- WPF grid placement is a role-to-row/column map in `tools/src/consumer-projection/providers/csharp/consumer-application-provider.ts:245-264`;
- JavaFX repeats the same placement algorithm in `languages/java/presentation/javafx/src/main/java/scenario/kernel/javafx/AuthorityBackedJavaFxApplication.java:106-124`;
- browser CSS repeats role-specific placement in `languages/typescript/runtimes/browser/runtime/authority-backed-application.css:59-69`.

The declared compact, standard, and wide region-order arrays are admitted into semantic models but are not consumed by a renderer. A repository-wide search finds them only in model/admission code.

**Required action:** Roles must describe semantics and accessibility, not physical coordinates. Physical composition should be expressed using generic layout primitives or a recipe that compiles to those primitives. Responsive ordering must be interpreted, not merely stored and testified about.

### P0 — The semantic protocol is mutable inside the scenario kernel

`consumer-ui-authority.v1` is a closed schema containing target-facing presentation vocabulary and fixed state/operation vocabulary:

- semantic kinds and state sources at `kernel/schemas/consumer-ui-authority.schema.json:52-77`;
- input intents at lines 90-103;
- collection and feedback presentation variants at lines 128-170;
- layout, region role, experience pattern, and adaptation vocabulary at lines 310-345 and 490-518.

Recent work has added UI semantics while retaining the same `consumer-ui-authority.v1` identity. Each addition then requires corresponding changes in hand-maintained target models and interpreters.

The scenario kernel should govern scenario meaning and reference a UI interface contract by identity and digest. It should not need to know that an experience uses `metrics`, `lineage`, `assurance-workspace`, or a document canvas.

**Required action:** Freeze v1. Introduce a separately versioned UI semantic protocol owned by an admitted UI platform capability. The scenario kernel should retain only the interface binding, contract identity, and authority digest.

### P0 — Presentation variants hide domain algorithms

The `metrics` collection variant is not a generic collection presentation. It assumes:

- a field named `status`;
- values named `supported`, `partial`, `unsupported`, and `gap`;
- a specific weighted coverage formula;
- labels and colors for four fixed metric cards.

That algorithm is independently implemented in:

- React: `languages/typescript/presentation/react/runtime/authority-backed-application.mjs:36-52`;
- WPF: `languages/csharp/src/ScenarioKernel.Wpf/AuthorityCollectionSurface.cs:62-72`;
- JavaFX: `languages/java/presentation/javafx/src/main/java/scenario/kernel/javafx/AuthorityBackedJavaFxApplication.java:257-269`.

Likewise, `proof` rendering assumes an object containing `executions` with `scenarioId` and `disposition`. Document rendering assumes a resume-oriented block structure and fixed visual identity.

These are not presentation primitives. They are consumer projections encoded as platform algorithms.

**Required action:** Make aggregation, field roles, labels, thresholds, tones, and block composition explicit authority data or compute them upstream as a semantic read model. Renderers should receive already-resolved metric/card/document models and only realize their declared structure.

### P1 — Behavior and UI state are duplicated across targets

Browser, WPF, JavaFX, SwiftUI, and Compose each implement versions of:

- fixed state slots (`busy`, `status`, `error`, `result`, `queryResult`, `outcome`);
- state-source resolution;
- validation rules;
- action availability;
- operation dispatch;
- fixture loading;
- capability execution;
- query execution;
- cancellation;
- input resolution;
- terminal status and error transitions.

Representative implementations:

- browser: `languages/typescript/runtimes/browser/runtime/ui-state-store.mjs` and `ui-operation-executor.mjs`;
- WPF: `languages/csharp/src/ScenarioKernel.Wpf/UiStateStore.cs` and `UiOperationExecutor.cs`;
- JavaFX: `languages/java/presentation/javafx/src/main/java/scenario/kernel/javafx/UiRuntime.java`;
- SwiftUI: `languages/swift/presentation/swiftui/Sources/ScenarioKernelSwiftUI/UiRuntime.swift`;
- Compose: `languages/kotlin/presentation/android-compose/runtime/src/main/kotlin/dev/scenariodriven/compose/UiRuntime.kt`.

This is why a new interaction such as commit-on-file-selection crosses every language.

**Required action:** Move semantic UI orchestration behind one headless event/state protocol. Native clients should emit semantic events and apply returned state patches/effects. Local device mechanics such as a file chooser remain native, but their result is delivered through a generic event binding rather than a control-specific `commitOperationId` convention.

### P1 — Target discovery is catalog-backed but target projection is centrally hard-coded

The catalog lists embodiments, but the central tooling still contains a closed target union and target-specific branches:

- target union: `tools/src/ui-parity/model/ui-parity.ts:3`;
- target aliases: `tools/src/interfaces/ui-parity/project.ts:15-28`;
- browser/native target branching: `tools/src/ui-parity/application/ui-parity-projector.ts:180-219`;
- browser server target filtering and static routes: `tools/src/ui-parity/application/ui-parity-server.ts:41-68`.

Adding a target therefore requires editing the central orchestrator instead of registering a provider.

**Required action:** Define a `UiEmbodimentProvider` service-provider interface. A target capability should supply its projector, runtime references, toolchain contract, evidence collector, supported protocol version, and supported primitive set. Central tooling should iterate providers without branching on target names.

### P1 — Admission overstates semantic coverage

The catalog admits WPF, React, HTML, and JavaFX as embodiments that provide semantic layout projection. Admission is target-wide rather than capability-specific.

Actual support is uneven:

| Target | Current interpretation profile | Notable gaps or coupling |
|---|---|---|
| React | Broadest current renderer; dynamically interprets authority. | Contains resume-specific copy, metrics/proof/document algorithms, role-based CSS, and control branches. |
| HTML/DOM | Shares browser state and operation mechanics. | File selection, document feedback, structured variants, collection variants, and workspace semantics are not fully interpreted. |
| WPF/C# | Projects authority into XAML and uses native controls. | Rejects schema-admitted input/view variants, bakes workspace placement into the projector, and relies on custom surfaces with domain conventions. |
| JavaFX/Java | Dynamically builds a native tree. | Repeats workspace, metrics, proof, document, operation, and state algorithms. |
| SwiftUI/Swift | Declared, awaiting native proof. | Ignores newer authority fields; lacks file selection, input resolution, structured/document/collection variants, and workspace interpretation. |
| Android Compose/Kotlin | Declared, awaiting native proof. | Same broad gaps as SwiftUI; unknown authority fields are intentionally ignored. |

The static claimant admission checks that each concept name appears once in listed implementation source. See `tools/src/ui-parity/proof/claimant-implementation-admission.ts:26-47`. It does not prove support for every allowed enum value, required member, operation kind, or interaction sequence.

The canonical object model also omits newer members such as file types, placeholder, input commit behavior, presentation variants, and several layout properties. See `kernel/semantic-authority/consumer/consumer-ui-object-model.semantic-authority.json:9-25`. Consequently, a claimant can pass the 42-concept check while silently ignoring material protocol fields.

**Required action:** Replace target-wide admission with a digest-bound semantic capability profile and exhaustive vocabulary coverage proof.

### P2 — Token-driven styling is mixed with target-owned magic values

The basic palette, typography, spacing, and radii are authority-driven. However, renderers also contain fixed fonts, colors, dimensions, breakpoints, widths, shadows, copy, and layout ratios. Examples include:

- browser document, workspace, metrics, and responsive rules in `languages/typescript/runtimes/browser/runtime/authority-backed-application.css`;
- WPF widths, heights, grid ratios, font families, borders, and custom-surface values in the C# projector and native controls;
- JavaFX fallback values and direct style strings throughout `AuthorityBackedJavaFxApplication.java`.

Some native defaults are appropriate, but they must be explicitly classified as target adaptation policy. Consumer brand, composition, and document identity must not be hidden among them.

## Data-driven capability scorecard

| Dimension | Assessment | Rationale |
|---|---|---|
| Consumer code sterility | Strong | Consumers author authority and generated seams remain narrow. |
| Framework neutrality of consumer authority | Strong in syntax | Framework names generally do not appear in the authority. |
| Copy and basic tokens | Mostly data-driven | Labels, content, colors, typography sizes, spacing, and radii are present in authority. |
| Region membership and ordering | Partly data-driven | Membership is data; responsive order is stored but not realized. |
| Layout composition | Weak to partial | named patterns and roles are mapped to physical placement in code. |
| Presentation variants | Weak | variants contain fixed algorithms and domain conventions. |
| Interaction choreography | Weak | operation/event sequencing is target-specific code. |
| Semantic model evolution | Weak | models are hand-maintained in every language. |
| Target extensibility | Weak | central target unions and branches remain. |
| Conformance precision | Partial | parity is strong for a frozen corpus, but vocabulary completeness is not proven. |

## Target architecture

The recommended boundary is:

```text
Scenario kernel
  - scenario meaning
  - interface contract reference + digest
                 |
                 v
Consumer domain capability
  - computes consumer meaning
  - owns domain algorithms and terminology
                 |
                 v
Consumer Semantic Read Model
  - presentation-ready semantic values
  - no target-framework mechanics
  - no renderer-side domain inference
                 |
                 v
Consumer interaction authority
  - semantic events/actions
  - state and semantic read-model bindings
  - accessibility intent
                 |
                 v
UI semantic compiler
  - validates protocol version
  - expands recipes
  - resolves defaults
  - normalizes expressions and bindings
                 |
                 v
Canonical Presentation IR
  - orthogonal layout primitives
  - semantic component nodes
  - generic event bindings
  - token references
  - adaptive rules
                 |
                 v
Target capability registry
  +------------+----------+----------+---------+-----------+
  | WPF        | React    | HTML     | JavaFX  | SwiftUI / |
  | provider   | provider | provider | provider| Compose   |
  +------------+----------+----------+---------+-----------+
```

### 1. Keep the scenario kernel UI-opaque

The kernel should know that a consumer exposes a UI interface and should bind that interface to a contract identity and digest. UI layout, styling, component variants, device controls, and framework targets belong to a separately versioned UI platform capability.

### 2. Make the Consumer Semantic Read Model explicit

The consumer capability must project domain results into a presentation-ready semantic read model before UI compilation. This layer owns consumer terminology, derived values, aggregation, evidence classification, and document structure. Presentation authority may select and compose those values, but generic renderers may only materialize them.

For example, a renderer may display a supplied coverage percentage and semantic status. It must not inspect requirements, infer evidence, recognize resume fields, or calculate the percentage. This boundary removes the current temptation to hide consumer algorithms behind generic-looking presentation variants.

### 3. Compile rich authority into a small, normalized IR

Consumer authors may use higher-level recipes, but target renderers should consume a stable primitive graph. Suggested primitive families:

- layout: stack, flow, grid, split, scroll, overlay;
- semantic content: text, structured value, collection, document/media;
- interaction: input, action, selection, navigation;
- state: feedback, validation, progress, availability;
- adaptation: breakpoint condition, order, span, visibility, overflow;
- appearance: semantic token references and state roles.

High-level recipes such as an assurance workspace must compile to these primitives. A renderer must never branch on the recipe name.

### 4. Separate role from placement

`role: navigation` may influence accessibility and native conventions. It must not imply `Grid.Column=0`. Placement should be explicit generic layout data, for example a grid-area assignment and adaptive span/order rules.

### 5. Replace renderer switches with registries

Each target provider should register handlers for:

- primitive kind;
- input capability;
- media/document block kind;
- operation/event effect;
- validation predicate;
- state expression;
- testimony observation.

The central system resolves a handler by semantic capability ID. Adding a target or optional primitive should add a provider or handler package, not change the central projector.

### 6. Centralize semantic behavior

Use a generic semantic event protocol such as:

```json
{
  "eventId": "candidate-document:selected",
  "targetId": "candidate-document",
  "payload": { "stateId": "candidate-document", "value": "..." },
  "stateRevision": 14
}
```

The headless semantic runtime returns state patches and effect requests. A generic authority binding can declare `onSelect`, `onChange`, `onSubmit`, or `onActivate` sequences without adding fields to individual control types.

### 7. Generate language models from the protocol

Use SDA's existing structural model projection capability to produce C#, Java, Swift, Kotlin, and TypeScript representations from the normalized protocol. Hand-written target code should implement native adapters, not duplicate the semantic graph schema.

Unknown fields must not be silently ignored by admitted claimants. A target either admits the exact protocol version/capability digest or rejects it with a structured missing-capability result.

### 8. Admit features, not only targets

A target capability profile should state exact support, for example:

```json
{
  "target": "wpf",
  "protocol": "sda-ui-presentation-ir.v2",
  "protocolDigest": "sha256:...",
  "primitives": ["layout.stack.v1", "layout.grid.v1", "input.file.v1"],
  "eventEffects": ["state.patch.v1", "operation.invoke.v1"],
  "media": ["semantic-document.v1"]
}
```

Projection must fail before generation when required capabilities are missing.

## Change classification after the refactor

### Data-only consumer UI change

Examples:

- change labels, help text, or accessibility names;
- reorder regions at compact or wide widths;
- change a stack to an admitted grid or split;
- change spans, token references, density, hierarchy, or emphasis;
- switch between admitted generic collection/document presentations;
- bind an existing semantic event to an existing operation;
- add a view using admitted primitives.

Expected source impact:

```text
consumer authority + regenerated artifacts only
```

No changes should occur under SDA `kernel/`, `tools/src/`, or `languages/`.

### UI platform capability change

Examples:

- introduce a genuinely new primitive;
- add camera, file chooser, drag/drop, or another native device capability;
- introduce a new accessibility mechanic;
- add a new target framework;
- add a new generic semantic event effect.

Expected source impact:

```text
versioned UI protocol/capability + affected target provider(s) + conformance corpus
```

The scenario kernel still does not change.

### Consumer domain change

Examples:

- parse a resume;
- infer candidate experience;
- extract opportunity requirements;
- compute coverage or evidence alignment;
- compose a tailored resume document.

Expected source impact:

```text
consumer scenario/transformation/read-model authority and its admitted provider
```

No SDA UI platform source changes.

## Required conformance gates

### Protocol vocabulary closure

For every schema/IR primitive and variant, each admitted target must publish one of:

- `SUPPORTED` with implementation and executable proof;
- `ADAPTED` with the declared native adaptation;
- `NOT_SUPPORTED` with projection rejected before runtime.

Silent fallback to a text field, table, vertical stack, or ignored property is not conformance.

### Generated model drift

- generate all language models from the same protocol digest;
- reject checked-in hand edits to generated models;
- verify exact protocol-version admission;
- forbid ignore-unknown behavior for admitted protocol versions.

### Data-only mutation suite

Create a corpus that mutates only authority data across:

- every layout primitive;
- every input and feedback primitive;
- all adaptive order/span cases;
- token/theme changes;
- collection/document models;
- event bindings and operation sequences.

The gate passes only when:

1. no SDA platform source file changes;
2. every target projects or explicitly rejects based on its capability profile;
3. testimony proves the intended semantic and presentation changes;
4. unrelated targets remain unchanged.

### Domain isolation

Retain the banned-vocabulary scan, but make it an enforced gate over all generic UI platform and renderer sources. Add structural checks that generic platform primitives do not reference consumer contract field names or consumer-specific result shapes.

### Change amplification budget

Classify UI pull requests before admission:

| Classification | Allowed SDA source change |
|---|---|
| `CONSUMER_UI_DATA_ONLY` | None |
| `UI_RECIPE_DATA_ONLY` | UI authority/recipe package only |
| `UI_PROTOCOL_EVOLUTION` | Versioned protocol and compatibility layer |
| `TARGET_PROVIDER_EVOLUTION` | Named target provider only |
| `CONSUMER_DOMAIN_EVOLUTION` | Consumer capability only |

A data-only classification that changes kernel, tooling, or renderer source must fail governance.

The governance result should be explicit and machine-readable:

```text
CHANGE_AMPLIFICATION_VIOLATION
```

This result applies when the declared change class permits no SDA platform-source change but the diff touches the scenario kernel, central UI tooling, generic language runtimes, or an unrelated target provider. The gate should report the unexpected paths and the capability classification that authorized the change.

## Recommended implementation sequence

### Phase 0 — Contain current leakage

1. Freeze `consumer-ui-authority.v1`; stop adding unversioned semantics.
2. Remove resume/job interpretation and consumer-specific copy from SDA UI platform code.
3. Mark target support by feature; do not treat target-wide admission as vocabulary completeness.
4. Make declared-but-unconsumed authority fields fail fast instead of being silently ignored.
5. Pause admission of richer workspace semantics until the stable presentation protocol and provider boundary exist.

### Phase 1 — Establish the stable seam

1. Define `sda-ui-presentation-ir.v2` outside the scenario kernel.
2. Build the authority-to-IR compiler with recipe expansion and defaults.
3. Generate language models from the IR schema.
4. Define the target provider and handler registry.
5. Add exact feature-capability manifests.
6. Establish the Consumer Semantic Read Model contract and forbid renderer-side domain derivation.

### Phase 2 — Remove duplicated semantic behavior

1. Introduce the semantic event/state-patch protocol.
2. Move state resolution, validation, availability, and operation choreography into the headless semantic runtime.
3. Reduce targets to native materialization, event capture, state patching, and testimony.

### Phase 3 — Migrate presentation

1. Express workspace layout using generic grid/area/order primitives.
2. Replace metrics, proof, and resume-document algorithms with consumer-projected read models and generic render primitives.
3. Make adaptation orders executable across every admitted target.
4. Migrate WPF generation into the same target provider mechanism used by the other embodiments.

### Phase 4 — Prove zero architecture churn for ordinary UI changes

Use the resume-tailoring authority as the pressure corpus. Demonstrate all of the following without an SDA source diff:

- move from the current workspace to a two-column layout;
- reorder the document and assurance regions at compact width;
- change collection presentation using admitted primitives;
- restyle the experience with a different token authority;
- add or remove a region;
- bind file selection to an existing semantic operation using a generic event binding;
- add a second view and navigation path using admitted primitives.

## Decision rules for the team

1. **A consumer design request is not, by itself, permission to evolve the SDA protocol.** First attempt to express it through existing primitives and recipes.
2. **A named consumer concept must never appear in a generic renderer or UI platform mechanic.**
3. **A presentation role must not imply a coordinate.** Roles carry meaning; layout data carries placement.
4. **A renderer must not compute consumer meaning.** It renders semantic read models; it does not infer coverage, evidence, or proof.
5. **An admitted target must declare exact vocabulary support.** Target-wide `ADMITTED` is insufficient.
6. **The scenario kernel remains UI-opaque.** UI protocol evolution occurs in a separately versioned platform capability.
7. **Ordinary UI evolution must be demonstrated by authority-only mutation tests.**
8. **Richer workspace behavior is gated on the stable seam.** Resizable regions, collapsible panels, focus modes, document scrolling policies, drawers, gauges, and export controls must not extend `consumer-ui-authority.v1` or add target-specific branches before Phase 1 acceptance criteria pass.

## Final assessment

The existing SDA UI work is not wasted. It has already established four hard prerequisites:

- consumer-owned semantic authority;
- mechanically sterile generated seams;
- native target embodiments;
- digest-bound cross-target testimony.

The next step is to turn those pieces into a true semantic interpreter architecture. Until that seam exists, each new UI idea will continue to enlarge the kernel vocabulary and force cross-language edits. Once it exists, UI composition can evolve at consumer speed while SDA changes only when a genuinely new, reusable platform capability is introduced.

That is the architectural pressure boundary the project should enforce before adding more consumers or presentation patterns.

The normative boundary is accepted in `docs/decisions/0007-ui-semantic-presentation-protocol-and-deterministic-embodiment-planning.md`. Its Phase 0 containment and Phase 1 seam acceptance criteria are maintained in `docs/adr-sda-ui-presentation-protocol-phase-0-1.md`.
