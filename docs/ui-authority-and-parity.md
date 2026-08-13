# Canonical UI authority and parity

## Governing definition

UI parity does not mean identical markup, widget classes, or pixels. It means
that the same canonical UI authority produces semantically equivalent
interaction and experience across admitted embodiments:

```text
same information
+ same available actions
+ same state transitions
+ same validation semantics
+ same accessibility intent
+ same presentation intent
+ same adaptive behavior
+ same promised experience
= UI parity
```

Presentation intent is required because hierarchy, grouping, emphasis, state
distinction, focus, and adaptation materially affect the experience. Pixel
identity remains optional. CSS, XAML, framework components, and native control
types are never canonical authority.

## Three authority layers

`consumer-ui-authority.v1` separates three concerns.

1. `experienceAuthority` declares the actor, promise, and observable experience
   conditions.
2. `interactionAuthority` declares views, information, inputs, semantic
   actions, state bindings, operations, collections, feedback, validation,
   navigation, and accessibility intent.
3. `presentationProfile` declares semantic tokens, hierarchy, density, regions,
   action emphasis, surface and state roles, focus, adaptation, media, motion,
   ordering, and layout intent.

The presentation vocabulary is bounded to concepts such as `stack`, `row`,
`group`, `prominent`, `status`, `error`, `bounded-fluid`, `wrap`, and
`horizontal-scroll`, plus governed semantic color, type, spacing, shape, and
elevation tokens. It does not contain `Grid.Row`, CSS flex classes, or
framework component names.

Similarly, interaction uses intent such as `action`, `structured-text`,
`single-choice`, `collection`, `status`, and `feedback`. A projector chooses
whether those become a WPF `Button`, an HTML element, a React component, a
JavaFX node, a SwiftUI view, or another admitted embodiment.

## Projector responsibility

A framework projector must map canonical meaning into native mechanics without
adding domain or interaction semantics. For the first admitted embodiment:

- semantic actions become WPF commands and native action controls;
- text and structured-text input intent becomes native text entry;
- collections and fields become a native tabular projection;
- state bindings become observable ViewModel state;
- accessibility names and live-feedback intent become WPF automation metadata;
- semantic regions and layout intent become native WPF layout containers.

Those WPF terms appear only in the projector and admitted runtime. React and
Vanilla HTML use the same rule: framework components or direct DOM mechanics
remain below a shared browser semantic, state, operation, and collection
platform. Each projected consumer contains only an exact mount seam and
copied, digest-bound authority data.

Input acquisition does not give a projector permission to interpret consumer
meaning. The shared UI gateway may verify and route digest-bound source roles,
but a consumer-owned semantic read-model provider must produce
presentation-ready values. Framework renderers and generic UI tooling must not
extract domain records, compute classifications, or construct consumer
documents from raw source material.

The first reference adapter is transformation-backed. A `resolve-input`
operation may reference a digest-bound `semantic-transformation-authority.v1`
document and name one transformation as its recipe. The standard Node provider
evaluates that transformation over a source envelope whose `sources` property
contains values bound by semantic role; the resulting record is returned as
output roles.
The adapter does not recognize consumer recipe names or result fields. Missing
recipes, unsupported authority types, authority drift, and authorities outside
the consumer workspace are rejected without starting or falling back.

File acquisition is a separate protocol. React, WPF, and JavaFX emit the same
closed `ui-file-source-envelope.v1` shape. An admitted source-observation
provider may decode that envelope and expose an observation to transformations
under `observations.<semantic-source-role>`. The raw source remains available
under `sources.<semantic-source-role>`. Provider selection is deterministic:
no provider leaves an ordinary value unobserved, one provider may observe it,
and more than one admitting provider is an error. The reference provider
supports bounded UTF-8 text media; it does not claim binary document support.

## Cross-apply evidence model

The parity harness uses four canonical artifact families plus native-wiring
evidence:

- `consumer-ui-authority-identity.v1` freezes the recursive-key-order canonical
  digest of the unchanged UI authority;
- `consumer-ui-vector-corpus.v1` declares semantic interactions such as
  `set-state`, `invoke-action`, and `observe` and binds them to that digest;
- `consumer-ui-testimony.v1` records information, availability, validation,
  state, feedback, navigation, accessibility, and interaction disposition;
- `consumer-ui-presentation-testimony.v1` records rendered hierarchy, grouping,
  action emphasis, typography, spacing and density, surfaces, state
  distinction, adaptive behavior, focus, media, motion, and native-platform
  realization, including viewport and scale context;
- `consumer-ui-wiring-conformance.v1` proves every required input and action has
  a native realization and that the projector invented none;
- `consumer-ui-experience-coverage.v1` binds every declared experience
  condition to one or more vectors without changing the already-executed vector
  corpus digest;
- `consumer-ui-parity-evidence.v1` compares canonical testimony and emits an
  independent disposition for every gate.

The governing equation is:

