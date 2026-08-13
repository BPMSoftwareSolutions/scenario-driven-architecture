# ADR-0008: Language ecosystems own runtime and presentation providers

- Status: Superseded by ADR-0010 for presentation mechanics
- Date: 2026-08-11

## Context

The repository historically placed languages, runtimes, frameworks, and artifact technologies beside one another under `languages/`. Names such as Node, Browser, React, HTML, JavaFX, SwiftUI, and Android Compose therefore appeared to be independent semantic embodiments. That taxonomy hid ownership, duplicated boundaries, and encouraged runtime code to interpret application and presentation authorities.

## Decision

Top-level `languages/` directories name programming-language ecosystems only. Runtime and presentation implementations live beneath the ecosystem that owns their native code:

- Node and Browser runtimes, plus React and browser-DOM providers, belong to TypeScript.
- JavaFX belongs to Java.
- SwiftUI belongs to Swift.
- Android Compose belongs to Kotlin.

Language embodiments own native mechanics and contract admission. They do not own application, domain, or presentation meaning. Projection tooling resolves those authorities into immutable embodiment plans. A runtime admits a digest-pinned plan and applies only its normalized nodes and resolved mechanic bindings.

Repository governance rejects non-language top-level roots and requires each canonical owned implementation location to exist.

## Consequences

Runtime and framework targets remain valid projection target identifiers even though they are not filesystem language roots. Package names, protocol identifiers, and evidence may continue to say `node`, `react`, or `swiftui` where they identify an execution or presentation target.

Moving an implementation between owners becomes an explicit architecture change. Adding a new language ecosystem requires updating the governed ecosystem set; adding a runtime or framework extends an existing ecosystem.

## Conformance implications

- Workspace tests must prove that the only top-level language roots are admitted programming-language ecosystems.
- Consumer runtime tests must prove that Node rejects legacy application bindings and accepts only a digest-valid execution embodiment plan.
- The plan schema and compiler must close application interpretation before runtime execution.
