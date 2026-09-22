# Dirty-ledger cleanup plan — estate migration ledger, 2026-09-22

**Date:** 2026-09-22 (analysis written ~17:30 EDT; DB state as of ~15:56 EDT evidence; process state as of ~17:27 EDT).
**Surface:** estate repo `E:` (`C:\lab\repos\sfx-embody`, HEAD `5d2a740`, 2026-09-22 10:02 EDT) and SDA repo `SDA:` (`C:\lab\repos\scenario-driven-architecture`).
**Question:** the estate working tree mixes installed-but-uncommitted, authored-but-uninstalled, and modified-after-install migrations — sort every file into its bucket, reconcile the post-install modifications, and emit the exact one-migration-per-commit install/commit ledger including lanes 3+4 (dispatch + kind bodies) and the compact re-point.
**Result:** 26 migration files in 3 buckets — 10 modified-after-install (5 window-1 pairs, record-commit, **no reinstall**), 10 installed-but-uncommitted (4 L1 pairs + window-2 pair, record-commit, **no install**), 6 authored-but-uninstalled (writer-kind bodies, dynamic dispatch, compact re-point, **install then commit** in that order). 13 commits total. Two load-bearing facts: (1) the kind-5 double body — both writer lanes define `model.install_execution_authority_change` with divergent bodies, so `implement-remaining-writer-kind-bodies` MUST install before `implement-dynamic-tool-dispatch` (last-installed procedure wins, and only that order leaves procedure, read, and contracts coherent); (2) the compact install is **in flight right now** (PID 81700 since 16:35:01, `.commit.sql` via the lifecycle runner, 1-hour timeout) while its dry run never executed the proofs batch (log ends at BATCH 14 of 15) — so commit 13's proofs run for the first time inside the committed transaction, and the executor's step 0 is to watch, never to double-install.

