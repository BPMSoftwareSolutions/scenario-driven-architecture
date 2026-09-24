# Wave 0 shared brief — SideFX protocol layer

Read this whole file before doing anything.

## Context
- Plan: C:\lab\repos\scenario-driven-architecture\docs\sidefx-protocol-layer-implementation-plan-2026-09-24.md
- Strategy (your wave/task is defined in §3 "Wave 0"; findings R1–R9 in §1): C:\lab\repos\scenario-driven-architecture\docs\sidefx-protocol-layer-execution-strategy-2026-09-24.md
- Intent: C:\lab\repos\scenario-driven-architecture\docs\SideFX protocol layer.intent.md
- Prior review that defines G1–G15: C:\lab\repos\scenario-driven-architecture\docs\dynamic-execution-graph-trace-plan-review-2026-09-23.md (§13)

## Law pack (governs every judgment you make)
- C:\lab\repos\sfx-embody\docs\sidefx-architecture-decision-rubric.md
- C:\lab\repos\sfx-embody\docs\target-architecture.md
- C:\lab\repos\sfx-embody\docs\transistor-model.md
- C:\lab\repos\scenario-driven-architecture\docs\decisions\0013-hand-authored-surface-is-language-resolvers-only.md and 0015-remove-the-hand-authored-tooling-surface.md
Every executable behaviour is resolver (0) in SDA `languages/<lang>` (C#, Node, Python minimum) or declared (1) as estate rows. There is no third place. Code found elsewhere with declared meaning is a defect. Tag each conclusion with the rule it rests on. Label forecasts as forecasts; unknowns stay unknown.

## Wave 0 is read-only
- Do NOT edit any repository file unless your task explicitly names the path you may write.
- Do NOT git commit, push, stash, checkout or reset in any repo.
- Do NOT install, switch or modify the installed kernel (%LOCALAPPDATA%\sfx\kernel\*) or C:\lab\repos\sfx-embody\sfx.config.json.
- Do NOT run migrations (no run-migration.mjs, no invoke-from-transaction.mjs).
- Do NOT touch C:\lab\repos\sfx-platform's working tree changes (README.md, docs/*, scripts/flow-*.ts are the builder's uncommitted work).
- Do NOT bind port 8787 (contested). Use another port for any local server.
- Scratch files (scripts, intermediate data) go ONLY under:
  C:\Users\SIDNEY~1\AppData\Local\Temp\claude\c--lab-repos-scenario-driven-architecture\5a5b2210-b246-43a9-9eae-25298aecb8ad\scratchpad\wave0\<your-task-id>\

## Database rules (builder instruction — mandatory)
Do not use inefficient database queries involving pre-existing views or database functions.
- Prefer the authored source of truth in git (sfx-embody/sql/migrations/*.sql) over querying the live database. Query the database only when a live value must be confirmed.
- If you must query: base tables only (schemas model/source/analysis tables that appear in C:\lab\repos\sfx-embody\docs\authoring-altitude-model-stubs-2026-09-21\tables_columns.csv). Never reference any view (analysis.v_* or other) or any database function/TVF (model.*, probe.*, etc.). Never reference capability_graph_source, capability_execution_declaration, v_capability_execution_declaration, v_capability_graph_source, v_selected_semantic_definition.
- Explicit column lists (no SELECT *), TOP-bounded, no LIKE '%...' prefix scans, seek on keys.
- Schema lookup: C:\lab\repos\sfx-embody\sql\tools\query-db-schemas.sql (sys catalog) or the CSV above.
- Before running any query file, check it with `node C:\lab\repos\sfx-embody\sql\tools\verify-query-columns.mjs <your.sql>`. For a plain SELECT file (no probe functions) the `no-functions` failure is expected; every other check must pass.
- `sfx capability invoke …` is the kernel's own read path and is permitted where your task says so; it is not an agent-authored query.

## Shell notes (Windows)
- PowerShell 5.1 rewrites native stderr: capture kernel/CLI JSON or stderr through `cmd /c "... 2> file"`, not PowerShell `2>`.
- Bash (Git Bash) is also available.

## Report format (your final message is the only thing returned)
1. Answer to the task, with file:line evidence.
2. Commands run (exact) and their key results/counts.
3. Files written (paths) — should be scratch-only unless your task names a repo path.
4. Anything you could not do, and why.
5. Any place the law pack conflicted with the task (stop there; do not improvise).
Keep it dense; no preamble.
