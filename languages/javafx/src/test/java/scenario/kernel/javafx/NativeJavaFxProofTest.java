package scenario.kernel.javafx;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.TimeUnit;
import javafx.geometry.Bounds;
import javafx.scene.Node;
import javafx.scene.Parent;
import javafx.scene.control.Button;
import javafx.scene.control.Label;
import javafx.scene.control.Labeled;
import javafx.scene.control.ScrollPane;
import javafx.scene.control.TableView;
import javafx.scene.control.TextInputControl;
import javafx.scene.layout.FlowPane;
import javafx.scene.layout.GridPane;
import javafx.scene.layout.VBox;
import javafx.stage.Stage;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.testfx.framework.junit5.ApplicationTest;
import org.testfx.util.WaitForAsyncUtils;
import scenario.kernel.javafx.ConsumerUiModel.ConsumerUiApplication;
import scenario.kernel.javafx.ConsumerUiModel.UiAction;
import scenario.kernel.javafx.ConsumerUiModel.UiCollection;
import scenario.kernel.javafx.ConsumerUiModel.UiCollectionField;
import scenario.kernel.javafx.ConsumerUiModel.UiFeedback;
import scenario.kernel.javafx.ConsumerUiModel.UiInput;
import scenario.kernel.javafx.ConsumerUiModel.UiRegion;

/** Executes the shared semantic vector corpus through live JavaFX controls and emits quarantined claimant evidence. */
@EnabledIfSystemProperty(named = "sda.ui.native-proof", matches = "true")
public final class NativeJavaFxProofTest extends ApplicationTest {
  private static final ObjectMapper JSON = new ObjectMapper().setSerializationInclusion(JsonInclude.Include.NON_NULL);
  private Path workspace;
  private JsonNode rawAuthority;
  private JsonNode identity;
  private JsonNode vectors;
  private JsonNode objectModel;
  private AuthorityBackedJavaFxApplication nativeApplication;
  private Stage stage;

  @Override public void start(Stage stage) throws Exception {
    this.stage = stage;
    workspace = Path.of(requiredProperty("sda.ui.workspace")).toAbsolutePath().normalize();
    Path authorityPath = workspace.resolve("projected/javafx/authority/ui-authority.javafx.json");
    rawAuthority = read(authorityPath);
    identity = read(workspace.resolve("projected/ui-parity/authority-identity.json"));
    vectors = read(workspace.resolve("projected/ui-parity/vectors.json"));
    objectModel = read(workspace.resolve("projected/ui-parity/object-model.json"));
    System.setProperty("sda.ui.authority", authorityPath.toString());
    nativeApplication = new AuthorityBackedJavaFxApplication();
    nativeApplication.start(stage);
  }

  @Test public void emitsNativeCandidateEvidenceFromSharedVectors() throws Exception {
    String authorityDigest = identity.path("authorityDigest").asText();
    ObjectNode wiring = observeWiring(authorityDigest);
    ObjectNode presentation = observePresentation(authorityDigest);
    ArrayNode vectorResults = JSON.createArrayNode();
    for (JsonNode vector : vectors.path("vectors")) {
      resetApplication();
      ObjectNode result = applyVector(vector);
      assertEquals(vector.path("expectedDisposition").asText(), result.path("interactionDisposition").asText(),
          () -> "JavaFX native vector did not close: " + vector.path("vectorId").asText());
      vectorResults.add(result);
    }

    ObjectNode testimony = JSON.createObjectNode();
    testimony.put("testimonyType", "consumer-ui-testimony.v1");
    testimony.put("applicationId", rawAuthority.path("applicationId").asText());
    testimony.put("embodimentTarget", "javafx");
    testimony.put("authorityDigest", authorityDigest);
    testimony.put("vectorCorpusDigest", digest(vectors));
    testimony.put("executableOrigin", "PROJECTED_ONLY");
    testimony.set("vectorResults", vectorResults);
    ObjectNode structure = UiStructuralContract.emit(objectModel, digest(objectModel));

    assertEquals("PASS", wiring.path("disposition").asText());
    assertEquals("PASS", presentation.path("platformNativeDisposition").asText(), () -> "JavaFX presentation gaps: " +
        presentation.path("observations").findValuesAsText("disposition").stream().filter("NOT_OBSERVED"::equals).count() + " not observed; " + presentation.path("observations"));
    assertEquals("PASS", structure.path("disposition").asText());

    Path output = workspace.resolve("projected/ui-parity/candidates/javafx");
    Files.createDirectories(output);
    write(output.resolve("javafx-testimony.json"), testimony);
    write(output.resolve("javafx-wiring.json"), wiring);
    write(output.resolve("javafx-presentation-testimony.json"), presentation);
    write(output.resolve("javafx-structural-testimony.json"), structure);
  }