Conventions: `E:` = estate repo, `SDA:` = SDA repo. Every factual claim cites `file:line` or a git SHA. `[INFERENCE]` marks conclusions drawn from evidence rather than directly observed. No raw captures appear here; evidence stays in `%TEMP%\opencode\`; this folder holds analysis only. Probe IDs (`P0`…`P13`) refer to `inspection.sql` in this folder, which the executor runs FIRST to confirm every bucket against live DB state.

## 1. Working-tree inventory (what is actually dirty)

`E:` HEAD is `5d2a740` ("Four lanes landed", 2026-09-22 10:02 EDT), which committed 19 files including 9 migration pairs — the 8 window-1 pairs plus `withdraw-model-tool-registry` — and `sfx.config.json` (`E:` `git show --stat 5d2a740`). Against that HEAD the tree holds:

- **10 modified files** = 5 pairs (`.sql` + `.commit.sql`): `declare-accepted-candidate-gate`, `declare-candidate-decision-receipt`, `implement-capability-authoring-change`, `implement-model-placement-procedures`, `record-align-evaluation-receipt-and-admission` (`E:` `git status --short`; `git diff --stat`: 10 files, 354 insertions, 133 deletions).
- **16 untracked migration files** = 8 pairs: `implement-remaining-writer-kind-bodies`, `implement-dynamic-tool-dispatch`, `declare-altitude-model-request-contracts`, `compose-altitude-request-transformation`, `enforce-altitude-request-cap`, `declare-altitude-context-ref-read`, `repoint-altitude-stubs-to-live-model`, `repoint-altitude-live-model-to-compact-request` (`E:` `git status --short`).
- **1 untracked non-migration file**, `E:docs/implementation-plan-capability-authoring-evaluation-circuit.md`, which declares itself "research and plan only: nothing is declared, installed, or filed" (`E:docs/implementation-plan-capability-authoring-evaluation-circuit.md:1-7`). It is out of the migration ledger; committing it is a separate decision (§8).

Count reconciliation: the commissioning brief counted "10 modified + 14 untracked" (24 files) on the premise that `repoint-altitude-live-model-to-compact-request` had no `.commit.sql`. That premise is now stale — `E:sql/migrations/repoint-altitude-live-model-to-compact-request.commit.sql` exists (created 2026-09-22 16:34:45, after the 15:56 dry-run completion) and is a verified mechanical copy (§5). The true dirty-migration count is **26 files / 13 migrations**, all tabled in §2.

## 2. Per-file bucket table (all 26 files)

Bucket A = modified-after-install (installed from the HEAD version; working tree hardens proofs/replay; record-commit, no reinstall — see §3).
Bucket B = installed-but-uncommitted (installed from the working-tree version; record-commit, no install).
Bucket C = authored-but-uninstalled (install, live-verify, then commit — see §6).

| # | File (`E:sql/migrations/`) | Bucket | Evidence basis (confirm via probes) |
|---|---|---|---|
| 1 | `implement-model-placement-procedures.sql` | A (w1-01) | Install capture `w1-01-install` 10:40, 0-byte err; replay 10:43; verifier confirms w1-01..w1-08 installed (`SDA:docs/authoring-altitude-model-stubs-2026-09-21/live-model-verification.md:86-88`). Probes `P0+P1`. |
| 2 | `implement-model-placement-procedures.commit.sql` | A (w1-01) | Same install; worktree adds replay gates + COMMIT-before-probe (`E:` `git diff`, §3.4). Tails: COMMIT :538, probe-txn ROLLBACK :553. |
| 3 | `declare-candidate-decision-receipt.sql` | A (w1-02) | Install capture `w1-02-install` 10:44, 0-byte err. Probe `P2`. |
| 4 | `declare-candidate-decision-receipt.commit.sql` | A (w1-02) | Same install; worktree adds digest guards + COMMIT-before-probe (§3.2). Tails: COMMIT :316, probe-txn ROLLBACK :338. |
| 5 | `implement-capability-authoring-change.sql` | A (w1-04) | Install capture `w1-04-install` 10:45, 0-byte err. Probe `P3`. |
| 6 | `implement-capability-authoring-change.commit.sql` | A (w1-04) | Same install; worktree adds whole-file replay branch + COMMIT-before-probe (§3.3). Tails: COMMIT :533, probe-txn ROLLBACK :552. |
| 7 | `record-align-evaluation-receipt-and-admission.sql` | A (w1-07) | Install capture `w1-07-install` 10:56, 0-byte err. Probe `P4`. |
| 8 | `record-align-evaluation-receipt-and-admission.commit.sql` | A (w1-07) | Same install; worktree adds narrow-shape replay + post-COMMIT probe txn (§3.5). Tails: COMMIT :356, probe-txn ROLLBACK :374. |
| 9 | `declare-accepted-candidate-gate.sql` | A (w1-08) | Install capture `w1-08-install` 10:59, 0-byte err (`gated_reads` 7). Probe `P5`. |
| 10 | `declare-accepted-candidate-gate.commit.sql` | A (w1-08) | Same install; worktree extraction fix is replay-enabling only (§3.1). Tail: COMMIT :321; pair diff identical to `.sql` (mechanical pair). |
| 11 | `declare-altitude-model-request-contracts.sql` | B (L1-1) | Install capture `1-contracts.install` 14:34, 0-byte err; verifier: both contracts present (`SDA:docs/compact-altitude-request-verification-2026-09-22.md:56-58`). Probe `P6`. |
| 12 | `declare-altitude-model-request-contracts.commit.sql` | B (L1-1) | Installed form of #11 (mechanical 1-line diff). Tail: COMMIT :169. |
| 13 | `compose-altitude-request-transformation.sql` | B (L1-2) | Install capture `2-adapter.install` 14:34, 0-byte err; verifier: transformation in 2 namespaces (`SDA:docs/compact-altitude-request-verification-2026-09-22.md:59-60`). Probe `P7`. |
| 14 | `compose-altitude-request-transformation.commit.sql` | B (L1-2) | Installed form of #13 (mechanical 1-line diff). Tail: COMMIT :257. |
| 15 | `enforce-altitude-request-cap.sql` | B (L1-3) | Install capture `3-cap.install` 14:34, 0-byte err; verifier: cap capability installed (`SDA:docs/compact-altitude-request-verification-2026-09-22.md:60-61`). Probe `P8`. |
| 16 | `enforce-altitude-request-cap.commit.sql` | B (L1-3) | Installed form of #15 (mechanical 1-line diff). Tail: COMMIT :221. |
| 17 | `declare-altitude-context-ref-read.sql` | B (L1-4) | Install capture `4-context-ref.install` 14:35, 0-byte err; verifier: boot now 23 reads (`SDA:docs/compact-altitude-request-verification-2026-09-22.md:61-62`). Probe `P0`. |
| 18 | `declare-altitude-context-ref-read.commit.sql` | B (L1-4) | Installed form of #17 (mechanical 1-line diff). Tail: COMMIT :203. |
| 19 | `repoint-altitude-stubs-to-live-model.sql` | B (w2) | Install 12:10–12:43, 0-byte err; flag `%TEMP%\opencode\wave-repoint.done` 12:43:05 (11 placements, 11 relinked, 11 retirements); replay 13:06 already-declared. Probe `P9`. |
| 20 | `repoint-altitude-stubs-to-live-model.commit.sql` | B (w2) | Installed form of #19 (mechanical 1-line diff; flag names this file). Tail: COMMIT :392. |
| 21 | `implement-remaining-writer-kind-bodies.sql` | C (lane W4b) | No execution traces in `%TEMP%\opencode\` (targeted search: no lane dir, no dry/install/replay captures); no verifier reports its outputs [INFERENCE, confirm absence via `P11`]. |
| 22 | `implement-remaining-writer-kind-bodies.commit.sql` | C (lane W4b) | Unrun install copy (mechanical 1-line diff). Tail: COMMIT :1161. Installs FIRST of the writer pair (§4). |
| 23 | `implement-dynamic-tool-dispatch.sql` | C (dispatch) | Same absence of traces as #21 [INFERENCE, confirm via `P11`]. |
| 24 | `implement-dynamic-tool-dispatch.commit.sql` | C (dispatch) | Unrun install copy (3+/2− vs `.sql`: header comment + COMMIT; tail COMMIT :686; :607 is a named-savepoint rollback, not a full rollback). Installs SECOND (§4). |
| 25 | `repoint-altitude-live-model-to-compact-request.sql` | C (L3) | Dry-run ran BATCH 1–14 OK (log last write 15:56:54) but NEVER ran BATCH 15 (proofs) — the file has 15 GO-batches and the log ends at 14 with no FAIL (§5); flag `%TEMP%\opencode\compact-request-applied.done` ABSENT; 2/11 pilot committed (alt-2 v3600, alt-3 v3603; `SDA:docs/compact-altitude-request-verification-2026-09-22.md:63-71`). Probe `P10+P12`. |
| 26 | `repoint-altitude-live-model-to-compact-request.commit.sql` | C (L3) | Install copy authored 16:34:45; verified mechanical 1-line diff (§5). Tail: COMMIT :356. **INSTALL IN FLIGHT** since 16:35:01 (PID 81700, lifecycle runner, 1-h timeout; only the START line in `repoint-install.out.txt` at 17:27). Executor step 0: watch, do not double-install. |

The w1-0X → migration mapping (w1-01/02/04/07/08 above; w1-03 = `project-authoring-tool-selection`, w1-05 = `bind-feature-resolution-consumer-overlay`, w1-06 = `admit-resolved-feature-route`, all committed at HEAD and unmodified) is [INFERENCE] grounded on the serialized install order recorded in `5d2a740`'s commit message plus result-set signatures in the install captures (e.g. `lane3-placement-sandbox` SCAFFOLD in w1-01, `candidate_decision_recorded` in w1-02, `1_gate_declared` in w1-08).

## 3. Characterization of the 5 post-install modifications (Bucket A)

All five pairs were installed from their HEAD versions during 10:39–11:00 (Bucket A rows cite per-file captures; the independent verifier confirms all eight w1-* installed with the boot authority re-minted to `kind_count` 11 / `read_count` 22, `SDA:docs/authoring-altitude-model-stubs-2026-09-21/live-model-verification.md:86-88). The working-tree diffs share one pattern: **proof/idempotency hardening plus refusal-probe transaction hygiene. None changes an installed procedure body, admission predicate, contract shape, or receipt.** Verdict for all five: **reinstall NOT required**; commit the amended pairs as the replay-safe record. Per-pair detail:

