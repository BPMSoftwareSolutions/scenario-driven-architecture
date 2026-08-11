package dev.scenariodriven.compose

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject

private val authorityJson = Json { ignoreUnknownKeys = true }

@Serializable data class ConsumerUiApplication(
  val applicationId: String, val title: String,
  @SerialName("experienceAuthority") val experience: ExperienceAuthority,
  @SerialName("interactionAuthority") val interaction: InteractionAuthority,
  @SerialName("presentationProfile") val presentation: PresentationProfile
) { companion object { fun admitAuthority(document: String): ConsumerUiApplication = authorityJson.decodeFromString(document) } }
@Serializable data class ExperienceAuthority(val experienceId: String, val capabilityBinding: String? = null, val promise: String, val conditions: List<ExperienceCondition>)
@Serializable data class ExperienceCondition(val conditionId: String, @SerialName("statement") val assertion: String)
@Serializable data class Accessibility(val name: String = "", val live: String? = null)
@Serializable data class UiStateBinding(val stateId: String, val source: String, val path: String? = null, val initialValue: JsonElement? = null)
@Serializable data class UiInformation(val informationId: String, val content: String, val importance: String, val accessibility: Accessibility) { val accessibleName get() = accessibility.name }
@Serializable data class UiInput(val inputId: String, val stateId: String, val label: String, val inputIntent: String, val accessibility: Accessibility) { val accessibleName get() = accessibility.name }
@Serializable data class ActionAvailability(val stateId: String, val operator: String, val value: JsonElement) { fun evaluate(state: UiStateStore, interaction: InteractionAuthority): Boolean { val equal = state.resolve(interaction.state(stateId)) == value; return if (operator == "equals") equal else !equal } }
@Serializable data class UiAction(val actionId: String, val operationId: String, val label: String, val importance: String, val availability: ActionAvailability, val accessibility: Accessibility) { val accessibleName get() = accessibility.name; fun isAvailable(state: UiStateStore, interaction: InteractionAuthority) = availability.evaluate(state, interaction) }
@Serializable data class UiQueryParameterBinding(val parameter: String, val stateId: String)
@Serializable data class UiOperation(val operationId: String, val kind: String, val fixtureId: String? = null, val targetStateId: String? = null, val inputStateId: String? = null, val queryId: String? = null, val parameterBindings: List<UiQueryParameterBinding> = emptyList()) { val arguments: Map<String, JsonElement> get() = emptyMap() }
@Serializable data class UiValidationRule(val validationId: String, val stateId: String, val rule: String, val message: String) { fun evaluate(value: String): Boolean = when (rule) { "required" -> value.isNotBlank(); "json" -> runCatching { authorityJson.parseToJsonElement(value) }.isSuccess; else -> false } }
@Serializable data class UiFeedback(val feedbackId: String, val stateId: String, val label: String, val feedbackIntent: String, val accessibility: Accessibility) { val accessibleName get() = accessibility.name }
@Serializable data class UiCollectionField(val fieldId: String, val label: String, val path: String)
@Serializable data class UiCollection(val collectionId: String, val stateId: String, val label: String, val accessibility: Accessibility, val fields: List<UiCollectionField>) { val accessibleName get() = accessibility.name }
@Serializable data class UiSemanticReference(val semanticKind: String, val refId: String)
@Serializable data class UiRegion(val regionId: String, val title: String, val layoutIntent: String, val importance: String? = null, @SerialName("items") val elements: List<UiSemanticReference>)
@Serializable data class UiView(val viewId: String, val title: String? = null, val regions: List<UiRegion> = emptyList())
@Serializable data class InteractionAuthority(val startViewId: String, val views: List<UiView>, val stateBindings: List<UiStateBinding>, val information: List<UiInformation>, val inputs: List<UiInput>, val actions: List<UiAction>, val operations: List<UiOperation>, val validation: List<UiValidationRule>, val feedback: List<UiFeedback>, val collections: List<UiCollection>) {
  fun state(id: String) = stateBindings.first { it.stateId == id }; fun operation(id: String) = operations.first { it.operationId == id }
  fun resolveDefinition(reference: UiSemanticReference): Any = when (reference.semanticKind) { "information" -> information.first { it.informationId == reference.refId }; "input" -> inputs.first { it.inputId == reference.refId }; "action" -> actions.first { it.actionId == reference.refId }; "feedback" -> feedback.first { it.feedbackId == reference.refId }; else -> collections.first { it.collectionId == reference.refId } }
}
@Serializable data class PresentationTokens(val colors: Map<String, JsonElement>, val spacing: Map<String, JsonElement>, val typography: Map<String, JsonElement>, val shape: Map<String, JsonElement>)
@Serializable data class PresentationIntent(val hierarchy: Map<String, JsonElement>, val actionEmphasis: Map<String, JsonElement>, val surfaces: Map<String, JsonElement>, val stateDistinction: Map<String, JsonElement>, val focus: String, val media: String, val motion: Map<String, JsonElement>, val platformAdaptation: String)
@Serializable data class AdaptationProfile(val compactMaximumWidth: Double, val wideMinimumWidth: Double, val contentWidth: String? = null, val actionFlow: String? = null, val collectionOverflow: String? = null, val textScale: String? = null, val compactRegionOrder: List<String> = emptyList(), val standardRegionOrder: List<String> = emptyList(), val wideRegionOrder: List<String> = emptyList()) { fun selectContext(width: Double) = if (width <= compactMaximumWidth) "compact" else if (width >= wideMinimumWidth) "wide" else "standard" }
@Serializable data class PresentationProfile(val profileId: String, val density: String, val tokens: PresentationTokens, val intent: PresentationIntent, val adaptation: AdaptationProfile, val views: List<UiView>)

internal fun JsonElement.atPath(path: String?): JsonElement = (path ?: "").split('.').filter(String::isNotEmpty).fold(this) { value, segment -> value.jsonObject[segment] ?: JsonNull }
internal fun JsonElement.display(): String = (this as? JsonPrimitive)?.contentOrNull ?: toString()
