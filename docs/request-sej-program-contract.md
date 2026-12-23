# Request: one contract that validates any SEJ program

Cross-language request for the structural contract of SEJ programs and its use at load.
Date: 2026-12-23. Status: implemented in the working tree on csharp, node, python, java and go; not
committed, and no live kernel has been reinstalled. §9 records the result and where it differs from
the request.
Owners: SDA language maintainers. C# is the live kernel that unblocks acceptance; Node, Python and
Java complete the four-language obligation. Go carries the same loader and binds the same SEJ
suites, so it changes with them.

**The rule.** An SEJ program is valid or invalid because of a declared contract, and every kernel
gives the same answer. What a JSON Schema can state is stated once, in the schema. A kernel keeps
code only for what a schema cannot state.

An *SEJ program* here is a `semantic-transformation-authority.v1` document: the `*.sej.v1.json`
files in `kernel/semantic-authority/consumer/`. Bare expressions evaluated outside a program are
not in scope (§3).

Evidence: repository revision `6489f4ec`. No database was read and no estate fact is claimed. §1 to §8
are the request as written before the change.

## 1. Evidence

### 1.1 The contract exists but does not look inside an expression

`kernel/schemas/semantic-transformation-authority.schema.json` closes the document shape and lists
48 operator names. It does not say which operands an operator takes, and it leaves nested operands
open (`"value": {}`). The kernels do not read it at load. Each one hand-writes the stricter check in
its program loader and takes the operand rules from the pinned profile (`sej-pure-profile.v1.json`).

Run against the schema and the Node loader under `sej-pure-profile.v2.json`:

| Program | Schema today | Loader |
| --- | --- | --- |
| `if` with no operands | admits | `SEJ_EXPRESSION_REJECTED` |
| `literal` with an extra `template` operand | admits | `SEJ_EXPRESSION_REJECTED` |
| unknown operator nested in `length` | admits | `SEJ_EXPRESSION_REJECTED` |
| `length` whose operand is the bare number 5 | admits | `SEJ_EXPRESSION_REJECTED` |
| `trim`, which the profile does not allow | admits | `SEJ_EXPRESSION_REJECTED` |
| `call` to a missing transformation | admits | `SEJ_REFERENCE_REJECTED` |
| unknown operator at the top | refuses | `SEJ_EXPRESSION_REJECTED` |

### 1.2 Two governed programs pass the schema and cannot be loaded

The authority suite admits all seven programs. The loader admits five. It refuses
`command-binding.sej.v1.json` and `command-pipeline.sej.v1.json` under both profiles. No kernel
executes either file, so nothing reported it.

| Cause | command-binding | command-pipeline |
| --- | --- | --- |
| `lookup` with a plain text `path` where the profile requires an expression | 6 | 90 |
| `merge`, outside the profile | 13 | 1 |
| `canonicalize`, outside the profile | 1 | 0 |
| `parse-json`, outside the profile | 1 | 0 |
| `matches` pattern outside the loader's grammar | 0 | 3 |

The `matches` grammar is a regular expression hard-coded in each loader and declared nowhere.

### 1.3 The kernels' contract admission skips recursive references

This blocks the obvious fix. An SEJ expression contains expressions, so its schema must refer to
itself. The kernel validators remember each `$ref` they are inside and skip it when they meet it
again, even when they have moved on to a nested value. The nested value is then admitted unchecked.

A recursive contract was put through the conformance driver on the existing operation
`sda-kernel-contract-catalog-admission.v1`:

| Kernel | Invalid value nested one level down | How established |
| --- | --- | --- |
| Node | refused, correct | driver run |
| Python | **admitted** | driver run |
| C# | **admitted** | read: `JsonSchemaContractValidator.cs`, `references` |
| Java | **admitted** | read: `SemanticContractCatalogAdmission.java`, `seen` |
| Go | **admitted** | read: `graph_contract_catalog_admission.go`, `seen` |

The gap fails open and is not specific to SEJ: any recursive contract admitted through this
operation is affected. No existing vector covers it.

### 1.4 The proposed contract was prototyped

A strict program schema was generated from the v2 profile, plus operand rules for the 14 operators
outside it, and compiled with the authority suite's validator:

- it admits the five programs that load today and refuses the two that do not;
- it refuses the first four programs of §1.1. It admits `trim` and the missing `call` target, which
  §2.2 leaves to the loader;