  private ObjectNode applyVector(JsonNode vector) throws Exception {
    ArrayNode stepResults = JSON.createArrayNode();
    String vectorDisposition = "COMPLETED";
    for (JsonNode step : vector.path("steps")) {
      String semanticAction = step.path("action").asText();
      String target = step.path("target").asText();
      String disposition = "COMPLETED";
      ObjectNode observations = emptyObservations();
      if ("set-state".equals(semanticAction)) {
        UiInput input = inputForState(target);
        String value = step.path("value").isTextual() ? step.path("value").asText() : step.path("value").toPrettyString();
        fx(() -> { ((TextInputControl) nodeOnFx("input", input.inputId())).setText(value); return null; });
        waitForFx();
      } else if ("invoke-action".equals(semanticAction)) {
        Button action = (Button) node("action", target);
        if (fx(action::isDisabled)) disposition = "UNAVAILABLE";
        else {
          String priorStatus = feedbackText(statusFeedback().feedbackId());
          fx(() -> { action.fire(); return null; });
          waitForAction(priorStatus);
          String error = feedbackText(errorFeedback().feedbackId());
          boolean validationFailure = rawAuthority.path("interactionAuthority").path("validation").findValuesAsText("message").contains(error);
          if (validationFailure) disposition = "BLOCKED_BY_VALIDATION";
          else if ("Failed".equals(feedbackText(statusFeedback().feedbackId()))) disposition = "FAILED_TO_REALIZE";
        }
      } else if ("observe".equals(semanticAction)) {
        String dimension = step.path("dimension").asText();
        ObjectNode observation = JSON.createObjectNode();
        observation.put("target", target);
        observation.set("value", observe(dimension, target));
        ((ArrayNode) observations.path(dimension)).add(observation);
      }
      if (!"COMPLETED".equals(disposition)) vectorDisposition = disposition;
      ObjectNode result = JSON.createObjectNode();
      result.put("stepId", step.path("stepId").asText());
      result.put("semanticAction", semanticAction);
      result.put("target", target);
      result.put("interactionDisposition", disposition);
      result.set("observations", observations);
      stepResults.add(result);
    }
    ObjectNode result = JSON.createObjectNode();
    result.put("vectorId", vector.path("vectorId").asText());
    result.put("interactionDisposition", vectorDisposition);
    result.set("steps", stepResults);
    return result;
  }

