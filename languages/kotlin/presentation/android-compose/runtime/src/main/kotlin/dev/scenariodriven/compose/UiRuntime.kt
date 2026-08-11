package dev.scenariodriven.compose

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

class UiStateStore(interaction: InteractionAuthority) {
  val inputs = mutableStateMapOf<String, String>(); var busy by mutableStateOf(false); var status by mutableStateOf("Ready"); var error by mutableStateOf("")
  var result by mutableStateOf<JsonElement>(JsonNull); var queryResult by mutableStateOf<JsonElement>(JsonNull); var outcome by mutableStateOf<JsonElement>(JsonNull)
  val validation = mutableStateMapOf<String, UiValidationRule>()
  init { interaction.stateBindings.filter { it.source == "user-input" }.forEach { inputs[it.stateId] = it.initialValue?.display() ?: "" } }
  fun resolve(binding: UiStateBinding): JsonElement = when (binding.source) { "user-input" -> JsonPrimitive(inputs[binding.stateId] ?: ""); "execution-busy" -> JsonPrimitive(busy); "execution-status" -> JsonPrimitive(status); "execution-error" -> JsonPrimitive(error); "execution-result" -> result; "query-result" -> queryResult; "outcome" -> outcome.atPath(binding.path); else -> JsonNull }
  fun updateInput(stateId: String, value: String) { inputs[stateId] = value; validation.filterValues { it.stateId == stateId }.keys.toList().forEach(validation::remove) }
}
interface UiPlatformGateway { suspend fun fixture(id: String): JsonElement; suspend fun execute(input: JsonElement): JsonElement; suspend fun query(outcome: JsonElement, queryId: String, parameters: Map<String, String>): JsonElement }
class HttpUiPlatformGateway(private val origin: String) : UiPlatformGateway {
  private val json = Json { ignoreUnknownKeys = true }
  override suspend fun fixture(id: String) = request("/__sda/api/fixture?fixtureId=$id", null)
  override suspend fun execute(input: JsonElement) = request("/__sda/api/execute", buildJsonObject { put("input", input) })
  override suspend fun query(outcome: JsonElement, queryId: String, parameters: Map<String, String>) = request("/__sda/api/query", buildJsonObject { put("profile", outcome); put("queryId", queryId); put("params", JsonObject(parameters.mapValues { JsonPrimitive(it.value) })) })
  private suspend fun request(path: String, body: JsonElement?): JsonElement = withContext(Dispatchers.IO) { val connection = URL(origin + path).openConnection() as HttpURLConnection; if (body != null) { connection.requestMethod = "POST"; connection.setRequestProperty("content-type", "application/json"); connection.doOutput = true; connection.outputStream.use { it.write(body.toString().toByteArray()) } }; val source = if (connection.responseCode < 400) connection.inputStream else connection.errorStream; json.parseToJsonElement(source.bufferedReader().readText()) }
}
class UiOperationExecutor(val interaction: InteractionAuthority, val state: UiStateStore, private val gateway: UiPlatformGateway) {
  val bindingPath = "/__sda/api"; private val json = Json { ignoreUnknownKeys = true }
  suspend fun execute(operation: UiOperation) { try { when (operation.kind) { "cancel" -> { state.busy = false; state.status = "Cancelled" }; "load-fixture" -> { begin("Loading"); val value = gateway.fixture(operation.fixtureId!!); state.inputs[operation.targetStateId!!] = value.atPath("input").toString(); complete("Loaded ${operation.fixtureId}") }; "execute-capability" -> { val input = state.inputs[operation.inputStateId!!] ?: ""; val failure = interaction.validation.firstOrNull { it.stateId == operation.inputStateId && !it.evaluate(input) }; if (failure != null) { state.status = "Failed"; state.error = failure.message; state.validation[failure.validationId] = failure; return }; begin("Executing"); state.result = gateway.execute(json.parseToJsonElement(input)); state.outcome = state.result.atPath("outcome"); complete(state.result.atPath("disposition").display()) }; "execute-query" -> { if (state.outcome == JsonNull) { state.status = "Failed"; state.error = "A capability outcome is required before a query can execute."; return }; begin("Querying"); val parameters = operation.parameterBindings.associate { it.parameter to (state.inputs[it.stateId] ?: "") }; state.queryResult = gateway.query(state.outcome, operation.queryId!!, parameters); complete("Query completed") }; else -> error("Unsupported operation ${operation.kind}") } } catch (failure: Exception) { state.busy = false; state.status = "Failed"; state.error = failure.message ?: "Failed" } }
  private fun begin(value: String) { state.busy = true; state.status = value; state.error = ""; state.validation.clear() }; private fun complete(terminalStatus: String) { state.busy = false; state.status = terminalStatus }
}
class UiActionDispatcher(val interaction: InteractionAuthority, val state: UiStateStore, val executor: UiOperationExecutor) { fun isAvailable(action: UiAction) = action.isAvailable(state, interaction); suspend fun dispatch(action: UiAction) { if (isAvailable(action)) executor.execute(interaction.operation(action.operationId)) } }
class UiCollectionProjector(val interaction: InteractionAuthority, val state: UiStateStore) { val definitions = interaction.collections; val stateBindings = interaction.stateBindings; val collections = mutableMapOf<String, List<JsonElement>>(); fun project(definition: UiCollection): List<JsonElement> { val value = state.resolve(interaction.state(definition.stateId)); val rows = if (value is kotlinx.serialization.json.JsonArray) value.toList() else emptyList(); collections[definition.collectionId] = rows; return rows } }
