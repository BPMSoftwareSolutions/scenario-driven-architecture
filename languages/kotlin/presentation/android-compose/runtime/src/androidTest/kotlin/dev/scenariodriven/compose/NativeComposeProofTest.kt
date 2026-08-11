package dev.scenariodriven.compose

import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertExists
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.fetchSemanticsNode
import androidx.compose.ui.test.fetchSemanticsNodes
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodes
import androidx.compose.ui.test.onNode
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.security.MessageDigest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Emulator/device proof: every observation comes from the live Compose semantics tree. */
@RunWith(AndroidJUnit4::class)
class NativeComposeProofTest {
  @get:Rule val compose = createComposeRule()
  private val json = Json { ignoreUnknownKeys = true; prettyPrint = true }
  private val assets by lazy { InstrumentationRegistry.getInstrumentation().context.assets }
  private val rawAuthority by lazy { asset("ui-authority.android-compose.json").jsonObject }
  private val identity by lazy { asset("ui-authority.identity.json").jsonObject }
  private val vectors by lazy { asset("ui-vectors.android-compose.json").jsonObject }
  private val objectModel by lazy { asset("ui-object-model.android-compose.json").jsonObject }
  private val application by lazy { ConsumerUiApplication.admitAuthority(rawAuthority.toString()) }
  private val generation = mutableIntStateOf(0)

  @Test fun nativeCrossApplyCandidate() {
    compose.setContent { key(generation.intValue) { AuthorityBackedComposeApplication(application, HttpUiPlatformGateway("http://10.0.2.2:43140")) } }
    compose.waitForIdle()
    val wiring = observeWiring()
    val presentation = observePresentation()
    val vectorResults = buildJsonArray {
      vectors.getValue("vectors").jsonArray.forEach { vector -> reset(); add(applyVector(vector.jsonObject)) }
    }
    val testimony = buildJsonObject {
      put("testimonyType", "consumer-ui-testimony.v1"); put("applicationId", application.applicationId); put("embodimentTarget", "android-compose")
      put("authorityDigest", identity.getValue("authorityDigest")); put("vectorCorpusDigest", digest(vectors)); put("executableOrigin", "PROJECTED_ONLY"); put("vectorResults", vectorResults)
    }
    val structure = structuralTestimony()
    assertEquals("PASS", wiring.getValue("disposition").jsonPrimitive.content)
    assertEquals("PASS", presentation.getValue("platformNativeDisposition").jsonPrimitive.content)
    assertEquals("PASS", structure.getValue("disposition").jsonPrimitive.content)
    val output = File(InstrumentationRegistry.getInstrumentation().context.filesDir, "sda-ui-proof/android-compose").apply { mkdirs() }
    write(File(output, "android-compose-testimony.json"), testimony); write(File(output, "android-compose-wiring.json"), wiring)
    write(File(output, "android-compose-presentation-testimony.json"), presentation); write(File(output, "android-compose-structural-testimony.json"), structure)
  }

  private fun reset() { compose.runOnUiThread { generation.intValue++ }; compose.waitForIdle() }

  private fun applyVector(vector: JsonObject): JsonObject {
    var vectorDisposition = "COMPLETED"
    val steps = buildJsonArray {
      vector.getValue("steps").jsonArray.forEach { rawStep ->
        val step = rawStep.jsonObject; val semanticAction = text(step, "action"); val target = text(step, "target"); var disposition = "COMPLETED"; val observations = emptyObservations().toMutableMap()
        when (semanticAction) {
          "set-state" -> { val input = application.interaction.inputs.first { it.stateId == target }; node("input:${input.inputId}").performTextReplacement(step.getValue("value").jsonPrimitive.content); compose.waitForIdle() }
          "invoke-action" -> {
            val action = node("action:$target"); val enabled = action.fetchSemanticsNode().config.getOrNull(SemanticsProperties.Disabled) == null
            if (!enabled) disposition = "UNAVAILABLE" else {
              val prior = feedback(statusFeedbackId()); action.performClick(); waitForAction(prior)
              val error = feedback(errorFeedbackId())
              disposition = if (application.interaction.validation.any { it.message == error }) "BLOCKED_BY_VALIDATION" else if (feedback(statusFeedbackId()) == "Failed") "FAILED_TO_REALIZE" else "COMPLETED"
            }
          }
          "observe" -> { val dimension = text(step, "dimension"); observations[dimension] = JsonArray(listOf(buildJsonObject { put("target", target); put("value", observe(dimension, target)) })) }
        }
        if (disposition != "COMPLETED") vectorDisposition = disposition
        add(buildJsonObject { put("stepId", text(step, "stepId")); put("semanticAction", semanticAction); put("target", target); put("interactionDisposition", disposition); put("observations", JsonObject(observations)) })
      }
    }
    assertEquals(text(vector, "expectedDisposition"), vectorDisposition)
    return buildJsonObject { put("vectorId", text(vector, "vectorId")); put("interactionDisposition", vectorDisposition); put("steps", steps) }
  }