  private JsonNode observe(String dimension, String target) throws Exception {
    if ("availability".equals(dimension)) return JSON.getNodeFactory().booleanNode(!fx(() -> ((Button) nodeOnFx("action", target)).isDisabled()));
    if ("accessibility".equals(dimension)) {
      Node value = semanticNode(target);
      ObjectNode result = JSON.createObjectNode(); result.put("name", fx(value::getAccessibleText)); return result;
    }
    if ("validation".equals(dimension)) {
      Node value = optionalNode("validation", target);
      return JSON.getNodeFactory().textNode(value instanceof Labeled labeled ? fx(labeled::getText) : "");
    }
    if ("feedback".equals(dimension)) return normalizeText(feedbackText(target));
    if ("information".equals(dimension)) return JSON.getNodeFactory().textNode(fx(() -> ((Labeled) nodeOnFx("information", target)).getText()));
    if ("navigation".equals(dimension)) return JSON.getNodeFactory().textNode(fx(stage::getTitle));
    if ("state".equals(dimension)) {
      UiCollection collection = application().interaction().collections().stream().filter(item -> item.collectionId().equals(target)).findFirst().orElse(null);
      if (collection != null) return gridValue(collection);
      JsonNode state = rawAuthority.path("interactionAuthority").path("stateBindings").findValues("stateId").stream()
          .filter(item -> target.equals(item.asText())).findFirst().orElse(null);
      UiInput input = inputForState(target);
      String text = fx(() -> ((TextInputControl) nodeOnFx("input", input.inputId())).getText());
      JsonNode binding = null;
      for (JsonNode candidate : rawAuthority.path("interactionAuthority").path("stateBindings"))
        if (target.equals(candidate.path("stateId").asText())) binding = candidate;
      if (binding != null && "structured".equals(binding.path("valueIntent").asText())) {
        ObjectNode result = JSON.createObjectNode(); result.put("canonicalDigest", digest(JSON.readTree(text))); return result;
      }
      return JSON.getNodeFactory().textNode(text);
    }
    return JsonNodeFactory.instance.nullNode();
  }

  private ArrayNode gridValue(UiCollection definition) throws Exception {
    return fx(() -> {
      Node collection = nodeOnFx("collection", definition.collectionId());
      List<JsonNode> rows;
      if (collection instanceof TableView<?> table) {
        rows = table.getItems().stream().map(JsonNode.class::cast).toList();
      } else {
        Object value = collection.getProperties().get("sda.collection.rows");
        if (!(value instanceof List<?> values)) throw new IllegalStateException("Native semantic collection rows are unavailable.");
        rows = values.stream().map(JsonNode.class::cast).toList();
      }
      ArrayNode result = JSON.createArrayNode();
      for (JsonNode row : rows) {
        ObjectNode value = JSON.createObjectNode();
        for (UiCollectionField field : definition.fields()) value.set(field.fieldId(), normalizeText(atPath(row, field.path())));
        result.add(value);
      }
      return result;
    });
  }

  private ObjectNode observeWiring(String authorityDigest) throws Exception {
    ArrayNode required = JSON.createArrayNode(); ArrayNode realized = JSON.createArrayNode(); ArrayNode unbound = JSON.createArrayNode();
    Set<String> declared = new HashSet<>();
    for (UiInput input : application().interaction().inputs()) wiringItem("input", input.inputId(), "text-entry", input.commitOperationId(), required, realized, unbound, declared);
    for (UiAction action : application().interaction().actions()) wiringItem("action", action.actionId(), "button", null, required, realized, unbound, declared);
    ArrayNode invented = JSON.createArrayNode();
    for (Node node : semanticNodes()) {
      String kind = String.valueOf(node.getProperties().get("sda.semanticKind"));
      String id = String.valueOf(node.getProperties().get("sda.refId"));
      if (!(node instanceof Button) && !(node instanceof TextInputControl)) continue;
      if (!("input".equals(kind) || "action".equals(kind)) || declared.contains(kind + ":" + id)) continue;
      invented.add(nativeRealization(kind, id, node instanceof Button ? "button" : "text-entry", null, node));
    }
    ObjectNode result = JSON.createObjectNode();
    result.put("wiringConformanceType", "consumer-ui-wiring-conformance.v1");
    result.put("applicationId", rawAuthority.path("applicationId").asText()); result.put("embodimentTarget", "javafx");
    result.put("authorityDigest", authorityDigest); result.set("requiredInteractions", required); result.set("realizedInteractions", realized);
    result.set("unboundRequiredInteractions", unbound); result.set("inventedInteractions", invented);
    result.put("disposition", unbound.isEmpty() && invented.isEmpty() ? "PASS" : "FAIL");
    return result;
  }

