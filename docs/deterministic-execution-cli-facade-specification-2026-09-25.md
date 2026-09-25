# CLI-1..CLI-4: thin facade specification and JSON inventory

**Status:** Grounding pass. JSON authored and verified: `command-pipeline.sej.v1.json`
(`admit-options`, `resolve-presentation`, `resolve-reader`, `resolve-reading`; 29 checks through the
real evaluator; admitted by `semantic-transformation-authority.schema.json`). Facade shape grounded
on the legacy generated seam exemplar. No kernel code changed.

**Purpose:** fix exactly what the Node replacement will look like so the code step is mechanical, not
improvised. The facade at each boundary contains **0 mechanics and 0 DTO stitching**: it acquires
host facts, calls declared transformations/providers, and maps declared dispositions to delivery.

---

## 1. Partition

| Layer | Contents | Owner |
| --- | --- | --- |
| Native floor (I1/I5/I6) | process entry/streams, evaluator and dispatch, provider loading | language resolver |
| Declared JSON | request/operation/pipeline schemas and transformations, vocabularies, provider contracts | `kernel/` authority |
| Providers | schema engine, declared reads, graph execution, effects | dependencies bound by declared contracts |

## 2. The true facade (generated seam)

A facade is a generated projection seam: its own identity plus a binding reference. It contains no
logic of any kind. The exemplar is
`sda-legacy/capabilities/sda-tooling/projected-tools/admit-execution-vector/projected/node/admit-execution-vector-cli.generated.mjs`:

```js
#!/usr/bin/env node
// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
import deliver from "../../../../../../languages/typescript/runtimes/node/admitted-consumer-platform.mjs";
deliver.cli(import.meta.url, "../application-binding.node.json");
```

The same shape exists in the current tree: `admitted-consumer-platform.mjs` exports the default
`bind` with `bind.cli(baseUrl, bindingRef)` at `:675`; the seam passes only `import.meta.url` and the
binding path.

Kernel CLI facade (Node), once the admitted kernel platform entry exists:

```js
#!/usr/bin/env node
// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
import kernel from "./admitted-kernel-platform.mjs";
kernel.entry(import.meta.url, "./cli-application-binding.v1.json");
```

C# and Python are the same shape: a generated program seam plus project file calling the admitted
platform entry with the binding path. The repository already states this law for consumer
projections: "Generated C# consumers contain a mechanically sterile program seam and project file;
orchestration, schema admission, transformation execution, telemetry, fixture proof, and CLI
delivery remain admitted SDA platform mechanics."

### Projection ownership (correction)

An earlier framing in this work said the seam projector had to be re-admitted centrally because the
legacy `tools/` tree was archived by ADR-0015. That was reading a legacy implementation as intent.
ADR-0013 §4 fixes the ownership:

> Every language resolves itself as a fractal: each language resolver projects its own full tooling
> surface (projector, CLI, adapters, document generation, compatibility transforms) from semantic
> data through the same generic projection protocol. No central hand-authored projector survives.

The legacy central generator that emitted the exemplar is an example of the **seam shape** only; its
ownership is not the design intent. Each language lane owns its seam projection, reading the binding
(`language`, `platformEntry`, `seam.path`); the emitted text stays the pure generated seam. There is
no central projector artifact to re-admit and none should be built.

Everything an earlier draft put in the facade — option acquisition, admission, `resolve-*` calls,
input binding, request assembly, refusal mapping — runs **inside the platform entry**, driven by the
binding document and the declared pipeline authority. The facade does not call the JSON; the facade
is what the binding is resolved from.

### The binding document

The seam names only its own location and one binding document. The binding names everything else:

`kernel/contracts/cli/cli-application-binding.v1.json` (shape governed by a kernel schema) declares:
the platform entry id, the CLI invocation contract ref and digest, the command operations authority
id, the command pipeline authority ref and digest, the provider bindings (schema admission, declared
reads, graph execution), the output/delivery contract, and the per-language seam refs. This is the
central missing JSON the facade requires.

## 3. What the facade must not contain

- anything beyond the generated seam lines: no options, no reads, no calls
- per-member `if`/`switch` or a hand-kept option table
- DTO construction, merging, cloning, projection copying, or dotted-path writes
- capability ids, view/format tables, reader lookups, or testimony/request shaping
- per-operation special cases of any kind
- hand-authored content: the seam is generated and regenerated, never edited

## 4. JSON inventory

**Authored and verified (2026-09-25):**

| Artifact | Contents |
| --- | --- |
| `kernel/semantic-authority/consumer/command-pipeline.sej.v1.json` | `admit-options` (T4), `resolve-presentation`, `resolve-reader`, `resolve-reading` (T5) |
| `kernel/contracts/cli/cli-invocation-contract.v1.json` | request/operation schemas, vocabularies, identity patterns, `resolution.resolveOperation` (T3) |
| `kernel/schemas/sda-kernel-command-operations.v1.schema.json` | operation authority shape |
| `kernel/schemas/{resolved-command,scenario-execution-request}.v1.schema.json` | CLI-3/CLI-4 output contracts |
| `kernel/schemas/{declared-read,schema-admission}-*.v1.schema.json`, `capability-interface-authority.v1.schema.json`, `bind-path-*.v1.schema.json` | provider contracts |

**Authored and verified (2026-09-25, later pass):** all CLI-1..CLI-4 transformations now exist:
`command-pipeline.sej.v1.json` adds `assemble-request` and `select-invocation` (32 vectors);
`command-binding.sej.v1.json` adds `bind-input`, `build-reader-input`, `build-testimony-request`,
`assemble-execution-request` (42 vectors). Binding digests re-pinned.

**Remaining JSON, same build-and-verify method:**

| Transformation | Input scope | Output |
| --- | --- | --- |
| `assemble-request` | `values`, `positionals`, `operation`, `contract` | `CliInvocationRequest` (option/positional bindings, display/altitude defaults) |
| `select-invocation` | `operation`, `request` | `{ capabilityId, namespaceId?, scenarioId? }` |
| `bind-input` | `mapping`, `request`, `contract` | canonical input document (`bind-path` + declared fields; scalar coercion decision below) |
| `build-reader-input` | `operation`, `request`, `view`, `selection`, `selectedScenarioId` | declared read input (conditional members + declared projections, via `filter`/`object-from-entries`/`merge`) |
| `build-testimony-request` | `contractId`, `subject`, `scenarioId`, `testimony`, `plan` | declared request payload (`object`/`map`) |
| `assemble-execution-request` | `selection`, `target`, `input` | `ScenarioExecutionRequest` |
| `cli-application-binding.v1` | — | the binding document the generated seam names (see §2) |

The seam itself is not a JSON artifact: each language resolver projects it from the binding, per
the fractal closure above.

Each lands with vectors in `conformance/corpus/kernel/command-pipeline.v1.json`; the corpus is the
specification the three language lanes consume.

## 5. Verification method (why this is deterministic)

1. Build each expression in a scratch instrument with constructor helpers.
2. Evaluate every case through the real Node evaluator (`evaluateExpression`) against the
   command-surface and corpus expectations; any mismatch fails before writing.
3. Compile `semantic-transformation-authority.schema.json` with the primitives added and admit the
   document.
4. Only then write the JSON. Only verified JSON lands, and the same vectors become the language
   lanes' acceptance corpus.

## 6. Open decision

Scalar input coercion (`--input-type text|number|boolean`) has no declared op today. Options:
compose `parse-json`/`try-parse-json` for numbers and a declared rule for booleans, or keep the cast
in the bind-input provider. Decide before authoring `bind-input`.
