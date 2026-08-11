package scenario.kernel.javafx;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

/** Typed admission boundary for the framework-neutral 42-concept UI authority model. */
public final class ConsumerUiModel {
  private static final ObjectMapper JSON = new ObjectMapper();
  private ConsumerUiModel() {}

  public static ConsumerUiApplication admitAuthority(Path authorityPath) throws IOException {
    return JSON.readValue(authorityPath.toFile(), ConsumerUiApplication.class);
  }

  @JsonIgnoreProperties(ignoreUnknown = true)
  public record ConsumerUiApplication(
      String applicationId, String title,
      @JsonProperty("experienceAuthority") ExperienceAuthority experience,
      @JsonProperty("interactionAuthority") InteractionAuthority interaction,
      @JsonProperty("presentationProfile") PresentationProfile presentation) {
    public static ConsumerUiApplication admitAuthority(Path authorityPath) throws IOException {
      return ConsumerUiModel.admitAuthority(authorityPath);
    }
  }

  @JsonIgnoreProperties(ignoreUnknown = true)
  public record ExperienceAuthority(String experienceId, String capabilityBinding, String promise,
      List<ExperienceCondition> conditions) {}

  @JsonIgnoreProperties(ignoreUnknown = true)
  public record ExperienceCondition(String conditionId, @JsonProperty("statement") String assertion) {}

  @JsonIgnoreProperties(ignoreUnknown = true)
  public record InteractionAuthority(String startViewId, List<UiView> views, List<UiStateBinding> stateBindings,
      List<UiInformation> information, List<UiInput> inputs, List<UiAction> actions, List<UiOperation> operations,
      List<UiValidationRule> validation, List<UiFeedback> feedback, List<UiCollection> collections) {
    public Object resolveDefinition(UiSemanticReference reference) {
      return switch (reference.semanticKind()) {
        case "information" -> information.stream().filter(value -> value.informationId().equals(reference.refId())).findFirst().orElseThrow();
        case "input" -> inputs.stream().filter(value -> value.inputId().equals(reference.refId())).findFirst().orElseThrow();
        case "action" -> actions.stream().filter(value -> value.actionId().equals(reference.refId())).findFirst().orElseThrow();
        case "feedback" -> feedback.stream().filter(value -> value.feedbackId().equals(reference.refId())).findFirst().orElseThrow();
        case "collection" -> collections.stream().filter(value -> value.collectionId().equals(reference.refId())).findFirst().orElseThrow();
        default -> throw new IllegalArgumentException("Unsupported semantic kind " + reference.semanticKind());
      };
    }
    public UiStateBinding state(String stateId) { return stateBindings.stream().filter(value -> value.stateId().equals(stateId)).findFirst().orElseThrow(); }
    public UiOperation operation(String operationId) { return operations.stream().filter(value -> value.operationId().equals(operationId)).findFirst().orElseThrow(); }
  }

  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiStateBinding(String stateId, String source, String path, JsonNode initialValue) {}
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record Accessibility(String name, String live) {}
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiInformation(String informationId, String content, String importance, Accessibility accessibility) {
    public String accessibleName() { return accessibility == null ? "" : accessibility.name(); }
  }
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiInput(String inputId, String stateId, String label, String inputIntent,
      String commitOperationId, List<String> acceptedFileTypes, String placeholder, Accessibility accessibility) {
    public String accessibleName() { return accessibility == null ? "" : accessibility.name(); }
  }
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record ActionAvailability(String stateId, String operator, JsonNode value) {
    public boolean evaluate(UiStateStore state, InteractionAuthority interaction) {
      JsonNode actual = state.resolve(interaction.state(stateId));
      boolean equal = actual != null && actual.equals(value);
      return "equals".equals(operator) ? equal : !equal;
    }
  }
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiAction(String actionId, String operationId, String label, String importance,
      ActionAvailability availability, Accessibility accessibility) {
    public String accessibleName() { return accessibility == null ? "" : accessibility.name(); }
    public boolean isAvailable(UiStateStore state, InteractionAuthority interaction) { return availability.evaluate(state, interaction); }
  }
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiQueryParameterBinding(String parameter, String stateId) {}
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiOperation(String operationId, String kind, String fixtureId, String targetStateId,
      String inputStateId, String queryId, List<UiQueryParameterBinding> parameterBindings,
      String authorityRef, String authorityDigest, String recipeId,
      List<UiRoleStateBinding> sourceBindings, List<UiRoleStateBinding> targetBindings) {
    public Map<String, Object> arguments() { return Map.of("fixtureId", nullable(fixtureId), "targetStateId", nullable(targetStateId),
        "inputStateId", nullable(inputStateId), "queryId", nullable(queryId), "parameterBindings", parameterBindings == null ? List.of() : parameterBindings,
        "authorityRef", nullable(authorityRef), "authorityDigest", nullable(authorityDigest), "recipeId", nullable(recipeId),
        "sourceBindings", sourceBindings == null ? List.of() : sourceBindings, "targetBindings", targetBindings == null ? List.of() : targetBindings); }
    private static Object nullable(Object value) { return value == null ? "" : value; }
  }
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiRoleStateBinding(String role, String stateId, String path) {}
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiValidationRule(String validationId, String stateId, String rule, String message) {
    public boolean evaluate(String value) {
      if ("required".equals(rule)) return value != null && !value.isBlank();
      if ("json".equals(rule)) { try { JSON.readTree(value); return true; } catch (Exception ignored) { return false; } }
      throw new IllegalArgumentException("Unsupported validation rule " + rule);
    }
  }
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiFeedback(String feedbackId, String stateId, String label, String feedbackIntent,
      String presentationIntent, Accessibility accessibility) {
    public String accessibleName() { return accessibility == null ? "" : accessibility.name(); }
    public String admittedPresentationIntent() { return presentationIntent == null ? "plain" : presentationIntent; }
  }
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiCollection(String collectionId, String stateId, String label, String presentationIntent,
      Accessibility accessibility, List<UiCollectionField> fields) {
    public String accessibleName() { return accessibility == null ? "" : accessibility.name(); }
    public String admittedPresentationIntent() { return presentationIntent == null ? "tabular" : presentationIntent; }
  }
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiCollectionField(String fieldId, String label, String path) {}

