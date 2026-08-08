# C# Scenario Kernel Implementation

The primary C# embodiment of the language-neutral Scenario Kernel.

## Status

**IMPLEMENTING** — Primary reference implementation for the architecture.

## Architecture

```
ScenarioKernel.Contracts/
  ├── Generated/           (Projected types from kernel schemas)
  └── [manual contracts]

ScenarioKernel/
  ├── ScenarioKernel.cs    (Tiny core binding)
  └── IScenarioKernel.cs   (Port definition)

ScenarioKernel.Execution/
  ├── ISemanticExecutor.cs (Port)
  ├── IScenarioResolver.cs (Port)
  └── IContractValidator.cs (Port)

ScenarioKernel.Adapters/
  ├── Json/                (JSON serialization)
  ├── Schema/              (Schema validation)
  └── InMemory/            (In-memory resolution)

tests/
  ├── ScenarioKernel.UnitTests/
  └── ScenarioKernel.ConformanceTests/ (shared conformance corpus)
```

## Key Files

- **binding/scenario-kernel-csharp.binding.json** — Language binding manifest
- **ScenarioKernel.sln** — Solution file

## Getting Started

1. Create the solution and projects (see structure above)
2. Implement core kernel interfaces (IScenarioKernel, ISemanticExecutor, etc.)
3. Add adapters for JSON, Schema, and InMemory patterns
4. Run conformance tests against shared corpus

## Important

- Generated classes must be in `ScenarioKernel.Contracts/Generated/`
- Kernel interfaces should be tiny and focused
- Adapters implement physical mechanics, not kernel semantics
- All test fixtures use shared conformance corpus from `/conformance`
