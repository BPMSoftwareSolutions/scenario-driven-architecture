# Request — Java reaches everything C# reaches, through host providers

Cross-language request. Date: 2026-12-01. Owner's direction (2026-12-01): "We need parity with C#, and
I don't want to see anything less than that", with parity delivered by host providers rather than by
copying C#'s ledgered kernel code into Java. Status: in progress. Section 4 tracks each item.

Owners:
- SDA language maintainers: rule D18 (the delivery lifetime) in csharp, node, python and java, and the
  parity evidence.
- The host (sfx-api): the Java providers in section 3 and their wiring.

## 1. Evidence: what C# reaches that Java does not

Java already matches C# on every mechanic the kernel owns. The capability parity ledger shows 0
failures and all 13 mandatory mechanics for java, and `KernelConformanceSuite` passed 983/983 when this
request opened (section 4 has the counts after it). What C#
still reaches beyond that is code the violation ledger records as kernel debt (AGENTS.md, ADR-0016/0019).

**Registry difference.** Every entry in `kernel/semantic-authority/consumer/csharp-mechanic-registry.authority.v1.json`
that the java registry lacks is ledgered:

| C# entry | What it does in C# | Ledger |
| --- | --- | --- |
| `sda-kernel-built-in-read.v1` (scheduler provider, overlay rule) | a graph cell reads the live estate on the delivery's SQL session | KV-001 |
| `sda-credential-vault-port.v1` | DPAPI and keychain vault | KV-005 |
| `sda-governed-filesystem-output-port.v1` | governed filesystem writes | KV-004 |
| `sda-argv-reading-port.v1` | process arguments; the parity ledger owes no parity | KV-006 |

**Under the built-in reads.** C# opens and pins its own estate session:
- `bootstrap/DataAccess.cs` holds a fixed ground read.
- `bootstrap/DatabaseReadSession.cs` takes an applock pin and the model pin, reads the session policy,
  digests the model definitions, impersonates, and normalizes and digests every result.
- `bootstrap/SqlResidentSessionGround.cs` keeps one connection per resident process and one
  transaction per envelope, rolled back at the envelope's end.
- `bootstrap/DeclaredChangeRunner.cs` runs each declared change in a serializable transaction.

The only source kind the default source registry serves is `tsql`.

**Cases java records as not applicable.** Each cites KV-001, KV-005 or KV-006: the live estate session,
the SqlClient and pyodbc change runners, vault, keychain and provisioning, the Windows launcher and
process restriction.

## 2. Decision

Java gains none of that code. ADR-0016 already names the conforming shape: a host provider such as
`sfx-sqlserver-read-provider.v1`, engine code written once on the host, with each database bound as
data. No repository has it yet in any language. Java gets the same reach as C# when the host binds:

- an estate-read provider that answers every declared read exactly as C#'s built-in reads do;
- a declared-change runner on `sda-kernel-declared-change-runner-port.v1` (H3);
- a trusted-channel provider on `sda-kernel-trusted-channel-port.v1` (H2);
- a Java program for every host provider that is declared only for csharp.

One kernel mechanic is missing for the estate-read provider to give C#'s guarantees. C# holds one
pinned, impersonated transaction per delivery. That makes every read of a delivery coherent by
construction (D10), and it rolls the transaction back when the delivery ends. A host provider has no
way to know where a delivery begins and ends. Rule D18 gives it one.

**D18.delivery-lifetime** (admitted in `declared-read-port.semantic-authority.json`):

- Each delivery has one lifetime, begun with its declared reads and ended with the delivery.
- The port provider's context carries it as `deliveryLifetime`: a function of one argument that
  registers a release. The type per language:

  | Language | Type |
  | --- | --- |
  | java | `Consumer<AutoCloseable>` |
  | csharp | `Action<Func<ValueTask>>` |
  | node | a function taking a function |
  | python | a callable taking a callable |

  Its identity is the delivery's, so a provider may key its own state on it.
- The configured form (D13) passes the same lifetime to every port and provider its graphs realize. A
  request-named child on the parent's reads shares the parent's lifetime.
- When the delivery ends, the kernel runs each registered release once, last first, after the last
  read and whatever the disposition. A failing release does not change the outcome, and a release
  registered after the end runs at once.