- across the programs in `pure-profile.v1` and `document-selection.v1`, it refused none that the
  Node loader admitted, and refused every one the loader answers with `SEJ_EXPRESSION_REJECTED`.

Python's current validator admitted all seven programs against that schema. With the §2.1 correction
applied to a scratch copy, it gave the same answers as Node's validator.

## 2. Requested change

### 2.1 Judge recursive contracts at every depth

In C#, Python, Java and Go, a reference counts as already visited only while the same value is being
judged. Moving to a member, an array item, a `contains` candidate or an additional member starts
with an empty set. A schema that refers to itself without moving to a nested value still ends as it
does today.

### 2.2 State the program grammar in the schema

In `semantic-transformation-authority.schema.json`, add `$defs/programExpression` and point each
transformation's `expression` at it. It states, for each of the 48 operators:

- the required and optional operands, with every other member refused;
- the type of each text and boolean operand;
- that every expression operand, map member and list item is itself a `programExpression`;
- for `matches`, the pattern grammar (§2.4).

Two constraints on how it is written:

- **Select the operator with `if`/`then` on `op`, not `oneOf`.** A `oneOf` can descend into the
  operands under every branch that shares their names, so its cost multiplies with nesting.
- **Use only keywords every kernel's admission supports**, and `{}` rather than `true` for an
  unconstrained member.

`$defs/expression` stays as it is. The evaluator request contract and the query catalog refer to it,
and expressions outside programs legitimately use bare values: `cli-invocation-contract.v1.json`
writes `"right": "text"` and `path` with only `from`.

What stays in the loader, because a schema cannot state it:

| Check | Refusal |
| --- | --- |
| program and profile digests match the bundle | `SEJ_AUTHORITY_DIGEST_MISMATCH` |
| transformation ids are unique | `SEJ_AUTHORITY_REJECTED` |
| the operator is in the pinned profile | `SEJ_EXPRESSION_REJECTED` |
| `call` targets and `document-select` documents exist | `SEJ_REFERENCE_REJECTED` |
| calls form no cycle | `SEJ_REFERENCE_CYCLE` |
| node, depth and text limits | `SEJ_LIMIT_EXCEEDED` |
| numbers and text are portable values | `SEJ_VALUE_REJECTED` |

### 2.3 Admit every program through the contract at load

Each loader replaces its hand-written shape checks with its kernel's existing contract admission. No
new validator is written. The order is fixed, so refusals stay the same in every kernel:

1. verify the digests;
2. apply the value and size limits, which bounds the depth the contract has to walk;
3. admit the document's outer shape, refusing with `SEJ_AUTHORITY_REJECTED`;
4. admit each expression against `programExpression`, refusing with `SEJ_EXPRESSION_REJECTED`;
5. run the remaining checks of §2.2.

Steps 3 and 4 are separate admissions because not every validator reports where a value failed. The
outer shape is therefore its own definition, `$defs/programEnvelope`, which requires only that each
`expression` is an object.

The schema and `semantic-primitives.schema.json` ship in each installed closure beside the profile,
bound by digest.

**One visible tightening:** the contract holds transformation ids to `semanticId` (lowercase, at most
200 characters), while the loaders accept any non-empty text. All seven programs already comply.

**The profile keeps its format and its digest pins.** It still selects the operators a program may
use and sets the limits. Its operand lists must not become a second grammar, so
`semantic-transformation-profile.v1.schema.json` fixes each operator's operand entry to the one the
contract states. The v1 and v2 profiles already agree on every operator they share.

### 2.4 Make the two refused programs loadable

Add `sej-pure-profile.v3.json`: v2 plus `merge`. v1 and v2 stay unchanged, so existing bundles keep
their pins. Each loader's list of supported operators and the profile schema's list gain `merge`.

| Construct | Resolution |
| --- | --- |
| `lookup` with a text path (96) | Wrap the text in a `literal`. The evaluator already gives both forms the same value |
| `merge` (14) | Keep; admitted by v3. The profile has no other way to combine objects with unknown members |
| `canonicalize` (1) | Remove, and use the value itself. It only reorders members, member order is not significant in the program's corpus, and the kernels disagree on the order (audit D4 and D7) |
| `parse-json` (1) | Replace with `try-parse-json` and `refuse`, keeping the code `VALUE_NOT_PARSABLE` |
| `matches` patterns (3) | Keep; admitted by the grammar below |

