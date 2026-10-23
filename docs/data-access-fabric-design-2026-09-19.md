# The data-access fabric: the pattern the violations are missing

**Status:** Design proposal - partly superseded by ADR-0016
**Date:** 2026-09-19

> **Superseded in part.** ADR-0016 makes the provider-profile schema and generic
> resolver the kernel boundary. This proposal's acceptance of a `DataAccess`
> primitive, a SQL ground read, or a data-access contract as kernel authority is
> superseded. Data access is host/consumer provider implementation behind the
> generic provider profile and resolver. The source-kind registry analysis below
> remains useful evidence of the missing generic resolver; the database-shaped
> authority and kernel `DataAccess` are not the target.
**Scope:** `DataAccess`, `AuthorityRead`, `platform-effect-mechanics.authority.v1`, the database seam in all resolver homes
**Related:** [statement authority and violation blocking](statement-authority-and-violation-blocking-strategy-2026-09-19.md), [SEJ resolver opportunity](semantic-executable-json-resolver-opportunity-research-2026-09-19.md), [domain leakage](kernel-domain-leakage-remediation-strategy-2026-09-19.md)

## Summary

The blocking strategy forbids constructing statement text in code. A prohibition
without an alternative does not remove a violation; it relocates it. This
document is the alternative.

The central finding is that **SDA already has the clean pattern, applied
everywhere except the database.**

`platform-effect-mechanics.authority.v1` declares **18 platform mechanics**, each
classified `observation` or `effect`, versioned, and carrying an authority
digest. The filesystem alone gets nine of them — `read-file-bytes`,
`write-file-bytes`, `write-file-atomically`, `rename-file`, `create-directory`,
`file-exists`, `file-stat`, `realpath`, and an
`atomic-current-pointer-compare-and-swap`. HTTP, bounded process execution, the
clock, random identity and credential reads all have declared ports.

**The database has none.** Not one of the 18 mechanics touches it. Instead it is
served by a bespoke `DataAccess` loader that sits outside the catalog, supports
reads only, hard-binds to T-SQL, and has no schema in a directory containing 104
of them.

That is not a coincidence with the violations found in the other reviews. It is
their cause. `ProviderAddCommand.RenderMigration` hand-rolls interpolated T-SQL
with a trigger-dropping cursor **because the fabric offers nothing else**: there
is no declared write, so the write went around the fabric. A developer doing the
right thing had no right thing available.

The proposal: promote data access to a first-class platform port family matching
the catalog that already governs every other effect surface.

## The asymmetry, in one picture

```text
  platform-effect-mechanics.authority.v1    (versioned + authorityDigest)
  +--------------------------------------------------------------------+
  |  filesystem   read-file-bytes .......................  observation  |
  |               list-directory / file-exists / stat ...  observation  |
  |               write-file-bytes ......................  effect       |
  |               write-file-atomically .................  effect       |
  |               rename-file / create-directory ........  effect       |
  |               atomic-pointer-compare-and-swap .......  effect       |
  |  network      perform-http-exchange .................  effect       |
  |  process      execute-bounded-process ...............  effect       |
  |  clock        read-clock ............................  observation  |
  |  identity     generate-random-identity ..............  effect       |
  |  credential   read-environment-credential ...........  observation  |
  |                                                                     |
  |  database     ( nothing -- 0 of 18 )                                |
  +--------------------------------------------------------------------+

                    ... meanwhile, outside the catalog:

  +---------------------------+
  |  DataAccess               |   reads only
  |  bespoke class, 3 homes   |   sourceKind hard-bound to "tsql"
  |                           |   no schema (of 104 in kernel/schemas)
  |         NO WRITES         |   resultMapping = index check only
  +---------------------------+
               |
               |  a write is needed, the fabric offers nothing
               v
       ProviderAddCommand.RenderMigration
       $"... EXEC model.install_provider_binding_change @document = N'{doc}'"
       + schema names + trigger conventions + DROP TRIGGER cursor
```

The violation is downstream of the blank cell.

## What exists today

More than the violations suggest. The read path is genuinely well built, and its
discipline is worth stating before proposing changes to it.

### `DataAccess` — a declared read fabric

| Capability | Status |
| --- | --- |
| Reads keyed by `readId`, resolved from a declared authority | Present |
| `sessionPolicy` with per-member declared statements | Present (recently added) |
| Authority content digest verified on load (`DATA_ACCESS_AUTHORITY_CONTENT_DIVERGED`) | Present |
| Single irreducible ground read to bootstrap the authority | Present, argued in place |
| `sourceKind` discriminator per read | Present |
| `resultMapping.recordsets` index checking | Partial |
| Implemented in C#, Python, Node | All three |

