package scenario.kernel.javafx;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.lang.reflect.RecordComponent;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import scenario.kernel.javafx.ConsumerUiModel.*;
import scenario.kernel.javafx.UiEvidenceContracts.*;

/** Reflection-backed native testimony that the compiled Java claimant represents the canonical object model. */
public final class UiStructuralContract {
  private record Implementation(Class<?> type, String representation, String reference) {}
  private static final String MODEL_REF = "languages/java/presentation/javafx/src/main/java/scenario/kernel/javafx/ConsumerUiModel.java";
  private static final String RUNTIME_REF = "languages/java/presentation/javafx/src/main/java/scenario/kernel/javafx/UiRuntime.java";
  private static final String EVIDENCE_REF = "languages/java/presentation/javafx/src/main/java/scenario/kernel/javafx/UiEvidenceContracts.java";
  private static final Map<String, Implementation> IMPLEMENTATIONS = implementations();

  private UiStructuralContract() {}

  public static ObjectNode emit(JsonNode objectModel, String objectModelDigest) {
    ArrayNode concepts = JsonNodeFactory.instance.arrayNode();
    boolean pass = true;
    for (JsonNode authority : objectModel.path("concepts")) {
      String conceptId = authority.path("conceptId").asText();
      Implementation implementation = IMPLEMENTATIONS.get(conceptId);
      if (implementation == null) { pass = false; continue; }
      Set<String> members = names(implementation.type());
      Set<String> behaviors = methodNames(implementation.type());
      ArrayNode admittedMembers = JsonNodeFactory.instance.arrayNode();
      for (JsonNode member : authority.path("requiredMembers")) {
        if (containsIgnoreCase(members, member.asText())) admittedMembers.add(member.asText()); else pass = false;
      }
      ArrayNode admittedBehaviors = JsonNodeFactory.instance.arrayNode();
      for (JsonNode behavior : authority.path("requiredBehaviors")) {
        if (containsIgnoreCase(behaviors, behavior.asText())) admittedBehaviors.add(behavior.asText()); else pass = false;
      }
      ObjectNode claim = JsonNodeFactory.instance.objectNode();
      claim.put("conceptId", conceptId);
      claim.put("representation", implementation.representation());
      claim.put("implementationRef", implementation.reference());
      claim.set("members", admittedMembers);
      claim.set("relationships", authority.path("relationships").deepCopy());
      claim.set("behaviors", admittedBehaviors);
      concepts.add(claim);
    }
    ObjectNode result = JsonNodeFactory.instance.objectNode();
    result.put("structuralTestimonyType", "consumer-ui-structural-testimony.v1");
    result.put("embodimentTarget", "javafx");
    result.put("objectModelDigest", objectModelDigest);
    ArrayNode refs = result.putArray("implementationRefs");
    IMPLEMENTATIONS.values().stream().map(Implementation::reference).distinct().forEach(refs::add);
    result.set("concepts", concepts);
    ObjectNode boundary = JsonNodeFactory.instance.objectNode();
    boundary.put("implementationRef", MODEL_REF);
    boundary.put("member", "admitAuthority");
    boundary.put("disposition", "ADMISSION_BOUNDARY");
    result.putArray("rawAuthorityAccessSites").add(boundary);
    result.putArray("targetOwnedSemanticConcepts");
    result.put("disposition", pass ? "PASS" : "FAIL");
    return result;
  }

  private static Set<String> names(Class<?> type) {
    Set<String> result = new LinkedHashSet<>();
    RecordComponent[] components = type.getRecordComponents();
    if (components != null) Arrays.stream(components).map(RecordComponent::getName).forEach(result::add);
    Arrays.stream(type.getDeclaredFields()).map(field -> field.getName()).forEach(result::add);
    result.addAll(methodNames(type));
    return result;
  }

  private static Set<String> methodNames(Class<?> type) {
    Set<String> result = new LinkedHashSet<>();
    Arrays.stream(type.getDeclaredMethods()).map(method -> method.getName()).forEach(result::add);
    return result;
  }

