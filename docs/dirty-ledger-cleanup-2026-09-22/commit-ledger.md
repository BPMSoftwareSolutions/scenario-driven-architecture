# Commit ledger — mechanical runway for the dirty-ledger cleanup

Companion to `analysis.md` (ordering + rationale) and `inspection.sql` (bucket probes).
CWD for every command below is the estate repo `E:` (`C:\lab\repos\sfx-embody`) unless stated.
Captures go to `%TEMP%\opencode\ledger\` (create it first); capture JSON through `cmd /c`, never `2>`
(`E:sql/README.md:78-80`). No step here writes the database except the labeled INSTALL steps.

Step classes: **EXISTING PROCEDURE** (lifecycle runner / documented command, used as designed) ·
**DERIVED DML** (SELECT-only probes derived for this plan) · **PROPOSED** (new orchestration, subjects,
flags, waivers — owner-approved by executing this ledger).

## Step 0 — in-flight check (do this before anything else)

A compact-install process (PID 81700, started 16:35:01, `.commit.sql` via the lifecycle runner,
1-hour timeout) was running at analysis time (`analysis.md` §5). A second install would stack behind
the `sidefx:model-write` applock and contend. [PROPOSED orchestration of EXISTING PROCEDURE primitives]

1. `Get-Process -Id 81700` (or the PID in `repoint-install.out.txt`'s `RUNNER_PID` line). If alive → WAIT.
2. Read `%TEMP%\opencode\compact-recover\repoint-install.out.txt` (expect `MIGRATION … COMPLETE` + result sets)
   and `.err.txt` (expect 0 bytes), and test `%TEMP%\opencode\compact-request-applied.done`.
3. While it runs, the ONLY estate contact allowed is watch-style: `P-1` from `inspection.sql` [DERIVED DML]
   or the recovery lane's `poll.sql` dirty-read pattern (`READ UNCOMMITTED` applock + version counts).
   Run no probes that need committed-state locks (they will block — the failure both verifiers hit).
4. Branch: success (COMPLETE + err empty) → Phase 4 adopts it; failure/timeout/kill → confirm
   `open_transaction_count = 0` (`P-1`), then proceed to Phase 1; the compact retry (Phase 4B) comes last.

## Phase 1 — confirm the buckets (before any commit)

Run `inspection.sql` from this folder through the lifecycle runner or any SELECT-only path [DERIVED DML].
Proceed only on the W0 column: `P-1` zero rows; `P0` reads 23 / kinds 11 / context-ref 1 / self digest
`sha256:a346…`; `P1–P5` installed; `P6–P9` installed; `P10` exactly alt-2 + alt-3 COMPACT (or 11/11 if the
in-flight install landed — then skip to Phase 4A); `P11` all zeros; `P13` ≥ 859 contracts / 14 altitude rows.
Anything else → STOP (per-window criteria below).

## Phase 2 — record-commits 1–10 (git only, no DB writes)

For each pair: `git add sql/migrations/<name>.sql sql/migrations/<name>.commit.sql` then one `git commit`
[EXISTING PROCEDURE]. Recommended (not required) pre-commit validation [PROPOSED]: re-run the `.sql`
dry-run for commits 1–5 (exercises the new replay branches against installed state; must exit 0 and roll
back) and re-run the `.commit.sql` for commits 6–10 (expect `already_declared`/`already_installed`, no new
versions). Subjects [PROPOSED]:

1. `Record w1-01 model-placement procedures with replay-safe proofs` — body: `Record-only; installed 10:40 from HEAD version. Worktree adds C/D replay gates and a post-COMMIT refusal probe. No semantic delta, no reinstall (analysis.md §3.4).`
2. `Record w1-02 candidate-decision receipt with digest guards` — body: `Record-only; installed 10:44. Worktree adds unrelated-capability digest guards and a post-COMMIT revision probe. Procedure untouched (analysis.md §3.2).`
3. `Record w1-04 capability-authoring change with replay branching` — body: `Record-only; installed 10:45. Worktree adds whole-file replay branch and post-COMMIT acceptance probe. Installer/admission untouched (analysis.md §3.3).`
4. `Record w1-07 alignment-evaluation receipt with replay-tolerant proofs` — body: `Record-only; installed 10:56. Worktree routes replay through the narrow already_installed envelope; revision probe moved post-COMMIT. Evaluator untouched (analysis.md §3.5).`
5. `Record w1-08 accepted-candidate gate with long-statement extraction` — body: `Record-only; installed 10:59. Worktree switches gate detection/injection to OPENJSON nvarchar(max) and re-homes proofs to fresh candidates. Gate semantics untouched (analysis.md §3.1).`
6. `Record L1 altitude-model request/response contracts` — body: `Record-only; installed 14:34 (1-contracts.install, 0-byte err). Verifier-confirmed present.`
7. `Record L1 compose-altitude-request adapter transformation` — body: `Record-only; installed 14:34 (2-adapter.install). Verifier-confirmed in 2 namespaces.`
8. `Record L1 enforce-altitude-request-cap guard capability` — body: `Record-only; installed 14:34 (3-cap.install). Depends on commit 6.`
9. `Record L1 altitude context-ref boot read` — body: `Record-only; installed 14:35 (4-context-ref.install). Boot authority now 23 reads.`
10. `Record window-2 altitude stub-to-live-model re-point` — body: `Record-only; installed 12:10–12:43 (11 placements, 11 relinked, 11 retirements per wave-repoint.done).`

## Phase 3 — install-commits 11–12 (writer lanes; full lifecycle each, in order)

Order is load-bearing: remaining FIRST, dispatch SECOND (`analysis.md` §4). Do not start until the compact
outcome is known AND `P0` shows a quiet estate (reads 23, kinds 11). Per migration [EXISTING PROCEDURE
runner invocations; PROPOSED inputs/flags]:

1. **Dry-run.** `node ../scenario-driven-architecture/languages/typescript/src/kernel/bootstrap/run-migration.mjs sql/migrations/<name>.sql` → exit 0, proofs pass, ends ROLLBACK. Capture to `%TEMP%\opencode\ledger\`.
2. **Preflight.** `node …/invoke-from-transaction.mjs sql/migrations/<name>.sql say-hello-world %TEMP%\opencode\ledger\empty.json` (with `empty.json` = `{}`) → intended DISPOSITION/OUTCOME. The migration's in-transaction proofs prove the kind bodies; the preflight proves the estate still boots/plans under the re-minted authority.
3. **Install.** Same runner with the `.commit.sql` copy → exit 0, ends COMMIT.
4. **Live-verify.** Re-run the window probes: after 11 expect `P11a` base markers 4 + PORT 1 + TARGET 0 and `P14` writer procedures installed; after 12 expect base 4 + PORT 0 + TARGET 1, `P11b` 1, `P11c` 1; `P0` counts unchanged (23/11) with a new content digest [DERIVED DML]. Plus smoke: `sfx capability observe say-hello-world --input '{}' --json` exit 0 [EXISTING PROCEDURE].
5. **Commit** the pair [EXISTING PROCEDURE]. Subjects [PROPOSED]:
   - 11. `Install remaining authoring writer kind bodies (kinds 2-4, 6 + execution fallback)` — body: `Lane W4b. Dry-run + preflight + install + live-verify per sql/README.md. Kind-5 read/contracts are the fallback; dispatch (next commit) supplies the final kind-5 (analysis.md §4).`
   - 12. `Install dynamic tool dispatch (final kind-5 + execute-admitted-proposal)` — body: `Dispatch lane. Must follow commit 11: overwrites kind-5 read/contracts/procedure coherently. Declared-child dispatch for equity preserves existing behavior.`
6. After commit 12, run the C# suite once: `dotnet test languages\csharp\tests\ScenarioKernel.ConformanceTests\ScenarioKernel.ConformanceTests.csproj --nologo -v quiet` → 99/99 [EXISTING PROCEDURE].

## Phase 4A — commit 13 when the in-flight install landed (adopt path)

1. Verify `.commit.sql` mechanical copy (procedure below — it was installed from this file; verification is the record) [EXISTING PROCEDURE].
2. Confirm `P10` = 11/11 COMPACT, `P12` versions = W0 + 11, `P13b` 14 rows unchanged digests [DERIVED DML].
3. Live-verify: `sfx capability observe authoring-altitude-model-stubs --input '{}' --json` → exit 0 with live altitude cells (the verifiers' exact command; first live observation — judge against compact plan §5 acceptance, not against stub behavior) [EXISTING PROCEDURE]; C# suite 99/99 [EXISTING PROCEDURE].
4. Write `%TEMP%\opencode\compact-request-applied.done` (one line: migration name + UTC timestamp + `altitudes=11`) [PROPOSED], then `git add` + `git commit` the pair [EXISTING PROCEDURE]. Subject [PROPOSED]: `Install compact altitude-request re-point (11/11)` — body: `Lane 3. Adopted in-flight install of <timestamp>; verified 11/11 requestPath '.' with credential/endpoint preserved. Alt-2/3 carry a redundant second compact version (analysis.md §5).`

## Phase 4B — commit 13 when the install failed or never lands (reinstall path)

1. Verify `.commit.sql` mechanical copy (procedure below) [EXISTING PROCEDURE].
2. **Full 15-batch dry-run FIRST** (the 15:22 run never executed batch 15): `node %TEMP%\opencode\lane3\run-batches.mjs sql/migrations/repoint-altitude-live-model-to-compact-request.sql` → expect BATCH 1–15 OK (~60–70 min; BATCH 2 ≈ 25 min baseline, proofs batch ≈ 25 min) [PROPOSED use of existing temp artifact]. Preflight waiver [PROPOSED]: `invoke-from-transaction` cannot beat the 600 s bound on this file; the 15-batch dry run + the prior scratch-root preflight (14:59 evidence) stand in. Owner confirms the waiver by executing.
3. **Install** via the same batch pattern against the `.commit.sql` [PROPOSED use of existing temp artifact]. Hold no other estate work; watch with `poll.sql`-style dirty reads only.
4. Same verify + flag + commit as Phase 4A (subject body cites the reinstall instead of adoption).

## The `.commit.sql` verification procedure (commit 13 pre-step, both paths)

The copy exists (authored 16:34:45); verification replaces authoring [EXISTING PROCEDURE]:

1. `git diff --no-index --stat -- sql/migrations/repoint-altitude-live-model-to-compact-request.sql sql/migrations/repoint-altitude-live-model-to-compact-request.commit.sql` → expect exactly `1 insertion(+), 1 deletion(-)`.
2. `git diff --no-index -- <same pair>` → expect the single hunk `ROLLBACK TRANSACTION;` → `COMMIT TRANSACTION;` at line 356; confirm `.sql` tail is ROLLBACK and `.commit.sql` tail is COMMIT.
3. Fallback authoring recipe (only if verification ever fails) [PROPOSED]: `Copy-Item <name>.sql <name>.commit.sql`, replace the FINAL line `ROLLBACK TRANSACTION;` with `COMMIT TRANSACTION;` (exactly one line; no other edit), re-run steps 1–2. Never hand-edit migration bodies into a `.commit.sql`.

## Stop / rollback criteria per window

| Window | STOP if | Rollback / recovery |
|---|---|---|
| Step 0 | PID 81700 alive, or `.out` lacks COMPLETE, or done flag absent with `.err` empty | WAIT. No estate contact except dirty-read watches. Never double-install. |
| Phase 1 (W0 probes) | Any `P-1` row; `P0` ≠ 23/11; any `P1–P9` missing; `P10` ≠ pilot pattern (or 11/11); any `P11` ≠ 0; contracts < 859 | STOP before any commit. Diagnose the drift (a mismatch here means the analysis's DB picture is stale); do not proceed to Phase 2. Nothing to roll back (no writes yet). |
| Commits 1–10 | `git status` shows anything beyond the intended pair; recommended dry-run/replay validation fails | `git reset` the staged pair (git-only; zero DB impact). For a failed replay validation, treat as a Phase-1-class drift signal and re-probe. |
| Commit 11 | `P0` pre ≠ 23/11/`a346…`; any `P11a` marker already present; dry-run/preflight/install non-zero exit | Migration transaction auto-rolls back. Confirm `P-1` clean, fix forward, re-run from dry-run. Never commit a failed install. Post-install `P11a` must read 4+PORT/TARGET-0 or STOP (do not proceed to 12). |
| Commit 12 | Pre-state ≠ W11 (`P11a` 4+PORT); any step non-zero | Same auto-rollback. Post-install must read base-4 + TARGET-1 + PORT-0 + `P11b/c` 1 (coherent dispatch-won state, analysis.md §4) or STOP. |
| Commit 13 (either path) | Pre: `P10` ≠ expected pattern; `P-1` non-clean; batch FAIL/timeout; proofs-batch THROW (relink/contract/digest) | Whole-transaction rollback is automatic (single connection, one transaction). Confirm `open_transaction_count = 0` before ANY retry. Retry = whole file from batch 1 (idempotent at 11/11 only; partial reruns mint redundant versions — acceptable, analysis.md §5). |
| Live-verify (any install) | `sfx` non-zero / wrong disposition; C# ≠ 99/99 | Do not commit. The install stands (committed) but the ledger halts: diagnose, fix forward with a NEW migration if DB repair is needed — never amend an installed migration's semantics in place. |

Final state: `git status --short` in `E:` shows only `docs/implementation-plan-capability-authoring-evaluation-circuit.md` (untracked, separately decided) and this plan's folder is the sole addition in `SDA:`.
