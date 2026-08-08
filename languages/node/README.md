# Node/TypeScript Scenario Kernel Implementation

TypeScript implementation of the language-neutral Scenario Kernel.

## Status

**DECLARED** — Scaffold in place, implementation pending after C# conformance.

## Architecture

```
src/
  ├── kernel/              (Core kernel binding)
  ├── contracts/           (Generated and manual types)
  ├── execution/           (Execution ports and implementations)
  ├── adapters/            (Concrete adapter implementations)
  └── generated/           (Projected types from kernel schemas)

test/
  ├── unit/
  └── conformance/         (shared conformance corpus)
```

## Language Binding

See **binding/scenario-kernel-node.binding.json** for binding manifest.

## Getting Started

1. Bootstrap package.json and TypeScript configuration
2. Implement core kernel interfaces
3. Add adapters for JSON, schema validation, and in-memory resolution
4. Run conformance tests against shared corpus

## Important

- Mirror C# structure for semantic consistency
- Generated types in `src/generated/`
- Keep kernel core minimal
- All conformance tests use shared corpus from `/conformance`
