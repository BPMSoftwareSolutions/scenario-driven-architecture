# Python Scenario Kernel Implementation

Python implementation of the language-neutral Scenario Kernel.

## Status

**IMPLEMENTING / CONSUMER-ADMITTED** — the kernel, platform adapters, and generic
projection-only consumer host pass the shared conformance corpus. Python can
execute unchanged admitted consumer authority projected by SDA.

## Architecture

```
src/scenario_kernel/
  ├── kernel/              (Core kernel binding)
  ├── contracts/           (Generated and manual types)
  ├── execution/           (Execution ports and implementations)
  ├── adapters/            (Concrete adapter implementations)
  ├── platform/            (Admitted authority-driven consumer host)
  └── generated/           (Projected types from kernel schemas)

tests/
  ├── unit/
  └── conformance/         (shared conformance corpus)
```

## Language Binding

See **binding/scenario-kernel-python.binding.json** for binding manifest.

## Getting Started

From the repository root:

```powershell
languages\python\.venv\Scripts\python.exe -m pytest languages\python\tests\conformance -q
node --test tools\consumer-projection\tests\python-consumer-projection.test.js
```

## Important

- Mirror C# and Node structure for semantic consistency
- Generated types in `src/scenario_kernel/generated/`
- Keep kernel core minimal
- All conformance tests use shared corpus from `/conformance`
