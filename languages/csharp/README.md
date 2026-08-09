# C# Scenario Kernel Implementation

The primary C# embodiment of the language-neutral Scenario Kernel.

## Status

**IMPLEMENTING** — primary reference implementation for the architecture.

## Architecture

```text
ScenarioKernel.Contracts/
  └── Generated/             Projected types from kernel schemas

ScenarioKernel/
  ├── ScenarioKernel.cs      Tiny core binding
  └── Generated/             Projected execution-vector embodiment

ScenarioKernel.Execution/
  ├── IContractValidator.cs
  ├── IExecutionAuthorityResolver.cs
  ├── ISemanticExecutor.cs
  └── IExecutionObserver.cs

ScenarioKernel.Adapters/
  ├── Json/                  Representation mechanics
  ├── Schema/                Contract-admission mechanics
  ├── InMemory/              Authority-backed resolution and execution
  └── Telemetry/             Physical observation sinks

tests/
  └── ScenarioKernel.ConformanceTests/  Shared corpus and adapter proofs
```

## Key files

- `binding/scenario-kernel-csharp.binding.json` — language binding manifest
- `ScenarioKernel.slnx` — solution file

## Working model

1. Author or update canonical authority outside the language embodiment.
2. Project structural and execution artifacts through the SDA toolchain.
3. Select admitted adapter capabilities through binding authority.
4. Run conformance tests against the shared corpus.

## Invariants

- Generated contracts live in `ScenarioKernel.Contracts/Generated/`.
- Kernel ports remain small and physical-mechanism agnostic.
- Adapters implement canonical ports with physical mechanics, never consumer semantics.
- Adapter origin is `ADMITTED_PLATFORM_CAPABILITY`; consumers never author or subclass adapters.
- `ScenarioKernel` and `ScenarioKernel.Execution` must not reference `ScenarioKernel.Adapters`.
- Canonical test fixtures remain under the repository-level `conformance/` tree.