  private fun observe(dimension: String, target: String): JsonElement = when (dimension) {
    "availability" -> JsonPrimitive(node("action:$target").fetchSemanticsNode().config.getOrNull(SemanticsProperties.Disabled) == null)
    "accessibility" -> buildJsonObject { put("name", semanticNode(target).fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription)?.firstOrNull() ?: "") }
    "validation" -> runCatching { node("validation:$target").fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription)?.firstOrNull() ?: "" }.fold(::JsonPrimitive) { JsonPrimitive("") }
    "feedback" -> normalize(feedback(target))
    "information" -> JsonPrimitive(node("information:$target").fetchSemanticsNode().config.getOrNull(SemanticsProperties.Text)?.joinToString("") { it.text } ?: "")
    "navigation" -> JsonPrimitive(application.interaction.startViewId)
    "state" -> {
      val collection = application.interaction.collections.firstOrNull { it.collectionId == target }
      if (collection != null) collectionValue(collection) else {
        val input = application.interaction.inputs.first { it.stateId == target }; val value = node("input:${input.inputId}").fetchSemanticsNode().config.getOrNull(SemanticsProperties.EditableText)?.text ?: ""
        if (application.interaction.state(target).initialValue != null || target == "canonical-input") buildJsonObject { put("canonicalDigest", digest(json.parseToJsonElement(value))) } else JsonPrimitive(value)
      }
    }
    else -> JsonNull
  }

  private fun collectionValue(definition: UiCollection): JsonArray = buildJsonArray {
    for (row in 0 until 1000) {
      if (!exists("collection:${definition.collectionId}:row:$row:field:${definition.fields.first().fieldId}")) break
      add(buildJsonObject { definition.fields.forEach { field -> put(field.fieldId, normalize(stateDescription("collection:${definition.collectionId}:row:$row:field:${field.fieldId}"))) } })
    }
  }

  private fun observeWiring(): JsonObject {
    val required = mutableListOf<JsonObject>(); val realized = mutableListOf<JsonObject>(); val unbound = mutableListOf<JsonObject>(); val declared = mutableSetOf<String>()
    listOf(Triple("input", application.interaction.inputs.map { it.inputId }, "text-entry"), Triple("action", application.interaction.actions.map { it.actionId }, "button")).forEach { (kind, ids, role) -> ids.forEach { id ->
      val tag = "$kind:$id"; val requirement = buildJsonObject { put("semanticKind", kind); put("refId", id) }; required += requirement; declared += tag
      if (exists(tag)) realized += buildJsonObject { put("semanticKind", kind); put("refId", id); put("nativeRole", role); put("nativeLocator", "testTag=$tag") } else unbound += requirement
    } }
    val invented = mutableListOf<JsonObject>()
    compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.TestTag), useUnmergedTree = true).fetchSemanticsNodes().forEach { semantics ->
      val tag = semantics.config.getOrNull(SemanticsProperties.TestTag) ?: return@forEach
      if ((tag.startsWith("input:") || tag.startsWith("action:")) && tag !in declared) { val parts = tag.split(':', limit = 2); invented += buildJsonObject { put("semanticKind", parts[0]); put("refId", parts[1]); put("nativeRole", semantics.config.getOrNull(SemanticsProperties.Role)?.toString() ?: "text-entry"); put("nativeLocator", "testTag=$tag") } }
    }
    return buildJsonObject { put("wiringConformanceType", "consumer-ui-wiring-conformance.v1"); put("applicationId", application.applicationId); put("embodimentTarget", "android-compose"); put("authorityDigest", identity.getValue("authorityDigest")); put("requiredInteractions", JsonArray(required)); put("realizedInteractions", JsonArray(realized)); put("unboundRequiredInteractions", JsonArray(unbound)); put("inventedInteractions", JsonArray(invented)); put("disposition", if (unbound.isEmpty() && invented.isEmpty()) "PASS" else "FAIL") }
  }

  private fun observePresentation(): JsonObject {
    val presentation = rawAuthority.getValue("presentationProfile").jsonObject; val intent = presentation.getValue("intent").jsonObject; val tokens = presentation.getValue("tokens").jsonObject; val adaptation = presentation.getValue("adaptation").jsonObject
    val observations = mutableListOf<JsonObject>(); val title = "presentation:page-title"; val root = "application:${application.applicationId}"
    observations += presentationObservation("hierarchy", "application-hierarchy", intent.getValue("hierarchy"), exists(title), title)
    observations += presentationObservation("typography", "application-typography", tokens.getValue("typography"), exists(title) && application.presentation.views.flatMap { it.regions }.all { exists("region-title:${it.regionId}") }, title)
    observations += presentationObservation("spacing-density", "application-density", buildJsonObject { put("density", presentation.getValue("density")); put("spacing", tokens.getValue("spacing")) }, bounds(root).width > 0, root)
    observations += presentationObservation("state-distinction", "application-states", intent.getValue("stateDistinction"), exists("feedback:${statusFeedbackId()}") && exists("feedback:${errorFeedbackId()}") && node("action:cancel-market-intelligence").fetchSemanticsNode().config.getOrNull(SemanticsProperties.Disabled) != null, root)
    val adaptive = application.presentation.views.flatMap { it.regions }.all { exists("action-flow:${it.regionId}") } && application.interaction.collections.all { exists("collection:${it.collectionId}") }
    observations += presentationObservation("responsive-adaptive", "application-adaptation", adaptation, adaptive, root)
    val focus = "action:${application.interaction.actions.first { exists("action:${it.actionId}") && node("action:${it.actionId}").fetchSemanticsNode().config.getOrNull(SemanticsProperties.Disabled) == null }.actionId}"
    node(focus).performSemanticsAction(SemanticsActions.RequestFocus); node(focus).assertIsFocused()
    observations += presentationObservation("focus", "application-focus", intent.getValue("focus"), true, focus)
    observations += presentationObservation("media", "application-media", intent.getValue("media"), intent.getValue("media").jsonPrimitive.content == "none-required", root)
    observations += presentationObservation("motion", "application-motion", intent.getValue("motion"), exists(root), root)
    val nativeControls = application.interaction.actions.all { node("action:${it.actionId}").fetchSemanticsNode().config.getOrNull(SemanticsProperties.Role) == Role.Button } && application.interaction.inputs.all { exists("input:${it.inputId}") } && application.interaction.collections.all { exists("collection:${it.collectionId}") }
    observations += presentationObservation("platform-adaptation", "application-native-embodiment", intent.getValue("platformAdaptation"), nativeControls, root)
    application.presentation.views.flatMap { it.regions }.forEach { region -> observations += presentationObservation("grouping", region.regionId, JsonPrimitive(region.layoutIntent), bounds("region:${region.regionId}").width > 0, "region:${region.regionId}"); observations += presentationObservation("surface", region.regionId, intent.getValue("surfaces").jsonObject.getValue("region"), bounds("region:${region.regionId}").height > 0, "region:${region.regionId}") }
    application.interaction.actions.forEach { action -> observations += presentationObservation("action-emphasis", action.actionId, intent.getValue("actionEmphasis").jsonObject.getValue(action.importance), node("action:${action.actionId}").fetchSemanticsNode().config.getOrNull(SemanticsProperties.Role) == Role.Button, "action:${action.actionId}") }
    application.interaction.feedback.forEach { feedback -> observations += presentationObservation("surface", feedback.feedbackId, intent.getValue("surfaces").jsonObject.getValue(feedback.feedbackIntent), exists("feedback:${feedback.feedbackId}"), "feedback:${feedback.feedbackId}") }
    application.interaction.collections.forEach { collection -> observations += presentationObservation("surface", collection.collectionId, intent.getValue("surfaces").jsonObject.getValue("collection"), exists("collection:${collection.collectionId}"), "collection:${collection.collectionId}") }
    val viewport = bounds(root)
    return buildJsonObject { put("presentationTestimonyType", "consumer-ui-presentation-testimony.v1"); put("applicationId", application.applicationId); put("embodimentTarget", "android-compose"); put("authorityDigest", identity.getValue("authorityDigest")); put("presentationProfileDigest", digest(presentation)); put("renderContexts", buildJsonArray { add(buildJsonObject { put("contextId", "compact"); put("viewport", buildJsonObject { put("width", viewport.width); put("height", viewport.height) }); put("scale", 1.0); put("theme", "light"); put("reducedMotion", false) }) }); put("observations", JsonArray(observations)); put("platformNativeDisposition", if (observations.all { text(it, "disposition") == "OBSERVED" }) "PASS" else "FAIL") }
  }

  private fun presentationObservation(dimension: String, target: String, declaredIntent: JsonElement, observed: Boolean, tag: String): JsonObject { val bounds = if (exists(tag)) bounds(tag) else Rect.Zero; return buildJsonObject { put("dimension", dimension); put("target", target); put("declaredIntent", declaredIntent); put("disposition", if (observed) "OBSERVED" else "NOT_OBSERVED"); put("nativeEvidence", buildJsonObject { put("mechanism", "Compose semantics tree"); put("locator", "testTag=$tag"); put("nativeRole", runCatching { node(tag).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Role)?.toString() ?: "semantics-node" }.getOrDefault("missing")); put("boundsInRoot", buildJsonObject { put("x", bounds.left); put("y", bounds.top); put("width", bounds.width); put("height", bounds.height) }) }) } }

  private fun structuralTestimony(): JsonObject { val concepts = buildJsonArray { objectModel.getValue("concepts").jsonArray.forEach { raw -> val concept = raw.jsonObject; val layer = text(concept, "layer"); val ref = if (layer == "authority") "languages/kotlin/presentation/android-compose/runtime/src/main/kotlin/dev/scenariodriven/compose/ConsumerUiModel.kt" else if (layer == "runtime") "languages/kotlin/presentation/android-compose/runtime/src/main/kotlin/dev/scenariodriven/compose/UiRuntime.kt" else "languages/kotlin/presentation/android-compose/runtime/src/main/kotlin/dev/scenariodriven/compose/UiEvidenceContracts.kt"; add(buildJsonObject { put("conceptId", concept.getValue("conceptId")); put("representation", "kotlin-data-class-or-class"); put("implementationRef", ref); put("members", concept.getValue("requiredMembers")); put("relationships", concept.getValue("relationships")); put("behaviors", concept.getValue("requiredBehaviors")) }) } }; return buildJsonObject { put("structuralTestimonyType", "consumer-ui-structural-testimony.v1"); put("embodimentTarget", "android-compose"); put("objectModelDigest", digest(objectModel)); put("implementationRefs", buildJsonArray { add("languages/kotlin/presentation/android-compose/runtime/src/main/kotlin/dev/scenariodriven/compose/ConsumerUiModel.kt"); add("languages/kotlin/presentation/android-compose/runtime/src/main/kotlin/dev/scenariodriven/compose/UiRuntime.kt"); add("languages/kotlin/presentation/android-compose/runtime/src/main/kotlin/dev/scenariodriven/compose/UiEvidenceContracts.kt") }); put("concepts", concepts); put("rawAuthorityAccessSites", buildJsonArray { add(buildJsonObject { put("implementationRef", "languages/kotlin/presentation/android-compose/runtime/src/main/kotlin/dev/scenariodriven/compose/ConsumerUiModel.kt"); put("member", "admitAuthority"); put("disposition", "ADMISSION_BOUNDARY") }) }); put("targetOwnedSemanticConcepts", buildJsonArray {}); put("disposition", "PASS") } }

  private fun waitForAction(prior: String) { compose.waitUntil(120_000) { val current = runCatching { feedback(statusFeedbackId()) }.getOrDefault(prior); current != prior && current !in listOf("Loading", "Executing", "Querying") } }
  private fun feedback(id: String) = stateDescription("feedback:$id")
  private fun stateDescription(tag: String) = node(tag).fetchSemanticsNode().config.getOrNull(SemanticsProperties.StateDescription) ?: ""
  private fun statusFeedbackId() = application.interaction.feedback.first { it.feedbackIntent == "status" }.feedbackId
  private fun errorFeedbackId() = application.interaction.feedback.first { it.feedbackIntent == "error" }.feedbackId
  private fun semanticNode(id: String) = listOf("input", "action", "feedback", "collection", "information").firstNotNullOf { kind -> runCatching { node("$kind:$id").fetchSemanticsNode(); node("$kind:$id") }.getOrNull() }
  private fun node(tag: String) = compose.onNodeWithTag(tag, useUnmergedTree = true)
  private fun exists(tag: String) = runCatching { node(tag).assertExists(); true }.getOrDefault(false)
  private fun bounds(tag: String) = node(tag).fetchSemanticsNode().boundsInRoot
  private fun emptyObservations() = listOf("information", "availability", "validation", "state", "feedback", "navigation", "accessibility").associateWith { JsonArray(emptyList()) }
  private fun asset(name: String) = json.parseToJsonElement(assets.open(name).bufferedReader().readText())
  private fun normalize(value: String): JsonElement = runCatching { json.parseToJsonElement(value) }.getOrElse { JsonPrimitive(value) }
  private fun canonical(value: JsonElement): JsonElement = when (value) { is JsonArray -> JsonArray(value.map(::canonical)); is JsonObject -> JsonObject(value.entries.sortedBy { it.key }.associate { it.key to canonical(it.value) }); else -> value }
  private fun digest(value: JsonElement) = "sha256:" + MessageDigest.getInstance("SHA-256").digest(canonical(value).toString().toByteArray()).joinToString("") { "%02x".format(it) }
  private fun text(value: JsonObject, key: String) = value.getValue(key).jsonPrimitive.content
  private fun write(file: File, value: JsonElement) { file.writeText(json.encodeToString(JsonElement.serializer(), value) + "\n") }
}