  private void wiringItem(String kind, String id, String role, String commitOperationId, ArrayNode required, ArrayNode realized, ArrayNode unbound,
      Set<String> declared) throws Exception {
    ObjectNode requirement = JSON.createObjectNode(); requirement.put("semanticKind", kind); requirement.put("refId", id);
    if (commitOperationId != null && !commitOperationId.isBlank()) requirement.put("commitOperationId", commitOperationId);
    required.add(requirement.deepCopy()); declared.add(kind + ":" + id);
    Node node = optionalNode(kind, id);
    boolean commitIsWired = commitOperationId == null || commitOperationId.isBlank() ||
        commitOperationId.equals(node == null ? null : node.getProperties().get("sda.commitOperationId"));
    if (node == null || !commitIsWired) unbound.add(requirement); else realized.add(nativeRealization(kind, id, role, commitOperationId, node));
  }

  private ObjectNode nativeRealization(String kind, String id, String role, String commitOperationId, Node node) throws Exception {
    ObjectNode value = JSON.createObjectNode(); value.put("semanticKind", kind); value.put("refId", id); value.put("nativeRole", role);
    if (commitOperationId != null && !commitOperationId.isBlank()) value.put("commitOperationId", commitOperationId);
    value.put("nativeLocator", "Node.id=" + fx(node::getId)); return value;
  }