Every failure is named and fails closed: `DATA_ACCESS_READS_NOT_DECLARED`,
`DATA_ACCESS_READ_NOT_DECLARED`, `DATA_ACCESS_STATEMENT_MISSING`,
`DATA_ACCESS_SESSION_POLICY_STATEMENT_NOT_DECLARED`. This is careful work.

### `AuthorityRead` — the discipline, already stated

```csharp
/// The loader's declaration read. It assembles a capability's executable
/// authority by resolving declared data-access reads -- never by carrying a
/// statement of its own. The query runner is injected by the caller that owns
/// the session; this class never resolves a database checkout.
```

That comment is the pattern. A layer that needs data names a declared read, and
the statement, the session and the connection are somebody else's concern. Where
this discipline is followed, the code is clean. The problem is that it is only
available for reads.

### `platform-effect-mechanics.authority.v1` — the actual template

```
observation: read-file-bytes, list-directory, file-exists, file-stat,
             file-lstat, realpath, read-environment-credential,
             read-os-environment-credential, read-clock
effect:      write-file-bytes, write-file-atomically, rename-file,
             create-directory, perform-http-exchange, execute-bounded-process,
             generate-random-identity, exclusive-create-or-exact-match,
             atomic-current-pointer-compare-and-swap
```

Eighteen mechanics, `authorityVersion`, `authorityDigest`, `lifecycle`, `family`,
and an observation/effect split that tells the execution graph what may be
reordered, retried or replayed and what may not.

This is what a governed effect surface looks like in this repository. The
database is the only major one that does not have it.

## The four gaps

### 1. There is no write path — and that is why the violations exist

`DataAccess` exposes `reads`. There is no `writes`, no `commands`, no
`mutations`, no `ExecuteAsync`. Confirmed across all three homes.

So when provider installation needed to change the estate, the fabric had nothing
to offer and the author did the only available thing: built a T-SQL string. The
resulting `RenderMigration` hard-codes schema names, a stored-procedure name and
a trigger-naming convention, drops integrity triggers in a cursor loop without
recreating them, escapes an interpolated JSON document with
`.Replace("'", "''")`, and shells out to a Node script in a different language
home to execute the result.

Every one of those is a symptom. The disease is that the write had nowhere
declared to go.

This is worth stating plainly because it changes what "fixing" means: the SQL in
`ProviderAddCommand` is not a lapse in discipline to be corrected by review. It
is the predictable output of a missing abstraction, and it will recur at the next
write.

### 2. `sourceKind` is a seam with exactly one value

```csharp
var sourceKind = entry["sourceKind"]?.GetValue<string>();
if (sourceKind != "tsql")
    throw new InvalidOperationException($"DATA_ACCESS_SOURCE_KIND_NOT_RESOLVED:{sourceKind}:{readId}");
```

The discriminator exists, is checked, and fails closed with a named disposition.
The fabric is *shaped* for pluggable backing stores and *bound* to one.

That shape is valuable and half-realised. A declared read whose `sourceKind` is
`tsql` today could be `postgres`, `http`, `file` or `in-memory` tomorrow without
any caller changing — but only once resolution goes through a registry rather
than an equality check.

The consequence today is concrete: the kernel cannot be exercised against
anything but SQL Server, which is part of why Python and C++ sit at `NOT_READY`
on the cross-language conformance vectors while Go and Java pass.

### 3. The fabric has no schema

`kernel/schemas/` holds **104 schemas**. None of them describes the data-access
authority.

The authority document exists only as `content_bytes` in a database row. It
cannot be validated before use, diffed in review, versioned explicitly, or
checked by any of the gates proposed in the blocking strategy. Its digest is
verified — so it cannot be tampered with — but nothing checks that it is
*well-formed*, only that it is *unchanged*.

Compare K021, which requires every declared consumer contract to resolve to
schema authority with stable identity and digest, enforced around execution. The
fabric that serves those contracts is held to a lower standard than the contracts
it serves.

### 4. Reads have no result contract and no effect classification

`resultMapping.recordsets` validates that a declared index exists within range.
It does not validate shape, types or nullability. A read that returns the wrong
columns fails somewhere downstream, as a null dereference or a cast, far from the
declaration that was wrong.