  @JsonIgnoreProperties(ignoreUnknown = true)
  public record PresentationProfile(String profileId, String density, PresentationTokens tokens,
      PresentationIntent intent, AdaptationProfile adaptation, List<UiView> views) {}
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record PresentationTokens(JsonNode colors, JsonNode spacing, JsonNode typography, JsonNode shape) {}
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record PresentationIntent(JsonNode hierarchy, JsonNode actionEmphasis, JsonNode surfaces,
      JsonNode stateDistinction, String focus, String media, JsonNode motion, String platformAdaptation,
      String experiencePattern) {
    public String admittedExperiencePattern() { return experiencePattern == null ? "standard" : experiencePattern; }
  }
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record AdaptationProfile(double compactMaximumWidth, double wideMinimumWidth,
      String contentWidth, String actionFlow, String collectionOverflow, String textScale,
      List<String> compactRegionOrder, List<String> standardRegionOrder, List<String> wideRegionOrder) {
    public String selectContext(double width) { return width <= compactMaximumWidth ? "compact" : width >= wideMinimumWidth ? "wide" : "standard"; }
  }
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiView(String viewId, String title, String sizeIntent, String layoutIntent, List<UiRegion> regions) {}
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiRegion(String regionId, String title, String layoutIntent, String role, String importance,
      @JsonProperty("items") List<UiSemanticReference> elements) {
    public String admittedRole() { return role == null ? "primary-content" : role; }
  }
  @JsonIgnoreProperties(ignoreUnknown = true)
  public record UiSemanticReference(String semanticKind, String refId) {}
}
