# Python Scenario Kernel Implementation

Python implementation of the language-neutral Scenario Kernel.

## Status

**DECLARED** — Scaffold in place, implementation pending after C# and Node conformance.

## Architecture

```
src/scenario_kernel/
  ├── kernel/              (Core kernel binding)
  ├── contracts/           (Generated and manual types)
  ├── execution/           (Execution ports and implementations)
  ├── adapters/            (Concrete adapter implementations)
  └── generated/           (Projected types from kernel schemas)

tests/
  ├── unit/
  └── conformance/         (shared conformance corpus)
```

## Language Binding

See **binding/scenario-kernel-python.binding.json** for binding manifest.

## Getting Started

1. Set up pyproject.toml with dependencies
2. Implement core kernel interfaces
3. Add adapters for JSON, schema validation, and in-memory resolution
4. Run conformance tests against shared corpus

## Important

- Mirror C# and Node structure for semantic consistency
- Generated types in `src/scenario_kernel/generated/`
- Keep kernel core minimal
- All conformance tests use shared corpus from `/conformance`
