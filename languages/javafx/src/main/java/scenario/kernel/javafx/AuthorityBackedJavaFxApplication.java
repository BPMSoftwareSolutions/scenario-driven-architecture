package scenario.kernel.javafx;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.URI;
import java.nio.file.Path;
import java.util.List;
import javafx.application.Application;
import javafx.application.Platform;
import javafx.beans.property.ReadOnlyStringWrapper;
import javafx.geometry.Insets;
import javafx.scene.Node;
import javafx.scene.Parent;
import javafx.scene.Scene;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import javafx.scene.paint.Color;
import javafx.scene.text.Font;
import javafx.scene.text.FontWeight;
import javafx.stage.Stage;
import scenario.kernel.javafx.ConsumerUiModel.*;

/** Generic JavaFX renderer. It owns JavaFX mechanics and no consumer vocabulary. */
public final class AuthorityBackedJavaFxApplication extends Application {
  private ConsumerUiApplication application;
  private UiStateStore state;
  private UiActionDispatcher dispatcher;
  private UiCollectionProjector collections;
  private VBox root;
  private ScrollPane applicationSurface;
  private Stage stage;

  public static void launchAuthority(String authorityPath, String platformOrigin, String[] args) {
    System.setProperty("sda.ui.authority", Path.of(authorityPath).toAbsolutePath().toString());
    System.setProperty("sda.ui.platform-origin", platformOrigin);
    Application.launch(AuthorityBackedJavaFxApplication.class, args);
  }

  @Override public void start(Stage stage) throws Exception {
    this.stage = stage;
    application = ConsumerUiApplication.admitAuthority(Path.of(System.getProperty("sda.ui.authority")));
    double largeSpacing = tokenNumber("spacing", "lg", 20);
    root = new VBox(largeSpacing); root.setPadding(new Insets(largeSpacing)); root.setAccessibleText(application.title());
    root.setStyle("-fx-background-color: " + tokenText("colors", "pageSurface", "#EEF2F7") + ";");
    state = new UiStateStore(application.interaction(), () -> Platform.runLater(this::render));
    var executor = new UiOperationExecutor(application.interaction(), state,
        new HttpUiPlatformGateway(URI.create(System.getProperty("sda.ui.platform-origin", "http://127.0.0.1:43137"))));
    dispatcher = new UiActionDispatcher(application.interaction(), state, executor);
    collections = new UiCollectionProjector(application.interaction(), state);
    applicationSurface = new ScrollPane(root);
    applicationSurface.setFitToWidth(true);
    applicationSurface.setPannable(true);
    applicationSurface.setId("sda-presentation:application");
    applicationSurface.setAccessibleText(application.title());
    applicationSurface.getProperties().put("sda.presentation.platform-adaptation", application.presentation().intent().platformAdaptation());
    applicationSurface.getProperties().put("sda.presentation.density", application.presentation().density());
    applicationSurface.getProperties().put("sda.presentation.focus", application.presentation().intent().focus());
    applicationSurface.getProperties().put("sda.presentation.media", application.presentation().intent().media());
    applicationSurface.getProperties().put("sda.presentation.motion", application.presentation().intent().motion());
    applicationSurface.getProperties().put("sda.presentation.adaptation", application.presentation().adaptation());
    stage.setTitle(application.title());
    stage.setScene(new Scene(applicationSurface, 1100, 800));
    stage.widthProperty().addListener((ignored, before, after) -> applicationSurface.getProperties().put(
        "sda.presentation.viewport", application.presentation().adaptation().selectContext(after.doubleValue())));
    applicationSurface.getProperties().put("sda.presentation.viewport", application.presentation().adaptation().selectContext(1100));
    render();
    stage.show();
    applicationSurface.applyCss();
    applicationSurface.layout();
  }

