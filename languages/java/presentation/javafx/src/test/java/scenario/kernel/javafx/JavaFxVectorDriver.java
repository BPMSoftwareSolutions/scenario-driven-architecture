package scenario.kernel.javafx;

import java.util.ArrayList;
import java.util.List;
import javafx.scene.Node;
import javafx.scene.control.Button;
import javafx.scene.control.TextInputControl;
import org.testfx.api.FxRobot;
import scenario.kernel.javafx.ConsumerUiModel.ConsumerUiApplication;
import scenario.kernel.javafx.UiEvidenceContracts.UiNativeRealization;
import scenario.kernel.javafx.UiEvidenceContracts.UiRequiredInteraction;
import scenario.kernel.javafx.UiEvidenceContracts.UiWiringEvidence;

/** Native TestFX claimant driver. It may emit evidence only after a launched JavaFX scene executes. */
public final class JavaFxVectorDriver {
  private final FxRobot robot;
  public JavaFxVectorDriver(FxRobot robot) { this.robot = robot; }

  public void setState(String accessibleName, String value) {
    TextInputControl input = robot.lookup(node -> node instanceof TextInputControl && accessibleName.equals(node.getAccessibleText())).query();
    robot.clickOn(input).eraseText(input.getText().length()).write(value);
  }
  public void invokeAction(String accessibleName) {
    Button action = robot.lookup(node -> node instanceof Button && accessibleName.equals(node.getAccessibleText())).query();
    robot.clickOn(action);
  }
  public UiWiringEvidence observeWiring(ConsumerUiApplication application, String authorityDigest) {
    List<UiRequiredInteraction> required = new ArrayList<>(); List<UiNativeRealization> realized = new ArrayList<>(); List<UiRequiredInteraction> missing = new ArrayList<>();
    application.interaction().inputs().forEach(input -> required.add(new UiRequiredInteraction("input", input.inputId())));
    application.interaction().actions().forEach(action -> required.add(new UiRequiredInteraction("action", action.actionId())));
    for (UiRequiredInteraction item : required) {
      Object definition = application.interaction().resolveDefinition(new ConsumerUiModel.UiSemanticReference(item.semanticKind(), item.refId()));
      String name = definition instanceof ConsumerUiModel.UiInput input ? input.accessibleName() : ((ConsumerUiModel.UiAction) definition).accessibleName();
      Node node = robot.lookup(candidate -> name.equals(candidate.getAccessibleText())).tryQuery().orElse(null);
      if (node == null) missing.add(item); else realized.add(new UiNativeRealization(item.semanticKind(), item.refId(), node instanceof Button ? "button" : "text-entry", "accessibleText=" + name));
    }
    return new UiWiringEvidence("consumer-ui-wiring-conformance.v1", application.applicationId(), "javafx", authorityDigest,
        required, realized, missing, List.of(), missing.isEmpty() ? "PASS" : "FAIL");
  }
}