### 3.1 `declare-accepted-candidate-gate` (w1-08) — extraction fix + proof re-homing

- `JSON_VALUE(entry,'$.statement')` → `OPENJSON(...) WITH(statement nvarchar(max) ...)` in the gate-detection count, the injection cursor, and all post-checks (`E:` `git diff`, hunks at ~100/150/203/214/242). `JSON_VALUE` returns `nvarchar(4000)`; once the gate text is appended to the installed statements, replay-time detection and `gated_reads` counts break on long statements. The install itself succeeded with the old code (`gated_reads` 7 in `w1-08-install`), so the fix is replay-enabling, not install-correcting [INFERENCE].
- Proofs re-homed to fresh candidate ids (`lane4-accepted-gate-proof.candidate-held/admitted`) because the original proof candidate now carries a real ACCEPTED decision receipt committed by the install (the file says so in its own comments, `E:` `git diff` hunk at ~214).
- Embedded-gate expectation widened to accept the L3 superset refusal (`CAPABILITY_AUTHORING_DOCUMENT_REQUIRED`) alongside `NOT_IMPLEMENTED` — matching what the install actually observed (w1-08 install output shows the superset refusal in the embedded HELD reason).
- Both pair files changed identically (mechanical pair); no tail restructure. Installed gate semantics unchanged → no reinstall.

