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
mechanic carries in `conformanceRefs`. The content is JSON.

| Field | Meaning |
| --- | --- |
| `mechanicId` | The declared operation. |
| `meaning`, `authoringNote` | Copied from the semantic definition, so the file carries the declaration it tests. |
| `decisions` | Every ruling made where the declaration alone did not settle a question. Each records the question, the ruling, the rationale, and the evidence that grounded it. |
| `vectors` | The cases. Each has `expression`, `scope`, and an `outcome`. |

An `outcome` is either `value`, the exact result, or `notAdmitted`, a neutral
code. A target may surface a refusal however its language does — by throwing, or
by returning the code — but it may not return an ordinary value in its place.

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

```bash
node conformance/execution-graph/run-mechanic-conformance.mjs <evaluator> [export]
```

The evaluator is called as `evaluate(expression, scope)`. The runner reports
vectors passed, vectors failed, and which mechanics are conformant.

The target evaluators all answer the same vectors:

| Target | Evaluator | Runner invocation |
| --- | --- | --- |
| Node | `languages/typescript/runtimes/node/semantic-transformation-evaluator.mjs` | `node conformance/execution-graph/run-mechanic-conformance.mjs languages/typescript/runtimes/node/semantic-transformation-evaluator.mjs` |
| Python | `languages/python/src/scenario_kernel/adapters/semantic_transformation_evaluator.py` | `node conformance/execution-graph/run-mechanic-conformance.mjs conformance/execution-graph/python-mechanic-evaluator-bridge.mjs` |
| C# | `languages/csharp/src/ScenarioKernel.Adapters/Consumer/SemanticTransformationEngine.cs` via `languages/csharp/conformance/mechanic-vector-host` | `node conformance/execution-graph/run-mechanic-conformance.mjs conformance/execution-graph/csharp-mechanic-evaluator-bridge.mjs` |
| Java | `languages/java/src/main/java/scenario/kernel/adapters/SemanticTransformationEngine.java` via `languages/java/conformance/mechanic-vector-host` | `node conformance/execution-graph/run-mechanic-conformance.mjs conformance/execution-graph/java-mechanic-evaluator-bridge.mjs` |
| Go | `languages/go/platform/platform.go` via `languages/go/conformance/mechanic-vector-host` | `node conformance/execution-graph/run-mechanic-conformance.mjs conformance/execution-graph/go-mechanic-evaluator-bridge.mjs` |

The Python bridge invokes `python` from the environment (`SFX_PYTHON` overrides
the interpreter) and answers one vector per process over UTF-8 stdio. The C#,
Java and Go bridges build the vector host once and answer one vector per process.
A refusal
surfaces as `{"refused": <code>}` from either host, and the runner treats any
thrown error or returned code as that target's refusal surface.

Three declared mechanics have no vectors here. `canonical-json-byte-validation`,
`retained-lineage-authorization` and `canonical-artifact-byte-planning` each
declare in their own authoring note that no embodiment observes them; their
declared form is the contract an embodiment would have to satisfy. `bind-path`
now has vectors (`bind-path.v1`) and embodiments in Node, C# and Python.
