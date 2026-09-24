# SideFX protocol layer — review pass 2 and multi-agent execution strategy (2026-09-24)

**Governs:** execution of `docs/sidefx-protocol-layer-implementation-plan-2026-09-24.md` ("the plan"). The plan still owns the design. This document owns who runs which unit, in what order, and under which locks.

**Graded against:** `sfx-embody/docs/sidefx-architecture-decision-rubric.md` (rubric), `sfx-embody/docs/target-architecture.md` (target), `sfx-embody/docs/transistor-model.md` (transistor), ADR-0013 and ADR-0015, and the builder rule of 2026-09-23: *evidence must not use the same port as the outcome or experience*. Each finding names the rule it depends on. This pass is an agent proposal until the builder accepts it.

---

## 1. Review findings (amendments to fold into the plan)

The plan and its first review are sound on sequencing, altitude axes, and two-tier identity. The four findings below change the work. The five after them tighten it.

### Changes the work

**R1 — The Phase 2 publish script is new estate code.** *(target: "the only code that may remain"; transistor §1)*
Plan §5 Phase 2 lists `publish-protocol-dictionary.mjs` under layer **E**. The estate is rows plus the three boot mechanics, and a publish script is none of those.
- **Smallest alternative:** invoke the declared read (`sfx capability invoke read-protocol-dictionary --json`) and record its output and digest as the published artifact. No new code.
- **If a script is truly needed:** it is consumer build plumbing (layer **C**) and follows the existing precedent `sfx-platform/scripts/publish-circuit-presentation.mjs:1-14`. It is not estate code.

**R2 — One decoder per language, and it is a resolver.** *(ADR-0013 makes serialization resolver-only; transistor §1; trace review G14)*
Read literally, Phase 3's H and C rows create up to four decoders: the host parser branch, the bridge, the website server and the browser.
- Framing and decoding exist once per language, in `languages/<lang>`, and are proven by the shared vectors.
- The host (`services/sda-api`), the Fractal Lab bridge and the website import the Node resolver. None of them implements framing, and the browser bundles the same module.
- The host change is limited to an import plus dispatch, so G14 grows by one call site. Record that.

**R3 — `glyph`, `cls`, `text` and `observationKey` are made by hand-written observer code. Moving them to consumers only moves the defect.** *(transistor §1; plan §7 non-goal "observer home must be decided")*
- These members are not on the kernel lane. `sfx-embody/demo/dispatch-pair/observe-server.mjs:61-195` builds them (`glyphFor`, `observationKey` at :179).
- That code duplicates the declared display projection (`declare-observation-display-projection.sql`), whose `display.entry` already rides the lane.
- The plan's Phase 1 C row, "move `glyph/cls/text` derivation consumer-side", would copy that hand code into Fractal Lab or the website.
- **Correction:** consumers render the declared `display.entry`, and the observer's own members are dropped. Every Phase 1 **O** edit waits for **D6**, because editing the observer where it sits makes the defect bigger.
- Removing the kernel's own `display` object (9.63% of bytes) is admissible only if consumers evaluate the declared transformation with the SDA Node evaluator. Until then, keep it on the wire: **Defer**, with trigger "a consumer evaluates the declared display transformation".

**R4 — Phase 0 has no target to grade against.** *(rubric §1 scope anchor, §4 necessity, §5 "do not invent numerical targets"; trace review G6)*
Phase 0 continues "only if none delivers the target", but no target is stated anywhere.
- The only failure observed today is R1 truncation, where the size of evidence members drops experience keys. The G8 fix below addresses it.
- Throughput and latency of live visualization are unmeasured.
- **Proposal:** Phase 0 records the baseline, and the builder then sets the target. Without one, Phases 2–4 default to **Defer**, with trigger "a named capability's live trace exceeds the builder target for bytes per second or observer latency".
- **Scope anchor:** the equity live trace (website plus Fractal Lab), with `hello` as the second capability for rubric observation 3.

### Tightens the work

**R5 — G8 is not an alternative. The builder has already ordered it, and its removal half is rows only.** *(builder rule 2026-09-23; trace review §14.4)*
- `providerEvidence` and `shapes` are rows in the telemetry authority (`extend-observation-failure-testimony.sql:57`). Its contract requires the `providerEvidence` key (`:65`), so the member becomes `[]` or the contract is amended in the same migration.
- The host already strips these members from the lane (`sda-api-v1.authority.json:55-58`). The bytes still cost on the kernel's stderr hop and on the 8787 hop.
- Consequence already accepted: API runs keep no evidence content until the evidence port lands.
- A4 therefore becomes the first migration of Phase 1. M2 becomes a before/after measurement of that migration, not a projection.