### 3.2 `declare-candidate-decision-receipt` (w1-02) — digest guards + probe-txn split

- Added unrelated-capability graph-digest baseline/compare guards (3 capabilities) in both pair files (`E:` `git diff` hunks at ~39 and ~293).
- `.commit.sql` only: `COMMIT TRANSACTION; GO` inserted before the installer-revision refusal probe, which now runs in its own transaction ending `ROLLBACK` (`E:sql/migrations/declare-candidate-decision-receipt.commit.sql:316` + `:338`). The `.sql` keeps the single-transaction dooming probe. This is the correct lifecycle shape (a refusal probe must not doom a committed install) and intentionally diverges the pair.
- `model.record_candidate_decision` body untouched (no diff hunks inside the procedure) → no reinstall.

### 3.3 `implement-capability-authoring-change` (w1-04) — whole-file replay branch + probe-txn split

- Added `@proof_revised` branching: on fresh estate the original proofs run; when the ledger already selects the authorized revision, replay proofs (byte-identical replay + superseded-original refusal) run instead (`E:` `git diff` hunk at ~407).
- `.commit.sql` only: COMMIT-before-probe restructure (`E:sql/migrations/implement-capability-authoring-change.commit.sql:533` + `:552`).
- Installer procedure and admission predicate untouched → no reinstall.

### 3.4 `implement-model-placement-procedures` (w1-01) — replay gates + probe-txn split

- Added `@c_replaced` / `@d_retired` gates that skip the fresh-install halves when the C-port replacement / D-port retirement receipt is already selected, with the replace/retire calls proving their own replay (`E:` `git diff` hunks at ~431 and ~476).
- `.commit.sql` only: COMMIT-before-probe restructure (`E:sql/migrations/implement-model-placement-procedures.commit.sql:538` + `:553`).
- Placement procedures untouched → no reinstall.

