# Java Scenario Kernel Implementation

Java implementation of the language-neutral Scenario Kernel.

## Status

Java is an obligation target beside csharp, node and python
([docs/request-java-kernel-parity.md](../../docs/request-java-kernel-parity.md),
waves 1-5 green). It is at parity with the conforming kernel surface, and the
kernel added for parity carries none of the debt the
[violation ledger](../../docs/kernel-violation-ledger.md) records: no built-in reads
or database session, no credential store, no process isolation, no
filesystem-output provider. The java platform files the ledger already lists
(`platform/GovernedEffectPorts.java`, the filesystem artifact stores,
`platform/AdmittedConsumerPlatform.java`, `presentation/javafx`) predate this
work and leave with their ledger entries.

- Every declared read goes through the provider the host binds to
  `sda-kernel-declared-read-port.v1`; with nothing bound the kernel refuses
  `DECLARED_READ_PORT_NOT_BOUND` (rule D17). The trusted channel's material and the
  declared-change runner come from providers the host binds to
  `sda-kernel-trusted-channel-port.v1` and `sda-kernel-declared-change-runner-port.v1`.
- Running against the live estate therefore needs host-owned java providers for
  those ports (for example the java entry of `sfx-sqlserver-read-provider.v1`),
  which live with the host, not here.
- The kernel boots as a process (`scenario.kernel.kernel.bootstrap.KernelEntry`,
  one-shot or `--resident-envelopes`), installs, verifies, switches and accepts
  itself (`install`, `verify`, `switch`, `accept`).

## Architecture

```
src/main/java/scenario/kernel/
  ├── kernel/              (kernel binding)
  │   ├── bootstrap/       (entry, resident delivery, command carrier, invocation boot,
  │   │                     declared-read port, host-bound ports, observation, declared change)
  │   └── install/         (installer and acceptance)
  ├── platform/            (graph compiler, scheduler, providers, execution patterns,
  │                         nested and projected invocation, declarative mechanics)
  ├── adapters/            (JSON, canonical record and CE1, SEJ engine, provider modules)
  ├── execution/           (execution ports)
  ├── generated/           (projected types from kernel schemas)
  └── generatedexecution/

src/test/java/scenario/kernel/conformance/
  KernelConformanceSuite   (every shared-corpus area, run by CI)
  SejConformanceSuite, ConformanceSuite (legacy consumer graph)
```

## Language Binding

See **binding/scenario-kernel-java.binding.json** for binding manifest.

## Getting Started

The implementation targets Java 17. The existing dependency-free execution
conformance suite is in `src/test/java/scenario/kernel/conformance/ConformanceSuite.java`.
Its five legacy fixtures are separate from the current 120-case SEJ corpus.

The old repository-root npm harness has been retired. The native Java SEJ route
is `scenario.kernel.conformance.SejConformanceSuite`, compiled with `javac` and
run from the repository root; the verification recipe and the five-language CI
workflow both invoke it.

The shared-corpus kernel suites run together from the repository root (JDK 17):

```sh
javac --release 17 -encoding UTF-8 -d languages/java/target/kernel-classes \
  $(find languages/java/src/main/java languages/java/src/test/java -name '*.java')
java -ea -cp languages/java/target/kernel-classes scenario.kernel.conformance.KernelConformanceSuite
```

Each area is also runnable alone (`...conformance.<Area>ConformanceSuite`). The
shared mechanic vectors run through
`node conformance/execution-graph/run-mechanic-conformance.mjs conformance/execution-graph/java-mechanic-evaluator-bridge.mjs`.

## Important

- Consume shared semantic authority; implement language and host mechanisms locally
- Projected records and enums in `src/main/java/scenario/kernel/generated/`
- Keep kernel core minimal
- All conformance tests use shared corpus from `/conformance`