**R6 — The dedupe must keep `cellExecutionId`.** *(host authority)*
`cellExecutionId` is a preserved host key (`sda-api-v1.authority.json:41`) and `occurrenceId` is not. Phase 1 drops `occurrenceId` from the allowlist. Before it does:
- re-verify that both still carry the same value after `a55fa92` and `5431324`;
- confirm no consumer reads `occurrenceId` (inventory W0.3).

**R7 — G2 closure is owed regardless of this plan. Start it now; don't wait for it to gate Phase 3.** *(transistor §1 "one canonical semantic authority identity"; §5 digest parity)*
Corrected by W0.4. Python does **not** expand the locator. It already expands only at realization, and `runtime_configuration.py:25` is only a default constant.

The C# and Node boots expand before compile:
- C#: `InvocationBoot.cs:129` → `CredentialRealization.cs:184-210`
- Node: `invocation-boot.mjs:147-150` and `command-carrier.mjs:467-470`

Measured today, one declaration on one host yields **three digests**, one per language. The causes:
- Node and C# expand the locator; Python does not.
- Node resolves `%LOCALAPPDATA%` through `os.homedir()`, while C# reads the environment variable.
- Node's `normalizer.js:3` sorts with an unpinned `localeCompare`, so the host OS locale changes the digest.
- Python's `_sorted_strings` uses collation order rather than ordinal order.

The expanded locator also changes `authorityDigest`, because `sha256(sources)` includes `interfaceAuthority`. So excluding members from normalization cannot close G2.

**U3 fix, option (a):**
- Keep the declared locator in the canonical graph and expand only at realization. This deletes the boot expansion in C# and Node.
- Move Node's `locatorBindings` into the effect context.
- Pin Node's normalizer to root collation (`"und"`).
- Make Python's string-array sort ordinal (a transistor §5 parity defect).

Simulated, the fix changes no recorded conformance digest. It re-baselines only the eight capabilities whose declared bindings carry a host-rooted locator.

**R8 — Phase 2's entry gate omits D5.** *(rubric §4)*
Without a codec, a dictionary has no reader. Add "D5 = proceed" to the Phase 2 entry gate.

**R9 — The scalar-type vector must state the rules for top-level and nested values.** *(transistor §5)*
- Python's `_scalar_member` admits `bool` only because `bool` subclasses `int` (`observation.py:31-32`), and its `_nested_scalar_member` admits `bool` on purpose (`:35-36`).
- C# rejects `bool` at the top level (`KernelObservation.cs:37`).
- The shared vector covers `true` at the top level and nested, and states which values each position admits.

---

## 2. Operating model

### 2.1 Roles