And nothing classifies a data operation as observation or effect — the
distinction every other platform mechanic carries. Without it the execution graph
cannot know whether a data operation is replayable, whether it may be reordered
against a file write, or whether it belongs inside a transaction boundary.

## The target: data access as a platform port family

### Read path today, and where it stops

```text
  caller ("I need this capability's authority")
     |
     v
  AuthorityRead ........... names a readId, never a statement   [GOOD]
     |
     v
  DataAccess.reads[readId]
     |
     +-- sourceKind != "tsql" --> DATA_ACCESS_SOURCE_KIND_NOT_RESOLVED
     |                            (a real seam, exactly one value)
     v
  declared statement  +  input bound as parameters
     |
     v
  pinned session ......... declared sessionPolicy               [GOOD]
     |
     v
  recordsets
     |
     +-- resultMapping: does index N exist?  <-- no shape, no contract
     v
  caller

  ===================== and for a write =====================

  caller ("I need to change the estate")
     |
     X   no path exists
```

### The target shape

```text
   DECLARATION                RESOLVER(0)                    STORE
   -----------                -----------                    -----

   sessionPolicy  ---\    open-pinned-session      \
   reads[readId]  ----+-->  resolve-declared-read   >-- sourceKind ---> tsql
   changes[id]    ---/    execute-declared-change  /     registry       postgres
                          begin/commit/abandon                          http
                                    |                                   file
                                    |
                          every mechanic carries
                       classification: observation | effect
                                    |
                                    v
                            execution graph
                 (knows what may be replayed, reordered,
                  or must sit inside a change scope)

   one edge stays irreducible:

   DataAccess.GroundRead --> fetches the authority that declares all of
                             the above.  Circular by nature; argued in
                             place; enumerated by the statement policy.
```

### The mechanic set

Modelled directly on the filesystem family, which is the closest analogue — a
durable store with reads, writes and atomicity requirements.

| Mechanic | Class | Purpose |
| --- | --- | --- |
| `resolve-declared-read` | observation | Execute a declared read by `readId`, return a contract-validated result |
| `open-pinned-session` | effect | Acquire the session under declared session policy |
| `close-session` | effect | Release it |
| `execute-declared-change` | effect | Execute a declared change operation by `changeId` with bound parameters |
| `begin-change-scope` / `commit-change-scope` / `abandon-change-scope` | effect | Transaction boundary as a declared operation |
| `resolve-store-capability` | observation | What the bound store supports, so a read can fail closed rather than fail late |

Each carries an `authorityDigest`, a classification, and a per-language provider
registered in the mechanic registry — the same mechanism `MechanicRegistry`
already uses, and the same one the SEJ research found already carries ten
execution-pattern resolvers in three languages.

### What a declared change looks like

The key claim: **a declared write is the same shape as a declared read.** An
operation id, a source kind, a parameter contract, a result contract, an effect
classification. Nothing new is invented.

```json
{
  "changeId": "install-provider-binding-change",
  "sourceKind": "tsql",
  "classification": "effect",
  "operation": { "kind": "procedure", "name": "model.install_provider_binding_change" },
  "parameters": [
    { "name": "document", "contract": "provider-binding-change.v1", "binding": "parameter" }
  ],
  "resultContract": "provider-change-installed.v1",
  "scope": { "transaction": "required", "isolation": "declared" },
  "preconditions": [
    { "declaredGuardSuspension": "model-write-guards", "restoreRequired": true }
  ]
}
```

Applied to `ProviderAddCommand`, every violation from the blocking document
dissolves into a declaration:

| Violation today | Under the fabric |
| --- | --- |
| `s.name IN ('model','source')` interpolated | A declared guard-suspension scope naming its schemas as data |
| `model.install_provider_binding_change` literal | `operation.name`, resolved from the declaration |
| `t.name LIKE 'guard%'` as `WHERE` logic | A declared guard set, reviewable and explicit |
| Triggers dropped, never recreated | `restoreRequired: true` — the fabric restores or fails closed |
| `.Replace("'", "''")` on an interpolated document | `binding: "parameter"`; no escaping exists to get wrong |
| Shells out to `run-migration.mjs` | `execute-declared-change`, resolved per language |

The `restoreRequired` flag is the sharpest illustration. Today, whether the
integrity guards come back depends on someone remembering to write a
`CREATE TRIGGER`. Under a declared scope it is a property of the declaration, and
its absence is a validation error rather than a silent permanent change to the
estate.