### 3.5 `record-align-evaluation-receipt-and-admission` (w1-07) — narrow-shape replay + probe-txn move

- Stub-evaluator proof now routes through the narrow `already_installed` envelope when the alignment receipt is already selected (`E:` `git diff` hunk at ~282).
- `.commit.sql` only: the revision-refusal probe (which raises by design and dooms its transaction) moved to a post-COMMIT transaction ending `ROLLBACK` (`E:sql/migrations/record-align-evaluation-receipt-and-admission.commit.sql:356` + `:354-374`).
- Evaluator procedure and admission untouched → no reinstall.

## 4. The kind-5 double body (load-bearing ordering constraint)

Both lane files implement the `execution-authority-change` writer kind (kind 5), and their own headers admit the sharing:

- `implement-remaining-writer-kind-bodies.sql` implements kinds 2–6 including `execution-authority-change` (`E:sql/migrations/implement-remaining-writer-kind-bodies.sql:13-35`), and states the kind "is shared with the dynamic-dispatch lane … this file only supplies the fallback read/contracts when the kind is still refuse-by-default" (`E:sql/migrations/implement-remaining-writer-kind-bodies.sql:890-898`). Its keep-existing logic keys on either lane's marker: its own `EXECUTION_AUTHORITY_CHANGE_PORT_NOT_RESOLVED` or dispatch's `EXECUTION_AUTHORITY_CHANGE_TARGET_NOT_DECLARED` (`E:sql/migrations/implement-remaining-writer-kind-bodies.sql:894-898`, `:923`, `:936-941`).
- `implement-dynamic-tool-dispatch.sql` fills kind 5 as "the last executable writer kind left as a refuse-by-default skeleton" (`E:sql/migrations/implement-dynamic-tool-dispatch.sql:8-12`) plus the agent-lane re-declaration (`execute-admitted-proposal`: `shape-equity-execution-request` → `resolve-admitted-tool-port`, `E:sql/migrations/implement-dynamic-tool-dispatch.sql:24-33`). Its replay detection requires its OWN marker (`E:sql/migrations/implement-dynamic-tool-dispatch.sql:312-319`) and it overwrites the read and both contracts unconditionally otherwise (`E:sql/migrations/implement-dynamic-tool-dispatch.sql:423`, `:429-430`).
- Both files `CREATE OR ALTER PROCEDURE model.install_execution_authority_change` (`E:sql/migrations/implement-remaining-writer-kind-bodies.sql:337`; `E:sql/migrations/implement-dynamic-tool-dispatch.sql:89`), and the bodies **diverge**: only dispatch's resolves `targetCapabilityId` to the target capability's selected root scenario as the declared child dispatch (`E:sql/migrations/implement-dynamic-tool-dispatch.sql:20-22`; `targetCapabilityId` occurs zero times in the remaining file).

Convergence analysis [INFERENCE from the guards above]: the **read/contracts** converge to dispatch's version under either order (dispatch overwrites; remaining keeps an existing real predicate). But the **procedure** is last-installed-wins with no guard. Therefore:

- `remaining → dispatch`: procedure = dispatch's, read/contracts = dispatch's. **Coherent.**
- `dispatch → remaining`: procedure = remaining's (no child dispatch), read/contracts = dispatch's (admit child dispatch). **Mixed — the predicate would admit documents the installer cannot faithfully execute.**

The ledger (§6) accordingly fixes **remaining (commit 11) before dispatch (commit 12)**. `P11` probes the pre-install absence of both markers and asserts the post-install coherent state after each step (see `commit-ledger.md` stop criteria).

## 5. The compact `.commit.sql` (brief premise corrected)

