package scenario.kernel.javafx;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.nio.file.Path;
import java.nio.file.Files;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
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
import javafx.stage.FileChooser;
import scenario.kernel.javafx.ConsumerUiModel.*;

/** Generic JavaFX renderer. It owns JavaFX mechanics and no consumer vocabulary. */
public final class AuthorityBackedJavaFxApplication extends Application {
  private static final ObjectMapper JSON = new ObjectMapper();
  private ConsumerUiApplication application;
  private UiStateStore state;
  private UiOperationExecutor executor;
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
    root = new VBox(0); root.setPadding(Insets.EMPTY); root.setAccessibleText(application.title());
    root.setStyle("-fx-background-color: " + tokenText("colors", "pageSurface", "#EEF2F7") + ";");
    state = new UiStateStore(application.interaction(), () -> Platform.runLater(this::render));
    executor = new UiOperationExecutor(application.interaction(), state,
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
    Label brand = new Label(initials(application.title()));
    brand.setMinSize(36, 36); brand.setAlignment(javafx.geometry.Pos.CENTER);
    brand.setStyle("-fx-background-color: #111827; -fx-text-fill: white; -fx-font-weight: bold; -fx-background-radius: 10;");
    Label promise = new Label(application.experience().promise());
    promise.setWrapText(true);
    promise.setFont(Font.font("System", tokenNumber("typography", "supporting", "size", 13)));
    promise.setTextFill(Color.web(tokenText("colors", "textSupporting", "#526176")));
    VBox brandCopy = new VBox(2, title, promise);
    HBox topbar = new HBox(12, brand, brandCopy); topbar.setAlignment(javafx.geometry.Pos.CENTER_LEFT);
    topbar.setPadding(new Insets(10, 28, 10, 28)); topbar.setStyle("-fx-background-color: white; -fx-border-color: transparent transparent " + tokenText("colors", "border", "#D7DFEB") + " transparent;");
    root.getChildren().add(topbar);
    UiView view = application.presentation().views().stream().filter(value -> value.viewId().equals(application.interaction().startViewId())).findFirst().orElseThrow();
    if ("workspace".equals(view.layoutIntent()) || "assurance-workspace".equals(application.presentation().intent().admittedExperiencePattern()))
      root.getChildren().add(workspace(view));
    else {
      double gap = tokenNumber("spacing", "lg", 18); root.setSpacing(gap); root.setPadding(new Insets(gap));
      for (UiRegion region : view.regions()) root.getChildren().add(region(region));
    }
  }

  private Node workspace(UiView view) {
    double gap = tokenNumber("spacing", "lg", 18);
    GridPane content = new GridPane(); content.setId("sda-presentation:workspace"); content.setHgap(gap); content.setVgap(gap); content.setPadding(new Insets(gap));
    ColumnConstraints left = new ColumnConstraints(); left.setPercentWidth(52.5); left.setHgrow(Priority.ALWAYS);
    ColumnConstraints right = new ColumnConstraints(); right.setPercentWidth(47.5); right.setHgrow(Priority.ALWAYS);
    content.getColumnConstraints().addAll(left, right);
    VBox navigation = new VBox(gap); navigation.setPrefWidth(250); navigation.setMinWidth(220); navigation.setPadding(new Insets(gap));
    navigation.setStyle("-fx-background-color: white; -fx-border-color: transparent " + tokenText("colors", "border", "#D7DFEB") + " transparent transparent;");
    int fallbackRow = 6;
    for (UiRegion definition : view.regions()) {
      Node value = region(definition); String role = definition.admittedRole();
      if ("navigation".equals(role)) { navigation.getChildren().add(value); continue; }
      int column = switch (role) { case "summary", "document", "assurance" -> 1; default -> 0; };
      int row = switch (role) { case "hero" -> 0; case "context", "summary" -> 1; case "primary-content", "document" -> 2; case "assurance" -> 3; case "proof" -> 4; case "actions" -> 5; default -> fallbackRow++; };
      int columnSpan = List.of("hero", "proof", "actions").contains(role) ? 2 : 1;
      int rowSpan = "document".equals(role) ? 2 : 1;
      content.add(value, column, row, columnSpan, rowSpan); GridPane.setHgrow(value, Priority.ALWAYS); GridPane.setVgrow(value, Priority.SOMETIMES);
    }
    HBox shell = new HBox(); shell.getChildren().addAll(navigation, content); HBox.setHgrow(content, Priority.ALWAYS); return shell;
  }

