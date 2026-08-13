# ADR-0012: Author presentation replacement through semantic capabilities only

- Status: Accepted
- Date: 2026-08-13
- Refines: ADR-0010 and ADR-0011

## Context

ADR-0010 assigns presentation mechanics to projected capabilities, and
ADR-0011 selects WPF as the complete-replacement proof target. That direction
can still be violated if migration work adds WPF-specific scanners, generators,
replacement runtimes, or orchestration scripts. Such code would move the same
technical debt to a new directory without making the presentation semantic or
database-ready.

WPF is valuable because its mature native corpus can prove semantic closure. It
is not an authoring model, capability namespace, or reason to create another
executable migration layer.

## Decision

Presentation replacement is authored only through the ordinary semantic
capability conveyor:

```text
target-neutral capability.feature
        |
        v
Agentic Harness semantic candidate authoring
        |
        v
retained testimony + deterministic repair + admission
        |
        v
generic capability projection
        |
        +-- language resolution
        +-- data-only target-binding profile
        |
        v
disposable native presentation artifacts
        |
        v
WPF oracle and native-proof gates
```

Each missing presentation responsibility begins as a target-neutral
`capability.feature`. Its capability, scenario, event, outcome, contract, and
semantic identity describe presentation meaning without mentioning WPF,
controls, C#, XAML, or another target framework. The Agentic Harness authors the
complete declarative candidate as untrusted testimony. Raw request and response
bytes are retained; deterministic findings drive bounded semantic repair;
ordinary SDA admission and projection retain sole authority.

The admitted source of truth consists only of canonical semantic documents:
features, contracts, semantic graphs, transformations, fixtures, execution and
projection authority, interfaces, target requirements, and lineage. Those
documents must be serializable to database records and recoverable without
executable source. Generated source is a disposable projection result and is
never stored or promoted as capability meaning.

Target differences are data. A WPF target-binding profile may declare native
types, properties, events, accessibility APIs, construction constraints,
packaging requirements, and proof adapters as closed JSON values. It may not
contain source fragments, callbacks, templates with embedded behavior,
consumer meaning, or executable transformations. Language infrastructure
resolves C# syntax, compilation, packaging, and native API invocation from the
same generic projection protocol used by every capability.

WPF-specific migration tooling is prohibited. This includes:

- WPF-specific projectors, source generators, inventory executables, repair
  scripts, or migration runtimes;
- handwritten native replacement code outside generated output;
- moving legacy WPF mechanics into a differently named handwritten assembly;
- embedding WPF branches or presentation meaning in the C# language kernel or
  generic projector; and
- treating an executable comparison harness as semantic authority.

Existing WPF-specific projection experiments are calibration evidence only.
They must not be extended, promoted, or used as the closure path. Any useful
behavior they exposed must be expressed in target-neutral feature scenarios and
data-only binding profiles, then reproduced through the generic conveyor. The
experimental artifacts must be retired before ADR-0011 closure can pass.

WPF is used only at the final proof boundary. The frozen implementation supplies
legacy outcomes and native testimony while semantic capabilities are projected
through the ordinary conveyor. When the complete projected application matches
the oracle, the real binding cuts over and handwritten WPF presentation code
leaves the active build.

## Required migration sequence

For each bounded presentation responsibility:

1. Identify its observable behavior in the frozen WPF oracle.
2. Add or refine a target-neutral semantic `capability.feature` and portable
   fixtures that express that behavior.
3. Ask the Agentic Harness to author the complete declarative candidate; retain
   its testimony without granting it authority.
4. Repair only semantic candidate artifacts in a lineage-bound workbench from
   deterministic findings.
5. Admit the candidate through ordinary contracts and project it with the
   generic capability projector.
6. Supply WPF differences only through an admitted data-only target-binding
   profile.
7. Compare projected outcomes and native observations with the frozen oracle.
8. Promote the semantic capability only when generic projection, origin,
   equivalence, native proof, and the real operational binding all pass.

The sequence repeats vertically until the complete WPF provider is replaced.
No step authorizes a target-specific executable shortcut.

## Consequences

- The migration may reveal missing generic projector or language-projection
  capabilities. Those gaps are modeled and projected as capabilities; they are
  not patched with WPF utilities.
- WPF-specific configuration remains possible, but only as admitted semantic
  data.
- Database migration operates on the authoritative semantic documents and does
  not need to preserve generated source.
- Completing WPF proves the semantic protocol and generic conveyor; subsequent
  targets reuse them with different data-only profiles.
- Progress is measured by admitted semantic capabilities and removal of active
  legacy dependencies, not by the amount of replacement code generated or
  handwritten.

## Conformance implications

- Reject new target names in target-neutral presentation feature identities and
  semantic transformations.
- Reject executable content in target-binding profiles.
- Reject WPF-specific executable migration tooling and WPF branches in generic
  projector or C# language-kernel code.
- Require every projected artifact to trace to admitted feature and semantic
  authority plus a target-binding profile.
- Require a semantic database round trip before projection and identical
  projection digests after recovery.
- ADR-0011 cannot close while WPF-specific projection experiments remain on the
  active path or handwritten WPF presentation assemblies remain in the build.