The brief stated `repoint-altitude-live-model-to-compact-request` had no `.commit.sql`. It now exists (`E:sql/migrations/repoint-altitude-live-model-to-compact-request.commit.sql`, 16:34:45 — after the 15:56 dry-run completion, i.e. authored in lifecycle order per `E:sql/README.md:55-57`). Verified mechanical: `git diff --no-index` between the pair shows 1 insertion / 1 deletion (final `ROLLBACK TRANSACTION;` → `COMMIT TRANSACTION;`, `E:sql/migrations/repoint-altitude-live-model-to-compact-request.commit.sql:356`; dry-run tail `E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:356`). The ledger therefore replaces the ".commit.sql authoring step" with a **diff-verification step** (plus the authoring recipe as fallback if verification ever fails — see `commit-ledger.md`).

Three further findings about this migration, all load-bearing for the install step:

- **The batch list is alt-2..alt-11 plus the root, not alt-1..alt-11** (`E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:207-237`; log BATCH 4–14 confirms). This is consistent, not a gap: the capability version holds exactly 11 scenarios (the `#alt` discovery `COUNT=11` gate passed in the dry run, `:130`), and the independent verifier labels `altitude-1-feature-parse` as "(root)" (`SDA:docs/authoring-altitude-model-stubs-2026-09-21/live-model-verification.md:44`) — i.e. batch 14's `authoring-altitude-model-stubs` root re-point IS the altitude-1 slot [INFERENCE]. Remaining work is 9 re-points (alt-4..alt-11 + root); alt-2/alt-3 are the committed pilot.
- **The install will mint a redundant second compact version for alt-2/alt-3** [INFERENCE]: the per-altitude path is not state-gated (the whole-file `@replay_ready` gate at `:131-145` only fires at 11/11; line `:196` *requires* a newly minted version). The dry run proves it — BATCH 4–5 show `port_configuration_replaced` for the already-compact pilot ports. Harmless (same config, history retained by design, `:25-27`) but the executor must expect `model_versions_after` = before + 11, not + 9.
- **The dry run never executed the proofs batch, and the install is running now.** The file holds 15 GO-batches (14 `GO` lines at `:49`, `:146`, `:205`, `:208–238` step 3); `%TEMP%\opencode\lane3\repoint-batches.log` ends at `BATCH 14 OK` (root altitude, 15:56:54) with no BATCH 15 and no FAIL — so the proofs batch (`:239–356`: relink counts, 14-contract compare, 4 graph-digest compares, disposition, ROLLBACK) never ran; the 15:22 dry-run process (PID 75260) is gone. At 16:35:01 PID 81700 started installing the `.commit.sql` via the lifecycle runner wrapper `%TEMP%\opencode\compact-recover\apply-repoint.mjs` (1-hour `requestTimeoutMs`), and at 17:27 only its START line exists in `repoint-install.out.txt` (`.err` empty, done flag absent). A companion watch (`poll.sql`: `READ UNCOMMITTED` applock + dirty-read version counts) shows the recovery lane is monitoring. Consequence: the proofs execute **for the first time inside the committed transaction** — a proof failure rolls the whole install back safely, but it is discovered late. If this install fails, the retry MUST be preceded by a full 15-batch dry run (~60–70 min), which the lifecycle (dry-run before install, `E:sql/README.md:42-45`) required all along.

## 6. The exact ordered ledger (13 commits, one migration per commit)

Lifecycle law: dry-run → preflight → COMMIT copy → install → live-verify → commit, one migration per commit (`E:sql/README.md:40-63`). The executor's step 0 is the in-flight check (PID 81700 / `repoint-install.out.txt` / done flag — see `commit-ledger.md`): while the compact install runs, run NOTHING else against the estate (committed-state probes would block behind its X locks, the exact failure both verifiers hit). Once the estate is quiet, run `inspection.sql` FIRST (before any commit) and proceed only if every bucket probe matches. Record-commits (1–10) perform no DB writes; install-commits (11–12) each run the full lifecycle after the compact outcome is known; commit 13 adopts the in-flight result or reinstalls. Mechanical commands, live-verify invocations, and stop/rollback criteria are in `commit-ledger.md`; this is the ordering and its rationale.