  private static boolean containsIgnoreCase(Set<String> values, String expected) {
    return values.stream().anyMatch(value -> value.equalsIgnoreCase(expected));
  }

  private static Map<String, Implementation> implementations() {
    Map<String, Implementation> values = new LinkedHashMap<>();
    model(values, "ConsumerUiApplication", ConsumerUiApplication.class, "java-record");
    model(values, "ExperienceAuthority", ExperienceAuthority.class, "java-record");
    model(values, "ExperienceCondition", ExperienceCondition.class, "java-record");
    model(values, "InteractionAuthority", InteractionAuthority.class, "java-record+indexes");
    model(values, "UiStateBinding", UiStateBinding.class, "java-record");
    model(values, "UiInformation", UiInformation.class, "java-record");
    model(values, "UiInput", UiInput.class, "java-record");
    model(values, "UiAction", UiAction.class, "java-record+method");
    model(values, "ActionAvailability", ActionAvailability.class, "java-record+method");
    model(values, "UiOperation", UiOperation.class, "java-record+method");
    model(values, "UiQueryParameterBinding", UiQueryParameterBinding.class, "java-record");
    model(values, "UiValidationRule", UiValidationRule.class, "java-record+method");
    model(values, "UiFeedback", UiFeedback.class, "java-record");
    model(values, "UiCollection", UiCollection.class, "java-record");
    model(values, "UiCollectionField", UiCollectionField.class, "java-record");
    model(values, "PresentationProfile", PresentationProfile.class, "java-record");
    model(values, "PresentationTokens", PresentationTokens.class, "java-record");
    model(values, "PresentationIntent", PresentationIntent.class, "java-record");
    model(values, "AdaptationProfile", AdaptationProfile.class, "java-record+method");
    model(values, "UiView", UiView.class, "java-record");
    model(values, "UiRegion", UiRegion.class, "java-record");
    model(values, "UiSemanticReference", UiSemanticReference.class, "java-record");
    runtime(values, "UiStateStore", UiStateStore.class, "java-observable-class");
    runtime(values, "UiActionDispatcher", UiActionDispatcher.class, "java-class");
    runtime(values, "UiOperationExecutor", UiOperationExecutor.class, "java-class");
    runtime(values, "UiCollectionProjector", UiCollectionProjector.class, "java-class");
    evidence(values, "UiVector", UiVector.class); evidence(values, "UiVectorStep", UiVectorStep.class);
    evidence(values, "UiVectorResult", UiVectorResult.class); evidence(values, "UiStepTestimony", UiStepTestimony.class);
    evidence(values, "UiObservations", UiObservations.class); evidence(values, "UiTestimony", UiTestimony.class);
    evidence(values, "UiObservation", UiObservation.class); evidence(values, "UiWiringEvidence", UiWiringEvidence.class);
    evidence(values, "UiRequiredInteraction", UiRequiredInteraction.class); evidence(values, "UiNativeRealization", UiNativeRealization.class);
    evidence(values, "UiPresentationTestimony", UiPresentationTestimony.class); evidence(values, "UiPresentationObservation", UiPresentationObservation.class);
    evidence(values, "UiRenderContext", UiRenderContext.class); evidence(values, "UiViewport", UiViewport.class);
    evidence(values, "UiParityEvidence", UiParityEvidence.class); evidence(values, "UiParityGate", UiParityGate.class);
    return Map.copyOf(values);
  }

  private static void model(Map<String, Implementation> values, String id, Class<?> type, String representation) {
    values.put(id, new Implementation(type, representation, MODEL_REF));
  }
  private static void runtime(Map<String, Implementation> values, String id, Class<?> type, String representation) {
    values.put(id, new Implementation(type, representation, RUNTIME_REF));
  }
  private static void evidence(Map<String, Implementation> values, String id, Class<?> type) {
    values.put(id, new Implementation(type, "java-record", EVIDENCE_REF));
  }
}