The declared pattern grammar is an anchored character class, followed by either nothing, a fixed
repeat `{n}` up to 999, or a second class with `*`. A class holds letters, digits, the ranges `A-Z`,
`a-z`, `a-f` and `0-9`, and `.`, `_`, `/`, with `-` allowed last:

```text
^\^\[(?:A-Z|a-z|a-f|0-9|[A-Za-z0-9._/])+-?\](?:\{[1-9][0-9]{0,2}\}|\[(?:A-Z|a-z|a-f|0-9|[A-Za-z0-9._/])+-?\]\*)?\$$
```

Checked against every pattern in the seven programs and `pure-profile.v1`: it admits all four
program patterns and still refuses `^(a+)+$` and `^[z-A][a-Z]*$`. At most one part repeats without a
fixed count, so matching cannot backtrack exponentially.

Both programs then get a bundle that pins v3. Their digests change, so the digests cited in
`conformance/corpus/kernel/command-binding.v1.json` and `command-pipeline.v1.json` change too.

## 3. Out of scope

- **Running the two programs in place of the hand-written binding and pipeline bodies.** This request
  makes them loadable. Replacing those bodies is separate work (audit §5.2).
- **Bare expressions outside programs**, including the CLI contract and mechanic configurations.
- **Evaluation differences between kernels** (audit D1 to D13), apart from avoiding `canonicalize`.
- **Semantic execution graphs**, which have their own contracts.

## 4. Per-language work

| Target | Program loader | Contract admission |
| --- | --- | --- |
| csharp | `ScenarioKernel.Adapters/Consumer/SemanticTransformationProgram.cs` | `ScenarioKernel.Adapters/Schema/JsonSchemaContractValidator.cs` |
| node | `runtimes/node/semantic-transformation-program.mjs` | `runtimes/node/schema-contract-admission-provider.mjs` (no §2.1 change) |
| python | `scenario_kernel/adapters/semantic_transformation_program.py` | `scenario_kernel/adapters/core.py` |
| java | `scenario/kernel/adapters/SemanticTransformationProgram.java` | `scenario/kernel/platform/SemanticContractCatalogAdmission.java` |
| go | `platform/transformation_program.go` | `platform/graph_contract_catalog_admission.go` |

Java also has `adapters/JsonSchemaContractValidator.java`, which supports six keywords and no `$ref`.
The loader uses the catalog admission, not that class.

No provider, port or registry entry is added. No capability, scenario or program identity enters a
loader.

## 5. Conformance evidence

All of it is data. No per-language test file is added.

| Suite | Change |
| --- | --- |
| `conformance/suites/contract-catalog-admission.v1.json` | Add vectors for a recursive contract: valid nested value, invalid at the top, and invalid when nested through a member, an array item and an additional member |
| `conformance/corpus/sej/pure-profile.v1.json` | Add an undeclared operand, a non-text value in a text operand, an id outside `semanticId`, an operator the contract knows but the profile omits, a pattern ending in a line feed, each new pattern form, and `merge` under v3 |
| `conformance/corpus/sej/pinned-program-load.v1.json` | Add load and changed-authority vectors for command-binding and command-pipeline |

`pure-profile.v1` already covers missing nested operands, unknown nested operators, missing `call`
targets, cycles, duplicate ids and unbounded patterns. Those vectors are not repeated, and their
refusal codes must not change.

The recursion vectors and the two programs' load vectors are behavior the kernels owe now. They
start as owed suites in `conformance/owed/` with `owedBy` naming this request, and are promoted when
every target meets them. `conformance/boundaries.json` keeps the program contract under
`declared-mechanics`.

## 6. Order of work

1. **Recursive admission** (§2.1). It stands alone, corrects a fail-open check, and must land first:
   until it does, the new schema would look enforced in four kernels without being enforced.
2. **The program schema and v3** (§2.2, §2.4), with the two programs corrected in the same change.
   Otherwise the authority suite fails on them.
3. **Admission at load** (§2.3), in every target together.

## 7. Exit criteria

- [x] Every target refuses an invalid value at any depth of a recursive contract.
- [x] The schema refuses the first four programs in §1.1, and every loader refuses all seven.
- [x] All seven governed programs satisfy the contract and load in every target under their bundles.
- [x] No loader contains a hand-written operand-shape check or a hard-coded pattern grammar.
- [x] Every existing SEJ vector passes with its refusal code unchanged.
- [x] The three suites in §5 pass on csharp, node, python, java and go, and no owed suite remains for
      this request.