| Commit | Migration (pair) | Action | Rationale / prerequisite |
|---|---|---|---|
| 1 | `implement-model-placement-procedures` | Record-commit amended pair (§3.4) | w1-01; DB already holds the semantics |
| 2 | `declare-candidate-decision-receipt` | Record-commit amended pair (§3.2) | w1-02; keep w1 order |
| 3 | `implement-capability-authoring-change` | Record-commit amended pair (§3.3) | w1-04; keep w1 order |
| 4 | `record-align-evaluation-receipt-and-admission` | Record-commit amended pair (§3.5) | w1-07; keep w1 order |
| 5 | `declare-accepted-candidate-gate` | Record-commit amended pair (§3.1) | w1-08 last (gate rebases over the L3 superset read — same reason HEAD ordered it last) |
| 6 | `declare-altitude-model-request-contracts` | Record-commit installed pair | L1 item 1 (`E:sql/migrations/declare-altitude-model-request-contracts.sql:3-6`); no deps |
| 7 | `compose-altitude-request-transformation` | Record-commit installed pair | L1 item 2 (`E:sql/migrations/compose-altitude-request-transformation.sql:3-6`) |
| 8 | `enforce-altitude-request-cap` | Record-commit installed pair | L1 item 3; depends on item 1 (`E:sql/migrations/enforce-altitude-request-cap.sql:35-37`: "Install order: contracts, adapter, cap") |
| 9 | `declare-altitude-context-ref-read` | Record-commit installed pair | L1 item 4; "Depends on nothing from items 1-3" (`E:sql/migrations/declare-altitude-context-ref-read.sql:43`) — last so the boot-digest trail reads in install time-order (14:35) |
| 10 | `repoint-altitude-stubs-to-live-model` | Record-commit installed pair | Window 2; installed 12:10–12:43 via this `.commit.sql` (flag names it). Placed after L1 so altitude commits read plan-order (contracts→adapter→live→compact) |
| 11 | `implement-remaining-writer-kind-bodies` | INSTALL then commit | Lane W4b; needs gate + capability-authoring (`E:sql/migrations/implement-remaining-writer-kind-bodies.sql:53-56`, both installed). FIRST of writer pair (§4) |
| 12 | `implement-dynamic-tool-dispatch` | INSTALL then commit | Dispatch lane; structural prereqs are the six skeleton kinds (`E:sql/migrations/implement-dynamic-tool-dispatch.sql:299-310`, satisfied). SECOND of writer pair (§4); also re-declares `execute-admitted-proposal` |
| 13 | `repoint-altitude-live-model-to-compact-request` | ADOPT-or-INSTALL then commit | Lane 3; install IN FLIGHT (PID 81700, §5). If it lands: verify (`P10` 11/11, live-verify) and record-commit. If it fails/rolls back: full 15-batch dry run first (~60–70 min), then batched single-connection install (`:29-33`). LAST either way: it is the long pole and touches the most-observed capability |

Why record-commits first: they shrink the dirty tree with zero DB risk, and every later install's prerequisite checks read DB state, not git state, so the two groups are mechanically independent. Why compact last: it needs nothing from the writer lanes, but its ~60-minute single-transaction run (BATCH 2 alone took 1477 s; proofs batch ~25 min more [INFERENCE]) is the operation most in need of a quiet estate and a retry window — and it is already running, so everything else schedules around its outcome.

## 7. Risk notes