### What stays irreducible

The ground read. `DataAccess.GroundRead` fetches the authority that declares
every other read; discovering that declaration would require already being able
to read. One statement per home, argued in place. The fabric does not remove it
and should not try — it should enumerate it, which is exactly what the
statement-authority policy in the blocking strategy proposes.

## How this composes with the other work

**With the blocking strategy.** K031 forbids constructing statement text. This
fabric is what you use instead. They must land together: the ban without the
fabric makes the next write harder and no cleaner, and the fabric without the ban
leaves the old path open. The declared-change vocabulary is also what makes K031
cheap to enforce — a scan for SQL-shaped literals outside the enumerated ground
becomes unambiguous once there is somewhere else for them to live.

**With the SEJ research.** A declared change is a declaration interpreted by a
per-language resolver — structurally identical to the execution patterns and the
32-op transformation vocabulary that six languages already implement. This is not
a second substrate; it is the same one extended to the database. The
`sourceKind` registry is the data-access analogue of the pattern registry.

**With domain leakage.** Schema names, procedure names and guard conventions move
out of resolver bodies and into declarations, where estate-specific content is
legitimate. This closes the Tier-2 leakage in the Python and Node read sessions
by construction rather than by editing, and it removes the category of leakage
K030's denylist cannot see.

**With conformance.** This is the payoff for Java, Kotlin, Swift and Go. Today,
giving a language database access means writing a bespoke loader — which is why
none of them has one. Under the fabric it means registering providers for a
bounded mechanic set against a shared declaration. The same trade the SEJ
research identified: a countable, conformance-testable surface instead of an
open-ended hand-authored one.

## Migration path

1. **Schematise what exists.** Write `data-access-authority.v1` into
   `kernel/schemas/` describing today's `reads`, `sessionPolicy` and
   `resultMapping`, and validate on load. Pure addition — nothing changes
   behaviour, and the fabric becomes reviewable for the first time.
2. **Add result contracts to reads.** Extend `resultMapping` from index checking
   to contract references, per K021's standard. Failures move from downstream
   nulls to the declaration that is wrong.
3. **Add the change vocabulary and one declared change.** Use
   `install-provider-binding-change` as the pilot — it is the live violation, it
   is bounded, and proving it removes a trigger-dropping SQL emitter from the
   kernel. Land `restoreRequired` with it.
4. **Register the family in the mechanics catalog.** Move data access from
   bespoke class to declared port family beside the other 18, with observation/
   effect classification.
5. **Make `sourceKind` a registry lookup.** Replace the equality check with
   provider resolution. At this point a second store kind becomes possible, and
   the read path stops being SQL-Server-only.
6. **Retire the bespoke loader.** `DataAccess` becomes a thin binding over the
   declared family, in the same shape `MechanicRegistry` already has.

Steps 1 and 2 are safe and independently valuable. Step 3 is where the current
violation is actually removed. Steps 4–6 are the generalisation and can follow.

## Risks and open questions

**Declared changes are more dangerous than declared reads.** A read that is wrong
returns bad data; a change that is wrong alters the estate. The change vocabulary
needs stronger admission than the read vocabulary — a digest, a review trail, and
probably an explicit allowlist of which changes an install path may invoke.
Getting this wrong makes a trigger-dropping migration easier to write, not
harder, which would be the worst possible outcome of this proposal.

**Transaction semantics do not generalise cleanly.** `begin`/`commit`/`abandon`
is a SQL-shaped model. A `sourceKind` of `http` or `file` has no equivalent, and
forcing one produces a lowest-common-denominator abstraction that serves nothing
well. `resolve-store-capability` is in the mechanic set to let a declaration fail
closed against a store that cannot honour it, but the boundary needs designing
rather than assuming.

**The authority still lives in the database.** Schematising it does not move it.
A fabric whose own declaration is only reachable through the fabric is
circular — tolerable, since the ground read already addresses exactly this, but
it means the schema in step 1 validates content that no reviewer sees in a diff.
Whether the authority should also have an on-disk source of truth, projected into
the database, is a genuine open question and probably the most consequential one
here.

**The pilot may not generalise.** `install-provider-binding-change` is a
procedure call with one parameter — close to the easiest possible declared
change. The guard-suspension scope it needs is the hard part and is not
representative of simpler changes. A second, differently-shaped pilot should
follow before step 4 freezes the vocabulary.
