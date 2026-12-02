# Request — Java at the declared-read port: a carried runner and the JDK's reach

Cross-language request. Date: 2026-12-01. From: sfx-api
(`sfx-api/docs/request-sda-java-at-the-port.md`, at sfx-api `c499d4b`). Status: admitted 2026-12-01.
csharp, node, python and java replay the new shared fixture. No database or estate change.

Owners:
- SDA language maintainers: rule D13's carried runner in all four kernels, and the reach of Java's
  operation interpreter.
- The host: its Java provider authority, its Java bundle-read program and its Java declared-read graph
  (section 7).

## 1. Evidence

From the host's request, reproduced here at `5d48c96f`:

- **Gap 1: a configured capability at Java's declared-read port has no reads.**
  `RequestNamedCapabilityInvocationProvider.invokeConfiguredCapability` (java) first reads
  `execution-delivery`, then the `run-declared-graph` runner's authority, through the context's reads.
  Under D17 a provider bound at the port has none. So every read the port serves is refused with
  `DECLARED_READ_PORT_NOT_BOUND:execution-delivery`, including reads of capabilities the host's bundle
  holds. `NestedInvocationConformanceSuite`'s case "D13/D17: a configured capability bound at the port
  has no reads of its own" records exactly this.
- **Gap 2: a Java operation program cannot compute a pin.** `DeclaredProviderOperation.publicMethod`
  resolves a method only on the value's runtime class, and only when that class is public.
  `MessageDigest.getInstance("SHA-256")` returns a private class, so `hasher.digest` is refused with
  `DECLARED_PROVIDER_METHOD_MISSING:digest`. A bare invocation reaches only the entry class's static
  methods, so `Base64`, `Charset.forName` and `ByteBuffer.wrap` cannot be reached at all.
- **Baseline.** `KernelConformanceSuite` passed 974/974 when run from `languages/java/target/kernel-classes`,
  as CI runs it. The host saw 170 `SEJ_AUTHORITY_MISSING` failures because it ran from a class directory
  outside the SDA root. Those failures say nothing about the kernel either way.

## 2. Decision on item 1: the runner the binding carries

The host offered two shapes. SDA takes the second: **the binding's configuration carries the runner's
graph source beside the target's.**

- It is data, not code ("why isn't this data?"). The runner, `run-declared-graph`, is a declared
  capability: two operations, compile and execute, with their port bindings. The other shape would fix
  that composition as Java code, as a path only Java has, and would duplicate estate authority in the
  kernel.
- The kernel still reads no document and checks no digest. Pinning the runner is the host's job, as
  pinning the graph source already is (D13).
- All four kernels get the same mechanic. With the runner carried, csharp, node and python also skip
  the two reads the configured form makes today.

No delivery target is carried. With the runner carried, the configured form reads nothing, so a target
would select nothing.

## 3. Declared identity

`kernel/semantic-authority/execution/declared-read-port.semantic-authority.json`:

- **D13 (amended).** The configuration may also carry `runnerGraphSource`, the declared graph runner's
  own graph source (`rootScenarioId`, `executionAuthorities`, `interfaceAuthority`). The target then
  runs through that runner. The runner is assembled from the configuration and never read, and the
  configured form reads no execution delivery, so it makes no read of its own. A cell of either graph
  that needs a read sends it through the provider's context, like any other provider.
  - A carried runner has no closure. An operation that composes a scenario is refused with
    `ESTATE_TARGET_CAPABILITY_NOT_RESOLVED:<scenarioId>`.
  - A `runnerGraphSource` that is not an object is refused with
    `CONFIGURED_CAPABILITY_RUNNER_GRAPH_SOURCE_INVALID`.
- **D17 (amended).** In a kernel with no built-in reads, the configured form at the port runs only with
  its runner carried. Without it, its first read, `execution-delivery`, is refused as unbound.
- **Enforcement.** Every producer replays the new fixture
  `conformance/declared-read-port/pinned-document-at-the-port.v1.json`.

