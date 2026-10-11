# Wave F shared brief — SideFX protocol layer foundations

Read this whole file before doing anything.

## Context (read in this order)
1. Foundations plan: C:\lab\repos\scenario-driven-architecture\docs\sidefx-protocol-layer-foundations-plan-2026-09-24.md. §1 laws, §3 P0, §4 P1, §7 lanes, **§12.1 rulings (binding)**.
2. Implementation plan §1.1–§1.3 (altitude axes, two-tier identity, preamble) and §11–§12 (Wave 1/2 close-out, current suite counts): C:\lab\repos\scenario-driven-architecture\docs\sidefx-protocol-layer-implementation-plan-2026-09-24.md
3. Strategy §1 R1–R3 and §2.3 unit protocol: C:\lab\repos\scenario-driven-architecture\docs\sidefx-protocol-layer-execution-strategy-2026-09-24.md
4. The idiom to mirror, from U3: conformance/execution-graph/canonical-graph-host-invariance.v1.json; languages/csharp/tests/ScenarioKernel.ConformanceTests/CanonicalGraphHostInvarianceTests.cs; languages/typescript/runtimes/node/canonical-graph-host-invariance.conformance.test.mjs (wired into `test:sej` in languages/typescript/package.json); languages/python/tests/conformance/test_canonical_graph_host_invariance.py. From U2: conformance/corpus/kernel/observation-filter.v1.json and its schema.

## Law pack (governs every judgment)
- C:\lab\repos\sfx-embody\docs\sidefx-architecture-decision-rubric.md
- C:\lab\repos\sfx-embody\docs\target-architecture.md
- C:\lab\repos\sfx-embody\docs\transistor-model.md
- docs/decisions/0013-… and 0015-… (in the SDA repo)

Every executable behaviour is either resolver code (0) in SDA `languages/<lang>` (C#, Node and Python at minimum) or declared authority (1): schemas, vectors, rows. There is no third place.
- The rule itself is declared once, in the schema and the vector. Each language only resolves it, natively.
- No target's runtime is the specification, Node's included.
- Tag each conclusion with the rule it rests on.

## Your worktree and locks
- Work ONLY in the worktree your task names:
  - F0: C:\lab\repos\sda-wt-f0 (branch sfx-f0-symbol-table)
  - F1: C:\lab\repos\sda-wt-f1 (branch sfx-f1-canonical-encoding)
- The main checkout C:\lab\repos\scenario-driven-architecture is **read-only** to you.
- Write only the paths your task names. Language lanes: only your own `languages/<lang>/` tree. Vector authors: only the named schema and conformance paths.
- Do NOT git commit, push, rebase, reset, stash or checkout. The orchestrator commits once per unit.
- Do NOT install, switch or modify the installed kernel (%LOCALAPPDATA%\sfx\kernel\*), the launcher, or C:\lab\repos\sfx-embody\sfx.config.json.
- Do NOT run migrations and do NOT touch the database. F0 and F1 need none. If you believe you need a query, stop and report; the builder rule allows base tables only, never views or database functions, gated by sfx-embody/sql/tools/verify-query-columns.mjs.
- Do NOT touch C:\lab\repos\sfx-platform (it holds the builder's uncommitted work), and do NOT bind port 8787.
- Scratch instruments (scripts used to compute expected values) go under C:\Users\SIDNEY~1\AppData\Local\Temp\claude\c--lab-repos-scenario-driven-architecture\5a5b2210-b246-43a9-9eae-25298aecb8ad\scratchpad\wave-f\<your-lane>\ and never in the repo.
- Change no existing recorded digest or expectation. Zero drift is an acceptance condition (§12.1 DP1-e).

## Suites (baseline on main 06b9337/44c07fb: C# 202/202; Node 60/60 + test:sej 259/259; Python 575 passed)
- C#: `dotnet test languages/csharp/tests/ScenarioKernel.ConformanceTests`
- Node: `npm --prefix languages/typescript ci` (first time in a worktree), then `npm --prefix languages/typescript test`
- Python: `python -m pytest languages/python/tests/conformance -q`
Run your own language's suite, and it must stay green. A new test must be wired so the default suite runs it (for Node, add it to `test:sej` the way U3 did).

## Environment facts (found by the F0 lanes; apply them)
- **Agent shells export `NoDefaultCurrentDirectoryInExePath=1`.** It makes 6 C# `WindowsLauncherDeveloperTests` and 18 Python `test_windows_launcher.py` tests fail (`'child.cmd' is not recognized`). Run every suite with it unset: `env -u NoDefaultCurrentDirectoryInExePath cmd //c "…"` from Git Bash.
- **Python in a worktree:** `scenario-kernel-python` is installed editable against the MAIN checkout. Set `PYTHONPATH=<worktree>\languages\python\src`, otherwise you test main's code. Also use `PYTHONDONTWRITEBYTECODE=1` and `-p no:cacheprovider`.
- **Python baseline in this environment:** 574 passed + 1 failed. The failure, `test_load_memory_scenario.py::test_load_memory_scenario_requires_the_admitted_dependency_to_be_installed`, is pre-existing: it expects `jsonschema` to be absent, but it is installed. Not your regression.
- **npm:** `C:\nvm4w\nodejs\npm.cmd` is broken under nvm Node v20.19.0. Run npm as `cmd /c "set PATH=C:\Users\Sidney Jones\AppData\Roaming\npm;%PATH% && npm --prefix languages/typescript …"`. EBADENGINE warnings are harmless.

## Shell notes (Windows)
- PowerShell 5.1 rewrites native stderr; capture through `cmd /c`.
- Git Bash is also available.

## Report format (your final message is the only thing returned)
1. Result against the task's done-when, with file:line evidence.
2. Files written (repo paths, then scratch).
3. Commands run (exact) and pass counts.
4. Anything you could not do, and why.
5. Any conflict between the law pack or rulings and the task. Stop there; do not improvise.
Keep it dense; no preamble.
