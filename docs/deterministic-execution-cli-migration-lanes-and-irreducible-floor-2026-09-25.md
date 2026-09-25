# CLI-1..CLI-4 SEJ migration: lane plan and resolver floor

**Status:** Proposed. Evidence pinned at `c80ddc2`. No kernel code changed.

**Scope:** the agent lanes required to move every reducible CLI-1..CLI-4 mechanic into semantic
executable JSON, and verifiable evidence for the remainder that cannot be declared. Companion to
`docs/deterministic-execution-cli-transformation-inventory-2026-09-25.md`.

---

## 1. Work units

Each unit follows the repository unit protocol: authority/vector author → language lanes on disjoint
trees → fresh verifier → orchestrator commit → release → invocation proof.

| Unit | Content | Depends on |
| --- | --- | --- |
| U1 | CLI-3 decisions into the contract's declared `resolution`: option applicability (T4), presentation/reader/reading selection (T5); corpus vectors | — |
| U2 | `bind-path` embodiment: vectors are authored; each evaluator adds the mechanic; vector runner proves all targets | — |
| U3 | CLI-4: reader input (T6b), testimony request (T7b), input binding (T7), execution request assembly (T8) into declared expressions; corpus vectors | U1, U2 |
| U4 | CLI configuration read (T6): consume `capability-interface-authority.v1`; retire the record-scan fallback | U3 |
| U5 | Estate rows: install the updated CLI contract document (resolution, schemas) and any new resolution authority/bundle; rows-only change | U1, U3 |

**Status 2026-09-25:** U1/U3 authority JSON authored and verified: `command-pipeline.sej.v1.json`
(6 transformations: admission, presentation/reader/reading resolution, request assembly,
selection; 32 vectors) and `command-binding.sej.v1.json` (4 transformations: input binding, reader
input, testimony request, execution request; 42 vectors); both schema-admitted and evaluated
through the real evaluator; binding digests re-pinned. Recorded limit: multi-segment dotted mapping
paths and dotted `fields` defaults refuse `DOTTED_PATH_NOT_EXPRESSIBLE` because `bind-path`'s
declared `path` argument is literal-text and no split/substring op exists. The fix is a decision:
make `bind-path` accept a path expression (mechanic + vectors + three embodiments) or compile each
declared mapping into a static expression at admission. U2 complete across Node/C#/Python.

## 2. Agent count

| Role | Count | Notes |
| --- | ---: | --- |
| Orchestrator | 1 | selects units, commits, releases, runs invocation proof |
| Authority/vector author | 1 | authors the SEJ authorities, bundles, corpus vectors, and estate row content |
| Language owners | 3 | Node, C#, Python: consume the authority, implement `bind-path`, delete adjudication/DTO bodies, run suites and corpus |
| Fresh verifier | 1 per unit (3–4 sessions) | recomputes corpus outcomes and cross-target equality; never the candidate's oracle |

**Spin up 6 agents**: orchestrator, authority author, three language owners, verifier role. Run
U1 → U2 → U3 → U4 in sequence; the language owners are reused across units because U2/U3 touch the
same evaluator and carrier files in each language. If U1 and U2 must overlap, add one fresh verifier
session per unit (8 sessions total).

Fan out by language, not by unit: the authority is frozen before the language lanes start, and each
language has one owner to avoid write collisions. Rows-only estate changes (U5) stay with the
authority author (R2: rows-only authority change → estate author).

---

## 3. The resolver floor (corrected)

An earlier version of this section classified the database read, the ground read, physical effects,
and the schema engine as language-resolver irreducibles. **That was wrong**: those are provider
dependencies, and provider selection, configuration, and contracts are declared authority. The
distinction:

- A **provider** is a dependency. Which provider is selected, how it is configured, and what contract
  it satisfies are declared; the provider implementation is a package or driver the resolver loads.
  Different languages may embody the same declared contract with different providers.
- A **resolver semantic** is what cannot move out even as a declared provider dependency: the host
  entry/stream boundary, the interpreter and dispatch the declarations run on, and the mechanical
  loading of the selected dependency.

Corrected classification:

| # | Surface | Class | Evidence |
| --- | --- | --- | --- |
| I1 | Process entry; argv, env, stdin/stdout | **RESOLVER FLOOR** — host boundary | Node `entry.mjs:491,501` (`process.argv`, `runKernelEntry`); C# `KernelEntry.cs:161` (`Main(string[] args)`), `CommandCarrier.cs:47` (stdin bytes); Python `entry.py:724,732` (`def main`, `sys.argv[1:]`) |
| I5 | SEJ interpretation and provider dispatch | **RESOLVER FLOOR** — the resolver itself | Node `semantic-transformation-evaluator.mjs:336-438` (`switch (expression.op)`); C# `SemanticTransformationEngine.cs:49,61` (`Evaluate`, `EvaluateCore`); Python `semantic_transformation_evaluator.py:344,357` (`evaluate`, `_evaluate`) |
| I6 | Provider/dependency binding (load and invoke the selected provider) | **RESOLVER BINDING** — mechanical, no semantics | Node `node-mechanic-registry-loader.mjs:20-53`; the per-language registry loaders |
| I2 | Database read and pinned session | **PROVIDER-RESOLVED** — read ids, statements, result mappings, and session policy are declared rows; the driver is a dependency | Node `data-access.mjs:15`; C# `DataAccess.cs:21`; Python `data_access.py:23` |
| I2e | Statement and ground-read policy | **DECLARED POLICY** — governs provider reads; not a language semantic | `governance/statement-authority.policy.v1.json` (enumerated ground statements) |
| I3 | Physical effects (HTTP, filesystem, process, vault, clock, identity) | **PROVIDER-RESOLVED** — declared ports select providers; the effect implementation is a dependency | `platform-effect-mechanics.authority.v1.json` (26 `nativeFloor: true` selections); Node `native-mechanic-primitives.mjs`; Python `governed_effect_ports.py` |
| I4 | Schema admission | **PROVIDER-RESOLVED** — the declared mechanic `evaluate-bounded-schema`; the engine is a dependency | Node Ajv in `cli-invocation-contract.mjs:74-86`; C# `JsonSchemaContractValidator.cs`; Python `core.py` (`JsonSchemaContractValidator`) |

What this means for the migration: I2, I2e, I3, and I4 are **extraction targets**, not floors. The
CLI lanes consume declared providers through declared contracts; the resolver keeps only I1, I5, and
the thin I6 binding. A language that cannot load the selected provider refuses; it does not
reimplement the provider's semantics.

The mistake is recorded rather than silently edited. The wrong criterion was "cannot be declared";
the right question is "can this move out of the resolver into a declared provider dependency?" For
I2–I4 the answer is yes; for I1/I5/I6 the resolver is the dependency boundary itself.

**Not irreducible** (already specified; see the inventory): `bind-path` (declared, vectors authored;
needs a small native body per language like `path`), option applicability, presentation/reader/
reading selection, reader input, testimony request, execution request assembly, and every DTO
builder — all expressible with the pure mechanics or specified contracts.

---

## 4. Verification rule per lane

1. The authority author freezes the expression/bundle digests and the corpus before language work.
2. Each language owner runs its native suite plus the shared corpus; outcomes must be identical.
3. A fresh verifier recomputes corpus outcomes and cross-target equality independently, with no
   access to candidate-authored expected values; a changed candidate needs new evidence.
4. The orchestrator commits only on the verifier's pass and records the ledger reduction.
