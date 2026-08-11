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
import javafx.scene.Scene;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import javafx.stage.Stage;
import scenario.kernel.javafx.ConsumerUiModel.*;

/** Generic JavaFX renderer. It owns JavaFX mechanics and no consumer vocabulary. */
public final class AuthorityBackedJavaFxApplication extends Application {
  private ConsumerUiApplication application;
  private UiStateStore state;
  private UiActionDispatcher dispatcher;
  private UiCollectionProjector collections;
  private VBox root;

  public static void launchAuthority(String authorityPath, String platformOrigin, String[] args) {
    System.setProperty("sda.ui.authority", Path.of(authorityPath).toAbsolutePath().toString());
    System.setProperty("sda.ui.platform-origin", platformOrigin);
    launch(args);
  }

  @Override public void start(Stage stage) throws Exception {
    application = ConsumerUiApplication.admitAuthority(Path.of(System.getProperty("sda.ui.authority")));
    root = new VBox(16); root.setPadding(new Insets(20)); root.setAccessibleText(application.title());
    state = new UiStateStore(application.interaction(), () -> Platform.runLater(this::render));
    var executor = new UiOperationExecutor(application.interaction(), state,
        new HttpUiPlatformGateway(URI.create(System.getProperty("sda.ui.platform-origin", "http://127.0.0.1:43137"))));
    dispatcher = new UiActionDispatcher(application.interaction(), state, executor);
    collections = new UiCollectionProjector(application.interaction(), state);
    stage.setTitle(application.title()); stage.setScene(new Scene(new ScrollPane(root), 1100, 800)); render(); stage.show();
  }

  private void render() {
    root.getChildren().clear();
    Label title = new Label(application.title()); title.getStyleClass().add("sda-page-title"); root.getChildren().add(title);
    root.getChildren().add(new Label(application.experience().promise()));
    UiView view = application.presentation().views().stream().filter(value -> value.viewId().equals(application.interaction().startViewId())).findFirst().orElseThrow();
    for (UiRegion region : view.regions()) {
      VBox regionBox = new VBox(10); regionBox.setUserData(region.regionId()); regionBox.getChildren().add(new Label(region.title()));
      FlowPane actions = new FlowPane(8, 8);
      for (UiSemanticReference reference : region.elements()) {
        Node node = render(reference);
        if (reference.semanticKind().equals("action")) actions.getChildren().add(node);
        else { if (!actions.getChildren().isEmpty()) { regionBox.getChildren().add(actions); actions = new FlowPane(8, 8); } regionBox.getChildren().add(node); }
      }
      if (!actions.getChildren().isEmpty()) regionBox.getChildren().add(actions);
      root.getChildren().add(regionBox);
    }
  }

  private Node render(UiSemanticReference reference) {
    Object definition = application.interaction().resolveDefinition(reference);
    if (definition instanceof UiInformation value) { Label label = new Label(value.content()); label.setAccessibleText(value.accessibleName()); return label; }
    if (definition instanceof UiInput value) {
      TextInputControl input = "structured-text".equals(value.inputIntent()) ? new TextArea() : new TextField();
      input.setText(state.inputs.getOrDefault(value.stateId(), "")); input.setAccessibleText(value.accessibleName());
      input.textProperty().addListener((ignored, before, after) -> state.updateInput(value.stateId(), after));
      VBox field = new VBox(4, new Label(value.label()), input);
      application.interaction().validation().stream().filter(rule -> rule.stateId().equals(value.stateId()) && state.validation.containsKey(rule.validationId())).forEach(rule -> field.getChildren().add(new Label(rule.message())));
      return field;
    }
    if (definition instanceof UiAction value) { Button button = new Button(value.label()); button.setAccessibleText(value.accessibleName()); button.setDisable(!dispatcher.isAvailable(value)); button.setOnAction(ignored -> dispatcher.dispatch(value)); return button; }
    if (definition instanceof UiFeedback value) { JsonNode resolved = state.resolve(application.interaction().state(value.stateId())); Label output = new Label(resolved.isTextual() ? resolved.asText() : resolved.toPrettyString()); output.setAccessibleText(value.accessibleName()); return new VBox(4, new Label(value.label()), output); }
    UiCollection value = (UiCollection) definition;
    TableView<JsonNode> table = new TableView<>(); table.setAccessibleText(value.accessibleName());
    for (UiCollectionField field : value.fields()) { TableColumn<JsonNode, String> column = new TableColumn<>(field.label()); column.setCellValueFactory(cell -> new ReadOnlyStringWrapper(atPath(cell.getValue(), field.path()))); table.getColumns().add(column); }
    table.getItems().setAll(collections.project(value)); return new VBox(4, new Label(value.label()), table);
  }

  private static String atPath(JsonNode value, String path) { JsonNode current = value; for (String segment : path.split("\\.")) current = current.path(segment); return current.isValueNode() ? current.asText() : current.toString(); }
}