1. **Boot-authority re-mint contention (commits 11–12).** Both writer lanes re-mint `sda-kernel-boot-data-access.v1`. The design tolerates it: both assert structural prerequisites rather than an exact prior content digest "because parallel lanes re-mint the same authority" (`E:sql/migrations/implement-remaining-writer-kind-bodies.sql:46-51`; `E:sql/migrations/implement-dynamic-tool-dispatch.sql:68-73`), both detect replay from the revised reads/contracts themselves, and both preserve unrelated rows (cursor rewrite keeps every other read; the context-ref 23rd read survives). Residual risk is executor error (running both concurrently under one applock would serialize anyway via `sidefx:model-write`, `:66`/`:84` in the two files). Mitigation: strictly sequential installs; `P0` before each (expect `read_count` 23, `kind_count` 11, self `authorityDigest sha256:a346…` per `:962`/`:448`) and after each (same counts, new content digest).
2. **Kind-5 double body (commits 11–12).** Resolved by ordering (§4): remaining → dispatch. The failure mode of the reverse order is a mixed predicate/installer state. Mitigation: `P11` window-aware probes + stop criteria in `commit-ledger.md`; never install dispatch first.
3. **Compact install concurrency + first-time proofs (commit 13).** The install is running NOW (PID 81700, §5) — a second install attempt would stack behind the `sidefx:model-write` applock and contend. Both prior waves blocked the estate with long open transactions (live-model verifier §1–2: 30 s pin failures under the w2 dry-run txn; compact verifier §1–2: same under the compact dry-run txn), and this install repeats the single-transaction shape (~50+ min elapsed at analysis time) with proofs executing for the first time. Mitigation: step 0 watches (`repoint-install.out.txt`, `poll.sql`-style dirty-read version counts, PID liveness) and runs nothing else against the estate; writer-lane installs (commits 11–12) MUST wait for the compact outcome (their `P0` baseline and applock both assume a quiet estate); on success write `compact-request-applied.done` and record-commit; on failure confirm `open_transaction_count = 0`, complete a full 15-batch dry run, then retry via the proven `lane3\run-batches.mjs` single-connection pattern (retry is whole-file; §5 notes the alt-2/3 redundant-version wart).
4. **Amended-w1 record fidelity (commits 1–5).** The committed `.commit.sql` files will differ from the byte-exact files the DB was installed from (proof-only deltas, §3). This is deliberate: the amended files are the replay-safe record and the installed semantics are identical. The residual risk — an undetected semantic delta — is retired by `P1–P5`, which assert installed outputs (procedures, reads, receipts) rather than file bytes.
5. **Alt-1/root identity (commit 13).** The "11 re-points" are alt-2..alt-11 + root (§5). If `P10` shows anything other than exactly the alt-2/alt-3 pilot compacted (e.g. root already compact, or an `altitude-1-*-live-model-port` selected), STOP: the migration's `#alt` discovery or the pilot story has diverged from this analysis.
6. **Pre-existing SDA dirt.** The SDA repo tree itself is dirty (modified `package-lock.json`, several untracked research docs/vers). This plan only ADDS `SDA:docs/dirty-ledger-cleanup-2026-09-22/`; it does not commit, move, or depend on any of that state.

## 8. Open questions (for the owner, not blockers)

1. Who owns PID 81700 / the `%TEMP%\opencode\compact-recover\` lane, and where will it write its completion flag — the expected `%TEMP%\opencode\compact-request-applied.done`, or its own directory? The ledger's commit 13 branches on that outcome.
2. Commit `E:docs/implementation-plan-capability-authoring-evaluation-circuit.md` (593 lines, research-only) separately, or leave untracked? It is out of the migration ledger either way.
3. The HEAD message's "Altitude-1 needs an SDA embodiment" ruling (`MISSING_SDA_PLATFORM_CAPABILITY`) and the dispatch header's per-invocation-dispatch blocker (`E:sql/migrations/implement-dynamic-tool-dispatch.sql:35-49`) are unchanged by this plan — both still await owner rulings after the ledger lands.
4. Do the redundant alt-2/alt-3 second compact versions (expected at commit 13, §5) warrant a history-compaction follow-up, or does "history stays" (`E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:25-27`) settle it?
