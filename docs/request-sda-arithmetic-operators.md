# Request — add pure integer arithmetic mechanics to SEJ

Cross-language request for the five arithmetic primitives the dungeon decisions need.
Date: 2026-10-20. Status: implemented in the kernel worktree; live-estate installation remains an estate turn.
Owners: SDA language maintainers. C# is the live kernel that unblocks acceptance; Node and Python complete
the three-language obligation; Go, Java and C++ carry the same vectors in their existing evaluator suites.

## 1. Evidence

The live database holds 194 selected `MECHANIC` objects and none is arithmetic (runs `9cb9fea7` and
`78ed80a6`; also recorded in `sfx-embody/docs/projects/Transfer of Agency/plan-28-dungeon-capabilities.md`
§G1). The only comparison is `greater-than`. The repository authority before this change declared 36
semantic-value mechanics; the transformation schema admitted no `add`, `subtract`, `multiply`, `divide`
or `modulo`.

A direct probe of the Node evaluator refused all five operations with
`MISSING_SDA_PLATFORM_CAPABILITY`, while `greater-than` returned a value. The C#, Python, Go, Java and C++
evaluators had the same closed switch. This is a vocabulary gap, not a host-language limitation: every
runtime can add integers; SEJ could not express the addition.

The dungeon plan already records the consequence: R1–R9 cannot be declared as transformations and are
bound to the declared-read provider in the interim. This request closes the arithmetic part of that gap.

## 2. Scope

In scope: five pure, deterministic integer mechanics.

| Mechanic | Meaning | Input | Outcome |
| --- | --- | --- | --- |
| `add` | exact integer sum | two safe-integer operands | safe integer |
| `subtract` | exact integer difference | two safe-integer operands | safe integer |
| `multiply` | exact integer product | two safe-integer operands | safe integer |
| `divide` | integer quotient truncated toward zero | two safe-integer operands, non-zero divisor | safe integer |
| `modulo` | integer remainder with the dividend's sign | two safe-integer operands, non-zero divisor | safe integer |

Out of scope, because they are derivable or belong to the graph:

- `less-than` is `greater-than` with the operands swapped;
- `less-or-equal` and `greater-or-equal` are `if` over `greater-than` and `equals`;
- `min`, `max` and `abs` are `if` compositions (with `subtract` for `abs`);
- `range` and `reduce` are iteration, and the execution graph already declares `for-each` and bounded
  `recurrence`. R1's state chain is a recurrence; the request does not add a second fold mechanism to SEJ.

## 3. Semantics

The conformance vectors are the authority. The rulings they pin:

- **Operands and results are safe integers.** An operand must be an integral JSON number in
  `[-(2^53-1), 2^53-1]`. A fractional, non-finite, non-number or absent operand is refused with
  `OPERAND_NOT_INTEGER`; an integral operand outside the safe range is refused with
  `OPERAND_NOT_SAFE_INTEGER`. A result outside the range is refused with `INTEGER_OVERFLOW`; it is never
  wrapped, rounded or saturated.
- **Division truncates toward zero.** `7/2 = 3`, `-7/2 = -3`, `-7/-2 = 3`. A zero divisor is refused with
  `DIVISION_BY_ZERO`.
- **Modulo has the dividend's sign.** `7%2 = 1`, `-7%2 = -1`, `7%-2 = 1`, `-7%-2 = -1`, and
  `left = truncate(left/right)*right + remainder`. A zero divisor is refused with `MODULO_BY_ZERO`.

These rules keep JavaScript/C#/Go/Java `%` and Python `%` from disagreeing on negative operands. The safe
integer domain matches the existing transformation-program value admission.

## 4. Declared identity and files

- `kernel/semantic-authority/consumer/semantic-value-mechanics.authority.v1.json` now declares the five
  mechanics (authority version `1.1.0`; canonical authority digest
  `sha256:645d988c3690dcea03f487784101c65908f5ec5079e315ca9c58ec2e11d160bf`).