- A resident kernel's `reuse-generation` read falls within the lifetime of the envelope it keys.

Where each kernel keeps the lifetime:

| Kernel | Lifetime owned by | Ended |
| --- | --- | --- |
| java | `DeclaredReads` | by the one-shot entry and the resident loop |
| csharp | `DataAccess` | one-shot paths before rollback; resident loop before revert and rollback |
| node | the delivery's query runner (one delivery makes several data accesses on it) | inside the session, before rollback |
| python | `DataAccess` | the shared command path; the resident envelope also ends it |

**Reuse-generation read.** It falls within the envelope's lifetime in every kernel:

- Java sends it through the port within the lifetime.
- csharp and python make it as a built-in read on the envelope's own transaction, now on a data
  access that holds the envelope's lifetime.
- node makes it on the envelope's own query runner, which the lifetime is keyed on.

## 3. Host work (sfx-api)

| Item | Java shape | Matches |
| --- | --- | --- |
| Estate reads | `sfx-sqlserver-read-provider.v1`: a host Java module using JDBC (the mssql-jdbc jar as a host dependency). Per delivery lifetime: one transaction, `SET ARITHABORT ON`, the shared `sidefx:model-write` applock, the model pin, the ground read, the session policy's model definitions digested as `viewDefinitionDigest`, then impersonation. Each read runs the authority's declared `tsql` statement with `@input`, `@estate_model_pk`, `@snapshot_id`, `@projection_id` and `@view_definition_digest`, normalizes values as `DatabaseReadSession.NormalizeSql` does, and returns the same result envelope (identity fields, digests, `rowLimit`, `truncated`, `rowCounts`, `disposition`). The lifetime's release reverts and rolls back. | `DataAccess.cs`, `DatabaseReadSession.cs`, `SqlResidentSessionGround.cs` |
| The host's Java declared-read graph | The session branch binds the estate-read provider's port instead of `sda-kernel-built-in-read.v1`; bundle reads are unchanged. The binding carries `runnerGraphSource` (D13). | `answer-host-declared-read` |
| Declared changes | A Java runner on H3: a serializable transaction, the model pin, admission against the authority, execution, commit for `install` and rollback for `preflight`, and the same receipt. `kernel/bootstrap/DeclaredChangeTransaction` is the seam. | `DeclaredChangeRunner.cs` |
| Trusted channel | H2 answers `{channelKey, keyId}` from the host's environment, as C# reads `SDA_TRUSTED_INVOCATION_CHANNEL_KEY`. Corrected 2026-12-02: an event port binds a module and export, not a declared operation program, so H2 is host Java code (sfx-api's `sfx.hosted.channel.TrustedChannel.material`). | KV-005 environment read |
| Host providers declared only for csharp | Java programs for the five declared programs: `sfx-api-ingress-compose.v2`, `sfx-api-run-trace-encode.v2`, `sfx-identity-login-open.v2`, `sfx-identity-login-derive.v2` and `sfx-api-host-child-process`. `sfx-api-host-bundle-read` is done (Appendix B of request-sda-java-at-the-port.md); the `sfx-api-acceptance-*-only` probes are per language by design. | each csharp program |
| Host code in `Sfx.HostedProviders.dll` | Java ports of the ten C# host modules: `sfx-api-content-selection`, `-content-receipts`, `-content-retained-reference`, `-content-projection`, `-content-package` (`ContentProjection`), `sfx-api-publication-selection`, `-publication-answer` (`PublicationProjection`), and `sfx-api-host-http-request`, `-host-acceptance-record`, `sfx-api-ingress-resolve.v2` (`HostedAcceptance`). | `providers/hosted/*.cs` |

## 4. Tracking

- [x] D13 carried runner and Java's interpreter reach
      ([request-java-at-the-declared-read-port.md](request-java-at-the-declared-read-port.md)).
