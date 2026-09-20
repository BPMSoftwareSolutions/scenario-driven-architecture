# Hard-coded SQL, and why none of these violations are blocked

**Status:** Proposed for team review
**Date:** 2026-09-19
**Scope:** SQL surface across all executable bodies; the enforcement architecture as a whole
**Related:** [domain leakage](kernel-domain-leakage-remediation-strategy-2026-09-19.md), [SEJ resolver opportunity](semantic-executable-json-resolver-opportunity-research-2026-09-19.md), [capabilities declared layer](capabilities-declared-layer-executable-surface-research-2026-09-19.md), [tools hand-authored surface](tools-hand-authored-surface-research-2026-09-19.md)

## Summary

Two findings, and the second is the reason the first keeps happening.

**On SQL specifically.** The read path has been cleaned up well. Reader
impersonation and the model-definitions read are now resolved from declared
session policy in both the Python and C# homes, which fail closed with
`DATA_ACCESS_SESSION_POLICY_NOT_DECLARED`. What remains is the argued bootstrap
ground — the applock, the model pin, `SET ARITHABORT ON` — roughly four
statements per resolver home, each with a written justification.

Meanwhile the **write** path opened a new and considerably worse hole.
`ProviderAddCommand.RenderMigration` (uncommitted, 439-line file) emits T-SQL by
string interpolation from a C# resolver body. It hard-codes estate schema names,
a stored-procedure name, and a trigger naming convention; it drops integrity
triggers in a cursor loop and never recreates them; it defends a JSON document
interpolated into a SQL literal with `.Replace("'", "''")`; and it shells out to
a Node script in another language home to run the result.

**On enforcement.** SQL is not mentioned anywhere in
`governance/workspace/governance-rules.json` — not in any of the thirty K-rules,
not in any of the four governance policies. There is no rule to violate and
nothing to fail. That is why the read path could be carefully argued while the
write path shipped a trigger-dropping SQL emitter in the same tree, in the same
week.

And this is the shape of every finding across the four reviews. SDA writes rules
well. It wires gates to a narrower surface than the rule describes, or writes no
gate at all. **A rule without a scope-matched gate is documentation.**

## Part I — The SQL inventory

### The read path: largely reduced to argued ground