  private ObjectNode observePresentation(String authorityDigest) throws Exception {
    JsonNode presentation = rawAuthority.path("presentationProfile"); JsonNode intent = presentation.path("intent");
    JsonNode tokens = presentation.path("tokens"); JsonNode adaptation = presentation.path("adaptation");
    ArrayNode observations = JSON.createArrayNode(); ArrayNode renderContexts = JSON.createArrayNode();
    Label pageTitle = (Label) nodeById("sda-presentation:page-title");
    boolean hierarchy = fx(() -> pageTitle.getFont().getSize() == tokens.path("typography").path("display").path("size").asDouble()
        && "display".equals(pageTitle.getProperties().get("sda.presentation.hierarchy")));
    observations.add(presentationObservation("hierarchy", "application-hierarchy", intent.path("hierarchy"), hierarchy,
        nativeEvidence("javafx-label-font", "Node.id=sda-presentation:page-title", pageTitle)));
    List<Node> regionHeadings = new ArrayList<>();
    for (JsonNode view : presentation.path("views")) for (JsonNode region : view.path("regions"))
      if (!List.of("navigation", "hero").contains(region.path("role").asText())) regionHeadings.add(nodeById("sda-region-title:" + region.path("regionId").asText()));
    boolean typography = hierarchy && regionHeadings.stream().allMatch(node -> node instanceof Label label
        && Math.abs(fxUnchecked(label::getFont).getSize() - tokens.path("typography").path("section").path("size").asDouble()) < 0.01);
    ObjectNode typographyEvidence = nativeEvidence("javafx-font", "Node.id=sda-presentation:page-title|sda-region-title:*", pageTitle);
    typographyEvidence.put("regionHeadingCount", regionHeadings.size());
    observations.add(presentationObservation("typography", "application-typography", tokens.path("typography"), typography, typographyEvidence));

    ScrollPane surface = (ScrollPane) nodeById("sda-presentation:application");
    double expectedLarge = tokens.path("spacing").path("lg").asDouble();
    Node spacingSurface = fx(() -> allNodes(stage.getScene().getRoot()).stream().filter(node -> "sda-presentation:workspace".equals(node.getId())).findFirst().orElse(surface.getContent()));
    boolean spacing = fx(() -> spacingSurface instanceof GridPane workspace
        ? Math.abs(workspace.getHgap() - expectedLarge) < 0.01 && Math.abs(workspace.getVgap() - expectedLarge) < 0.01 && Math.abs(workspace.getPadding().getTop() - expectedLarge) < 0.01
        : spacingSurface instanceof VBox content && Math.abs(content.getSpacing() - expectedLarge) < 0.01 && Math.abs(content.getPadding().getTop() - expectedLarge) < 0.01)
        && presentation.path("density").asText().equals(fx(() -> String.valueOf(surface.getProperties().get("sda.presentation.density"))));
    ObjectNode densityIntent = JSON.createObjectNode(); densityIntent.set("density", presentation.path("density")); densityIntent.set("spacing", tokens.path("spacing"));
    observations.add(presentationObservation("spacing-density", "application-density", densityIntent, spacing,
        nativeEvidence("javafx-semantic-layout-spacing", "Node.id=sda-presentation:workspace|application-content", spacingSurface)));
    UiAction initiallyUnavailable = application().interaction().actions().stream()
        .filter(action -> "destructive".equals(action.importance())).findFirst().orElseThrow();
    boolean stateObserved = fx(() -> ((Button) nodeOnFx("action", initiallyUnavailable.actionId())).isDisabled())
        && optionalNode("feedback", statusFeedback().feedbackId()) != null && optionalNode("feedback", errorFeedback().feedbackId()) != null;
    observations.add(presentationObservation("state-distinction", "application-states", intent.path("stateDistinction"), stateObserved,
        nativeEvidence("javafx-disabled-and-feedback-styles", "Node.id=sda-presentation:application", surface)));

    fx(() -> { stage.setWidth(1500); stage.setHeight(960); return null; }); waitForFx(); renderContexts.add(renderContext("wide"));
    fx(() -> { stage.setWidth(640); stage.setHeight(860); return null; }); waitForFx(); renderContexts.add(renderContext("compact"));
    boolean adaptive = "compact".equals(fx(() -> String.valueOf(surface.getProperties().get("sda.presentation.viewport"))))
        && semanticNodes().stream().filter(FlowPane.class::isInstance).map(FlowPane.class::cast)
            .allMatch(pane -> "wrap".equals(pane.getProperties().get("sda.presentation.action-flow")))
        && application().interaction().collections().stream().allMatch(collection ->
            adaptation.path("collectionOverflow").asText().equals(fxUnchecked(() -> nodeOnFx("collection", collection.collectionId()).getProperties().get("sda.presentation.overflow"))));
    ObjectNode adaptiveEvidence = nativeEvidence("javafx-stage-resize+flow-pane+table-view", "Node.id=sda-presentation:application", surface);
    adaptiveEvidence.put("renderContextCount", renderContexts.size());
    observations.add(presentationObservation("responsive-adaptive", "application-adaptation", adaptation, adaptive, adaptiveEvidence));

    Button focusTarget = application().interaction().actions().stream().map(action -> (Button) optionalNodeUnchecked("action", action.actionId()))
        .filter(button -> button != null && !fxUnchecked(button::isDisabled)).findFirst().orElseThrow();
    fx(() -> { stage.toFront(); stage.requestFocus(); focusTarget.requestFocus(); return null; }); waitForFx();
    boolean focus = fx(focusTarget::isFocused) && intent.path("focus").asText().equals(fx(() -> String.valueOf(focusTarget.getProperties().get("sda.presentation.focus"))));
    observations.add(presentationObservation("focus", "application-focus", intent.path("focus"), focus,
        nativeEvidence("javafx-keyboard-focus", "Node.id=" + focusTarget.getId(), focusTarget)));
    boolean mediaObserved = "none-required".equals(intent.path("media").asText()) || application().interaction().feedback().stream()
        .filter(item -> "document".equals(item.feedbackIntent())).map(item -> optionalNodeUnchecked("feedback", item.feedbackId()))
        .anyMatch(node -> node != null && "semantic-document".equals(node.getProperties().get("sda.media")));
    observations.add(presentationObservation("media", "application-media", intent.path("media"), mediaObserved,
        nativeEvidence("javafx-authority-media-requirement", "Stage.scene", surface)));
    boolean motion = intent.path("motion").equals(fx(() -> (JsonNode) surface.getProperties().get("sda.presentation.motion")));
    observations.add(presentationObservation("motion", "application-motion", intent.path("motion"), motion,
        nativeEvidence("javafx-immediate-state-replacement", "Node.id=sda-presentation:application", surface)));
    boolean platformNative = application().interaction().actions().stream().allMatch(action -> optionalNodeUnchecked("action", action.actionId()) instanceof Button)
        && application().interaction().inputs().stream().allMatch(input -> "file-selection".equals(input.inputIntent())
            ? optionalNodeUnchecked("input", input.inputId()) instanceof Button
            : optionalNodeUnchecked("input", input.inputId()) instanceof TextInputControl)
        && application().interaction().collections().stream().allMatch(collection -> optionalNodeUnchecked("collection", collection.collectionId()) instanceof Parent);
    observations.add(presentationObservation("platform-adaptation", "application-native-embodiment", intent.path("platformAdaptation"), platformNative,
        nativeEvidence("javafx-native-control-types", "Node.properties[sda.semanticKind]", surface)));

    for (JsonNode view : presentation.path("views")) for (JsonNode region : view.path("regions")) {
      String regionId = region.path("regionId").asText(); Node node = nodeById("sda-region:" + regionId);
      String layout = region.path("layoutIntent").asText();
      boolean grouping = layout.equals(fx(() -> String.valueOf(node.getProperties().get("sda.presentation.grouping")))) && node instanceof VBox;
      observations.add(presentationObservation("grouping", regionId, region.path("layoutIntent"), grouping,
          nativeEvidence("javafx-vbox", "Node.id=sda-region:" + regionId, node)));
      String expectedSurface = intent.path("surfaces").path("region").asText();
      boolean observedSurface = expectedSurface.equals(fx(() -> String.valueOf(node.getProperties().get("sda.presentation.surface"))))
          && fx(() -> !((VBox) node).getBackground().getFills().isEmpty());
      observations.add(presentationObservation("surface", regionId, intent.path("surfaces").path("region"), observedSurface,
          nativeEvidence("javafx-region-background", "Node.id=sda-region:" + regionId, node)));
    }
    for (UiAction action : application().interaction().actions()) {
      Node node = node("action", action.actionId()); String expected = intent.path("actionEmphasis").path(action.importance()).asText();
      boolean observed = expected.equals(fx(() -> String.valueOf(node.getProperties().get("sda.presentation.action-emphasis")))) && !fx(node::getStyle).isBlank();
      observations.add(presentationObservation("action-emphasis", action.actionId(), intent.path("actionEmphasis").path(action.importance()), observed,
          nativeEvidence("javafx-button-style", "Node.id=sda-action:" + action.actionId(), node)));
    }
    for (UiFeedback feedback : application().interaction().feedback()) {
      Node node = node("feedback", feedback.feedbackId()); String expected = intent.path("surfaces").path(feedback.feedbackIntent()).asText();
      boolean observed = expected.equals(fx(() -> String.valueOf(node.getProperties().get("sda.presentation.surface")))) && !fx(node::getStyle).isBlank();
      observations.add(presentationObservation("surface", feedback.feedbackId(), intent.path("surfaces").path(feedback.feedbackIntent()), observed,
          nativeEvidence("javafx-feedback-style", "Node.id=sda-feedback:" + feedback.feedbackId(), node)));
    }
    for (UiCollection collection : application().interaction().collections()) {
      Node node = node("collection", collection.collectionId()); String expected = intent.path("surfaces").path("collection").asText();
      boolean observed = expected.equals(fx(() -> String.valueOf(node.getProperties().get("sda.presentation.surface")))) && node instanceof Parent;
      observations.add(presentationObservation("surface", collection.collectionId(), intent.path("surfaces").path("collection"), observed,
          nativeEvidence("javafx-semantic-collection-surface", "Node.id=sda-collection:" + collection.collectionId(), node)));
    }

    boolean allObserved = true; for (JsonNode observation : observations) allObserved &= "OBSERVED".equals(observation.path("disposition").asText());
    ObjectNode result = JSON.createObjectNode(); result.put("presentationTestimonyType", "consumer-ui-presentation-testimony.v1");
    result.put("applicationId", rawAuthority.path("applicationId").asText()); result.put("embodimentTarget", "javafx");
    result.put("authorityDigest", authorityDigest); result.put("presentationProfileDigest", digest(presentation));
    result.set("renderContexts", renderContexts); result.set("observations", observations); result.put("platformNativeDisposition", allObserved ? "PASS" : "FAIL");
    return result;
  }

