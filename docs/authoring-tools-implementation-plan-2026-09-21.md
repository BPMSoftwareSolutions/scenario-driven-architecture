# Authoring tools end-to-end implementation plan

**Date:** 2026-09-21
**Status:** Proposed execution plan; uncommitted. Built from the research runway in `docs/conveyor-authoring-readiness-2026-09-21/`, `docs/model-at-each-authoring-altitude-2026-09-21/`, `docs/llm-authoring-tools-2026-09-21/`, and `docs/estate-mcp-and-database-expressiveness-2026-09-21/` (analysis + validated inspection SQL + classified CRUD).

## 1. Objective and end state

A model (or several) authors a capability from a user's description, using declared tools at every altitude, and the estate alone admits it:

```
objective → lane tools (read/derive) → candidates (propose) → admitted rows (install)
→ executable capability → evidence → alignment receipt → next run
```

Success criteria: one real feature flows from objective to an invocable capability with no kernel code and no new kernel artifacts; every write is an admitted database change with a receipt; every step is observable on the lane; withdrawals from the drift episode are complete.

## 2. Operating constraints (binding)

1. **Estate declares; kernel resolves.** No new SDA artifacts for this program. Kernel changes only if a generic mechanism is proven missing (none is expected).
2. **Contracts are rows.** Shapes are declared as `model.contract`/`changeContracts` rows and validated by the admitted AJV path; no JSON files.
3. **Withdraw the drift artifacts** (kernel `governed-tool-call/result`, `model-tool-catalog`, candidate/receipt/alignment schemas) as step C0.
4. **Reuse before authoring.** Every tool maps to an existing mechanism where one exists (`revised-tool-plan.md`).
5. **Dry-run discipline.** Every migration opens its own transaction and ends in ROLLBACK before a COMMIT copy installs; preflight where the lifecycle supports it.
6. **No model write authority.** Tools execute declared mechanics; model output is a candidate; admission is declared authority.
7. **Observability feeds the build.** Each phase proves itself on the lane (shapes, failure testimony, `modelResponse`), not only in SQL.
8. **No commits by agents.** Agents report; the coordinator commits and pushes.
9. **Evidence hygiene.** Raw run captures (stdout/stderr, SSE ndjson, trace files, input fixtures) never enter `docs/`. They live in temp or a gitignored estate evidence area; docs carry the analysis plus, where the pattern requires, validated inspection SQL and classified CRUD operations only.

## 3. Agent topology

| Role | Owner | Work permitted |
| --- | --- | --- |
| Coordinator | main session | Serialize DB installs, verify each phase, commit/push, hold the decision ledger |
| W1 Withdrawal/re-mint | one agent | SDA file deletions + estate C0 re-mint (C0) |
| W2 Tool binding + lane projection | one agent | TOOL row binding, `list-tools` into the lane, registry route (C1–C2) |
| W3 Candidate read + filing check | one agent | `candidate.read`, receipt lookup, filing rehearsal (C3) |
| W4a First executable kind | one agent | `capability-authoring` kind + ACCEPTED-gate skeleton (C4) |
| W4b Remaining kinds | one agent | `contract-change`, `scenario-authoring`, `transformation-change`, `execution-authority-change`, `feature-binding-change` (C5) |
| W5 Model placement via provider add | one agent | A8 proposal capability; A1/A2 placements through `sfx provider add` (no new writers) |
| W6 Alignment + decision | one agent | receipt kinds, convergence fields, ACCEPTED gate (C6) |
| W7 MCP repair | on trigger | restore projected bindings + `operate-capsule-estate` (C7) |
| W8 Telemetry install | coordinator | install `extend-observation-failure-testimony` + reinstall/switch kernel |

**Parallelism rule.** Authoring and dry-runs run in parallel; **database installs are serialized** by the coordinator (one install window at a time). File ownership is disjoint by migration filename; no agent edits another's file or a shared TVF without the coordinator's token.

## 4. Phases, dependencies, exit criteria