```text
same canonical authority digest
+ same admitted UI vector corpus
+ equivalent semantic testimony
+ equivalent presentation-intent testimony
+ native wiring conformance
+ PROJECTED_ONLY executable origin
= CROSS_APPLY_UI_CONFORMANT

CROSS_APPLY_UI_CONFORMANT
+ every declared vector reaches its expected disposition
= EXPERIENCE_PARITY
```

WPF vectors execute against the launched projected window through native UI
Automation patterns. React and Vanilla HTML vectors execute in the in-app
browser against their independently rendered DOMs through the same semantic
browser driver. Neither collector treats a ViewModel instance, JavaScript
state object, XAML tree, JSX tree, or DOM snapshot as semantic parity
testimony. WPF presentation testimony observes native control types, focus,
window resizing, wrap/scroll adaptation, semantic style roles, and rendered
bounds. Browser presentation testimony observes native DOM roles, computed
styles, focus, semantic tokens, and layout at admitted viewport profiles.

## Conformance family

Each framework target is expected to publish evidence for these dimensions:

| Dimension | Required proof |
|---|---|
| UI authority | The canonical authority is schema-admitted and framework-neutral. |
| Information | Every required information item is observable. |
| Action | Every semantic action is available under the same eligibility conditions and emits the same operation. |
| State | Declared state bindings and transitions are preserved. |
| Validation | The same admission and rejection rules and feedback are observed. |
| Navigation | The same experience topology is reachable. |
| Accessibility | Names, descriptions, roles, and live-feedback intent are preserved. |
| Presentation identity | Both embodiments execute the same digest-bound presentation profile. |
| Hierarchy and grouping | Page, section, item, and region relationships retain their declared priority and grouping. |
| Emphasis and state | Primary, secondary, destructive, status, error, disabled, and focus intent remain distinguishable. |
| Typography, spacing, and surfaces | Both embodiments realize the governed token roles through native mechanics. |
| Adaptation | Wrap, overflow, content-width, scaling, and compact/wide intent remain operable. |
| Media and motion | Required media and reduced-motion behavior preserve declared intent. |
| Native embodiment | Each target uses native controls and reports target-specific rendered evidence. |
| Experience | Every promised interaction condition closes against runtime evidence. |
| Visual identity | Optional brand or screenshot-tolerance profile passes when one is declared. |

Cross-framework UI parity exists only when every required dimension is
conformant for every compared target over the same canonical UI vectors.

## Current status

WPF, React, Vanilla HTML/DOM, JavaFX, and native C++ AppKit are the five admitted
cross-apply claimants. Job Market Intelligence freezes one unchanged authority
digest, applies shared UI vectors through all five admitted embodiments, and emits
`CROSS_APPLY_UI_CONFORMANT` with `EXPERIENCE_PARITY: PASS`. The N-target hub
evaluates 26 global parity gates plus six target-attributed gates per admitted
claimant: 56 proof cells for the current five-target corpus. Browser targets
are exercised in a real browser, WPF testimony includes native window contexts,
JavaFX testimony comes from a live `Stage` and native JavaFX controls, and C++
testimony comes from a Mach-O ARM64 executable that materializes AppKit controls.

The C++ embodiment is C++20 all the way through its semantic engine, control
materialization, operation dispatch, and evidence production. AppKit and the
Objective-C runtime are macOS system UI ABIs, not a delegated SDA runtime. The
projected seam is declared by `languages/cpp/ui/projection-profile.json`; its
projection data is JSON-owned, while the generic projector contains mechanics
only. Native admission reports no Node, Python, Java, or .NET dependency.

React remains a UI embodiment rather than a new scenario-runtime target. The
canonical scenario circuit is still projected to Node, C#, and Python; the
generic React server bridges browser delivery to the already-admitted Node
execution and query platform. This preserves the distinction between language
runtime parity and interface embodiment parity.

`sda-ui-embodiment-capabilities.semantic-authority.json` therefore admits WPF,
React, Vanilla HTML, JavaFX, and C++ AppKit in a dedicated UI-embodiment catalog.
It deliberately does not add browser embodiments to the consumer execution-target
union or the language platform capability catalog.

SwiftUI, Android Compose, and Avalonia remain `DECLARED` claimants against the
now-frozen harness with disposition `IMPLEMENTED_AWAITING_NATIVE_PROOF`. Each
has a typed native semantic graph, framework runtime and renderer, canonical
evidence contracts, native automation driver, and projected zero-code consumer
seam. Static admission verifies one native representation for each of the 42
canonical concepts and rejects missing, duplicate, invented, or unresolved
source claims. Static coverage is deliberately not runtime testimony.

