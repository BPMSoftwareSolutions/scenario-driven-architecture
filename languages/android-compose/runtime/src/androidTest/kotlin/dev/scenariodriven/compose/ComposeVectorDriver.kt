package dev.scenariodriven.compose

import androidx.compose.ui.test.assertExists
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement

/** Native Compose instrumentation driver. It cannot emit admitted evidence without an emulator/device run. */
class ComposeVectorDriver(private val compose: ComposeContentTestRule) {
  fun setState(inputId: String, value: String) { compose.onNode(hasTestTag("input:$inputId")).assertExists().performTextReplacement(value) }
  fun invokeAction(actionId: String) { compose.onNode(hasTestTag("action:$actionId")).assertExists().performClick() }
  fun observeWiring(application: ConsumerUiApplication, authorityDigest: String): UiWiringEvidence {
    val required = application.interaction.inputs.map { UiRequiredInteraction("input", it.inputId) } + application.interaction.actions.map { UiRequiredInteraction("action", it.actionId) }
    val realized = mutableListOf<UiNativeRealization>(); val missing = mutableListOf<UiRequiredInteraction>()
    required.forEach { item -> val tag = "${item.semanticKind}:${item.refId}"; runCatching { compose.onNode(hasTestTag(tag)).assertExists() }.onSuccess { realized += UiNativeRealization(item.semanticKind, item.refId, if (item.semanticKind == "action") "button" else "text-entry", tag) }.onFailure { missing += item } }
    return UiWiringEvidence("consumer-ui-wiring-conformance.v1", application.applicationId, "android-compose", authorityDigest, required, realized, missing, emptyList(), if (missing.isEmpty()) "PASS" else "FAIL")
  }
}