  private void render() {
    root.getChildren().clear();
    Label title = new Label(application.title());
    title.setId("sda-presentation:page-title");
    title.getStyleClass().add("sda-page-title");
    title.setFont(Font.font("System", FontWeight.BOLD, tokenNumber("typography", "display", "size", 36)));
    title.setTextFill(Color.web(tokenText("colors", "textPrimary", "#152033")));
    title.getProperties().put("sda.presentation.hierarchy", textAt(application.presentation().intent().hierarchy(), "pageTitle", "display"));
    title.getProperties().put("sda.presentation.typography", "display");
    root.getChildren().add(title);
    Label promise = new Label(application.experience().promise());
    promise.setWrapText(true);
    promise.setFont(Font.font("System", tokenNumber("typography", "supporting", "size", 13)));
    promise.setTextFill(Color.web(tokenText("colors", "textSupporting", "#526176")));
    root.getChildren().add(promise);
    UiView view = application.presentation().views().stream().filter(value -> value.viewId().equals(application.interaction().startViewId())).findFirst().orElseThrow();
    for (UiRegion region : view.regions()) {
      VBox regionBox = new VBox(tokenNumber("spacing", "md", 12));
      regionBox.setId("sda-region:" + region.regionId());
      regionBox.setUserData(region.regionId());
      regionBox.setPadding(new Insets(tokenNumber("spacing", "lg", 20)));
      regionBox.setStyle("-fx-background-color: " + tokenText("colors", "contentSurface", "#FFFFFF") + "; " +
          "-fx-background-radius: " + tokenNumber("shape", "panelRadius", 10) + "; " +
          "-fx-border-color: " + tokenText("colors", "border", "#D7DFEB") + "; " +
          "-fx-border-radius: " + tokenNumber("shape", "panelRadius", 10) + ";");
      regionBox.getProperties().put("sda.presentation.grouping", region.layoutIntent());
      regionBox.getProperties().put("sda.presentation.surface", textAt(application.presentation().intent().surfaces(), "region", "elevated-panel"));
      Label heading = new Label(region.title());
      heading.setId("sda-region-title:" + region.regionId());
      heading.setFont(Font.font("System", FontWeight.BOLD, tokenNumber("typography", "section", "size", 19)));
      heading.getProperties().put("sda.presentation.hierarchy", "section");
      regionBox.getChildren().add(heading);
      FlowPane actions = actionPane();
      for (UiSemanticReference reference : region.elements()) {
        Node node = render(reference);
        if (reference.semanticKind().equals("action")) actions.getChildren().add(node);
        else { if (!actions.getChildren().isEmpty()) { regionBox.getChildren().add(actions); actions = actionPane(); } regionBox.getChildren().add(node); }
      }
      if (!actions.getChildren().isEmpty()) regionBox.getChildren().add(actions);
      root.getChildren().add(regionBox);
    }
  }