  private ObjectNode presentationObservation(String dimension, String target, JsonNode declaredIntent, boolean observed, ObjectNode nativeEvidence) {
    ObjectNode value = JSON.createObjectNode(); value.put("dimension", dimension); value.put("target", target);
    value.set("declaredIntent", declaredIntent.deepCopy()); value.put("disposition", observed ? "OBSERVED" : "NOT_OBSERVED"); value.set("nativeEvidence", nativeEvidence); return value;
  }

  private ObjectNode nativeEvidence(String mechanism, String locator, Node node) throws Exception {
    return fx(() -> {
      ObjectNode value = JSON.createObjectNode(); value.put("mechanism", mechanism); value.put("locator", locator);
      value.put("nativeClass", node.getClass().getName()); value.put("nodeId", node.getId());
      Bounds bounds = node.localToScreen(node.getBoundsInLocal());
      if (bounds != null) { ObjectNode rectangle = value.putObject("boundingRectangle"); rectangle.put("x", bounds.getMinX()); rectangle.put("y", bounds.getMinY()); rectangle.put("width", bounds.getWidth()); rectangle.put("height", bounds.getHeight()); }
      return value;
    });
  }

  private ObjectNode renderContext(String contextId) throws Exception {
    return fx(() -> { ObjectNode value = JSON.createObjectNode(); value.put("contextId", contextId); ObjectNode viewport = value.putObject("viewport");
      viewport.put("width", stage.getWidth()); viewport.put("height", stage.getHeight()); value.put("scale", 1.0); value.put("theme", "light"); value.put("reducedMotion", false); return value; });
  }