| Role | Agent type / model | Writes | Never |
| --- | --- | --- | --- |
| **Orchestrator** (main session) | — | commits, kernel release, gate records | writes resolver code itself when a lane owns it |
| **Researcher** | `Explore` (sonnet) | nothing (returns findings) | edits |
| **Measurer** | `general-purpose` (sonnet) | scratchpad only; the capture fixture under `conformance/corpus/performance/` | repo code; the kernel switch |
| **Vector author** | `general-purpose` (inherit) | `conformance/`, `kernel/schemas/` (authored, non-executable) | `languages/` |
| **Language agent** ×3 (C#, Node, Python) | `general-purpose` (inherit) | only its `languages/<lang>/` tree | other language trees, vectors, git |
| **Estate author** | `general-purpose` (inherit) | `sfx-embody/sql/migrations/` pairs (ROLLBACK verify, then `.commit.sql`) | SDA; estate `src/` |
| **Consumer agent** | `general-purpose` (inherit) | one consumer repo, in its own worktree | framing/decoding code (R2); presentation derivation (R3) |
| **Verifier** | `general-purpose` (inherit), fresh context | nothing but a findings report | code it is judging (it never authored that unit) |

### 2.2 Single-writer resources (locks)

| Resource | Sole writer | Why |
| --- | --- | --- |
| Estate database `sidefx` | Estate author, one migration at a time | Migrations are content-addressed and ordered. Concurrent ROLLBACK verifies can see each other. |
| Installed kernel and `sfx-embody/sfx.config.json` | Orchestrator (release step) | One machine-wide switch. Every capture and proof reads it. Precedent: `462f48a`. |
| Live equity provider (credentials in the vault) | Measurer (W0.1), then the verifier for invocation proofs | Capture once. Every other measurement reads the content-addressed file. |
| `sfx-platform` working tree | Nobody | It holds uncommitted builder work (`README.md`, `docs/*`, `scripts/flow-*.ts`). Consumer agents use a `git worktree` of it. |
| Port 8787 | Nobody | It is contested (`subscriber.mjs:17`). Measurement replays run the observer on another port. |
| `main` in each repo | Orchestrator | Agents never commit. One unit is one commit, and one migration is one commit. |

### 2.3 Unit protocol (every code unit)

A **unit** is a set of changes that must land together (target, "Execution protocol").

1. **Vector first.** The vector author commits nothing but the shared vectors and schema to the unit's worktree. Vectors are the specification ("no target's runtime is the specification, including the Node one").
2. **Three language agents in parallel** in the same unit worktree, each confined to its own directory, so no two agents edit the same file. Each runs its own native suite: `dotnet test`, `pytest` or `node --test`.
3. **Verifier.** A fresh-context verifier runs every command in plan §8, checks the diff against the law pack (§4 below), and reports. On failure the unit goes back to the language agent that owns the failing part, with the report.
4. **Orchestrator commit**, then the **release**, if the unit touches the kernel: build, install, switch, record the digest, keep the previous kernel for rollback.
5. **Invocation proof.** `sfx capability observe resolve-equity-market-price-evidence --input QQQ --trace`, which is how the unit is proven (target: "Invocation is the unit's proof"). `--trace` applies only to `observe`; `invoke --trace` exits 2 with `OPTION_NOT_APPLICABLE`, per `KernelEntry.cs:372`.

Estate-only units skip steps 1–2 and replace them with the migration pair plus the ROLLBACK self-test counts.

---

## 3. Waves

```text
W0.1 capture ──┬─ W0.2 measure M1–M6 ─────────────┐
               ├─ W0.3 member-reader inventory ─┐  │
               ├─ W0.4 G2 locus + fix design ───┼──┼─ U3 G2 closure (3-lang) ─┐
               └─ W0.5 D6 observer brief ───────┼──┤                          │
                                                ▼  ▼                          │
                                   U1 estate allowlist (G8 + dedupe)          │
                                   U2 kernel filter parity (3-lang)           │
                                                │                             │
                                   Phase 0 disposition → BUILDER: target / D5 │
                                                │                             │
                              stop ◄────────────┤ proceed                     │
                                                ▼                             │
                                   U4 protocol dictionary (D3) ◄─────────────┘ gate: G2 closed
                                                ▼
                                   U5 frame spec + vectors → 3-lang codec
                                                ▼
                                   U6 consumers: host · website · bridge (D6)
                                                ▼
                                   U7 pin / prove / offline bundle
```

### Wave 0 — baseline and research (read-only; start now)

| ID | Agent | Task | Done when |
| --- | --- | --- | --- |
| W0.1 | Measurer | One post-shape `--trace` equity capture on the installed kernel `a2cf7f55…`, plus one `hello` capture. Gzip them with sha256 and metadata next to `equity-observation.v1` (precedent `conformance/corpus/performance/`). Records M1. | Both fixtures and metadata written, with the command recorded. **Everything else in Wave 0 and Wave 1 waits for this.** |
| W0.2 | Measurer | M2–M5 on the W0.1 fixtures. Frame-byte rows are a **forecast** from a sizing model kept in the scratchpad, labelled as such (rubric §5: keep forecasts separate from measurements); real frame numbers come at Phase 3. M5 replays the fixture through the observer demo on a free port. Writes the M6 per-hop recommendation. | A table with every representation, round-trip digest equality, and per-hop bytes and latency |
| W0.3 | Researcher | For each member Phase 1 removes (G8 evidence members, `shapes`, `occurrenceId`, observer `glyph/cls/text/observationKey`), list every reader across the SDA host, `sfx-platform` (`contracts/sda-api.ts`, `live-run.tsx`), `fractal-lab`, `fractal-lab-providers` and the observer demo. | Each member marked safe to remove, or listed with the readers that must change in the same unit |
| W0.4 | Researcher | Exactly where host-expanded configuration enters `canonicalGraphDigest` in C#, Node and Python. The smallest fix (expand at provider resolution, or exclude from normalization). The cross-host vector (same capability under two `LOCALAPPDATA` values gives one digest). Every recorded digest the fix invalidates. | Fix design plus a draft vector plus the re-baseline list |
| W0.5 | Researcher | D6 brief: classify `sfx.ps1`, `observe-server.mjs`, the bridge and `subscriber.mjs` as resolver (0) or declared (1), and give the SDA home each (0) part would move to. | A one-page classification with a recommended home |

**Output:** the Phase 0 disposition (A1–A7 with M1–M6), appended to the plan's evidence section. That gives the builder numbers for R4.

### Wave 1 — Phase 1 plus G2 (starts once W0.1 and W0.3 are done; does not wait for D5)

| Unit | Lanes in parallel | Content | Proof |
| --- | --- | --- | --- |
| **U1** estate allowlist | Estate author; a consumer agent only if W0.3 found readers | Migration pair: evidence members become `[]` and `shapes` is removed (R5); `occurrenceId` leaves `observationFields` (R6); self-test counts. Consumer edits land in the same unit. | Equity `--trace` on the current kernel; lane bytes against the W0.1 baseline (M2, M3); host plus the three kernel suites green |
| **U2** kernel filter parity | Vector author, then C#, Node and Python agents, then the verifier | Canonical scalar-type set (R9); Node and Python shape and budget parity (`command-carrier.mjs:274-296`) | Unit protocol §2.3; release; invocation |
| **U3** G2 closure | Vector author (the cross-host vector from W0.4), then three language agents, then the verifier; **its own worktree** (it overlaps U2 in `command-carrier.mjs`) | The W0.4 fix plus the digest re-baseline | Cross-host vector green in all three languages; release **after** U2, rebased onto it |

U1 and U2 run at the same time because rows and resolver code do not share files. U3 runs alongside them in a separate worktree, and its release waits in line behind U2's.

**Gate: builder target and D5.** If the target is met after Wave 1, stop. Phase 1 closes with rubric observations 1–3, and Phases 2–4 are recorded as **Defer** with the R4 trigger.

### Waves 2–4 — only if D5 = proceed

| Unit | Entry gate | Lanes | Note |
| --- | --- | --- | --- |
| **U4** protocol dictionary | D5; D3 ratified; altitude axes (§1.1) | Estate author, then the verifier | Global vocabulary only. A lifecycle guard refuses to reassign a wire ID. Published by invoking the declared read (R1). |
| **U5** frame codec | U3 released; U4 installed | Vector author (frame spec as a schema plus vectors: preamble, frames, malformed input, wrong digest), then three language agents, then the verifier | Resolver bodies only (R2). M4 and M5 are re-measured on real frames, replacing the W0.2 forecasts. |
| **U6** consumers | U5 released | One consumer agent per repo, in parallel: host (import plus dispatch), website server, and bridge (**also needs D6**) | Each imports the Node resolver and never re-implements it (R2); one verifier covers all three |
| **U7** pin, prove, offline bundle | U6 | Consumer agents, then the verifier | Frame-rendered and JSON-rendered states identical on both consumer stacks; an archived bundle decodes with no estate access |

Phases 5 and 6 are **not scheduled**. Their triggers stay as in the plan.

---

## 4. Brief every agent receives

```text
LAW PACK (read before any edit):
  docs/decisions/0013-…, 0015-…; sfx-embody/docs/{sidefx-architecture-decision-rubric,
  target-architecture,transistor-model}.md; this strategy §1 (R1–R9).
  Executable behaviour is resolver (0) in languages/<lang> or declared (1) in rows.
  No third place. No new code in the estate, the host, the observer or consumers
  unless this brief names it.
UNIT: <id> — <one-line content>          WORKTREE: <path>
YOU MAY WRITE: <exact paths>             YOU MAY NOT: git commit, kernel switch,
                                          migration .commit.sql (unless estate
                                          author), port 8787, sfx-platform main tree
INPUTS: <vectors / fixtures / W0 findings, by path>
DONE WHEN: <native suite command> green + <unit-specific assertion>
REPORT: files changed; commands run with pass counts; anything you could not do
        and why; any place the law pack and the task conflicted (stop there,
        do not improvise).
```

---

## 5. Decisions

| # | Owner | Status |
| --- | --- | --- |
| Target, and D5 | **Builder** | **Answered 2026-09-24: stop after Phase 1.** Phases 2–4 defer with the plan §10.4 trigger; no numeric target is set |
| D6 observer home | **Builder** | **Answered 2026-09-24: keep the 8787 observer demo.** No deletion, no Phase 1 observer edits; `observationKey` stays; the observer's hand-written members remain a recorded defect |
| D3 allocator | **Builder** ratifies | Deferred with U4 (D5). Proposal unchanged: the estate dictionary is the allocation authority, append-only rows, a guard trigger refusing reassignment, binding by semantic address plus version |
| D1 first hop | Follows from M6 | Recorded in the Phase 0 disposition; M6 per hop settled (kernel→host JSON, host→consumer A1 if remote, observer hop no protocol work) |
| D4 language scope | Determined by the law | C#, Node and Python. Java, Go and C++ are not supported runtimes yet (transistor §9.1). |
| D7 G2 scope | Follows from W0.4 | Carried out as U3 |
| D2 name | Cosmetic | Record when U4 lands |
| Wave 1 go | **Builder** | **Authorized 2026-09-24:** live `sidefx` migration, two kernel switches with rollback kept, commits to SDA and sfx-embody |
