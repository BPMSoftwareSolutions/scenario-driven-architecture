using System.Text.Json.Nodes;

namespace ScenarioKernel.Wpf;

public sealed record UiVector(string VectorId, string Purpose, string ExpectedDisposition, IReadOnlyList<UiVectorStep> Steps);
public sealed record UiVectorStep(string StepId, string Action, string Target, JsonNode? Value, string? Dimension);
public sealed record UiObservations(
    IReadOnlyList<UiObservation> Information, IReadOnlyList<UiObservation> Availability,
    IReadOnlyList<UiObservation> Validation, IReadOnlyList<UiObservation> State,
    IReadOnlyList<UiObservation> Feedback, IReadOnlyList<UiObservation> Navigation,
    IReadOnlyList<UiObservation> Accessibility);
public sealed record UiStepTestimony(
    string StepId, string SemanticAction, string Target, string InteractionDisposition, UiObservations Observations);
public sealed record UiVectorResult(string VectorId, string InteractionDisposition, IReadOnlyList<UiStepTestimony> Steps);
public sealed record UiTestimony(
    string TestimonyType, string ApplicationId, string EmbodimentTarget, string AuthorityDigest, string VectorCorpusDigest,
    string ExecutableOrigin, IReadOnlyList<UiVectorResult> VectorResults);
public sealed record UiObservation(string Target, JsonNode? Value);
public sealed record UiRequiredInteraction(string SemanticKind, string RefId);
public sealed record UiNativeRealization(string SemanticKind, string RefId, string NativeRole, string NativeLocator);
public sealed record UiWiringEvidence(
    string WiringConformanceType, string ApplicationId, string EmbodimentTarget, string AuthorityDigest,
    IReadOnlyList<UiRequiredInteraction> RequiredInteractions, IReadOnlyList<UiNativeRealization> RealizedInteractions,
    IReadOnlyList<UiRequiredInteraction> UnboundRequiredInteractions, IReadOnlyList<UiNativeRealization> InventedInteractions,
    string Disposition);
public sealed record UiPresentationTestimony(
    string PresentationTestimonyType, string ApplicationId, string EmbodimentTarget, string AuthorityDigest, string PresentationProfileDigest,
    IReadOnlyList<UiRenderContext> RenderContexts, IReadOnlyList<UiPresentationObservation> Observations, string PlatformNativeDisposition);
public sealed record UiPresentationObservation(
    string Dimension, string Target, JsonNode? DeclaredIntent, string Disposition, JsonObject NativeEvidence);
public sealed record UiViewport(double Width, double Height);
public sealed record UiRenderContext(
    string ContextId, UiViewport Viewport, double Scale, string Theme, bool ReducedMotion, string? ScreenshotDigest = null);
public sealed record UiParityEvidence(
    string ParityEvidenceType, string ApplicationId, IReadOnlyList<string> Targets, string AuthorityDigest, string ObjectModelDigest,
    string VectorCorpusDigest, string ExperienceCoverageDigest, string PresentationProfileDigest,
    IReadOnlyDictionary<string, UiParityGate> Gates, string CrossApplyDisposition, string ExperienceParity);
public sealed record UiParityGate(string Disposition, IReadOnlyList<string> Findings);
