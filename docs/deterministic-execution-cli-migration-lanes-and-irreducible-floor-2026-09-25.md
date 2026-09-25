# CLI-1..CLI-4 SEJ migration: lane plan and irreducible floor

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

## 3. Irreducible floor (cannot be declared)

Every item below is evidence-backed at `c80ddc2`. The common law: the declared transformation engine
receives a materialized scope of values and returns a value; it has no ambient access to the host.
Anything that acquires host state or physically acts is a resolver primitive, not a declaration.

| # | Floor mechanic | Why not declarable | Node | C# | Python |
| --- | --- | --- | --- | --- | --- |
| I1 | Process entry; argv, env, stdin/stdout | The evaluator receives a scope; no declared op reads the host process. The pure mechanic corpus contains no host-input op. | `languages/typescript/src/kernel/bootstrap/entry.mjs:491,501` (`process.argv`, `runKernelEntry`) | `languages/csharp/src/ScenarioKernel/bootstrap/KernelEntry.cs:161` (`Main(string[] args)`); `CommandCarrier.cs:47` (stdin bytes) | `languages/python/src/scenario_kernel/kernel/bootstrap/entry.py:724,732` (`def main`, `sys.argv[1:]`) |
| I2 | Database ground read and pinned read session | Circular: the declaration that governs reads is itself fetched by a fixed statement. If the ground read were declared, discovering that declaration would require already being able to read the database. | `languages/typescript/src/kernel/bootstrap/data-access.mjs:15` (`SELECT co.byte_length`) | `languages/csharp/src/ScenarioKernel/bootstrap/DataAccess.cs:21` | `languages/python/src/scenario_kernel/kernel/bootstrap/data_access.py:23` |
| I2e | Ground-read justification (policy evidence) | Enumerated authority, not code habit | `governance/statement-authority.policy.v1.json` (`node-boot-authority-ground-read`, `python-boot-authority-ground-read`, `csharp-boot-authority-ground-read`) | same | same |
| I3 | Physical effects (HTTP, filesystem, process, vault, clock, identity) | Declarations select effects; the effect itself is a host primitive. The declared platform-effect authority marks the floor. | `languages/typescript/runtimes/node/native-mechanic-primitives.mjs` (`now`, `randomId`, `fetch`) | `platform-effect-mechanics.authority.v1.json` — 26 `"nativeFloor": true` entries, embodied per target | same authority; `governed_effect_ports.py` |
| I4 | Schema admission engine | The engine that admits declarations cannot be selected by a declaration without circularity: it must run before any declaration can be read. | `languages/typescript/src/kernel/bootstrap/cli-invocation-contract.mjs:74-86` (Ajv 2020 compile/admit) | `languages/csharp/src/ScenarioKernel.Adapters/Consumer/JsonSchemaContractValidator.cs` | `languages/python/src/scenario_kernel/adapters/core.py` (`JsonSchemaContractValidator`, `_matches_schema`) |
| I5 | Transformation interpreter dispatch | The resolver body that interprets SEJ is the definition of the resolver; it is the one hand-authored executable surface. | `languages/typescript/runtimes/node/semantic-transformation-evaluator.mjs:336-438` (`switch (expression.op)`) | `languages/csharp/src/ScenarioKernel.Adapters/Consumer/SemanticTransformationEngine.cs:49,61` (`Evaluate`, `EvaluateCore`) | `languages/python/src/scenario_kernel/adapters/semantic_transformation_evaluator.py:344,357` (`evaluate`, `_evaluate`) |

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
