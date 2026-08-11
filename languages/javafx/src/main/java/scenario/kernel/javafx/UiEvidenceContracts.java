package scenario.kernel.javafx;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import java.util.Map;

/** Canonical evidence vocabulary. Native collectors populate these records; source presence is not testimony. */
public final class UiEvidenceContracts {
  private UiEvidenceContracts() {}
  public record UiVector(String vectorId, String purpose, String expectedDisposition, List<UiVectorStep> steps) {}
  public record UiVectorStep(String stepId, String action, String target, JsonNode value, String dimension) {}
  public record UiVectorResult(String vectorId, String interactionDisposition, List<UiStepTestimony> steps) {}
  public record UiStepTestimony(String stepId, String semanticAction, String target, String interactionDisposition, UiObservations observations) {}
  public record UiObservations(List<UiObservation> information, List<UiObservation> availability,
      List<UiObservation> validation, List<UiObservation> state, List<UiObservation> feedback,
      List<UiObservation> navigation, List<UiObservation> accessibility) {}
  public record UiTestimony(String testimonyType, String applicationId, String embodimentTarget, String authorityDigest,
      String vectorCorpusDigest, String executableOrigin, List<UiVectorResult> vectorResults) {}
  public record UiObservation(String target, JsonNode value) {}
  public record UiWiringEvidence(String wiringConformanceType, String applicationId, String embodimentTarget, String authorityDigest,
      List<UiRequiredInteraction> requiredInteractions, List<UiNativeRealization> realizedInteractions,
      List<UiRequiredInteraction> unboundRequiredInteractions, List<UiNativeRealization> inventedInteractions,
      String disposition) {}
  public record UiRequiredInteraction(String semanticKind, String refId) {}
  public record UiNativeRealization(String semanticKind, String refId, String nativeRole, String nativeLocator) {}
  public record UiPresentationTestimony(String presentationTestimonyType, String applicationId, String embodimentTarget, String authorityDigest,
      String presentationProfileDigest, List<UiRenderContext> renderContexts,
      List<UiPresentationObservation> observations, String platformNativeDisposition) {}
  public record UiPresentationObservation(String dimension, String target, JsonNode declaredIntent,
      String disposition, Map<String, JsonNode> nativeEvidence) {}
  public record UiRenderContext(String contextId, UiViewport viewport, double scale, String theme,
      boolean reducedMotion, String screenshotDigest) {}
  public record UiViewport(double width, double height) {}
  public record UiParityEvidence(String parityEvidenceType, String applicationId, List<String> targets, String authorityDigest,
      String objectModelDigest, String vectorCorpusDigest, String experienceCoverageDigest,
      String presentationProfileDigest, Map<String, UiParityGate> gates,
      String crossApplyDisposition, String experienceParity) {}
  public record UiParityGate(String disposition, List<String> findings) {}
}