  private void waitForAction(String priorStatus) throws Exception {
    Instant expires = Instant.now().plus(Duration.ofSeconds(120)); boolean changed = false;
    while (Instant.now().isBefore(expires)) {
      waitForFx(); String current = feedbackText(statusFeedback().feedbackId()); changed |= !current.equals(priorStatus);
      if (changed && !("Loading".equals(current) || "Executing".equals(current) || "Querying".equals(current))) return;
      Thread.sleep(50);
    }
    throw new IllegalStateException("Projected JavaFX action did not reach an observable terminal native UI state.");
  }

  private void resetApplication() throws Exception {
    fx(() -> { nativeApplication = new AuthorityBackedJavaFxApplication(); nativeApplication.start(stage); return null; }); waitForFx();
  }

  private ConsumerUiApplication application() { return nativeApplication.admittedApplication(); }
  private UiFeedback statusFeedback() { return application().interaction().feedback().stream().filter(item -> "status".equals(item.feedbackIntent())).findFirst().orElseThrow(); }
  private UiFeedback errorFeedback() { return application().interaction().feedback().stream().filter(item -> "error".equals(item.feedbackIntent())).findFirst().orElseThrow(); }
  private UiInput inputForState(String stateId) { return application().interaction().inputs().stream().filter(item -> stateId.equals(item.stateId())).findFirst().orElseThrow(); }

  private String feedbackText(String id) throws Exception {
    return fx(() -> {
      Node node = nodeOnFx("feedback", id); Object semanticValue = node.getProperties().get("sda.feedback.value");
      if (semanticValue instanceof JsonNode value) return value.isTextual() ? value.asText() : value.toString();
      Object document = node.getProperties().get("sda.document.value");
      return document != null ? String.valueOf(document) : node instanceof TextInputControl input ? input.getText()
          : node instanceof Labeled labeled ? labeled.getText() : "";
    });
  }