  private Node render(UiSemanticReference reference) {
    Object definition = application.interaction().resolveDefinition(reference);
    if (definition instanceof UiInformation value) {
      Label label = new Label(value.content()); label.setWrapText(true); label.setAccessibleText(value.accessibleName());
      label.setFont(Font.font("System", tokenNumber("typography", "body", "size", 14)));
      return semantic(label, "information", value.informationId());
    }
    if (definition instanceof UiInput value) {
      TextInputControl input = "structured-text".equals(value.inputIntent()) ? new TextArea() : new TextField();
      input.setText(state.inputs.getOrDefault(value.stateId(), "")); input.setAccessibleText(value.accessibleName());
      input.setStyle("-fx-background-radius: " + tokenNumber("shape", "controlRadius", 7) + "; -fx-border-radius: " + tokenNumber("shape", "controlRadius", 7) + ";");
      if (input instanceof TextArea area) area.setPrefRowCount(8);
      input.textProperty().addListener((ignored, before, after) -> state.updateInput(value.stateId(), after));
      semantic(input, "input", value.inputId());
      Label fieldLabel = new Label(value.label());
      fieldLabel.setFont(Font.font("System", FontWeight.BOLD, tokenNumber("typography", "label", "size", 13)));
      VBox field = new VBox(tokenNumber("spacing", "xs", 4), fieldLabel, input);
      application.interaction().validation().stream().filter(rule -> rule.stateId().equals(value.stateId()) && state.validation.containsKey(rule.validationId())).forEach(rule -> {
        Label validation = semantic(new Label(rule.message()), "validation", rule.validationId());
        validation.setTextFill(Color.web(tokenText("colors", "errorAccent", "#A4231C")));
        validation.setAccessibleText(rule.message());
        field.getChildren().add(validation);
      });
      return field;
    }
    if (definition instanceof UiAction value) {
      Button button = semantic(new Button(value.label()), "action", value.actionId());
      button.setAccessibleText(value.accessibleName()); button.setDisable(!dispatcher.isAvailable(value)); button.setOnAction(ignored -> dispatcher.dispatch(value));
      String emphasis = textAt(application.presentation().intent().actionEmphasis(), value.importance(), "standard");
      button.getProperties().put("sda.presentation.action-emphasis", emphasis);
      button.getProperties().put("sda.presentation.focus", application.presentation().intent().focus());
      String background = "prominent".equals(emphasis) ? tokenText("colors", "primaryAction", "#1E5CB3")
          : "caution".equals(emphasis) ? tokenText("colors", "destructiveAction", "#FFE2DF") : tokenText("colors", "secondaryAction", "#DFE8F5");
      String foreground = "prominent".equals(emphasis) ? tokenText("colors", "primaryActionContent", "#FFFFFF")
          : "caution".equals(emphasis) ? tokenText("colors", "destructiveActionContent", "#8D1A13") : tokenText("colors", "secondaryActionContent", "#17243A");
      button.setStyle("-fx-background-color: " + background + "; -fx-text-fill: " + foreground + "; -fx-background-radius: " + tokenNumber("shape", "controlRadius", 7) + "; -fx-padding: 8 12 8 12;");
      return button;
    }
    if (definition instanceof UiFeedback value) {
      JsonNode resolved = state.resolve(application.interaction().state(value.stateId()));
      String text = resolved.isTextual() ? resolved.asText() : resolved.toPrettyString();
      Node output;
      if ("document".equals(value.feedbackIntent())) {
        output = renderDocument(resolved);
        output.getProperties().put("sda.document.value", text);
        output.getProperties().put("sda.media", "semantic-document");
      } else if ("result".equals(value.feedbackIntent())) {
        TextArea area = new TextArea(text); area.setEditable(false); area.setWrapText(false); area.setPrefRowCount(5); output = area;
      } else {
        Label label = new Label(text); label.setWrapText(true); output = label;
      }
      output.setAccessibleText(value.accessibleName()); semantic(output, "feedback", value.feedbackId());
      String surface = textAt(application.presentation().intent().surfaces(), value.feedbackIntent(), "supporting");
      output.getProperties().put("sda.presentation.surface", surface);
      String background = "error".equals(surface) ? tokenText("colors", "errorSurface", "#FFF1EF")
          : "status".equals(surface) ? tokenText("colors", "statusSurface", "#EDF4FF") : tokenText("colors", "supportingSurface", "#F4F7FB");
      output.setStyle("-fx-background-color: " + background + "; -fx-padding: 8;");
      Label feedbackLabel = new Label(value.label());
      feedbackLabel.setFont(Font.font("System", FontWeight.BOLD, tokenNumber("typography", "label", "size", 13)));
      return new VBox(tokenNumber("spacing", "xs", 4), feedbackLabel, output);
    }
    UiCollection value = (UiCollection) definition;
    TableView<JsonNode> table = new TableView<>(); table.setAccessibleText(value.accessibleName());
    for (UiCollectionField field : value.fields()) { TableColumn<JsonNode, String> column = new TableColumn<>(field.label()); column.setCellValueFactory(cell -> new ReadOnlyStringWrapper(atPath(cell.getValue(), field.path()))); table.getColumns().add(column); }
    table.getItems().setAll(collections.project(value)); table.setPrefHeight(180); table.setColumnResizePolicy(TableView.UNCONSTRAINED_RESIZE_POLICY);
    semantic(table, "collection", value.collectionId());
    table.getProperties().put("sda.presentation.surface", textAt(application.presentation().intent().surfaces(), "collection", "collection"));
    table.getProperties().put("sda.presentation.overflow", application.presentation().adaptation().collectionOverflow());
    Label collectionLabel = new Label(value.label());
    collectionLabel.setFont(Font.font("System", FontWeight.BOLD, tokenNumber("typography", "label", "size", 13)));
    return new VBox(tokenNumber("spacing", "xs", 4), collectionLabel, table);
  }

  ConsumerUiApplication admittedApplication() { return application; }
  Parent nativeRoot() { return applicationSurface; }
  Stage nativeStage() { return stage; }

