package dev.scenariodriven.compose

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

// Canonical evidence contracts. Values are testimony only after Compose UI instrumentation observes a native app.
@Serializable data class UiVector(val vectorId: String, val purpose: String, val expectedDisposition: String, val steps: List<UiVectorStep>)
@Serializable data class UiVectorStep(val stepId: String, val action: String, val target: String, val value: JsonElement? = null, val dimension: String? = null)
@Serializable data class UiVectorResult(val vectorId: String, val interactionDisposition: String, val steps: List<UiStepTestimony>)
@Serializable data class UiStepTestimony(val stepId: String, val semanticAction: String, val target: String, val interactionDisposition: String, val observations: UiObservations)
@Serializable data class UiObservations(val information: List<UiObservation>, val availability: List<UiObservation>, val validation: List<UiObservation>, val state: List<UiObservation>, val feedback: List<UiObservation>, val navigation: List<UiObservation>, val accessibility: List<UiObservation>)
@Serializable data class UiTestimony(val testimonyType: String, val applicationId: String, val embodimentTarget: String, val authorityDigest: String, val vectorCorpusDigest: String, val executableOrigin: String, val vectorResults: List<UiVectorResult>)
@Serializable data class UiObservation(val target: String, val value: JsonElement)
@Serializable data class UiWiringEvidence(val wiringConformanceType: String, val applicationId: String, val embodimentTarget: String, val authorityDigest: String, val requiredInteractions: List<UiRequiredInteraction>, val realizedInteractions: List<UiNativeRealization>, val unboundRequiredInteractions: List<UiRequiredInteraction>, val inventedInteractions: List<UiNativeRealization>, val disposition: String)
@Serializable data class UiRequiredInteraction(val semanticKind: String, val refId: String)
@Serializable data class UiNativeRealization(val semanticKind: String, val refId: String, val nativeRole: String, val nativeLocator: String)
@Serializable data class UiPresentationTestimony(val presentationTestimonyType: String, val applicationId: String, val embodimentTarget: String, val authorityDigest: String, val presentationProfileDigest: String, val renderContexts: List<UiRenderContext>, val observations: List<UiPresentationObservation>, val platformNativeDisposition: String)
@Serializable data class UiPresentationObservation(val dimension: String, val target: String, val declaredIntent: JsonElement, val disposition: String, val nativeEvidence: Map<String, JsonElement>)
@Serializable data class UiRenderContext(val contextId: String, val viewport: UiViewport, val scale: Double, val theme: String, val reducedMotion: Boolean, val screenshotDigest: String? = null)
@Serializable data class UiViewport(val width: Double, val height: Double)
@Serializable data class UiParityEvidence(val parityEvidenceType: String, val applicationId: String, val targets: List<String>, val authorityDigest: String, val objectModelDigest: String, val vectorCorpusDigest: String, val experienceCoverageDigest: String, val presentationProfileDigest: String, val gates: Map<String, UiParityGate>, val crossApplyDisposition: String, val experienceParity: String)
@Serializable data class UiParityGate(val disposition: String, val findings: List<String>)
