# Language ecosystems

This directory contains language ecosystems only. A top-level directory names a programming language whose types, kernel bindings, tooling, runtimes, or presentation providers are implemented here.

Runtime and framework names are not language roots. They belong to the ecosystem that owns their source language:

| Implementation | Canonical owner |
| --- | --- |
| Node runtime | `typescript/runtimes/node` |
| Browser runtime | `typescript/runtimes/browser` |
| React provider | `typescript/presentation/react` |
| Browser DOM provider | `typescript/presentation/browser-dom` |
| JavaFX provider | `java/presentation/javafx` |
| SwiftUI provider | `swift/presentation/swiftui` |
| Android Compose provider | `kotlin/presentation/android-compose` |

These locations own native mechanics only. Application, domain, and presentation meaning remain in capability authorities and are compiled into target-neutral or target-specific plans before a language embodiment receives them.

The workspace governance check rejects unknown top-level roots and missing canonical provider locations.