  private Node renderDocument(JsonNode model) {
    VBox page = new VBox(5); page.setPadding(new Insets(58)); page.setMaxWidth(816); page.setMinHeight(1056);
    page.setStyle("-fx-background-color: white; -fx-effect: dropshadow(gaussian, rgba(0,0,0,.2), 24, 0, 0, 8);");
    for (JsonNode block : model.path("blocks")) {
      String kind = block.path("kind").asText("paragraph");
      if ("identity".equals(kind)) {
        for (String field : List.of("primary", "secondary", "metadata")) {
          Label line = new Label(block.path(field).asText()); line.setMaxWidth(Double.MAX_VALUE); line.setAlignment(javafx.geometry.Pos.CENTER);
          line.setFont(Font.font("Arial", "primary".equals(field) ? FontWeight.BOLD : "secondary".equals(field) ? FontWeight.BOLD : FontWeight.NORMAL, "primary".equals(field) ? 30 : "secondary".equals(field) ? 17 : 12));
          if (!"metadata".equals(field)) line.setTextFill(Color.web("#1F4E79")); page.getChildren().add(line);
        }
      } else if ("section".equals(kind)) {
        VBox section = new VBox(4); Label heading = new Label(block.path("title").asText()); heading.setMaxWidth(Double.MAX_VALUE);
        heading.setFont(Font.font("Arial", FontWeight.BOLD, 16)); heading.setTextFill(Color.web("#1F4E79")); heading.setStyle("-fx-border-color: transparent transparent #1F4E79 transparent; -fx-padding: 7 0 4 0;"); section.getChildren().add(heading);
        for (JsonNode child : block.path("content")) {
          if ("list".equals(child.path("kind").asText())) for (JsonNode item : child.path("items")) { Label bullet = new Label("• " + item.path("text").asText()); bullet.setWrapText(true); bullet.setFont(Font.font("Arial", 12)); section.getChildren().add(bullet); }
          else { Label paragraph = new Label(child.path("text").asText()); paragraph.setWrapText(true); paragraph.setFont(Font.font("Arial", 12)); section.getChildren().add(paragraph); }
        }
        page.getChildren().add(section);
      }
    }
    StackPane desk = new StackPane(page); desk.setPadding(new Insets(24)); desk.setStyle("-fx-background-color: #d8d8d8;");
    ScrollPane viewport = new ScrollPane(desk); viewport.setFitToWidth(true); viewport.setPrefHeight(900); return viewport;
  }

  private FlowPane actionPane() {
    double small = tokenNumber("spacing", "sm", 8);
    FlowPane pane = new FlowPane(small, small);
    pane.getProperties().put("sda.presentation.action-flow", "wrap");
    return pane;
  }

  private <T extends Node> T semantic(T node, String kind, String id) {
    node.setId("sda-" + kind + ":" + id);
    node.getProperties().put("sda.semanticKind", kind);
    node.getProperties().put("sda.refId", id);
    return node;
  }

  private String tokenText(String group, String name, String fallback) {
    JsonNode value = switch (group) {
      case "colors" -> application.presentation().tokens().colors();
      default -> null;
    };
    return textAt(value, name, fallback);
  }

  private double tokenNumber(String group, String name, double fallback) {
    JsonNode value = switch (group) {
      case "spacing" -> application.presentation().tokens().spacing();
      case "shape" -> application.presentation().tokens().shape();
      default -> null;
    };
    JsonNode resolved = value == null ? null : value.path(name);
    return resolved != null && resolved.isNumber() ? resolved.asDouble() : fallback;
  }

  private double tokenNumber(String group, String role, String name, double fallback) {
    JsonNode value = "typography".equals(group) ? application.presentation().tokens().typography() : null;
    JsonNode resolved = value == null ? null : value.path(role).path(name);
    return resolved != null && resolved.isNumber() ? resolved.asDouble() : fallback;
  }

  private static String textAt(JsonNode value, String name, String fallback) {
    JsonNode resolved = value == null ? null : value.path(name);
    return resolved != null && resolved.isTextual() ? resolved.asText() : fallback;
  }

  private static String atPath(JsonNode value, String path) { JsonNode current = value; for (String segment : path.split("\\.")) current = current.path(segment); return current.isValueNode() ? current.asText() : current.toString(); }
}