  private VBox region(UiRegion definition) {
    VBox regionBox = new VBox(tokenNumber("spacing", "md", 12));
    regionBox.setId("sda-region:" + definition.regionId()); regionBox.setUserData(definition.regionId());
    regionBox.setPadding(new Insets(tokenNumber("spacing", "lg", 18)));
    boolean navigation = "navigation".equals(definition.admittedRole()); boolean hero = "hero".equals(definition.admittedRole());
    regionBox.setStyle(hero || navigation ? "-fx-background-color: transparent;" : "-fx-background-color: " + tokenText("colors", "contentSurface", "#FFFFFF") + "; " +
        "-fx-background-radius: " + tokenNumber("shape", "panelRadius", 16) + "; " +
        "-fx-border-color: " + tokenText("colors", "border", "#D7DFEB") + "; " +
        "-fx-border-radius: " + tokenNumber("shape", "panelRadius", 16) + "; -fx-effect: dropshadow(gaussian, rgba(23,32,51,.08), 30, 0, 0, 10);");
    regionBox.getProperties().put("sda.presentation.grouping", definition.layoutIntent());
    regionBox.getProperties().put("sda.presentation.role", definition.admittedRole());
    regionBox.getProperties().put("sda.presentation.surface", textAt(application.presentation().intent().surfaces(), "region", "elevated-panel"));
    Label heading = new Label(definition.title()); heading.setWrapText(true); heading.setId("sda-region-title:" + definition.regionId());
    heading.setFont(Font.font("System", FontWeight.BOLD, hero ? 26 : navigation ? 11 : tokenNumber("typography", "section", "size", 19)));
    if (navigation) heading.setTextFill(Color.web("#8B95A9"));
    heading.getProperties().put("sda.presentation.hierarchy", "section"); regionBox.getChildren().add(heading);
    FlowPane actions = actionPane();
    for (UiSemanticReference reference : definition.elements()) {
      Node node = render(reference);
      if (reference.semanticKind().equals("action")) actions.getChildren().add(node);
      else { if (!actions.getChildren().isEmpty()) { regionBox.getChildren().add(actions); actions = actionPane(); } regionBox.getChildren().add(node); }
    }
    if (!actions.getChildren().isEmpty()) regionBox.getChildren().add(actions);
    return regionBox;
  }