No identity is added to runtime code. The fixture's mechanic and profile identities,
`conformance-pinned-document-read-port.v1` and `conformance-pinned-document-read`, exist only in
conformance.

## 4. Per-language implementation (item 1)

Each carrier gains one seam, *carry an authority*. It assembles a capability's bundle from a graph
source and puts it under the selection a read would use. The configured form calls that seam when
`runnerGraphSource` is present; otherwise it reads the execution delivery as before.

| Language | Carrier seam | Configured form |
| --- | --- | --- |
| csharp | `bootstrap/DeclaredOperationCarrier.cs` `CarryAuthority` | `bootstrap/RequestNamedCapabilityInvocationProvider.cs` `InvokeConfiguredCapability` |
| node | `src/kernel/bootstrap/declared-operation-carrier.mjs` `carryAuthority` | `runtimes/node/request-named-capability-invocation-provider.mjs` `invokeConfiguredCapability` |
| python | `kernel/bootstrap/declared_operation_carrier.py` `carry_authority` | `platform/request_named_capability_invocation_provider.py` `invoke_configured_capability` |
| java | `kernel/bootstrap/DeclaredOperationCarrier.java` `carryAuthority` | `platform/RequestNamedCapabilityInvocationProvider.java` `invokeConfiguredCapability` |

The node carrier has no per-carrier declaration map; it keeps carried authorities on the port's carrier
context, and `executeDeclaredCapability` consults them before reading.

## 5. Item 2: the JDK's reach (Java only)

Each operation interpreter reaches its own language's standard library: python through
`import_module`, node through `createRequire`, csharp through `new <Type>, <Assembly>` and .NET
reflection. The invocation forms belong to each language's provider-entry convention, not to a
language-neutral vocabulary. So this is a repair of Java's reach within its Wave 2 convention
([request-java-kernel-parity.md](request-java-kernel-parity.md), amended), not a new cross-language
mechanic. In `adapters/DeclaredProviderOperation.java`:

- **Supertype resolution.** A method is resolved on the value's class when that class is accessible.
  Otherwise it is resolved on the nearest accessible supertypes, superclass before interfaces.
  Accessible means public, enclosed only by public classes, and in a package its module exports.
  Getters and `release` use the same lookup.
- **`static <binary class name>.<method>`.** This calls a public static method of a named class; a
  simple name resolves in the entry's own package, as `new <Type>` does. Refusals:
  - `DECLARED_PROVIDER_CLASS_MISSING:<name>` for an unknown class;
  - `DECLARED_PROVIDER_INVOCATION_INVALID:<invocation>` when no method is named;
  - `DECLARED_PROVIDER_METHOD_MISSING:<method>` for an instance method.

The host's prototype (its Appendix A) is the basis. One difference: an accessible class's search stops
at its own `getMethods()`, which already includes inherited public methods.

## 6. Conformance evidence

`conformance/declared-read-port/pinned-document-at-the-port.v1.json` holds:

- a document and its base64 SHA-256 pin, plus a document that is not UTF-8 with its own pin;
- the carried runner, a host capability with one `document` port, the host's overlay rule and profile;
- one read-document program per language, using only that language's standard library: the host's
  csharp, node and python programs, and the host's Appendix B for java.

Each kernel replays the at-the-port cases:

1. A configured capability that carries its runner answers a read with the pinned document, and the
   delivery's session is never reached. Python and node use an unreachable built-in source. csharp
   records zero session reads and zero authority reads. java has no reads to reach.
2. A document under another pin answers no result. The read is refused with
   `DECLARED_READ_RESULT_INVALID:<readId>` (D3).
3. A carried runner composes no other scenario.
4. A runner graph source that is not an object is refused.

Java also replays the operation-level cases with the host's `readDocument` parameters:

