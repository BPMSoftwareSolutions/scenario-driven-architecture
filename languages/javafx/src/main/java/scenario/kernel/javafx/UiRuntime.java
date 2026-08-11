package scenario.kernel.javafx;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.BooleanNode;
import com.fasterxml.jackson.databind.node.NullNode;
import com.fasterxml.jackson.databind.node.TextNode;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;
import scenario.kernel.javafx.ConsumerUiModel.*;

final class UiStateStore {
  final Map<String, String> inputs = new LinkedHashMap<>();
  boolean busy;
  String status = "Ready";
  String error = "";
  JsonNode result = NullNode.instance;
  JsonNode queryResult = NullNode.instance;
  JsonNode outcome = NullNode.instance;
  final Map<String, UiValidationRule> validation = new LinkedHashMap<>();
  private final Runnable changed;

  UiStateStore(InteractionAuthority interaction, Runnable changed) {
    this.changed = changed;
    interaction.stateBindings().stream().filter(binding -> "user-input".equals(binding.source())).forEach(binding ->
      inputs.put(binding.stateId(), binding.initialValue() == null || binding.initialValue().isNull() ? "" : binding.initialValue().asText()));
  }
  JsonNode resolve(UiStateBinding binding) {
    return switch (binding.source()) {
      case "user-input" -> TextNode.valueOf(inputs.getOrDefault(binding.stateId(), ""));
      case "execution-busy" -> BooleanNode.valueOf(busy);
      case "execution-status" -> TextNode.valueOf(status);
      case "execution-error" -> TextNode.valueOf(error);
      case "execution-result" -> result;
      case "query-result" -> queryResult;
      case "outcome" -> atPath(outcome, binding.path());
      default -> throw new IllegalArgumentException("Unsupported state source " + binding.source());
    };
  }
  void updateInput(String stateId, String value) { inputs.put(stateId, value); validation.values().removeIf(rule -> rule.stateId().equals(stateId)); }
  void changed() { changed.run(); }
  static JsonNode atPath(JsonNode value, String path) {
    JsonNode current = value;
    for (String segment : path == null ? new String[0] : path.split("\\.")) current = current == null ? null : current.path(segment);
    return current == null ? NullNode.instance : current;
  }
}

interface UiPlatformGateway {
  CompletableFuture<JsonNode> fixture(String fixtureId);
  CompletableFuture<JsonNode> execute(JsonNode input);
  CompletableFuture<JsonNode> query(JsonNode outcome, String queryId, Map<String, String> parameters);
  CompletableFuture<JsonNode> resolveInput(JsonNode operation, JsonNode sources);
}

