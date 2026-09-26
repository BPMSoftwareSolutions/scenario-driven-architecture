# Scenario face integrity — database evidence and deterministic change spec

**Status:** evidence snapshot, 2026-09-26. The database is the only source of truth. Code and
markdown were treated as hypotheses and are cited only to be checked against rows. Every identity
below is a live row, a digest, or a command output. Items the evidence does not establish are
marked **UNPROVEN**.

## 1. Installed declaration procedure (evidence)

- `model.declare_scenario` body: SHA2-256 `9D0C1E4A4F770E1DEF199E8DAD51D077BC62490B432BDC58796A76F0C6C02BEE`,
  17,319 chars, catalog modify `2026-09-26T15:39:06.420`.
- Live body is byte-exact (after normalization) with `sql/migrations/declare-invoke-scenario-on-existing-capability.sql`
  and `.commit.sql` (same 8 throws, `/semantics/authority/operations/` pointer).
- `sql/schema/declare-scenario.sql` **disagrees** with the live body (older shorter variant; first
  diff at its line 73) though its line 240 carries the same unconditional outcome update. Other
  disagreeing candidates: `declare-consumer-execution-embodiment-plan.sql`,
  `declare-scenario-variant-classification.sql`, `execute-declared-capability.sql`.
- `source.schema_migration` has only rows 001–005 (2026-09-07/09); install ordering from that ledger
  is **UNPROVEN**. Liveness is evidenced by the `sys.sql_modules` digest plus exact text match.

## 2. Face behavior (controlled rollback experiments; row deltas = bigint PKs)

| Face (row / column) | Value source | Member absent | Identical replay | One-member change |
| --- | --- | --- | --- | --- |
| Input contract `model.scenario_input.input_contract_version_pk` | declared `inputContract`, resolved only in namespace `sidefx:contracts` | `SCENARIO_CONTRACT_NOT_DECLARED`, 0 versions | no delta | new contract version + new row; old preserved; capability pointer moves |
| Event authority `model.scenario_event.execution_authority_version_pk` | derived from `eventAuthority` + `operations` | `SCENARIO_FACES_REQUIRED` | no delta | `eventAuthority` change → new version + new row; operations-only change → same version, row mutated in place |
| Outcome contract `model.scenario_outcome_contract.contract_version_pk` | declared `outcomeContract`, resolved only in namespace `sidefx:contracts` | `SCENARIO_CONTRACT_NOT_DECLARED`, 0 versions; cross-namespace `equity-market-price-evidence.v1` refused 51000 | no delta | new contract version + new row; old preserved |
| Write site | — | — | — | unconditional `UPDATE` re-asserts the declared value on every re-declaration (live body = reported `declare-scenario.sql:240`) |

## 3. Incident proof and the linkage

- Scenario version 91540 live faces: input `111678`, event `111617`, outcome `112277`.
- Its terminal `invoke-scenario` operation (eo 2629) targets sv 898; target exit contract `112277`.
- Replaying the stored declaration document (same digest) changed outcome `112277 → 111680`
  (`agent-admitted-evidence.v1`) and event `111617 → 112545`; input unchanged. The unconditional
  write site caused it; the extension's osi rows were identical on replay.
- In plain terms: when a scenario ends by invoking another capability's scenario, the result is the
  outer scenario's outcome, so the two outcome contracts must be the same contract. Nothing in the
  database states this today; the requirement is known from the 70 working cases, the 9 divergences,
  and this incident. After the nine corrections all 79 match and re-declaration cannot break them.

## 4. Refusal inventory and the proposed code

Existing 51000 codes observed: `CAPABILITY_NOT_FOUND`, `SCENARIO_FACES_REQUIRED`,
`SCENARIO_CONTRACT_NOT_DECLARED`, `SCENARIO_OPERATION_BINDING_NOT_DECLARED`,
`SCENARIO_INVOKED_CAPABILITY_NOT_DECLARED`, `SCENARIO_VARIANT_FORM_NOT_DECLARED`,
`SCENARIO_VARIANT_ID_REQUIRED`, `SCENARIO_VARIANT_CLASSIFICATION_INVALID`; plus raw 515 when
`inputId`/`outcomeId`/`name` are absent. Proposed `SCENARIO_OUTCOME_CONTRACT_DIVERGENCE`: **0**
occurrences in `sys.sql_modules` (no collision).

## 5. Blast radius (working set = current model 34; selected definitions only)

- `model.operation_scenario_invocation`: 545 rows; 490 selected; 55 superseded (excluded, UNPROVEN).
- Terminality method: `operation_predecessor` empty; ordinals unique per authority; terminal :=
  ordinal = MAX(ordinal). DB-wide terminal 90, working set 79.
- Classification: terminal **70 CONSISTENT / 9 DIVERGENT / 0 MISSING**. Non-terminal 248 consistent /
  159 divergent — non-terminal divergences are outside the trailing-invoke law (**UNPROVEN** as
  violations). Target resolution always returned one version (`target_stale = 0`).

### The 9 divergent terminal invocations (correction list)

