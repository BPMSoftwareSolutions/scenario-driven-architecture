# Scenario Kernel Conformance

The test suite as data. Contracts and declared vectors are the authority; the
code here only hands data to them. Policy, rules and register:
[docs/testing.md](../docs/testing.md).

## The machinery

| Path | What it is | Contract |
| --- | --- | --- |
| [manifest.json](manifest.json) | Names the machinery's own contracts, the schema sets, every governed document with its contract, where suites and bindings live, the observed contracts, the closed directories and the documents kept as copies in several homes | `conformance-manifest.v1` |
| suites (the manifest's `suites` locations) | One declared operation held to its vectors; each vector is a sequence of steps with exact declared outcomes and any rulings in `decisions` | `conformance-suite.v1` |
| [bindings/](bindings) | One document per target: how its bridge is built and started, and each operation as a provider resolution profile (ADR-0016) with its call's arguments as data | `conformance-bindings.v1` |
| [boundaries.json](boundaries.json) | Every architecture boundary's contracts and how each is enforced, plus the ledger of contracts nothing enforces yet | `conformance-boundaries.v1` |
| [authority.test.mjs](authority.test.mjs) | The authority suite: generic over the manifest, run once for every target | — |
| [run.mjs](run.mjs) | The driver: runs every suite against one target through its bridge, holds every answer to `conformance-bridge-answer.v1`, compares by the suite's declared comparison | `conformance-bridge-request.v1`, `conformance-bridge-answer.v1` |

Each target owes one bridge, a resolver body: `languages/<language>/conformance/bridge*`.

```bash
node --test conformance/authority.test.mjs
node conformance/run.mjs --target <csharp|node|python|java|go|cpp> [--suite <text>]
```

Adding a kernel behavior is a suite document and a binding entry per target,
never a per-language test file. A document under a closed directory needs a
manifest source naming its contract.

## Binding an operation

A binding is the operation's provider profile plus how a step reaches it, all data:

| Member | Meaning |
| --- | --- |
| `providerModule`, `providerExport` | The target's own addressing: module and export (node), module and function (python, dotted for a class member), type and method (csharp, java), a registered function (go, cpp) |
| `arguments`, `factoryArguments` | Positional arguments: `{from: "input" | "configuration", path?}` or `{literal}`, optionally with `encoding` `utf-8`, `json-text`, `base64` or `hex` when the call takes bytes; `{call: {providerModule?, providerExport, arguments}}`, the native result of another export of the same language (a parsed record, a declarations object); or `{stub: {...}}`, a declared collaborator |
| `factory`, `construct` | The export creates the vector's instance once (as a constructor with `construct`); steps call the instance |
| `initialize` | A member of the instance called once, before the first step |
| `invoke` | The member of the instance each step calls |
| `result` | `utf-8-text` or `hex`: a byte-array result crosses back as its strict UTF-8 text or its lowercase hex |
| `effectClassification` | `pure` makes every bridge fault `ARGUMENT_MUTATED` if the call changed its arguments |

A stub collaborator `{stub: {id, answers | members, async?}}` becomes the native
callable the parameter needs (a function, a delegate of the parameter's delegate
type, a proxy of its interface, a `func` value), answers each call from a declared
table (`match` on the call's arguments as JSON, else the last entry without
`match`, else `STUB_UNANSWERED`), and records every call. `answers` may be
selected from the step's input or the vector's configuration, so each vector
declares its own. An answer carries `calls` (by stub id, `<id>.<member>` for a
member) with what the stubs received during the step, and a suite step's
`expected.calls`, when declared, is compared with it as a JSON value.

A suite names large or pinned data instead of copying it: `documents` declares
files (as JSON, or `base64` bytes), text fragments and merge-patch variants, and
`{"$document": name, "path"?}` stands for one anywhere in a configuration, input
or expected value. Refusals compare by `code`, by the whole `message`, or `any`.

`observe` (on the suite, or on a vector, which overrides it) lists dotted member
paths: the driver compares the answer's value projected to those paths (a
segment selects an object member or an array item by index; a path that selects
nothing is null), and the expected value is written in that shape. `environment`
on a vector adds variables to the environment of the bridge process the vector
runs in; the driver starts one bridge per distinct environment.

## Admitted conformance tools

- **execution-graph/** — graph fixtures and the 38 mechanic suites
  (`mechanics/*.v1`), run by the driver above.
- **projected-testimony/** — `verify-projected-testimony.mjs`: runs an estate's
  committed projected bodies on a declared fixture and checks the projected
  testimony closure criteria (timing fields, `observedPathDigest`,
  `resolverTestimony`, canonical cell ids, cross-target sets). It is the
  admitted home of the retired estate `scripts/verify-projected-testimony.mjs`.
- **projected-performance/** — `projected-performance.mjs`: whole-invocation
  median/p95 per projected target and per-cell timing read only from testimony.
  It is the admitted home of the retired estate
  `scripts/projected-performance.mjs`.

- **timing-coherence/** — `timing-coherence.mjs`: the IEA timing-coherence
  acceptance and its independent oracle, with the oracle's conformance cases at
  `languages/typescript/runtimes/node/timing-coherence.conformance.test.mjs`.
  It is the admitted home of the retired estate `src/timing-coherence.mjs`
  acceptance command.

### Relocation record (2026-09-19)

The timing-coherence acceptance and oracle were relocated out of the Node
resolver body
(`languages/typescript/src/kernel/bootstrap/timing-coherence.mjs`) into the
admitted conformance ground (`conformance/timing-coherence/timing-coherence.mjs`).
The harness is a reading over declared testimony and live acceptance driver, not
a resolver decision body; leaving it inside `projectReferences.kernel` subjected
it to the K030 resolver-boundary vocabulary scan even though it must name the
estate capabilities it drives. It now reads the resolver floor through explicit
relative imports and stays runnable as
`node conformance/timing-coherence/timing-coherence.mjs [--receipt-dir DIR]`.