- the pinned document answers `{carry, text}`;
- another pin is refused with `DECLARED_PROVIDER_TARGET_MISSING:match`;
- bytes that are not UTF-8 fail with `MalformedInputException`;
- a missing file fails with `FileNotFoundException`;
- the `static` form's refusals are covered by name.

Full runs on this change:

| Suite | Result |
| --- | --- |
| C# `dotnet test` (.NET 10) | 717 passed, 2 skipped, 0 failed |
| Node `npm test` | 544 passed, 1 skipped, 0 failed |
| Python `pytest tests/conformance` | 1129 passed, 22 skipped, 1 failed |
| Java `KernelConformanceSuite` | 983/983 (974 before; +9) |

The one Python failure, `test_credential_vault.py::test_macos_keychain_realization_fails_closed_without_a_keystore`,
fails the same way on a clean `5d48c96f` checkout on the macOS machine used here. It depends on the
machine's keychain and is not related to this change.

Governance: the K032 amendment `java-at-the-declared-read-port` records Java's carrier at 285 lines (from
267). The ceiling moves from 18370 to 18388.

## 7. What the host does next

This is host work, not SDA's.

- **Carry the runner.** Put a runner's graph source in the Java authority's port binding as
  `runnerGraphSource`, beside `graphSource`. The other languages may carry it too; it saves them two
  reads per port read. Corrected 2026-12-02: the bundle holds no `run-declared-graph`, so the host
  carries its own runner (`sfx-api/providers/host-graph-runner.json`). Its execute binding must carry
  the estate runner's value-graph overlay rules, which bind `sda-authority-transformation-port.v1` and
  the value-graph operations to `sda-semantic-value-graph-provider.v1`. Without them, realizing the
  host's graph fails with `SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING:
  'sda-authority-transformation-port.v1'`. The fixture's runner, with empty `overlayBindings`, serves
  only a graph that uses no value-graph mechanic.
- **Declare the Java program.** Add Appendix B as the `java` program of `sfx-api-host-bundle-read`. The
  derived Java provider entry must name `java.security.MessageDigest` in `type`, `module` or
  `providerModule`, the fields `ProviderModules.load` reads. The fixture's `programs.java.entry` is one
  working form.
- **Remove the built-in read step from the Java graph.** The host's derived Java graph still binds
  `answer-host-declared-read-session` to `sda-kernel-built-in-read.v1`. Java's registry has no rule for
  that step (D17), so the whole graph is refused when it is realized, before any branch is chosen:
  `SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING: 'sda-kernel-built-in-read.v1'` (probed on this
  change). Superseded 2026-12-02 by
  [request-java-host-provider-parity.md](request-java-host-provider-parity.md): the Java session step
  binds the host's estate-read provider, `sfx-sqlserver-read-provider.v1`. It answers every estate read
  as C#'s built-in reads do, so the bundle need not answer `execution-delivery` or `reuse-generation`.
- **Expect bundle failures as invalid results.** When the bundle read fails, for example on another
  pin or a missing document, the graph has a failed disposition and no result. The port then refuses
  the read with `DECLARED_READ_RESULT_INVALID:<readId>` (D3). The program's own refusal stays in the
  graph's testimony. This is how every kernel already behaves.

## 8. Exit criteria

- [x] D13 and D17 are amended. `runnerGraphSource` runs the configured form with no read of its own in
      csharp, node, python and java.
- [x] Java's interpreter resolves methods on accessible supertypes and calls `static <class>.<method>`.
      The host's Appendix B program reads a pinned document and refuses a wrong pin, non-UTF-8 bytes
      and a missing file, as the other three languages' programs do.
- [x] `pinned-document-at-the-port.v1.json` is replayed by all four kernels. The full suites are green
      except one recorded, unrelated machine-local Python case.
- [x] The K032 amendment is recorded. Java's provider-entry convention is amended in
      [request-java-kernel-parity.md](request-java-kernel-parity.md).
- [ ] Host: the Java authority carries the runner, declares the Java bundle-read program, and drops
      the built-in read step from its Java graph (section 7).
