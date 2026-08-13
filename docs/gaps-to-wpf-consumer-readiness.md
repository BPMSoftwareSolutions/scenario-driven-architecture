# WPF consumer readiness: consumer zero-code and provider semantic-closure status

## Outcome

SDA supports a generated, file/fixture-backed WPF consumer without
consumer-authored C#, XAML, ViewModels, commands, converters, or event handlers.
Job Market Intelligence is the first downstream workspace using this path.
This proves consumer-authoring sterility. It does not yet prove complete
semantic replacement of the handwritten WPF presentation provider.

The supported chain is:

```text
consumer UI authority + interface binding + query catalog
  -> consumer compiler
  -> sterile generated WPF project/XAML/ViewModel seam
  -> handwritten ScenarioKernel.Wpf runtime (frozen migration oracle)
  -> admitted C# execution and query platform
```

The Scenario Kernel and the consumer scenario circuit remain presentation
neutral. UI mechanics are platform mechanics, not application behavior.
The framework-neutral parity model and its honest current boundary are defined
in [ui-authority-and-parity.md](ui-authority-and-parity.md).

## Readiness

| Area | Status |
|---|---|
| JMI scenario execution in C# | Ready |
| Public in-process execution and query APIs | Ready |
| Target-scoped C# `ui` interface bindings | Ready |
| Admitted generic WPF platform capability | Ready |
| Projected application, XAML, ViewModel, commands, and bindings | Ready |
| Complete semantic replacement of `ScenarioKernel.Wpf` | Not ready; ADR-0011 closure gate is active |
| Projected provider independent of handwritten WPF assemblies | Not ready |
| Database-round-trippable authority regenerates the full provider | Not yet proven |
| Fixture loading, execution, cancellation, status, errors, and JSON output | Ready |
| Inspectable-query command dispatch | Ready |
| Authority-projected tabular collections | Ready |
| Mechanical rejection of XAML behavior escape hatches | Ready |
| JMI file/fixture-backed analyst desktop | Ready |
| Strongly typed consumer-specific ViewModels and DTOs | Intentionally absent; the platform is authority/data driven |
| Live HTTP acquisition and nested capability invocation from C# | Not yet admitted |
| Multi-view navigation, themes, dialogs, and richer control vocabulary | Not yet admitted |
| Cross-framework semantic UI parity | Ready for WPF ↔ React; all 15 gates pass over the same JMI authority and vectors |

## Consumer-authored surface

A conforming consumer may author:

- `consumer-ui-authority.v1` documents;
- a target-scoped `ui` interface binding with `authorityRef`;
- scenario, contract, fixture, projection, and inspectable-query authority;
- documentation.

It may not author application code. The compiler produces these disposable C#
artifacts when the UI binding targets C#:

- `App.generated.xaml`;
- `MainWindow.generated.xaml`;
- `ProjectedUiViewModel.generated.cs`;
- `ProjectedConsumerWpf.generated.csproj`;
- the copied, digested UI authority used at runtime.

The generated ViewModel is currently only an authority-path seam. Observable state,
command dispatch, cancellation, fixture loading, capability execution, query
execution, and collection adaptation live in `ScenarioKernel.Wpf`. ADR-0011
requires these mechanics to move into semantic capability authority and generic
projection before WPF provider replacement can be claimed.

## Admission and sterility

The `sda-wpf-ui.v1` catalog capability supplies the UI mechanic set. Required
mechanics are derived from the declared UI command kinds rather than from a
hard-coded consumer. Query, fixture, execution, and cancellation mechanics are
required only when their corresponding commands are present.

Generated XAML is mechanically inspected before publication. Event handlers,
`x:Code`, converters, object data providers, method invocation, multi-bindings,
and data/event triggers are rejected as meaning-bearing escape hatches. The
generated C# facade is admitted only when it exactly matches the sterile
authority-path template.

Conformance executes the generic WPF ViewModel through the same command path
used by bindings and also launches the projected WPF executable for native UI
Automation. Shared semantic vectors load fixtures, execute the scenario
circuit, invoke an inspectable query, enforce validation, inspect native
collections and feedback, and prove bidirectional input/action wiring. A
separate test rejects unknown commands at the platform boundary.

## JMI implementation

JMI declares `semantic-authority/job-market-intelligence.ui-authority.json` on
a C#-scoped `ui` interface. Its projected window provides:

- canonical observation input and fixture loading;
- market-intelligence execution and cancellation;
- organizational-investment, capability-demand, and bounded-change tables;
- company, technology, compensation, GTM-whitespace, and evidence queries;
- execution status, errors, query results, and canonical testimony.

Fresh verification on Windows produced:

- C# fixture proof: `ADMITTED`, 3/3 fixtures passed;
- WPF build: 0 warnings, 0 errors;
- cross-runtime outcome and lineage: `BEHAVIORALLY_EQUIVALENT` for Node, C#, and Python;
- analyst experience: `OBSERVABLY_TRUE`;
- inspectable queries: 10/10 observed;
- executable origin: `PROJECTED_ONLY`.

The WPF ↔ React cross-apply run additionally produced:

- authority identity: `PASS` at digest
  `sha256:44bdcfd3217f74df2bdeea391d6dbb29a1e18a9fa638f9080737bc3b990661dd`;
- vector corpus identity: `PASS`, four shared vectors;
- information, availability, state, action, validation, feedback, navigation,
  and accessibility parity: `PASS`;
- native WPF wiring and native React wiring: `PASS`;
- WPF and React executable origin: `PROJECTED_ONLY`;
- `CROSS_APPLY_UI_CONFORMANT` and `EXPERIENCE_PARITY: PASS`.

## Remaining boundary

The primary remaining boundary is provider semantic closure. The active WPF
application still compiles against handwritten presentation mechanics. The WPF
pilot must express those mechanics as target-neutral capability features, use
the Agentic Harness to author and repair semantic authority, project them
through the ordinary generic conveyor, switch the real binding, pass the
complete native corpus, and remove `ScenarioKernel.Wpf` from the active
language tree and build graph before work broadens to other presentation
frameworks. WPF-specific migration tools or generators do not count toward
closure and are prohibited by ADR-0012.

## Calibration artifacts are not the migration path

The current `project-native-semantic-element-realization.mjs` experiment and
its generated WPF proof workspace established an oracle comparison boundary.
They are calibration evidence, not an approved projector architecture. They
must not be extended with additional WPF behavior, used for provider cutover,
or counted as semantic-closure progress. Their demonstrated behavior must be
re-expressed through target-neutral feature scenarios, Agentic Harness-authored
semantic authority, the generic capability conveyor, and a data-only WPF
binding profile. The experiment is retired before the ADR-0011 closure receipt.

The next authorized increment is declarative: close the bounded target-neutral
presentation capability features, submit them to the Agentic Harness authoring
and deterministic-repair workflow, and project only after semantic admission
succeeds. No WPF-specific executable is authored in that increment.

This increment intentionally starts from admitted JSON or canonical fixtures.
JMI live observation still depends on HTTP observation ports and nested
projected-capability invocation that are currently supplied only by Node.
Supporting that directly in the desktop requires admitting equivalent C#
platform providers or an admitted remote API; it does not permit a handwritten
WPF workaround.