Avalonia is the second C# desktop claimant, generated alongside WPF for every
C# UI consumer rather than gated behind a separate consumer opt-in. Where WPF
is Windows-only, Avalonia's generated project targets plain `net10.0` and
builds and runs on Linux and macOS as well as Windows. Its framework-neutral
authority parsing, state, and dispatch logic is not duplicated: it lives in a
shared `ScenarioKernel.UiAuthority` package that both WPF and Avalonia
reference, extracted from `ScenarioKernel.Wpf` when the Avalonia claimant was
introduced. Only native control materialization
(`AuthorityCollectionSurface`, `AuthorityDocumentSurface`, `AuthorityFileInput`,
`AuthorityStructuredSurface`) is Avalonia-specific. Its native proof collector
uses `Avalonia.Headless` to render the real control tree in-process rather
than driving an out-of-process window through platform UI Automation, which is
what lets its native-proof CI job run on `ubuntu-latest` instead of requiring
Windows.

Their projection manifests therefore say:

```text
claimantStatus: DECLARED
implementationDisposition: IMPLEMENTED_AWAITING_NATIVE_PROOF
nativeTestimonyDisposition: NOT_ADMITTED
executableOrigin: PROJECTED_ONLY
```

JavaFX crossed that boundary under JDK 21 with TestFX: candidate artifacts were
schema-admitted, compared with every admitted claimant across 50 proof cells,
and only then promoted into the normal parity corpus. SwiftUI requires macOS,
Xcode, and XCUI; Compose requires JDK 21, Gradle, an Android SDK, and an emulator
or device; Avalonia requires only the .NET SDK and `Avalonia.Headless`, so
unlike every other native desktop claimant its proof job runs on ordinary Linux
CI. A target becomes `ADMITTED` only after that native environment executes
the unchanged vectors and emits structural, interaction, presentation,
accessibility, wiring, and origin evidence accepted by the N-target hub. A
separate optional visual-identity profile may add exact brand tokens or
screenshot tolerances without making a rendering technology authoritative.

The repeatable sequence is:

```powershell
npm run project:consumer-capability -- C:\lab\repos\job-market-intelligence --targets=node,csharp,python
npm run project:ui-parity -- C:\lab\repos\job-market-intelligence
npm run collect:wpf-ui-testimony -- C:\lab\repos\job-market-intelligence
npm run serve:ui-parity -- C:\lab\repos\job-market-intelligence --port=43137
# apply projected/ui-parity/vectors.json to /react/ and /html/ using the generic browser vector driver
npm run evaluate:ui-parity -- C:\lab\repos\job-market-intelligence
```

Native claimants first write under `projected/ui-parity/candidates/<target>`.
`npm run evaluate:ui-candidate -- <consumer> <target>` schema-checks all four
artifacts and compares the candidate with every admitted baseline. It returns
`READY_FOR_ADMISSION` only when the full N-target proof passes. After catalog
admission, `npm run promote:ui-candidate -- <consumer> <target>` revalidates and
promotes those artifacts; unadmitted evidence can never enter the normal parity
directory.

The same projection command also emits buildable claimant workspaces under
`projected/javafx`, `projected/swiftui`, and `projected/android-compose`. JavaFX
is admitted; the SwiftUI and Compose workspaces remain implementation artifacts,
not parity claimants, until their native collectors return admitted testimony.
Avalonia does not get a separate `projected/avalonia` workspace: because it is a
real consumer deliverable rather than a parity-only claimant, its files land in
`projected/csharp/avalonia` from the ordinary `project:consumer-capability`
command, next to (and unconditionally alongside) WPF's own `projected/csharp`
output.

The manual workflow `.github/workflows/ui-native-proof.yml` runs the native
candidate collectors on Windows, macOS, an Android emulator, and Linux. On
matching native hosts the initial build/run commands are:

```text
# JavaFX
mvn -f languages/java/presentation/javafx/pom.xml -Dtest=NativeJavaFxProofTest -Dsda.ui.native-proof=true -Dsda.ui.workspace=<consumer> -Dsda.ui.platform-origin=http://127.0.0.1:43138 test

# Avalonia (headless; any OS, including Linux CI)
dotnet build projected/csharp/avalonia/ProjectedConsumerAvalonia.generated.csproj -c Release
SDA_UI_PLATFORM_ORIGIN=http://127.0.0.1:43141 dotnet run --project languages/csharp/src/ScenarioKernel.Avalonia.Conformance -c Release -- <consumer> <path-to-built-ProjectedConsumerAvalonia.generated.dll>

# SwiftUI (macOS)
cd languages/swift/presentation/swiftui
xcodegen generate --spec project.yml
SDA_UI_WORKSPACE=<consumer> SDA_UI_PLATFORM_ORIGIN=http://127.0.0.1:43139 xcodebuild test -project ScenarioKernelSwiftUINativeProof.xcodeproj -scheme NativeProofApp -destination 'platform=macOS' CODE_SIGNING_ALLOWED=NO

# Compose (Android SDK + emulator/device)
SDA_UI_WORKSPACE=<consumer> gradle -p languages/kotlin/presentation/android-compose :runtime:connectedDebugAndroidTest
```
