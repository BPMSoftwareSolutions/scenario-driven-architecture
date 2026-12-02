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
| `providerModule`, `providerExport` | The target's own addressing: module and export (node; a `node:` specifier names a built-in module), module and function (python, dotted for a class member), type and method (csharp, java), a registered function (go, cpp) |
| `arguments`, `factoryArguments` | Positional arguments, each one of: `{from: "input" \| "configuration", path?, encoding?}` or `{literal, encoding?}` (encodings `utf-8`, `json-text`, `base64`, `hex` give bytes; `path` gives the absolute path of a repository-relative path); `{from: "directory", path: "<name>[/<file>]"}`, a path into one of the vector's fresh directories; `{call: {providerModule?, providerExport, arguments}}`, the native result of another export of the same language; `{stub}`, `{observer}` or `{stream}`, a declared collaborator (below) |
| `factory`, `construct` | The export creates the vector's instance once (as a constructor with `construct`); steps call the instance. `construct` without `factory`: each step's result is a value constructed from its arguments |
| `initialize` | A member of the instance called once, before the first step |
| `invoke` | The member of the instance each step calls |
| `result` | `utf-8-text` or `hex`: a byte-array result crosses back as its strict UTF-8 text or its lowercase hex |
| `effectClassification` | `pure` makes every bridge fault `ARGUMENT_MUTATED` if the call changed its arguments |

Collaborators are native values the bridge builds for the parameter they fill,
and records. One declared in factory or initialize arguments lives as long as
the instance; one in a step's arguments, for that step. The answer reports what
they received while the step was answered, and a step's `expected` may declare
each part, compared as a JSON value (undeclared: not compared).

| Argument | The native value | Answer member |
| --- | --- | --- |
| `{stub: {id, answers \| members, async?}}` | A callable (node function, python callable or coroutine function, csharp delegate of the parameter's delegate type, java proxy of its functional interface, go `func`), or with `members` an object (node, python) or interface proxy (csharp, java) of them. A call is answered by the first entry whose `call` is its 0-based index and whose `match` equals its arguments as JSON; else the first with that `call` and no `match`; else the first with no `call` whose `match` equals; else the last with neither; else it refuses `STUB_UNANSWERED`. `answers` may be selected from the step's input or the vector's configuration | `calls`: by id (`<id>.<member>`), each call's arguments |
| `{observer: {id, members?}}` | A sink: a callable, or an object or interface proxy of the listed methods (go: the callable only). It never refuses and answers nothing (or a completed task, future or zero values) | `observed`: by id, each emission (one argument as itself, any other number as the array of them) |
| — | — | `sequence`: every stub call and observer emission of the step in order, by id |
| `{stream: {in: text \| {from, path?}}}` | A readable text stream: node `Readable`, python `StringIO`, csharp `TextReader` (or a `Stream`), java `BufferedReader` (or an `InputStream`), go `io.Reader` | — |
| `{stream: {out: name}}` | A writable text stream: node `Writable`, python `StringIO`, csharp `TextWriter` (or a `Stream`), java `PrintWriter` or `PrintStream`, go `io.Writer` | `streams`: by name, the UTF-8 text written |

A value without a JSON form is recorded as `{"$native": true}`. A result crosses
by one rule in every bridge: a record or plain object as an object of its public
members (csharp members camelCase), a path as its string with `/` separators, a
regular expression as its pattern, an enum as its name, an optional as its value
or null; a value with no JSON form faults `VALUE_NOT_JSON`. cpp embodies none
of the collaborators, paths, directories or `construct`, and faults
`*_NOT_EMBODIED`.

A vector's `directories` declares fresh directories by name, each with its
files (`{json}`, written as compact JSON text, or `{text}`, verbatim; either may
be a document reference): the driver creates them before the vector's first step,
passes their absolute paths with every request (`directories` of
`conformance-bridge-request.v1`), and removes them after the instance is
released.

The `protocol-*.v1` suites hold every bridge to these pieces over
standard-library or generated exports each target already has, until kernel
entries take the collaborators in every language.

A suite names large or pinned data instead of copying it: `documents` declares
files (as JSON, or `base64` bytes), text fragments and merge-patch variants, and
`{"$document": name, "path"?}` stands for one anywhere in a configuration, input
or expected value. Refusals compare by `code`, by the whole `message`, or `any`.

`observe` (on the suite, or on a vector, which overrides it) lists dotted member
paths: the driver compares the answer's value projected to those paths (a
segment selects an object member or an array item by index; a path that selects
nothing is null), and the expected value is written in that shape. An empty list compares nothing of the value: only that the call answered one, and what else the step declares. `environment`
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