- [x] D18 in java, csharp, node and python. All four replay
      `conformance/declared-read-port/delivery-lifetime.v1.json`.
      Results on this change:

      | Kernel | Result |
      | --- | --- |
      | java | `KernelConformanceSuite` 1003/1003; SEJ 214/214; consumer 53/53 |
      | csharp | 733 passed, 2 skipped |
      | node | 248/248, `test:sej` 544 passed, 1 skipped |
      | python | 1146 passed, 22 skipped, 1 known machine-local keychain failure |

      These counts include the value-graph item below.
      The K032 amendment `java-delivery-lifetime-d18` records Java's growth.
- [x] A value-graph cell's null outcome (reported by sfx-api on 2026-12-02 against `c7e5ccf`). Java's
      `sda-semantic-value-graph-provider.v1` refused a null outcome that C# answers as a declared
      value. The host's declared-read graph has a `literal null` answer step and an `if … else null`
      route, so every host read failed in Java. Java now follows C#'s rule; sfx-api made the fix in this
      working tree. Python also differed: it answered null where every other kernel refuses a literal
      with no `value`, and it now refuses too. The shared vector
      `conformance/execution-graph/value-graph-cell-outcomes.v1.json` is replayed by all four kernels.
      It rules value against refusal, and it records two open questions: the variant a null names
      (csharp and java name VALUE; node and python leave it to the scheduler, which infers it) and
      whether a `find` with no match continues the collection recurrence (node does; csharp and java
      do not).
- [x] Host: the estate-read provider in Java (`sfx-api/providers/hosted/java`). Its values and digests
      equal C#'s on all 49 reference values that C#'s own `DatabaseReadSession` produced. Its protocol
      is proven against a scripted estate: 61/61. Live acceptance goes through the deployed host.
- [x] Host (sfx-api, uncommitted, reported 2026-12-02): the Java authority carries the runner and binds
      the estate-read provider and H2. The image builds the provider against the staged kernel and pins
      mssql-jdbc 13.6.2.jre11 by SHA-256, and Java kernels get the estate credential. Verified locally:
      `read-api-host-configuration`, `probe-hosted-execution-java` and H2. The image stages only a clean
      SDA install, so it waits on SDA committing the value-graph null-outcome fix.
- [ ] Host (sfx-api `8d59907`): the Java change runner on H3,
      `sfx.hosted.estate.ChangeRunner.execute`, bound in preflight mode as the C# kernels run. It
      mirrors `DeclaredChangeRunner.cs` over SDA's Java declared-change law and runs on a fresh
      connection of its own. The estate connection now issues its own `BEGIN TRANSACTION` and
      rollback, as C#'s `SqlTransaction` does, because mssql-jdbc's auto-commit off is
      `implicit_transactions`, under which a transaction-owned applock is refused.
      Not done (ruled 2026-12-02): hand-written provider tests are not the evidence. The
      contract-driven suites `sfx-api/conformance/suites/sqlserver-read-envelope.v1.json` and
      `sqlserver-declared-change-runner.v1.json` state both behaviors as data, with the estate
      a declared conversation. Through SDA's driver (`sfx-api/tools/test-conformance.sh`), 3 of
      10 vectors pass (the refusals before connecting) and 7 fail. These go green when SDA's
      declared collaborators land
      ([request-contract-driven-conformance-suite.md](request-contract-driven-conformance-suite.md)
      §10 unit 5) and the host binds a JDBC adapter for the declared conversation. On the
      provider before the fix (`576dbb4`), the read vectors stop at `autoCommit false` where the
      conversation declares `BEGIN TRANSACTION;`.
- [x] Java trace encoding exposed a difference in the existing `json-text` parameter. For an
      input array holding `1e-05` and `-0`, C# passed the original number tokens to the provider.
      Java passed `0.00001` and `0`, changing the content digest. Java's parser now retains those
      spellings for compact serialization. Canonical serialization still uses the numeric value.
      The host supplies string escaping and compression through its declared program. The Java
      declared-provider conformance suite checks the number tokens and canonical form. The host
      compares its Java results with C# on macOS and Linux x86_64. Node and Python have no
      declared trace encoder in this host.
- [ ] Host: Java programs for the four remaining csharp-only declared programs, and Java ports of the ten
      `Sfx.HostedProviders.dll` modules.
- [ ] Parity acceptance: the same delivery through a C# kernel and a Java kernel gives the same answer
      against the live estate.