- `kernel/schemas/semantic-transformation-authority.schema.json` admits the five `op` values.
- `kernel/schemas/semantic-transformation-profile.v1.schema.json` admits the five profile operation names.
- `kernel/semantic-authority/consumer/sej-pure-profile.v2.json` is the arithmetic-enabled pure profile
  (`profileId: sej-pure.v2`; raw-byte digest
  `sha256:bd5748e32cbfb6536253ab8e772ec2dabbd0693b957f87ed15425b42c714695f`). The pinned
  `sej-pure-profile.v1.json` and its bundles are unchanged; existing evidence stays at its prior revision.
- The six mechanic registries now pin the new mechanic authority digest.
- `conformance/execution-graph/mechanics/{add,subtract,multiply,divide,modulo}.v1` are the vectors.

## 5. Per-language implementation

| Target | Evaluator | Program admission |
| --- | --- | --- |
| C# | `SemanticTransformationEngine.IntegerArithmetic` | `SemanticTransformationProgram.Supported` |
| Node/TypeScript | `sfxIntegerArithmetic` | `semantic-transformation-program.mjs` supported set |
| Python | `_integer_arithmetic` | `semantic_transformation_program.py` `SUPPORTED` |
| Go | `transformIntegerArithmetic` | `transformation_program.go` supported set |
| Java | `integerArithmetic` | `SemanticTransformationProgram.SUPPORTED` |
| C++ | `integer_arithmetic` | graph evaluator; no program loader |

C# uses `System.Numerics.BigInteger`, Node uses `BigInt`, Python uses arbitrary precision integers, Go uses
`math/big`, Java uses `BigInteger`, and C++ checks the product before multiplying into `int64_t`; all then
enforce the safe result range. Kotlin and Swift are presentation-only in this repository and have no SEJ
evaluator, so they are not targets of this request.

## 6. Conformance evidence

The shared runner is `conformance/execution-graph/run-mechanic-conformance.mjs`.

| Target | Vectors | Arithmetic failures | Note |
| --- | ---: | ---: | --- |
| Node | 231/231 | 0 | all mechanics conformant |
| Python | 231/231 | 0 | all mechanics conformant |
| C# | 231/231 | 0 | all mechanics conformant |
| Go | 224/231 | 0 | 7 pre-existing `bind-path` vectors; arithmetic conformant |
| Java | 224/231 | 0 | 7 pre-existing `bind-path` vectors; arithmetic conformant |
| C++ | 224/231 | 0 | 7 pre-existing `bind-path` vectors; arithmetic conformant |

A separate exact-code probe checked all 28 refusal vectors per target; every target returned the declared
`notAdmitted` code with zero failures.

Native suites run after the change:

- Node evaluator conformance plus `sej-acceptance` (147 tests), including an LCG step through the production
  program loader on `sej-pure.v2`.
- Python conformance: 964 passed.
- C# `SejAcceptanceTests`: 6 passed; `SemanticTransformationEngineTests`: 1 passed.
- Go `go test ./platform ./conformance -count=1`: both packages passed.
- Java `SejConformanceSuite`: 214 passed; `ConformanceSuite consumer`: 53 passed.
- C++ `scenario_kernel_cpp_execution_graph_test`: 70 passed.

The C++ vector host was built with the repository's MSBuild project; the C++ graph test was run against the
repository root.

## 7. Estate turn

This repository change declares and embodies the mechanics. It does not install them in the live database.
The live authority still holds the prior 36-mechanic revision until the estate applies the corresponding
`model.put_semantic_definition` / migration turn in `sfx-embody`, re-mints the authority digest, and points
the dungeon capabilities at the arithmetic-enabled profile. The dungeon's R1–R9 flights remain the
estate's work; no game identity is referenced by runtime code here.

## 8. Exit criteria

1. Every new vector passes in C#, Node, Python, Go, Java and C++.
2. Refusals return the declared codes, not substitute values.
3. The authority and profile validate against their schemas.
4. The six registries pin the new authority digest.
5. The three-language obligation (C#, Node, Python) is green, and Go/Java/C++ keep their existing suites
   green.
6. The live-estate install is recorded as a separate estate turn; the old `sej-pure.v1` bundles remain
   valid.