| # | op pk | eav | invoking sv | invoking contract | target sv | target exit contract |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 51 | 29 | 27 admit-registry-asset | registry-asset-admission-receipt.v1 | 36 | registry-admission-carrier.v1 |
| 2 | 567 | 337 | 336 generate-governed-narration | video-narration-asset.v1 | 337 | authorized-narration-generation-request.v1 |
| 3 | 1100 | 591 | 591 provision-capability-artifacts | capability-provisioning-decision.v1 | 597 | provisioning-carrier.v1 |
| 4 | 1142 | 612 | 612 qualify-provider-candidate-completeness | provider-candidate-completeness-receipt.v1 | 621 | provider-candidate-qualification-disposition.v1 |
| 5 | 1209 | 649 | 649 resolve-capability-proof-obligations | capability-proof-obligation-set.v1 | 658 | proof-obligation-carrier.v1 |
| 6 | 1230 | 663 | 663 resolve-estate-dependency-closure | estate-dependency-closure.v1 | 667 | estate-closure-carrier.v1 |
| 7 | 1781 | 111079 | 81069 materialize-capability-embodiment | capability-embodiment-materialization.v1 | 91156 | write-capability-embodiment-greeting.v1 |
| 8 | 1805 | 111095 | 81081 construct-embodiment-plan | capability-embodiment-plan.v1 | 91155 | plan-capability-embodiment-greeting.v1 |
| 9 | 3495 | 111992 | 320 generate-executable-capability-scaffold | executable-capability-scaffold.v1 | 335 | scaffold-derivation-carrier.v1 |

Hand-patch evidence: only 1 of 1,074 live authority envelopes carries an explicit per-operation
`outcomeContractId` — eav 111992 (op 15 = `scaffold-derivation-carrier.v1`), matching the
`repair-generate-executable-capability-scaffold-invoke-return.sql` content. Eavs 111079/111095/111992
and sv definitions 195564/195430/195541/195503 have 0 lineage rows; the `scaffold_composed_capability`
literal `{"kind":"invoke-scenario","scenarioId":...}` with no `outcomeContractId` matches live —
procedure-minted, not traceable declarations. Legacy eavs 29/337/591/612/649/663 carry declared
lineage for their osi members.

Observed law: terminal invoke-scenario equality holds in 70 of 79 working-set cases; the nine rows
above are the counterexamples.

## 6. Deterministic change spec (DB-only; no kernel code)

1. `sql/migrations/declare-scenario-outcome-contract-integrity.sql` + `.commit.sql` — `CREATE OR
   ALTER model.declare_scenario`: for an authority whose terminal operation is `invoke-scenario`,
   the declared outcome contract must equal the invoked scenario's selected exit contract; otherwise
   `51000 SCENARIO_OUTCOME_CONTRACT_DIVERGENCE`, zero writes. Remove the unconditional re-assert for
   that case. Idempotent content-addressed behavior otherwise unchanged.
2. `sql/migrations/declare-scenario-face-corrections.sql` + `.commit.sql` — corrected declarations
   for the nine scenarios in §5, one declaration each, so their faces are declaration-achieved; the
   scenario-320 correction replaces the existing hand-patch.
3. `sql/schema/declare-scenario.sql` — refresh to the installed body so the schema source matches
   the live digest, or mark it superseded by the migration series.
4. Delete `restore-request-capability-from-objective.sql` + `.commit.sql` once (1)–(2) are green and
   the reference commands stay green without it.

### Acceptance tests (formal)

| Input | Expected |
| --- | --- |
| Identical declaration replayed | 0 row deltas (same scenario_version, faces, eav, osi) |
| Terminal invoke-scenario with outcome contract = target selected exit | accepted; faces consistent |
| Terminal invoke-scenario with divergent outcome contract | `SCENARIO_OUTCOME_CONTRACT_DIVERGENCE`, 0 writes |
| Non-terminal invoke-scenario, face changed as declared | new versions/rows as today (non-terminal law UNPROVEN; no refusal introduced) |
| Unresolvable input/outcome contract | `SCENARIO_CONTRACT_NOT_DECLARED`, 0 writes |
| Missing eventAuthority/given/when/then | `SCENARIO_FACES_REQUIRED`, 0 writes |
| After (1)–(2) | classification: 79 terminal consistent / 0 divergent; `request-capability-from-objective` → AVGO 352.81; direct equity invocation green; restore pair absent |

## 7. Reproducing these findings

- Procedure evidence: `sys.sql_modules` digest/length for `OBJECT_ID(N'model.declare_scenario')`.
- Face behavior: declared-document experiments in rolled-back transactions, capturing before/after
  PKs of `scenario_input`, `scenario_event`, `scenario_outcome_contract`, `execution_authority_version`.
- Blast radius: `model.operation_scenario_invocation` joined to `execution_operation` (ordinal),
  `execution_authority_version`, owning `scenario_version`, plus `scenario_outcome_contract` for the
  invoker and the target's selected exit (estate_capability → capability_scenario → scenario_version).
- All scratch queries preserved under `%TEMP%\opencode\e1-*.sql`, `e2-*.sql` on the investigating
  machine; the identities and digests above are the durable record.