final class HttpUiPlatformGateway implements UiPlatformGateway {
  private static final ObjectMapper JSON = new ObjectMapper();
  private final HttpClient client = HttpClient.newHttpClient();
  private final URI origin;
  HttpUiPlatformGateway(URI origin) { this.origin = origin; }
  public CompletableFuture<JsonNode> fixture(String fixtureId) { return send("/__sda/api/fixture?fixtureId=" + fixtureId, null); }
  public CompletableFuture<JsonNode> execute(JsonNode input) { return send("/__sda/api/execute", JSON.createObjectNode().set("input", input)); }
  public CompletableFuture<JsonNode> query(JsonNode outcome, String queryId, Map<String, String> parameters) {
    var body = JSON.createObjectNode(); body.set("profile", outcome); body.put("queryId", queryId); body.set("params", JSON.valueToTree(parameters)); return send("/__sda/api/query", body);
  }
  public CompletableFuture<JsonNode> resolveInput(JsonNode operation, JsonNode sources) {
    var body = JSON.createObjectNode(); body.set("operation", operation); body.set("sources", sources); return send("/__sda/api/resolve-input", body);
  }
  private CompletableFuture<JsonNode> send(String path, JsonNode body) {
    HttpRequest.Builder request = HttpRequest.newBuilder(origin.resolve(path));
    if (body == null) request.GET(); else request.header("content-type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body.toString()));
    return client.sendAsync(request.build(), HttpResponse.BodyHandlers.ofString()).thenApply(response -> {
      if (response.statusCode() >= 400) throw new IllegalStateException(response.body());
      try { return JSON.readTree(response.body()); } catch (Exception error) { throw new IllegalStateException(error); }
    });
  }
}

final class UiOperationExecutor {
  final String bindingPath = "/__sda/api";
  final UiStateStore state;
  final InteractionAuthority interaction;
  private final UiPlatformGateway gateway;
  private final ObjectMapper json = new ObjectMapper();
  UiOperationExecutor(InteractionAuthority interaction, UiStateStore state, UiPlatformGateway gateway) { this.interaction = interaction; this.state = state; this.gateway = gateway; }
  void execute(UiOperation operation) {
    if ("cancel".equals(operation.kind())) { state.status = "Cancelled"; state.busy = false; state.changed(); return; }
    if ("load-fixture".equals(operation.kind())) {
      begin("Loading"); complete(gateway.fixture(operation.fixtureId()),
          value -> state.inputs.put(operation.targetStateId(), value.path("input").toPrettyString()),
          ignored -> "Loaded " + operation.fixtureId()); return;
    }
    if ("execute-capability".equals(operation.kind())) {
      String input = state.inputs.getOrDefault(operation.inputStateId(), "");
      UiValidationRule failure = interaction.validation().stream().filter(rule -> rule.stateId().equals(operation.inputStateId()) && !rule.evaluate(input)).findFirst().orElse(null);
      if (failure != null) { state.status = "Failed"; state.error = failure.message(); state.validation.put(failure.validationId(), failure); state.changed(); return; }
      try { begin("Executing"); complete(gateway.execute(json.readTree(input)), value -> {
            state.result = value;
            state.outcome = value.path("outcome");
            for (UiRoleStateBinding binding : operation.targetBindings() == null ? List.<UiRoleStateBinding>of() : operation.targetBindings()) {
              JsonNode output = UiStateStore.atPath(state.outcome, binding.path());
              state.inputs.put(binding.stateId(), output.isTextual() ? output.asText() : output.toPrettyString());
            }
          },
          value -> value.hasNonNull("outcome") ? "Completed" : value.path("disposition").asText("Completed")); }
      catch (Exception error) { fail(error); } return;
    }
    if ("execute-query".equals(operation.kind())) {
      if (state.outcome == null || state.outcome.isNull() || state.outcome.isMissingNode()) { state.status = "Failed"; state.error = "A capability outcome is required before a query can execute."; state.changed(); return; }
      Map<String, String> parameters = new LinkedHashMap<>();
      for (UiQueryParameterBinding binding : operation.parameterBindings() == null ? List.<UiQueryParameterBinding>of() : operation.parameterBindings()) parameters.put(binding.parameter(), state.inputs.getOrDefault(binding.stateId(), ""));
      begin("Querying"); complete(gateway.query(state.outcome, operation.queryId(), parameters), value -> state.queryResult = value,
          ignored -> "Query completed"); return;
    }
    if ("resolve-input".equals(operation.kind())) {
      var sources = json.createObjectNode();
      for (UiRoleStateBinding binding : operation.sourceBindings() == null ? List.<UiRoleStateBinding>of() : operation.sourceBindings())
        sources.put(binding.stateId(), state.inputs.getOrDefault(binding.stateId(), ""));
      begin("Importing"); complete(gateway.resolveInput(json.valueToTree(operation.arguments()), sources), value -> {
        JsonNode outputs = value.path("outputs");
        for (UiRoleStateBinding binding : operation.targetBindings() == null ? List.<UiRoleStateBinding>of() : operation.targetBindings()) {
          JsonNode output = outputs.path(binding.role());
          state.inputs.put(binding.stateId(), output.isTextual() ? output.asText() : output.toPrettyString());
        }
      }, ignored -> "Sources admitted"); return;
    }
    throw new IllegalArgumentException("Unsupported operation kind " + operation.kind());
  }
  private void begin(String status) { state.busy = true; state.status = status; state.error = ""; state.validation.clear(); state.changed(); }
  private void complete(CompletableFuture<JsonNode> request, Consumer<JsonNode> apply, java.util.function.Function<JsonNode, String> terminalStatus) {
    request.whenComplete((value, error) -> {
      if (error != null) fail(error);
      else { apply.accept(value); state.busy = false; state.status = terminalStatus.apply(value); state.changed(); }
    });
  }
  private void fail(Throwable error) { state.busy = false; state.status = "Failed"; state.error = error.getMessage(); state.changed(); }
}

final class UiActionDispatcher {
  final InteractionAuthority interaction; final UiStateStore state; final UiOperationExecutor executor;
  UiActionDispatcher(InteractionAuthority interaction, UiStateStore state, UiOperationExecutor executor) { this.interaction = interaction; this.state = state; this.executor = executor; }
  boolean isAvailable(UiAction action) { return action.isAvailable(state, interaction); }
  void dispatch(UiAction action) { if (isAvailable(action)) executor.execute(interaction.operation(action.operationId())); }
}

final class UiCollectionProjector {
  final List<UiCollection> definitions; final List<UiStateBinding> stateBindings; final Map<String, List<JsonNode>> collections = new LinkedHashMap<>();
  private final InteractionAuthority interaction; private final UiStateStore state;
  UiCollectionProjector(InteractionAuthority interaction, UiStateStore state) { this.interaction = interaction; this.state = state; this.definitions = interaction.collections(); this.stateBindings = interaction.stateBindings(); }
  List<JsonNode> project(UiCollection definition) {
    JsonNode value = state.resolve(interaction.state(definition.stateId()));
    List<JsonNode> rows = new ArrayList<>();
    if (value.isArray()) value.elements().forEachRemaining(rows::add);
    collections.put(definition.collectionId(), rows);
    return List.copyOf(rows);
  }
}
