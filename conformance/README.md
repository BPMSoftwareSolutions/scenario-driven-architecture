# Scenario Kernel Conformance

The test suite as data. Contracts and declared vectors are the authority; the
code here only hands data to them. Policy, rules and register:
[docs/testing.md](../docs/testing.md).

## The machinery

| Path | What it is | Contract |
| --- | --- | --- |
| [manifest.json](manifest.json) | Names the machinery's own contracts, the schema sets, every governed document with its contract, where suites and bindings live, the observed contracts, the closed directories and the documents kept as copies in several homes | `conformance-manifest.v1` |
| suites (the manifest's `suites` locations) | One declared operation held to its vectors; each vector is a sequence of steps with exact declared outcomes and any rulings in `decisions` | `conformance-suite.v1` |
| [owed/](owed) (the manifest's `owed` locations) | Owed suites: behavior the kernels owe but do not have yet, each naming what it is owed by (`owedBy`: a violation-ledger entry's exit, a request's design). Every target runs them; the driver reports each failing vector and each owed operation no target binds, and fails a target that passes every vector of an owed suite until the suite is promoted ([testing.md §3](../docs/testing.md#owed-behavior)) | `conformance-suite.v1` |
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
| `providerModule`, `providerExport` | The target's own addressing: module and export (node; a `node:` specifier names a built-in module and `globalThis` the global object, and a dotted export names a member of an export), module and function (python, dotted for a class member), type and method (csharp, java), a registered function or constant (go, cpp). An export that is not callable (a constant, a static field or property) is read: with `"arguments": []` its value is the answer |
| `arguments`, `factoryArguments` | Positional arguments, each one of: `{from: "input" \| "configuration", path?, encoding?}` or `{literal, encoding?}` (encodings `utf-8`, `json-text`, `base64`, `hex` give bytes; `path` gives the absolute path of a repository-relative path); `{from: "directory", path: "<name>[/<file>]"}`, a path into one of the vector's fresh directories; `{from: "kept", path: "<name>"}`, the native value an earlier step kept; `{call: {providerModule?, providerExport, arguments}}`, the native result of another export of the same language (an export that is not callable, with no arguments, is read: a static property or field; `target` and `member` in place of `providerExport` call that member of the target argument's value); `{stub}`, `{stubs}`, `{observer}`, `{stream}`, `{clock}` or `{cancellation}`, a declared collaborator (below); `{declared: {from, path?}}`, a collaborator the suite declares as data (below); `{typed: {from, path?}}`, a native typed value built from a declared JSON object (below) |
| `factory`, `construct` | The export creates the vector's instance once (as a constructor with `construct`); steps call the instance. `construct` without `factory`: each step's result is a value constructed from its arguments |
| `initialize` | A member of the instance called once, before the first step |
| `invoke` | The member of the instance each step calls |
| `members` | The members a suite step names with its `invoke`: `{<name>: {member?, target?, arguments?}}`, the native member (default the name; a dotted member reads each segment but the last, a property, field or method that takes nothing, and calls the last), what it is called on (one argument of the grammar above, typically `{from: "kept"}`; default the vector's instance) and its arguments (default none). A step naming an undeclared member calls the instance's member of that name with the operation's arguments. A member that is not callable is read |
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
| `{stubs: {<key>: {stub}}}` | A map of stubs by key (a provider or mechanic map): node a plain object, python a `dict`, csharp a `Dictionary` of the parameter's value delegate type, java a `LinkedHashMap` of proxies of its value interface, go a map of its value func type | `calls`: each stub under its own id |
| `{observer: {id, members?}}` | A sink: a callable, or an object or interface proxy of the listed methods (go: the callable only). It never refuses and answers nothing (or a completed task, future or zero values) | `observed`: by id, each emission (one argument as itself, any other number as the array of them) |
| — | — | `sequence`: every stub call and observer emission of the step in order, by id |
| `{stream: {in: text \| {from, path?}}}` | A readable text stream: node `Readable`, python `StringIO`, csharp `TextReader` (or a `Stream`), java `BufferedReader` (or an `InputStream`), go `io.Reader` | — |
| `{stream: {out: name}}` | A writable text stream: node `Writable`, python `StringIO`, csharp `TextWriter` (or a `Stream`), java `PrintWriter` or `PrintStream`, go `io.Writer` | `streams`: by name, the UTF-8 text written |
| `{clock: {id?, instants \| at + step?, reads?}}` | A clock reader: each reading answers the next of `instants` (the last repeats; selectable from the input or configuration), or `at` plus `step` per earlier reading, plus what stubs' `advance` added. `reads` is the native form: `milliseconds`, `seconds` or `nanoseconds` (a number), `timestamp` (the runtime's monotonic timestamp units: csharp `Stopwatch` ticks, nanoseconds elsewhere), `instant` (node `Date`, python `datetime`, csharp `DateTimeOffset`, java `Instant`, go `time.Time`) or `text` (RFC 3339 with milliseconds and `Z`); absent, node and python read milliseconds for numeric instants and text for string ones, and the typed targets follow the parameter (`Func<long>`, `Func<double>`, `Func<DateTimeOffset>`, `Func<string>`, `TimeProvider`; `LongSupplier`, `DoubleSupplier`, `Supplier`, `InstantSource`, `java.time.Clock`; `func() time.Time`, `func() int64`, `func() float64`, `func() time.Duration`), and where the parameter does not decide (`object`, `Delegate`, `Object`), `Func<double>`/`DoubleSupplier` for numbers and `Func<string>`/`Supplier<String>` for text | — |
| `{cancellation: "cancelled" \| "live" \| {gate}}` | A cancellation token: node a function answering whether it is cancelled, carrying its `AbortSignal` as `signal` and the signal's `aborted` and listener members, python a token that is called (answering whether it is cancelled) and answers `is_set()`, csharp `CancellationToken`, java a proxy of the parameter's functional interface answering whether it is cancelled (`BooleanSupplier` where the parameter does not decide), go `context.Context` (a `func() bool` for such a parameter); `{gate}` is live until that gate opens | — |
| `{declared: {from, path?}}` | The collaborator the selected member of the step's input or the vector's configuration declares: that member is itself an argument of this grammar (`{stub}`, `{observer}`, `{stubs}` or an `{object}` of them), built as if the binding had spelled it, so a vector keeps the collaborators of the instance a factory creates in its own configuration | what the declared form reports |
| `{typed: {from, path?}}` | A native typed value built from the selected JSON object, whose members are the members of the parameter's own type: csharp and python constructor parameters by name (python camelCase members as snake_case), java record components, go struct fields, node a plain object; each member converted to its declared type and an omitted one taking its type's default. The type's methods stay native. As the only argument of a `construct` operation it is the construction itself (the result is the type, crossing as an object of its public members) | — |
| `{object: {<member>: argument}}` | An options bag of member arguments: node a plain object, python a `dict` (its members also reachable as attributes), java a record of the parameter's record type, csharp for an interface parameter a proxy whose members are the declared ones, go a struct of its struct type, csharp an instance of its type built through the constructor whose parameter names cover the members; each member converted to its declared type, collaborators included | — |

A stub's answer entry may also hold the call and act when it answers, in this order:

| Member | Meaning |
| --- | --- |
| `hold` | The call is recorded, then waits until the named gate opens (only in a gated step; elsewhere it faults `GATE_NOT_DECLARED`). node and python hold an asynchronous stub without blocking; a synchronous one blocks its thread (node cannot: `GATE_HOLD_NOT_ASYNC`), and the typed targets hold a returned `Task`, `ValueTask` or `CompletableFuture` without a thread |
| `advance` | `{<clock id>: <milliseconds or PT…S>}`: declared clocks advance when the call answers |
| `release` | Gates the call opens when it answers, after its own hold |
| `invoke`, `member`, `arguments` | ACT-STUB: the call answers what its own argument at that index (or that member of it, found by its name, its first letter upper case in csharp and go, or snake_case in python) answers when called with `arguments` (the grammar above); its refusal is the stub's |
| `refusal` | A message, or `{message, details?, exitCode?}`: the refusal carries them, and a bridge reports them |

A value without a JSON form is recorded as `{"$native": true}`. A result crosses
by one rule in every bridge: a record or plain object as an object of its public
members (csharp members camelCase), a path as its string with `/` separators, a
regular expression as its pattern, an enum as its name, an optional as its value
or null; a value with no JSON form faults `VALUE_NOT_JSON`. A refusal answers its `details` and `exitCode` when it carries them.
cpp embodies none of the collaborators, paths, directories, kept values,
member steps, gates or `construct`, and faults `*_NOT_EMBODIED`.

Anywhere in a vector's configuration, in a step's input or in a JSON file of a
directory, `{"$directory": "<name>[/<file>]"}` stands for the absolute path of
that fresh directory or of a file inside it, resolved by the driver once the
directories exist. A file named `<language>.<file>` is the vector's variant of
`<file>` for that language.

A vector's `directories` declares fresh directories by name, each with its
files (`{json}`, written as compact JSON text, or `{text}`, verbatim; either may
be a document reference): the driver creates them before the vector's first step,
passes their absolute paths with every request (`directories` of
`conformance-bridge-request.v1`), and removes them after the instance is
released.

The `protocol-*.v1` suites hold every bridge to these pieces over
standard-library or generated exports each target already has, until kernel
entries take the collaborators in every language.

A step may also declare:

- `invoke`: the member it calls instead of the operation's own call (the binding's `members` say which native member, on what, with what);
- `keep`: its native result is kept under the name for the vector's later steps (`{from: "kept"}`); it answers the result's JSON form, or `{"$native": true}` when it has none;
- `observe`: the members of its own answer it compares, overriding the vector's;
- `gates`: the step runs gated. Its call runs concurrently with the bridge, off the bridge's own thread, and the bridge opens the declared gates in order, each once the step is idle: the call has not answered, a stub call is held, and nothing happened for the bridge's quiet interval (100 ms). Every gate opening is listed in `sequence` as `release:<gate>`, so a vector compares where each gate opened among the calls, never when. Idle with the order exhausted and a call still held, the step faults `GATE_NEVER_RELEASED` instead of hanging; so does a hold that waits past the bridge's bound (30 s).

A declared refusal is its code (or, under `message` comparison, its whole
message), or `{code, details?, exitCode?}`, which also compares the
refusal's details and exit code where it declares them. `unordered` (on the
suite or a vector) lists outcome paths (`value`, `calls`, `observed`,
`sequence`, `streams` and members below them) whose arrays compare as
multisets; a stream's text compares as the multiset of its lines.

Wall-clock instants are compared by form, never by value: a suite's
`comparison.instants` names members (`occurredAt`, `observedAt`, ...) that,
anywhere in an outcome's value, `calls` and `observed`, compare only as
well-formed RFC 3339 instants, so the declared outcome writes any instant there.
`observeEmissions` (on the suite or a vector), by observer or stub id, projects
each object emission, or each call's array of arguments, to its dotted paths
before the comparison, as `observe` projects the value, and the declared
`observed` and `calls` are written in that shape.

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
