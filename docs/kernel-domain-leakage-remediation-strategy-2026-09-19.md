# Kernel domain-leakage remediation strategy

**Status:** Proposed for team review
**Date:** 2026-09-19
**Scope:** `languages/*/src` resolver bodies, `governance/`, `kernel/schemas/`
**Refines:** ADR-0013 (hand-authored surface is language resolvers only)
**Requires a decision record:** yes — see [Governance changes](#governance-changes-required)

## Decision summary

Domain leakage in the kernel is not a code-quality defect. It is the predictable
consequence of a governance boundary that constrains what a resolver body may
*do* and says nothing about what it may *know*.

The strategy has three commitments:

1. **Treat the K030 denylist as a bridge, not a guard.** It is a migration
   instrument with a recorded baseline that may only shrink, bound to its own
   replacement — exactly the pattern ADR-0014 applied to the bootstrap compiler.
   Left standing, a denylist of terms someone already noticed is a false
   assurance that leakage is governed.
2. **Replace it with vocabulary admission.** Invert the default: a resolver body
   may name declared identifiers drawn from an admitted kernel vocabulary, and
   nothing else. This is the same inversion SDA already applies to executable
   mechanics, applied to nouns instead of verbs.
3. **Drive to one ground literal per resolver home.** Every domain-bearing
   literal in a resolver body traces to exactly one of three roots. Two of them
   are removable. The measurable end state is that each home names precisely one
   irreducible literal — its bootstrap ground read — and receives everything
   else as data.

The governing law, stated once:

> A resolver body is mechanically expressive and semantically domain-neutral.
> It resolves meaning from declared authority at runtime. It never carries
> meaning as a literal.

## Why remediation is justified

### The structural cause

ADR-0013 §1 grants a language resolver the right to embody the twelve forbidden
executable mechanics, "because its job is to *resolve* those mechanics from
semantic data rather than to decide them in code." The grant is mechanical. The
justification is semantic.

K029 enforces only the mechanical half. Its evaluator counts mechanics and
exempts declared resolver boundaries wholesale. A binding manifest's
`projectReferences.kernel` therefore exempts an entire subtree from the only
repository-wide scan that existed — and that subtree is where the kernel's
install, acceptance, command-carrier, and database-session bodies live.

Nothing in the rule set forbade domain vocabulary inside that subtree. K017
forbids consumer vocabulary in *adapters*. K024 raises
`CONSUMER_DOMAIN_INTERPRETATION_LEAKAGE` for *UI tooling*. Resolver bodies had
neither. The gap was not an oversight in any single rule; it was the seam
between three rules that each assumed another covered it.

The consequence was not subtle. The kernel's acceptance path carried a specific
equity ticker, a specific company's name in an English sentence, three consumer
capability ids, two domain outcome variants, two domain field names, and five
deployment credential names — hand-authored three times, once per resolver home.
The kernel was validating an equity-quote payload shape it had no business
knowing.

### Why a denylist cannot be the answer

The remediation landed in 2026-09 introduced K030 and a governed
denied-vocabulary policy. It is correct and it works: it detects every planted
term, and it drove the domain literals out of all three homes.

It cannot be the standing guard, for three reasons:

- **No forward protection.** It catches terms someone already noticed. The next
  estate capability, ticker, or credential name enters unobserved.
- **Category blindness.** The two open Tier-2 items — the estate SQL naming
  `sidefx_reader` and the `IN('sidefx','analysis')` schema filter — are real
  leakage that the policy's `estate-schema-name` category does not list. Those
  homes will scan green with the leakage in place.
- **Coupling to one estate.** A denylist naming `AVGO` and `Broadcom` encodes
  the very estate the kernel is supposed to be neutral toward, now in governance
  instead of in code.

A denylist is the right instrument for a migration and the wrong instrument for
an invariant.

## Measured inventory

Measured 2026-09-19 against the working tree, which was in active remediation at
the time of measurement. Numbers are a snapshot, not a settled baseline.

| Measure | Value |
| --- | --- |
| Resolver-body executables scanned | 179 |
| Projected executables scanned | 358 |
| Open K030 findings | 12 |
| Distinct K030 terms remaining | 4 (all `estate-credential-name`) |
| Files carrying them | 3 (one per resolver home) |

Declared-identifier-shaped string literals per resolver home, excluding
conformance harnesses — the proposed Level 2 budget baseline:

| Home | Files | Distinct literals | Occurrences |
| --- | --- | --- | --- |
| C# | 27 | 78 | 125 |
| Python | 24 | 73 | 156 |
| Node | 21 | 70 | 118 |

Most of these are legitimate kernel vocabulary (`sfx-command-delivery.v1`,
`scenario-kernel.v1`). The budget's purpose is not to reach zero but to make the
number visible and monotonically decreasing, as ADR-0013 §5 does for
hand-authored line count.

### Leakage not currently covered by any scan

| Item | Location | Why uncovered |
| --- | --- | --- |
| Estate read policy SQL | `database_read_session.py`, `database-read-session.mjs` | `sidefx_reader`, `IN('sidefx','analysis')` absent from policy vocabulary |
| Circuit reader dispatch | `command-carrier.mjs` | `read-capability-circuit` is a capability id, not a listed term |
| Operation vocabulary in help text | `entry.py`, `entry.mjs` | Prose duplication of a declared authority; no rule addresses shadow vocabularies |
| Cross-language authority ids | all three homes | `sda-node-*` authority ids named for one home and read by all three |

## Target end state

### The three roots of a resolver literal

Every domain-bearing literal in a resolver body traces to exactly one root:

**(a) The irreducible bootstrap ground.** One statement that fetches the declared
data-access authority itself. Discovering that declaration would require already
being able to read the database. This is genuinely circular and must remain —
`DataAccess.GroundRead` argues it correctly in place, and that comment is the
standard other bodies should be held to.

**(b) Boot configuration misfiled as code.** Credential environment names, vault
store locators, provider module paths, default reference names. These belong in
the install manifest's `vaultRealization`, which the kernel already reads. This
root is removable with no new machinery.

**(c) Declared authority the resolver should be reading.** The operation
vocabulary, reader request contracts, the acceptance suite, estate read policy,
display formats. Each is already a declaration or trivially becomes one. The
acceptance-suite work proved the pattern end to end.

**The end state is (b) = 0, (c) = 0, (a) = 1.** One literal per resolver home,
argued in place, carrying its own justification. That is checkable, stable across
estates, and does not depend on anyone maintaining a list of forbidden words.

### Four levels, and where each belongs

| Level | Mechanism | Role | Forward-protective |
| --- | --- | --- | --- |
| 0 | Denylist of planted terms (K030 today) | Migration bridge | No |
| 1 | Vocabulary admission — allowlist inversion | Standing guard | Yes |
| 2 | Per-home declared-literal budget, monotonically shrinking | Trend guard | Yes |
| 3 | One ground literal per home | Structural closure | By construction |

**Level 1 is the load-bearing change.** Define an admitted resolver vocabulary:
kernel contract ids, the canonical execution-vector step names, the disposition
enum, the delivery protocol, host and platform primitives. A string literal in a
resolver body that has declared-identifier shape and is not admitted yields
`RESOLVER_BOUNDARY_UNADMITTED_VOCABULARY`. New kernel vocabulary is admitted
deliberately, as a reviewed addition; new domain vocabulary cannot enter
unobserved.

Level 2 is cheap and uses machinery that already exists and is already accepted
precedent. Level 3 is the destination that makes Levels 1 and 2 converge on
something rather than police something indefinitely.

## Sequencing and the parity law

### Reference home first, then parity

The 2026-09 remediation converged on a C#-first order — acceptance, command
carrier, read session, and entry help text each closed in C#, then Python, then
Node. That order is sound and should be stated as policy rather than left as
habit.

The failure mode it must avoid was observed directly during the work: with four
items in flight across three homes simultaneously, `kernel-install.mjs` spent a
window carrying new imports alongside the old definitions they replaced, and did
not parse. Three homes in four different states is how a resolver home breaks.

**The law:** one item closes completely in the reference home, including its
conformance evidence, before it opens in a second. An item is not "in progress"
across homes; it is closed in *n* of 3.

### Item order

Order by blast radius, not by convenience. Boot configuration first because it
removes literals without touching semantics; estate read policy last because it
changes what the kernel asks the database for.

1. **Boot configuration to the manifest** — closes the 12 open K030 findings and
   root (b) in one move.
2. **Circuit reader dispatch to the operation row** — Node only; C# and Python
   are closed.
3. **Help text rendered from the declared vocabulary** — removes the shadow
   vocabulary in Python and Node. C# is closed.
4. **Estate read policy to declared authority** — Python and Node; C# is closed.
5. **Cross-language authority ids renamed** — `sda-node-*` is either
   language-neutral and misnamed, or the C# and Python homes are reading the Node
   kernel's boot authority. Resolve which, then rename.

## Governance changes required

### Revise K030 to declare its own replacement

K030 today reads as a standing rule. It should read as ADR-0014 §3–4 reads for
the bootstrap compiler: admitted once, capped at a recorded baseline, may only
shrink, bound to a named successor with an overdue disposition.

Concretely, `resolver-boundary-vocabulary.policy.v1.json` gains:

```json
{
  "admittedOnce": true,
  "instrumentKind": "migration-bridge",
  "baseline": { "recordedAt": "2026-09-19", "terms": 18, "findings": 12 },
  "replacement": {
    "successorRule": "K031",
    "successorKind": "resolver-vocabulary-admission",
    "trigger": "open-findings-zero-across-all-resolver-homes",
    "onTrigger": "K030 enabled -> false; K031 enforcement -> hard",
    "overdueDisposition": "DENYLIST_REPLACEMENT_OVERDUE"
  }
}
```

The term list may shrink as terms are eliminated. It may not grow: a new term
discovered in a resolver body is evidence that K031 is needed, not an invitation
to extend the denylist.

### Add K031 — resolver vocabulary admission

Level 1, as a hard rule with an admitted-vocabulary document under
`kernel/semantic-authority/`. This is the durable guard. K030 retires when K031
turns on.

### Record the decision

This strategy proposes a normative boundary that ADR-0013 does not state:
resolver bodies are semantically domain-neutral, and vocabulary is admitted
rather than denied. Per `docs/decisions/README.md`, that belongs in a decision
record — **ADR-0015** — with this document remaining the delivery roadmap.

## Exit criteria

The remediation is closed when all of the following hold simultaneously:

1. K030 reports zero findings across all three resolver homes.
2. K031 is enforced `hard` and K030 is `enabled: false`.
3. Each resolver home carries exactly one argued ground literal; roots (b) and
   (c) are zero.
4. The declared-literal budget for each home is at or below its 2026-09-19
   baseline, and the governance gate refuses an increase.
5. No item is open in more than one home.
6. The `verify-resolver-boundary-sterility` repository case passes as part of the
   ordinary admission gate, not only as a test invoked by hand.

## Risks and what this does not solve

**Vocabulary admission has a maintenance cost.** Every legitimately new kernel
identifier requires an admission edit. This is the intended cost — it is the same
cost SDA already accepts for mechanics — but it will be felt during active kernel
development, and an admission process that is slow will be routed around. Keep
admission a one-line addition reviewed with the change that needs it.

**Triplication remains the deeper defect.** The acceptance evaluator is now
declared data interpreted by three hand-authored evaluators. That is a large
improvement and still three bodies that can diverge. ADR-0013 §4 (the fractal
closure) is the real answer: the evaluator itself should be projected from one
declaration. Until then, every item in this strategy costs three edits, and
parity is maintained by discipline rather than by construction. This strategy
reduces what the three bodies *know*; it does not reduce that there are three.

**Shape-based detection has false positives.** A declared-identifier regex will
flag kebab-case strings that are not identifiers — log tokens, CLI flags, file
names. Expect an exclusions list and keep it small and reviewed, or Level 1
degrades into a second denylist wearing an allowlist's clothes.

**The scan does not read intent.** A resolver body can satisfy every rule here
and still encode domain meaning structurally — an ordering, a threshold, a
default that only makes sense for one estate. Vocabulary admission narrows the
surface substantially. It does not replace review.