  private Node render(UiSemanticReference reference) {
    Object definition = application.interaction().resolveDefinition(reference);
    if (definition instanceof UiInformation value) {
      Label label = new Label(value.content()); label.setWrapText(true); label.setAccessibleText(value.accessibleName());
      label.setFont(Font.font("System", tokenNumber("typography", "body", "size", 14)));
      return semantic(label, "information", value.informationId());
    }
    if (definition instanceof UiInput value) {
      if ("file-selection".equals(value.inputIntent())) {
        Button picker = semantic(new Button("Choose document…"), "input", value.inputId());
        if (value.commitOperationId() != null && !value.commitOperationId().isBlank())
          picker.getProperties().put("sda.commitOperationId", value.commitOperationId());
        picker.setAccessibleText(value.accessibleName());
        picker.setMaxWidth(Double.MAX_VALUE);
        picker.setOnAction(ignored -> {
          FileChooser chooser = new FileChooser(); chooser.setTitle("Choose a source document");
          List<String> accepted = value.acceptedFileTypes() == null || value.acceptedFileTypes().isEmpty() ? List.of("*.docx", "*.pdf")
              : value.acceptedFileTypes().stream().map(item -> item.startsWith(".") ? "*" + item : item).toList();
          chooser.getExtensionFilters().add(new FileChooser.ExtensionFilter("Admitted documents", accepted));
          java.io.File selected = chooser.showOpenDialog(stage);
          if (selected == null) return;
          try {
            String extension = selected.getName().toLowerCase();
            String mediaType = extension.endsWith(".docx") ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                : extension.endsWith(".pdf") ? "application/pdf" : "application/octet-stream";
            var payload = new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode(); payload.put("fileName", selected.getName());
            payload.put("mediaType", mediaType); payload.put("contentBase64", Base64.getEncoder().encodeToString(Files.readAllBytes(selected.toPath())));
            state.updateInput(value.stateId(), payload.toString()); picker.setText(selected.getName());
            if (value.commitOperationId() != null && !value.commitOperationId().isBlank())
              executor.execute(application.interaction().operation(value.commitOperationId()));
          } catch (Exception error) { state.error = error.getMessage(); state.status = "Failed"; state.changed(); }
        });
        Label fieldLabel = new Label(value.label());
        fieldLabel.setFont(Font.font("System", FontWeight.BOLD, tokenNumber("typography", "label", "size", 13)));
        return new VBox(tokenNumber("spacing", "xs", 4), fieldLabel, picker);
      }
      TextInputControl input = "structured-text".equals(value.inputIntent()) ? new TextArea() : new TextField();
      input.setText(state.inputs.getOrDefault(value.stateId(), "")); input.setAccessibleText(value.accessibleName());
      if (value.placeholder() != null) input.setPromptText(value.placeholder());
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
      if ("document".equals(value.feedbackIntent()) && resolved.isTextual()) {
        try { resolved = JSON.readTree(resolved.asText()); } catch (Exception ignored) { }
      }
      String text = resolved.isTextual() ? resolved.asText() : resolved.toPrettyString();
      Node output;
      if ("document".equals(value.feedbackIntent())) {
        output = renderDocument(resolved);
        output.getProperties().put("sda.document.value", text);
        output.getProperties().put("sda.media", "semantic-document");
      } else if ("result".equals(value.feedbackIntent())) {
        output = renderStructured(resolved, value.admittedPresentationIntent());
      } else {
        Label label = new Label(text); label.setWrapText(true); output = label;
      }
      output.setAccessibleText(value.accessibleName()); semantic(output, "feedback", value.feedbackId());
      output.getProperties().put("sda.feedback.value", resolved.deepCopy());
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
    List<JsonNode> rows = collections.project(value);
    Node collection = renderCollection(value, rows); collection.setAccessibleText(value.accessibleName());
    semantic(collection, "collection", value.collectionId());
    collection.getProperties().put("sda.collection.rows", List.copyOf(rows));
    collection.getProperties().put("sda.presentation.surface", textAt(application.presentation().intent().surfaces(), "collection", "collection"));
    collection.getProperties().put("sda.presentation.overflow", application.presentation().adaptation().collectionOverflow());
    collection.getProperties().put("sda.presentation.intent", value.admittedPresentationIntent());
    Label collectionLabel = new Label(value.label());
    collectionLabel.setFont(Font.font("System", FontWeight.BOLD, tokenNumber("typography", "label", "size", 13)));
    return new VBox(tokenNumber("spacing", "xs", 4), collectionLabel, collection);
  }

  private Node renderCollection(UiCollection definition, List<JsonNode> rows) {
    String intent = definition.admittedPresentationIntent();
    if ("metrics".equals(intent)) {
      UiCollectionField status = definition.fields().stream().filter(field -> "status".equals(field.fieldId())).findFirst().orElse(definition.fields().getFirst());
      Map<String, Integer> counts = new LinkedHashMap<>();
      for (JsonNode row : rows) counts.merge(atPath(row, status.path()).toLowerCase(), 1, Integer::sum);
      int supported = counts.getOrDefault("supported", 0), partial = counts.getOrDefault("partial", 0);
      int gaps = counts.getOrDefault("unsupported", 0) + counts.getOrDefault("gap", 0);
      int coverage = rows.isEmpty() ? 0 : (int)Math.round(((supported + partial * .5) / rows.size()) * 100);
      TilePane metrics = new TilePane(10, 10); metrics.setPrefColumns(4);
      metrics.getChildren().addAll(metric(String.valueOf(supported), "Supported", "#EDF9F2", "#14804A"),
          metric(String.valueOf(partial), "Partial", "#FFF8E6", "#9A6700"), metric(String.valueOf(gaps), "Gaps", "#FFF0EE", "#B42318"),
          metric(coverage + "%", "Evidence coverage", "#EEF4FF", "#1746B5")); return metrics;
    }
    if (List.of("cards", "lineage", "steps", "navigation").contains(intent)) {
      VBox cards = new VBox(10); int index = 1;
      for (JsonNode row : rows) {
        HBox card = new HBox(10); card.setAlignment(javafx.geometry.Pos.CENTER_LEFT); card.setPadding(new Insets(11, 13, 11, 13));
        card.setStyle("-fx-background-color: " + ("navigation".equals(intent) && index == 1 ? "#EEF4FF" : "white") + "; -fx-border-color: " +
            ("navigation".equals(intent) ? "transparent" : tokenText("colors", "border", "#D7DFEB")) + "; -fx-background-radius: 10; -fx-border-radius: 10;");
        if ("steps".equals(intent)) card.getChildren().add(stepIndex(index));
        for (int fieldIndex = 0; fieldIndex < definition.fields().size(); fieldIndex++) {
          UiCollectionField field = definition.fields().get(fieldIndex); String text = atPath(row, field.path());
          VBox fieldBox = new VBox(2); Label fieldLabel = new Label(fieldIndex == 0 ? text : field.label());
          fieldLabel.setFont(Font.font("System", fieldIndex == 0 ? FontWeight.BOLD : FontWeight.NORMAL, fieldIndex == 0 ? 13 : 10));
          fieldBox.getChildren().add(fieldLabel);
          if (fieldIndex > 0) { Label fieldValue = new Label(text); fieldValue.setWrapText(true); fieldBox.getChildren().add(fieldValue); }
          HBox.setHgrow(fieldBox, Priority.ALWAYS); card.getChildren().add(fieldBox);
          if ("lineage".equals(intent) && fieldIndex < definition.fields().size() - 1) { Label arrow = new Label("→"); arrow.setTextFill(Color.web(tokenText("colors", "primaryAction", "#2563EB"))); card.getChildren().add(arrow); }
        }
        cards.getChildren().add(card); index++;
      }
      return cards;
    }
    TableView<JsonNode> table = new TableView<>();
    for (UiCollectionField field : definition.fields()) { TableColumn<JsonNode, String> column = new TableColumn<>(field.label()); column.setCellValueFactory(cell -> new ReadOnlyStringWrapper(atPath(cell.getValue(), field.path()))); table.getColumns().add(column); }
    table.getItems().setAll(rows); table.setPrefHeight(180); table.setColumnResizePolicy(TableView.UNCONSTRAINED_RESIZE_POLICY); return table;
  }

  private Node renderStructured(JsonNode value, String intent) {
    if (value == null || value.isNull() || value.isMissingNode()) { Label empty = new Label("Available after resume tailoring."); empty.setTextFill(Color.web(tokenText("colors", "textSupporting", "#526176"))); return empty; }
    if ("proof".equals(intent) && value.path("executions").isArray()) {
      TilePane steps = new TilePane(10, 10); steps.setPrefColumns(3); int index = 1;
      for (JsonNode execution : value.path("executions")) {
        HBox step = new HBox(9, stepIndex(index++)); step.setPadding(new Insets(11)); step.setAlignment(javafx.geometry.Pos.TOP_LEFT);
        VBox copy = new VBox(3, new Label(titleize(execution.path("scenarioId").asText())), new Label(execution.path("disposition").asText("observed")));
        ((Label)copy.getChildren().getFirst()).setFont(Font.font("System", FontWeight.BOLD, 12)); ((Label)copy.getChildren().get(1)).setTextFill(Color.web(tokenText("colors", "textSupporting", "#526176")));
        step.getChildren().add(copy); step.setStyle("-fx-background-color: " + tokenText("colors", "supportingSurface", "#F4F7FB") + "; -fx-border-color: " + tokenText("colors", "border", "#D7DFEB") + "; -fx-background-radius: 10; -fx-border-radius: 10;"); steps.getChildren().add(step);
      }
      return steps;
    }
    GridPane fields = new GridPane(); fields.setHgap(12); fields.setVgap(8); int row = 0;
    var iterator = value.fields();
    while (iterator.hasNext()) {
      var entry = iterator.next(); if (!entry.getValue().isValueNode()) continue;
      Label key = new Label(titleize(entry.getKey())); key.setTextFill(Color.web(tokenText("colors", "textSupporting", "#526176"))); key.setFont(Font.font("System", FontWeight.BOLD, 10));
      Label item = new Label(entry.getValue().asText()); item.setWrapText(true); item.setFont(Font.font("System", FontWeight.BOLD, 12));
      fields.add(key, 0, row); fields.add(item, 1, row++); GridPane.setHgrow(item, Priority.ALWAYS);
    }
    if (row > 0) return fields;
    TextArea raw = new TextArea(value.toPrettyString()); raw.setEditable(false); raw.setPrefRowCount(5); return raw;
  }

  private VBox metric(String value, String label, String background, String foreground) {
    Label amount = new Label(value); amount.setFont(Font.font("System", FontWeight.BOLD, 22)); amount.setTextFill(Color.web(foreground));
    Label caption = new Label(label); caption.setTextFill(Color.web(foreground)); VBox box = new VBox(4, amount, caption); box.setPadding(new Insets(12));
    box.setStyle("-fx-background-color: " + background + "; -fx-border-color: " + foreground + "44; -fx-background-radius: 10; -fx-border-radius: 10;"); return box;
  }

  private Label stepIndex(int index) { Label value = new Label(String.valueOf(index)); value.setMinSize(24, 24); value.setAlignment(javafx.geometry.Pos.CENTER); value.setStyle("-fx-background-color: " + tokenText("colors", "primaryAction", "#2563EB") + "; -fx-text-fill: white; -fx-font-weight: bold; -fx-background-radius: 12;"); return value; }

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

  private static String initials(String value) {
    return java.util.Arrays.stream(value.split("\\s+")).filter(part -> !part.isBlank()).limit(2)
        .map(part -> part.substring(0, 1).toUpperCase()).reduce("", String::concat);
  }

  private static String titleize(String value) {
    return java.util.Arrays.stream(value.replaceAll("([a-z0-9])([A-Z])", "$1 $2").replace('-', ' ').replace('_', ' ').split("\\s+"))
        .filter(part -> !part.isBlank()).map(part -> part.substring(0, 1).toUpperCase() + part.substring(1)).reduce((left, right) -> left + " " + right).orElse("");
  }

  private static String atPath(JsonNode value, String path) { JsonNode current = value; for (String segment : path.split("\\.")) current = current.path(segment); return current.isValueNode() ? current.asText() : current.toString(); }
}