| Phase | Depends on | Exit criteria | Evidence |
| --- | --- | --- | --- |
| P-prep | — | telemetry migration installed; kernel reinstalled/switched; lane shows failure testimony + `modelResponse`; run-scoped SSE verified | live run + SSE capture |
| C0 withdraw/re-mint | P-prep | SDA schemas deleted; duplicate catalog/registration rows removed by re-mint; kernel boots; `list-tools` still resolves; replay idempotent | re-mint dry-run + `already_declared` replay + boot run |
| C1 TOOL binding | C0 | 31 TOOL rows bound to capabilities with eligibility; `admit-tool-call` HELD/ADMITTED unchanged | inspection SQL area 6 + admission probes |
| C2 lane projection | C1 | `list-tools` projected into the live lane request; registry route replaces the hard-coded equity predicate; one objective selects a tool | lane `modelResponse` + `agent-route` capture |
| C3 candidate read | C2 | `candidate.read` resolves filed bundles and receipts; filing/replay/HELD re-proven | filing cycle + inspection |
| C4 first kind | C3 | `capability-authoring` kind declares with admission+installer+contract; a scaffolded capability installs from a filed candidate behind an ACCEPTED receipt; executable invocation passes | authorize → file → admit → install → invoke |
| C5 remaining kinds | C4 | five kinds declare and each installs its altitude from a candidate; no kind can write outside its declared tables | per-kind dry-run + install + invoke |
| C6 alignment | C5 | ten dimensions + convergence distance land as receipts; ACCEPTED gate enforced on every install | admission HELD without receipt; ADMITTED with |
| C7 MCP repair | trigger: external client | retired projected bindings restored, `operate-capsule-estate` bound; MCP tools callable | MCP capability observe live |

## 5. Per-agent brief (template)

Each dispatch includes: the four research documents and the relevant CRUD section; its phase and **owned files**; the dry-run mandate; the verification query/command (from the inspection SQL); the report format (files, dry-run output, verification evidence, blockers, `git status` scoped); and stop conditions:

- never commit; never widen a kind beyond its admission; never install without the coordinator's window;
- if a required row/contract is missing, declare it as research finding, not as a workaround;
- if a write would mutate history (update an existing definition in place), stop and report — updates are new versions plus relinks.

## 6. Verification and acceptance

Per-phase: inspection SQL runs green; the declared-change lifecycle prints ADMITTED/HELD as designed; the lane shows the phase's shapes; existing suites stay green (C# 99/99 baseline). Final acceptance:

1. One objective through `sfx capability invoke request-capability-from-objective` selects and executes a tool.
2. A model-authored candidate bundle files, is validated by row contracts, and is HELD when wrong.
3. Installing an admitted altitude produces visible rows (inspection SQL) and an executable result.
4. The observation lane carries the full run: tool call, model response, admissions, install, invocation.
5. No kernel artifacts remain from the drift; `git log` shows only estate rows and research/withdrawal docs in this program.

## 7. Risks and mitigations

1. **Boot-authority re-mint** — every boot depends on that body: dry-run, snapshot digest, replay check, keep a rollback copy.
2. **Installer grants** — new kinds run procedures with guard suspension: restrict to one kind/policy/installer/parameter and verify `executable_content_unchanged` for unrelated tables.
3. **MCP relinks** — projected-binding restores join on definition, not version: verify `prevver` joins before commit.
4. **Duplication recurrence** — the catalog exists in three homes today: the C0 re-mint must leave exactly one, enforced by a duplication check in the inspection SQL.
5. **Parallel DB installs** — serialized by the coordinator; a failed install stops the window and is retried once after the dry-run is fixed.

## 8. First wave (ready to dispatch)

1. **Coordinator:** install `extend-observation-failure-testimony` (dry-run → commit), reinstall/switch the kernel, capture one lane run (P-prep).
2. **W1:** execute C0 (SDA deletions + re-mint dry-run; install after the coordinator's window).
3. **W2:** author C1–C2 (TOOL binding SQL, lane projection and registry route) and dry-run only.
4. **W3:** author C3 (`candidate.read`, filing rehearsal) and dry-run only.

On green, the coordinator installs C1–C3, then dispatches W4a (first executable kind + ACCEPTED gate) and W5 (provider-add placements in parallel), followed by W4b, W6, and W7 on trigger.