- [ ] The authority suite passes, and the reinstalled C# kernel carries the contract in its closure. Open:
      one authority check fails for an unrelated reason (§9.4), and C# has not been reinstalled.

## 8. Not yet verified

- In nine corpus vectors the prototype harness did not rebuild the vector's modified profile, so the
  loader comparison in §1.4 says nothing about them. The schema admitted all nine programs.
- The C#, Java and Go answers in §1.3 come from reading the code. The first vectors of step 1 settle them.
- The load-time cost of contract admission has not been measured. Programs are loaded once and
  retained in C#; confirm the same for the other targets in step 3.
- Removing `canonicalize` is argued from the corpus rule, not run. The command-binding corpus vectors
  must pass on the corrected program.

## 9. Result

### 9.1 Verification

All runs are on the combined tree, on one Mac.

| Target | Driver vectors passed | Failed | Native suite |
| --- | --- | --- | --- |
| csharp | 1836 | 0 | 171 of 171 |
| node | 1802 | 0 | 58 of 58 (`test:sej`) |
| python | 1823 | 0 | 288 of 289 |
| java | 1833 | 0 | 293 of 293 |
| go | 710 | 0 | passes |

The Python failure is `test_macos_keychain_realization_fails_closed_without_a_keystore`, which also
fails on this machine without the change. All 74 cases in the command-binding and command-pipeline
corpora pass on Node against the corrected programs, which settles the `canonicalize` question in §8.
The other targets run one executing vector for each of those two programs, not the 74 cases.

### 9.2 What differs from the request

- **The two programs also needed their inputs bound.** They read names such as `mapping` and
  `request`, while a loaded program is given only `input`. Changing the operators alone would have let
  them load and answer wrongly. Each transformation now binds those names from `input`. A caller passes
  one object holding them.
- **`parse-json` needed two refusals.** Text that does not parse is `VALUE_NOT_PARSABLE`; a value that
  is not text stays `OPERAND_NOT_PRIMITIVE`.
- **Operators with the same operands share one branch** in the schema: 21 branches, not 48. A
  comparison over 60,000 generated programs found no difference from one branch per operator.
- **No owed suites were used.** Every target met the vectors in the same change.
- **`cli-application-binding.v1.json` also pinned both programs' digests** and was updated.

### 9.3 Further faults found and corrected

Each contract-admission fault has a shared vector. The installer fault does not.

- Two documents that state the same reference text for one value: the second was skipped. C#, Python,
  Java and Go now identify a reference by its document as well.
- Go ignored `additionalProperties` when it was a schema, so undeclared members went unchecked.
- `$` in a schema pattern admitted a final line feed in C#, Python and Java. It now means the end of
  the text, as in ECMAScript.
- The Node and Python installers did not ship `kernel/schemas`, and Java's shipped one file. An
  installed kernel would have failed on its first program load. All three now ship the directory; C#
  embeds the two schemas. A Java install and a published C# build loaded their programs. Node and
  Python were checked by staging their installer's file list, not by a completed install.

### 9.4 Open

- **Load time.** Admission adds a cost to each program load, and kernels keep a program once loaded.
  Measured on a busy machine, the first load in a process grew by about 75 ms on Node, 80 to 90 ms on
  C#, 35 to 65 ms on Java and 8 ms on Go. Python adds about 50 ms to command start and more for large
  programs (kernel-acceptance rose from about 15 ms to between 170 and 270 ms).
- **The contract is not pinned in the bundle.** It is covered by the installed artifact's digest, but
  no loader checks the schema bytes against a digest of their own, as §2.3 asked.
- **A profile that misdeclares an operator** is refused by the profile's schema in the authority suite.
  At load, C# and Node fail with an ordinary error, not an `SEJ_*` refusal.
- **Smaller validator differences remain:** `\d`, `\w` and `\s` follow each platform's rules, and Go
  does not support `minProperties` or `maxProperties`. The program contract uses none of these.
- **One authority check fails and did before this change:** the copies of
  `sfx-database-memory-runtime.v1.schema.json` are not one document.
- **A full Node install did not complete on this Mac**, with or without this change: the installer
  refuses a link in `node_modules/.bin` (`KERNEL_INSTALL_LINK_REJECTED`).