| Location | Statements | Status |
| --- | --- | --- |
| `DataAccess.GroundRead` (C#, Python, Node) | 1 | **Argued and irreducible.** Fetches the data-access authority itself; discovering that declaration would require already being able to read. The comment makes the circularity argument in place. |
| `DatabaseReadSession` pin + applock + `SET ARITHABORT ON` | 3–4 per home | Bootstrap ground. Argued in part; the applock resource string still names the estate. |
| Reader impersonation, model-definitions read | 0 | **Resolved.** Now declared session policy, failing closed when absent. |
| Declared read execution shell (`DECLARE @input …`) | 1 per home | Parameterized. The statement text comes from declared authority. |

This is close to the right end state. The remaining literals are few, named, and
carry their reasoning. `DataAccess.GroundRead` in particular is the standard the
rest of the repository should be held to — it does not merely hard-code a
statement, it explains why no declaration could replace it.

### The write path: `ProviderAddCommand.RenderMigration`

```csharp
var document = change.ToJsonString(...).Replace("'", "''");
return $"""
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @trigger_name nvarchar(517), @triggers CURSOR;
    SET @triggers=CURSOR LOCAL FAST_FORWARD FOR
     SELECT QUOTENAME(s.name)+N'.'+QUOTENAME(t.name)
     FROM sys.triggers t JOIN sys.objects o ON o.object_id=t.parent_id
     JOIN sys.schemas s ON s.schema_id=o.schema_id
     WHERE o.type='U' AND s.name IN ('model','source')
     AND (t.name LIKE 'guard%' OR t.name LIKE '%immutable%');
    OPEN @triggers;
    FETCH NEXT FROM @triggers INTO @trigger_name;
    WHILE @@FETCH_STATUS=0 BEGIN EXEC(N'DROP TRIGGER '+@trigger_name); FETCH NEXT FROM @triggers INTO @trigger_name; END;
    CLOSE @triggers; DEALLOCATE @triggers;
    GO
    BEGIN TRANSACTION;
    EXEC model.install_provider_binding_change @document = N'{document}';
    SELECT N'provider_change_installed' AS result_set;
    {disposition} TRANSACTION;
    """;
```

The method's own doc comment says *"It carries no provider meaning: the change
document is the declaration."* That is true of the document and false of the
template around it. Six distinct violations:

**1. Estate schema names.** `s.name IN ('model','source')` — the same category of
leakage K030 was created for, in a category the policy's denied vocabulary does
not list.

**2. A hard-coded stored procedure.** `model.install_provider_binding_change` is
the declared installer, named as a literal rather than resolved.

**3. A naming convention as logic.** `t.name LIKE 'guard%' OR t.name LIKE
'%immutable%'` encodes an estate's trigger naming discipline as a `WHERE` clause.
A guard named outside that convention silently survives; a benign trigger inside
it is silently destroyed.

**4. Integrity guards dropped and never recreated.** The cursor loops
`EXEC(N'DROP TRIGGER ' + @trigger_name)`. There is no `CREATE TRIGGER` anywhere in
the file. Whatever `guard%` and `%immutable%` triggers were protecting the
`model` and `source` schemas are gone permanently after the first provider add.
This is the single highest-consequence item in this document and it deserves a
decision on its own merits, independent of the architecture question.

**5. Escaping instead of parameterization.** `.Replace("'", "''")` is the only
defence on a JSON document interpolated into an `N'…'` literal. The document is
produced locally, so practical injection risk is low today — but the pattern is
exactly the one that is safe until the source of the document changes. The
installer already takes `@document` as a parameter; passing it as one would make
the escape unnecessary by construction.

**6. Cross-language runtime coupling.** The C# home writes the migration, then
shells out to `languages/typescript/src/kernel/bootstrap/run-migration.mjs` to
run it. The same class of coupling as the C# install contract naming Node
credential-provider modules. `GO` is a SQLCMD batch separator rather than T-SQL,
so the emitted text is only runnable through that specific script.

### Why the two paths diverged

Nothing blocks the second. The read path was cleaned because a human chose to
clean it during a review. The write path shipped because no scan, rule, test or
policy in the repository has an opinion about SQL in an executable body.

The K030 vocabulary scan would not catch it: `model`, `source`,
`install_provider_binding_change` and the trigger patterns are not in its
denylist, and a denylist cannot contain terms nobody has written down yet. The
K029 mechanic scan would not catch it: `Install/` is inside the declared resolver
boundary and therefore exempt by construction. It is exactly the gap the domain
leakage strategy predicted, arriving on schedule.

## Part II — The pattern across four reviews

| Violation class | Rule | Gate | Gate scope matches rule? |
| --- | --- | --- | --- |
| Domain vocabulary in a resolver body | K030 | sterility scan | Denylist only — cannot see new terms |
| Mechanics outside a resolver boundary | K029 | sterility scan | **No.** Two projected roots; `tools/` (33,331 lines) excluded |
| Projected artifact provenance | — | `capability-authority.test.js` | **No.** Bound capabilities only; 509 files drift unchecked |
| Hand-authored surface shrinkage | ADR-0013 §5 | **none** | — (surface grew +9,211 lines) |
| Statements / SQL in executable bodies | **none** | **none** | — |
| Bootstrap compiler surface | ADR-0014 | policy + baseline + disposition | **Yes** — and it is the one that worked |

The correlation is not subtle. The single violation class that was fully
governed — recorded baseline, closed enumeration, named growth disposition, named
successor, trigger, overdue disposition — is the single one that reached
completion and deleted its surface. Every class governed by prose alone either
grew or drifted.

Three recurring failure modes:

**The narrow wiring.** K029 says "every executable file." The implementation
enumerates two directories. `capability-authority.test.js` asserts the right
invariant on the capabilities it happens to reach. The rule is correct, the
implementation is correct within its scope, and the scope is a fraction of the
rule. Nobody is wrong, and the violation ships.

**The unwired rule.** `verify-resolver-boundary-sterility.feature` existed as a
Gherkin declaration with no provider, no binding and zero references — K029 had
never run. ADR-0013 §5 still has no baseline, no gate and no disposition.

**The exempt interior.** ADR-0013 grants resolver bodies the twelve mechanics on
a semantic justification, and K029 implements the grant as a wholesale exemption.
Everything inside `bootstrap/` and `Install/` is invisible to the only mechanic
scan — which is precisely where the SQL emitter, the domain literals and the
estate schema names all live.

## Part III — The blocking architecture

### The principle

> A governance rule is not in force until a gate exists whose scope is the rule's
> own scope, which runs in the ordinary admission path, and which fails closed.
> Until then the rule is documentation, and the behaviour it describes is
> optional.

This is not a call for more rules. SDA has thirty K-rules and four policies, and
they are well written. It is a call for every existing rule to have a gate that
covers what the rule says it covers.

### Four properties every gate needs

Taken from ADR-0014, the one that worked:

1. **A recorded baseline** — a number, a date and a revision. Without one there is
   no way to say whether today is better than last month.
2. **A closed enumeration or an explicit scope** — which files, stated, so that
   "the gate does not cover this" is visible rather than inferred.
3. **A named disposition** — `BOOTSTRAP_SURFACE_EXPANSION`,
   `RESOLVER_BOUNDARY_DOMAIN_VOCABULARY`. A failure with a name can be searched,
   waived deliberately and counted.
4. **A trigger and an overdue disposition** when the gate is a migration
   instrument rather than a permanent invariant — so a bridge cannot quietly
   become a permanent exemption.

### Step 1 — Add K031: declared statement authority

The rule SQL currently lacks:

> Every database statement executed by any executable body must either (a) appear
> in the enumerated bootstrap-ground list with a written circularity
> justification, or (b) be resolved from declared authority at runtime. Statement
> text may never be constructed by interpolation, concatenation or formatting of
> a runtime value; values reach a statement only as parameters. Any other
> statement construction yields `UNDECLARED_STATEMENT_CONSTRUCTION` and rejects
> admission.

With a companion `governance/statement-authority.policy.v1.json` carrying the
enumerated ground — realistically the applock, the model pin, the session setup
and `DataAccess.GroundRead` per home, roughly a dozen statements total — each
with its justification and a baseline count that may only shrink.

The scan is straightforward: SQL-shaped string literals are easy to detect, and
interpolation into them is easier still (`$"…SELECT`, `f"…INSERT`, template
literals containing `EXEC`). Measured against the current tree it would flag
`RenderMigration` immediately and essentially nothing else in the resolver
homes — which is the right signal-to-noise ratio for a new hard gate.

### Step 2 — Make the scans cover their rules

Three concrete changes, all small:

- Add `tools/` to `PROJECTED_EXECUTABLE_ROOTS` so K029 covers what K029 claims to
  cover. Land as a measured baseline, then a hard gate.
- Lift the digest assertion out of `capability-authority.test.js` into a scan over
  all 54 projection manifests, reporting `PROJECTION_PROVENANCE_MISMATCH`.
- Extend the resolver-body scan past vocabulary to statements (step 1), so that
  the interior of the resolver boundary is no longer wholly exempt. ADR-0013
  grants resolver bodies *mechanics*, not *meaning*; the exemption should be
  scoped to the grant.

### Step 3 — A gate registry, so scope gaps are visible

The root failure mode is that nobody can currently see which rules have gates and
what those gates cover. A single declared registry fixes that:

```json
{
  "registryType": "governance-gate-registry.v1",
  "gates": [
    {
      "rule": "K029",
      "gate": "verify-resolver-boundary-sterility",
      "declaredScope": "every executable file in the repository",
      "actualScope": ["capabilities/sda-tooling/projected-tools",
                      "examples/generic-capability/projected"],
      "scopeGap": "tools/** and languages/**/adapters/** are not scanned",
      "runsIn": "admission",
      "failsClosed": true
    }
  ]
}
```

`declaredScope` comes from the rule text; `actualScope` from the implementation.
A gate whose two scopes disagree without a recorded `scopeGap` is itself a
finding. This is what turns "the gate was wired narrowly" from something a review
discovers into something the repository states about itself.

### Step 4 — Compose the gates into admission

Several of these gates exist and do not run in the ordinary path. The sterility
scan had to be invoked by hand to find the 12 open findings; the capability
digest assertion fails inside a test suite that is not part of the admission
gate. A gate that only a reviewer runs has the same practical force as no gate.

Every registered gate that `failsClosed` should be composed into the admission
decision, with its disposition surfaced by name.

### Immediate, independent of all the above

The dropped triggers in `RenderMigration` should be resolved on their own
timeline. Whether the guards are recreated, whether dropping them is intended,
and whether a provider add is the right operation to remove schema-level
integrity protection are product questions, not architecture questions, and they
should not wait for K031.

## Exit criteria

1. K031 is enforced `hard`; the statement-authority policy enumerates the ground
   with justifications and a shrink-only baseline.
2. No statement text anywhere is constructed by interpolation or concatenation;
   values reach statements only as parameters.
3. K029's actual scope equals its declared scope, or the difference is recorded
   as an explicit `scopeGap`.
4. Every projection manifest is digest-verified by a scan, not by a test that
   reaches a subset.
5. The gate registry exists, and no gate has an unrecorded scope gap.
6. Every `failsClosed` gate runs in admission rather than on request.

## Risks and limits

**A new hard gate on an unmeasured surface stops all work.** K031 is proposed as
a hard gate because measurement suggests it would flag one site. That estimate
should be confirmed by running the scan before the rule is enabled, not after.
The general sequencing rule from the tools review applies: measure, record a
baseline, refuse growth, then tighten.

**Gate registries drift like any other record.** `actualScope` is a claim about
code and will go stale the moment an implementation changes. It should be
generated from the implementation where possible rather than hand-maintained, or
it becomes another document asserting something the code does not do — which is
the exact failure this strategy exists to fix.

**None of this catches structural meaning.** A body can pass every scan here and
still encode an estate-specific ordering, threshold or default. These gates raise
the floor substantially. They do not replace review, and the reviews that
produced these four documents found things no scan would have.

**Blocking is not the same as fixing.** Every gate proposed here prevents new
violations. The existing ones — 509 drifted artifacts, +9,211 lines of tooling
growth, the SQL emitter — still need to be worked through by hand. Gates should
be landed early anyway: the cost of the backlog is fixed, and the cost of letting
it grow is not.
