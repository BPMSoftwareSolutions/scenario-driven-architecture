# ADR-0011: Close WPF semantically before horizontal presentation projection

- Status: Accepted
- Date: 2026-08-13
- Refines: ADR-0010 presentation-capability projection and migration sequencing
- Refined by: ADR-0012 semantic-only authoring through the generic conveyor

## Context

ADR-0010 moved ownership of presentation mechanics from language ecosystems to
projected capabilities. Early increments proved that one semantic element can
be preserved across Node, Python, and C# and that a capability-owned WPF
projection can reproduce that element's native behavior. Those increments do
not yet prove complete provider replacement. The projected element runtime
still depends on the legacy plan model, while the active
`ScenarioKernel.Wpf` provider still owns observable state, command dispatch,
cancellation, fixture loading, capability and query execution, collection and
document adaptation, composition, accessibility, and native observation.

Projecting isolated mechanics into every framework before closing one complete
provider would multiply transitional code and could preserve the very
language-owned interpretation that ADR-0010 rejects. It would also leave an
uncertain answer to the database requirement: capability meaning and
presentation configuration must be persistable as semantic data, while native
source must be reproducible output rather than authored authority.

## Decision

WPF is the single semantic-closure pilot. Horizontal projection of presentation
mechanics to additional language and framework targets pauses until the WPF
closure gate passes.

WPF is only the frozen oracle and native proof target. It is not an authoring
namespace. The replacement must be decomposed into target-neutral capability
features, authored as semantic candidates by the Agentic Harness, repaired and
admitted deterministically, and projected through the ordinary generic
capability conveyor. No WPF-specific migration tool, projector, generator, or
runtime is part of the accepted architecture.

The authoritative circuit is:

```text
semantic capability authority
        +
semantic presentation configuration
        +
target-binding profile
        |
        v
generic deterministic projector
        |
        v
disposable language-native generated presentation
```

Capability meaning, normalized presentation behavior, configuration, target
requirements, binding selections, and lineage must be represented by closed,
canonical semantic documents. They may be stored and recovered from a database
without executable source, templates, callbacks, framework objects, or code
fragments. A target-binding profile may name native APIs, types, properties,
events, and construction constraints, but it may not introduce application or
presentation meaning.

The existing generic projector and its language emitters are compiler infrastructure.
They may resolve admitted semantic operations into language syntax and native
API calls, but may not contain consumer-specific behavior or a second copy of
capability meaning. Generated native artifacts are content-addressed,
lineage-bound, reproducible, disposable build products; they are never the
semantic source of truth.

For closure, however, those generated artifacts must exist as one physical,
version-controlled capability projection beside their semantic source. That
capability workspace and its hash-complete projection manifest are the durable
projection receipt. An ignored run artifact, mutable workbench, model response,
report, or standalone attestation may provide diagnostic testimony but cannot
substitute for the physical projection or authorize cutover.

The WPF pilot must cover the complete active presentation responsibility, not
only element construction. Its closure inventory includes:

- semantic element and content realization;
- flow, hierarchy, collection, structured-data, and document composition;
- observable state, validation, availability, and feedback;
- command, event, query, capability-execution, and cancellation dispatch;
- fixture and admitted source acquisition;
- accessibility, focus, automation identity, and native observation;
- lifecycle, error, deletion, and adaptation behavior; and
- application packaging and the real provider-binding seam.

During migration, the handwritten WPF implementation remains a frozen oracle
only. Complete replacement requires the projected WPF application to build,
launch, execute, and satisfy the full native corpus with no runtime, compile,
project, or provider-binding dependency on `ScenarioKernel.Wpf`. After the
binding cutover, the handwritten provider must leave the active language tree
and build graph. Immutable oracle evidence and repository history provide
comparison and rollback; a second active production implementation does not.

Only after this closure may another target be projected. Subsequent targets
consume the same semantic capability authority and differ through admitted
target-binding profiles. If a target exposes missing meaning, the shared
semantic model is extended through a new admitted scenario; the target may not
hide that meaning in handwritten provider code or configuration escape hatches.

## WPF closure gate

The pilot closes only when all of the following are true:

1. Every active WPF presentation responsibility is covered by an admitted,
   target-neutral capability feature and semantic authority projected through
   the generic conveyor.
2. The complete authority set survives canonical serialization and a
   filesystem-to-database-to-filesystem round trip without semantic or digest
   change.
3. A clean projection regenerates the complete WPF presentation from that
   authority and admitted projector inputs.
4. Generated executable origin and lineage are proven for every native source,
   project, resource, and binding artifact.
5. The projected provider passes the complete fixture, execution, query,
   cancellation, adaptation, accessibility, UI Automation, and experience
   corpus with exact frozen-oracle equivalence or an explicitly admitted
   semantic change.
6. The real application and provider resolver select the projected provider;
   no operational path constructs the legacy provider.
7. `ScenarioKernel.Wpf` is absent from the active build and language tree, and
   governance rejects new handwritten presentation mechanics beneath
   `languages/csharp`.
8. Deleting projected output and rerunning the projector restores a passing
   provider without manual source edits.
9. No WPF-specific migration tooling or projector is required, and prior
   WPF-specific projection experiments are absent from the active path.

Passing element-level or structural tests alone does not satisfy this gate.

## Consequences

- Near-term presentation work is vertical and WPF-only rather than a framework
  checklist.
- Some existing multi-target successor work remains useful as protocol and
  oracle evidence, but it does not authorize further horizontal migration.
- WPF becomes the test of whether the semantic vocabulary is complete enough
  for database-backed capability storage and native regeneration.
- Once WPF closes, additional presentation targets become profile admission,
  projection, and native-proof work over one shared semantic source.
- Legacy code may exist temporarily for comparison, but may not remain an
  active dependency after cutover.

## Conformance implications

- Track closure through admitted feature scenarios, fixtures, the
  version-controlled physical capability projection and its hash-complete
  manifest, and provider binding rather than a WPF-specific inventory
  executable or an ignored evidence receipt.
- Fail closure when generated WPF artifacts reference `ScenarioKernel.Wpf` or
  another handwritten presentation assembly.
- Prove canonical database round-trip identity for all presentation authority.
- Run the native oracle and projected provider side by side before cutover.
- After cutover, fail repository governance if active handwritten WPF
  presentation source or project references reappear.
- Keep other target profiles frozen until the WPF physical capability
  projection is version controlled, manifest-complete, and admitted.
