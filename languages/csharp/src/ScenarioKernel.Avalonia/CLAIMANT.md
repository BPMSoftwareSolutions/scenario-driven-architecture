# Avalonia UI claimant

Status: `DECLARED`, with a generic implementation awaiting native proof.

Avalonia is the second C# desktop embodiment, generated side by side with WPF for
any consumer whose `ui` interface targets `csharp`. Its payoff over WPF is reach:
WPF is Windows-only, while Avalonia's generated project (`ProjectedConsumerAvalonia.generated.csproj`)
targets plain `net10.0` and builds and runs on Linux and macOS as well as Windows.

The generic Avalonia renderer, evidence contracts, `Avalonia.Headless`-based native
collector, and zero-code consumer seam are implemented. Framework-neutral authority
parsing, state, and dispatch logic (`ConsumerUiApplication`, `AuthorityBackedViewModel`,
`UiStateStore`, `UiActionDispatcher`, `UiOperationExecutor`, `UiCollectionProjector`,
`UiEvidenceObjects`) is not duplicated: it was extracted from `ScenarioKernel.Wpf` into
the shared, plain-`net10.0` `ScenarioKernel.UiAuthority` project during this claimant's
introduction, and both WPF and Avalonia reference it unchanged. Only native control
materialization is Avalonia-specific: `AuthorityCollectionSurface`, `AuthorityDocumentSurface`,
`AuthorityFileInput`, and `AuthorityStructuredSurface` are independent Avalonia ports of
their WPF counterparts, and `UiStructuralContract` is a target-renamed twin.

Unlike WPF's native collector, which drives an out-of-process window through Windows UI
Automation (`System.Windows.Automation`), the Avalonia collector
(`ScenarioKernel.Avalonia.Conformance`) uses `Avalonia.Headless` to render the real control
tree in-process, without a window server. That is what lets its native proof run on
`ubuntu-latest` rather than requiring Windows.

No Avalonia testimony is admitted until the `ui-native-proof` workflow's `avalonia` job
actually returns `READY_FOR_ADMISSION` against the shared JMI vectors, compared with
every other admitted claimant (WPF, React, JavaFX, C++ AppKit). Until then this claimant
remains `DECLARED` / `IMPLEMENTED_AWAITING_NATIVE_PROOF`, exactly like SwiftUI and Android
Compose before their own admission.