  private Node semanticNode(String id) throws Exception {
    for (String kind : List.of("input", "action", "feedback", "collection", "information")) { Node node = optionalNode(kind, id); if (node != null) return node; }
    throw new IllegalStateException("Projected JavaFX semantic node was not observable: " + id);
  }
  private Node node(String kind, String id) throws Exception { Node value = optionalNode(kind, id); if (value == null) throw new IllegalStateException("Missing native " + kind + ":" + id); return value; }
  private Node optionalNode(String kind, String id) throws Exception { return fx(() -> optionalNodeOnFx(kind, id)); }
  private Node optionalNodeUnchecked(String kind, String id) { try { return optionalNode(kind, id); } catch (Exception error) { throw new IllegalStateException(error); } }
  private Node nodeOnFx(String kind, String id) { Node value = optionalNodeOnFx(kind, id); if (value == null) throw new IllegalStateException("Missing native " + kind + ":" + id); return value; }
  private Node optionalNodeOnFx(String kind, String id) { return allNodes(stage.getScene().getRoot()).stream().filter(node -> kind.equals(node.getProperties().get("sda.semanticKind")) && id.equals(node.getProperties().get("sda.refId"))).findFirst().orElse(null); }
  private Node nodeById(String id) throws Exception { return fx(() -> allNodes(stage.getScene().getRoot()).stream().filter(node -> id.equals(node.getId())).findFirst().orElseThrow()); }
  private List<Node> semanticNodes() throws Exception { return fx(() -> allNodes(stage.getScene().getRoot()).stream().filter(node -> node.getProperties().containsKey("sda.semanticKind")).toList()); }
  private static List<Node> allNodes(Node root) { List<Node> values = new ArrayList<>(); values.add(root); if (root instanceof Parent parent) for (Node child : parent.getChildrenUnmodifiable()) values.addAll(allNodes(child)); return values; }

  private static ObjectNode emptyObservations() { ObjectNode value = JSON.createObjectNode(); for (String dimension : List.of("information", "availability", "validation", "state", "feedback", "navigation", "accessibility")) value.putArray(dimension); return value; }
  private static JsonNode normalizeText(String value) { if (value.isEmpty()) return JSON.getNodeFactory().textNode(""); try { return JSON.readTree(value); } catch (Exception ignored) { return JSON.getNodeFactory().textNode(value); } }
  private static String atPath(JsonNode value, String path) { JsonNode current = value; for (String segment : path.split("\\.")) current = current.path(segment); return current.isValueNode() ? current.asText() : current.toString(); }
  private static JsonNode read(Path file) throws Exception { return JSON.readTree(Files.readString(file)); }
  private static void write(Path file, JsonNode value) throws Exception { Files.writeString(file, JSON.writerWithDefaultPrettyPrinter().writeValueAsString(value) + System.lineSeparator()); }
  private static String requiredProperty(String name) { String value = System.getProperty(name); if (value == null || value.isBlank()) throw new IllegalStateException("Missing required system property " + name); return value; }

  private static String digest(JsonNode value) throws Exception {
    byte[] bytes = canonical(value).toString().getBytes(StandardCharsets.UTF_8); return "sha256:" + java.util.HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
  }
  private static JsonNode canonical(JsonNode value) {
    if (value.isArray()) { ArrayNode result = JSON.createArrayNode(); value.forEach(item -> result.add(canonical(item))); return result; }
    if (value.isObject()) { ObjectNode result = JSON.createObjectNode(); List<String> names = new ArrayList<>(); value.fieldNames().forEachRemaining(names::add); names.sort(Comparator.naturalOrder()); names.forEach(name -> result.set(name, canonical(value.get(name)))); return result; }
    return value.deepCopy();
  }

  private static <T> T fxUnchecked(Callable<T> action) { try { return WaitForAsyncUtils.asyncFx(action).get(20, TimeUnit.SECONDS); } catch (Exception error) { throw new IllegalStateException(error); } }
  private static <T> T fx(Callable<T> action) throws Exception { return WaitForAsyncUtils.asyncFx(action).get(20, TimeUnit.SECONDS); }
  private static void waitForFx() { WaitForAsyncUtils.waitForFxEvents(); }
}
