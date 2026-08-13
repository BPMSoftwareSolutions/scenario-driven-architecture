# Avalonia consumer readiness: strict zero-code status

## Outcome

SDA now generates a file/fixture-backed Avalonia consumer alongside WPF for
every C# UI consumer, without consumer-authored C#, XAML, ViewModels,
commands, converters, or event handlers. This mirrors
[gaps-to-wpf-consumer-readiness.md](gaps-to-wpf-consumer-readiness.md); the
two desktop claimants share the same authority, the same generic renderer
mechanics, and the same sterility guarantees. Avalonia's distinct payoff is
reach: its generated project targets plain `net10.0` and builds and runs on
Linux and macOS as well as Windows, where WPF is Windows-only.

The supported chain is:

```text
consumer UI authority + interface binding + query catalog
  -> consumer compiler
  -> sterile generated Avalonia project/axaml/ViewModel seam
  -> shared ScenarioKernel.UiAuthority runtime + Avalonia-specific control surfaces
  -> admitted C# execution and query platform
```

The Scenario Kernel and the consumer scenario circuit remain presentation
neutral, exactly as for WPF. Avalonia does not replace WPF: both are projected
unconditionally whenever a consumer's `ui` interface targets `csharp`.

## Readiness

| Area | Status |
|---|---|
| JMI scenario execution in C# | Ready (shared with WPF) |
| Public in-process execution and query APIs | Ready (shared with WPF) |
| Target-scoped C# `ui` interface bindings | Ready (shared with WPF) |
| Generic Avalonia platform capability (`ScenarioKernel.Avalonia`) | Implemented, not yet natively admitted |
| Projected application, `.axaml`, ViewModel, and bindings | Ready; verified end to end against the real Avalonia compiler |
| Fixture loading, execution, cancellation, status, errors, and JSON output | Ready (shared `UiOperationExecutor`/`UiStateStore`) |
| Inspectable-query command dispatch | Ready (shared) |
| Authority-projected tabular collections | Ready via `AuthorityCollectionSurface` tabular intent (no `DataGrid` package dependency) |
| Mechanical rejection of XAML/code-behind escape hatches | Ready; `.axaml` sterility checks extended alongside WPF's `.xaml` checks |
| Cross-platform desktop build (Linux/macOS in addition to Windows) | Implemented; not yet proven on non-Windows CI |
| Cross-framework semantic UI parity (Avalonia vs. WPF/React/JavaFX/C++ AppKit) | Not yet run; claimant is `DECLARED`, not `ADMITTED` |
| Native automation proof | Not yet executed; `ui-native-proof.yml`'s `avalonia` job exists but has not returned `READY_FOR_ADMISSION` |

## Consumer-authored surface

Identical to WPF: a conforming consumer may author `consumer-ui-authority.v1`
documents, a target-scoped `ui` interface binding, scenario/contract/fixture/
projection/inspectable-query authority, and documentation. It may not author
application code. Whenever the UI binding targets C#, the compiler now
produces the WPF artifacts already documented plus these Avalonia ones:

- `App.generated.axaml` / `App.generated.axaml.cs`;
- `MainWindow.generated.axaml` / `MainWindow.generated.axaml.cs`;
- `AvaloniaProgram.generated.cs`;
- `ProjectedUiViewModel.generated.cs` (byte-identical seam shape to WPF's, over
  the same shared `AuthorityBackedViewModel`);
- `ProjectedConsumerAvalonia.generated.csproj`;
- the copied, digested UI authority used at runtime.

## Admission and sterility

Both `sda-wpf-ui.v1` and `sda-avalonia-ui.v1` are registered in
`sda-ui-embodiment-capabilities.semantic-authority.json`; only WPF carries
`status: "ADMITTED"` today. Avalonia's static implementation coverage
(`languages/csharp/src/ScenarioKernel.Avalonia/conformance/semantic-implementation.json`)
claims all 42 canonical UI concepts, verified against the object model by the
same admission check used for SwiftUI and Android Compose.

Generated `.axaml` is mechanically inspected alongside WPF's `.xaml`: the same
forbidden-markup rejection applies (`x:Code`, `EventSetter`, `Converter=`,
`MultiBinding`, `DataTrigger`, `EventTrigger`, inline event handlers), plus
Avalonia-specific escape hatches (`Interaction.Behaviors`,
`x:CompileBindings`). The generated `App`/`MainWindow` code-behind and
`AvaloniaProgram` entry point are admitted only as exact, mechanically
recognized sterile seams — the same class of exception WPF's own generated
ViewModel already relies on.

## Shared runtime extraction

Framework-neutral authority parsing, state, and dispatch logic
(`ConsumerUiApplication`, `AuthorityBackedViewModel`, `UiStateStore`,
`UiActionDispatcher`, `UiOperationExecutor`, `UiCollectionProjector`,
`UiEvidenceObjects`) moved from `ScenarioKernel.Wpf` into a new, plain-`net10.0`
`ScenarioKernel.UiAuthority` project so Avalonia could reference it without
pulling in a Windows-only target framework. The move kept every type's
existing `ScenarioKernel.Wpf` namespace, so no existing call site, generated
seam, or sterility regex needed to change. WPF's own build, tests, and
existing example fixtures were re-verified unchanged after the extraction.

## Remaining boundary

This increment is the generic-implementation bootstrap, matching where
SwiftUI and Android Compose stood before their own native admission:

- no native automation proof has run yet — `ScenarioKernel.Avalonia.Conformance`
  (an `Avalonia.Headless`-based in-process collector, simpler than WPF's
  out-of-process Windows UI Automation collector) exists and builds, but has
  not been exercised against the shared JMI vectors in CI;
- no cross-apply parity evidence exists yet comparing Avalonia against the
  admitted WPF/React/JavaFX/C++ AppKit baselines;
- visual fidelity relies on Avalonia's `FluentTheme` default control
  templates layered with semantic-token `Style` selectors, rather than the
  from-scratch `ControlTemplate`s WPF's projector writes; hover/pressed/focus
  chrome has not been visually compared against WPF's;
- like WPF, live HTTP acquisition and nested capability invocation from C#
  are not yet admitted independent of Node.

Admission is a distinct follow-up: run the `avalonia` job in
`.github/workflows/ui-native-proof.yml` until it returns
`READY_FOR_ADMISSION`, then promote its candidate evidence the same way
JavaFX was promoted.
