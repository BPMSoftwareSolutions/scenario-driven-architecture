These files close the `conformanceRefs` declared by each pure mechanic in the
semantic definition estate. Before they existed, every declared reference
resolved to nothing, and the meaning of a mechanic was whatever the one
implemented target happened to do.

A vector file is the authority for its mechanic. An implementation conforms when
every vector reproduces its outcome exactly. No target's runtime is the
specification, including the Node one.

## File shape

Each file is named for the reference that declares it, so
`conformance/execution-graph/mechanics/if.v1` is exactly the string the `if`
mechanic carries in `conformanceRefs`, and that string is the suite's `suiteId`.
Each file is a `conformance-suite.v1` suite
([kernel/schemas/conformance-suite.v1.schema.json](../../../kernel/schemas/conformance-suite.v1.schema.json)),
the one shape of every conformance vector document.

| Field | Meaning |
| --- | --- |
| `operation` | `sda-semantic-transformation-evaluator.v1`: every target binds its transformation evaluator to it in `conformance/bindings/<language>.json`. |
| `subject` | The declared `mechanicId`, `meaning` and `authoringNote`, copied from the semantic definition so the file carries the declaration it tests. |
| `comparison` | `json-value` for values; `any` for refusals: a target may refuse however its language does, by throwing or by returning the declared code, but never with an ordinary value. |
| `decisions` | Every ruling made where the declaration alone did not settle a question. Each records the question, the ruling, the rationale, and the evidence that grounded it. |
| `vectors` | The cases. Each step's `input` is `{ expression, scope }` and its `expected` is `{ value }`, the exact result, or `{ refusal }`, the neutral code. |

## Where the rulings came from

A ruling was only made where the declared `meaning` and `authoringNote` left a
question open that two targets would answer differently. Each was grounded by
measuring the retained corpus before deciding, and the measurement is recorded in
the decision's `evidence` field. The recurring shape:

- **Absence is one value.** A missing path segment, a `find` with no match, and
  an absent literal all produce the same absence. A target-specific second empty
  value, such as JavaScript `undefined`, is not portable.
- **Composite operands are refused where the declaration names a scalar.**
  `equals` on two objects is either reference identity or deep structure, and the
  two disagree; reference identity cannot survive a language boundary. Rather
  than pick one and call it "strict", the operand is not admitted.
- **Empty collections are false.** The `if` note already says an empty value is
  false. Every non-JavaScript target reads it that way naturally.

## Running them

The suites run through the one conformance driver, against every target that
binds the evaluator ([docs/testing.md](../../../docs/testing.md)):

```bash
node conformance/run.mjs --target <csharp|node|python|java|go|cpp> [--suite mechanics/]
```

The driver starts the target's bridge once and sends every vector over
newline-delimited JSON; the bridge resolves the evaluator from the target's
bindings and answers each step. Adding a mechanic is a suite file here and,
where a target's evaluator needs it, the mechanic in that evaluator: never a
test file. All six targets reproduce all 231 vectors.

Three declared mechanics have no vectors here. `canonical-json-byte-validation`,
`retained-lineage-authorization` and `canonical-artifact-byte-planning` each
declare in their own authoring note that no embodiment observes them; their
declared form is the contract an embodiment would have to satisfy. `bind-path`
has vectors (`bind-path.v1`) and embodiments in every target.
