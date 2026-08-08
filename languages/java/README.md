# Java Scenario Kernel Implementation

Java implementation of the language-neutral Scenario Kernel.

## Status

**DECLARED** — Scaffold in place, implementation pending after C#, Node, and Python conformance.

## Architecture

```
src/main/java/scenario/kernel/
  ├── kernel/              (Core kernel binding)
  ├── contracts/           (Generated and manual types)
  ├── execution/           (Execution ports and implementations)
  ├── adapters/            (Concrete adapter implementations)
  └── generated/           (Projected types from kernel schemas)

src/test/java/scenario/kernel/
  ├── unit/
  └── conformance/         (shared conformance corpus)
```

## Language Binding

See **binding/scenario-kernel-java.binding.json** for binding manifest.

## Getting Started

1. Set up pom.xml with Maven dependencies
2. Implement core kernel interfaces
3. Add adapters for JSON, schema validation, and in-memory resolution
4. Run conformance tests against shared corpus

## Important

- Mirror C#, Node, and Python structure for semantic consistency
- Generated types in `src/main/java/scenario/kernel/generated/`
- Keep kernel core minimal
- All conformance tests use shared corpus from `/conformance`
