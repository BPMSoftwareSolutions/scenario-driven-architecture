#pragma once

#include "json_value.hpp"

#include <map>
#include <string>
#include <vector>

namespace sda::ui {

using JsonValue = sda::platform::JsonValue;

struct UiVectorStep { std::string stepId; std::string action; std::string target; JsonValue value; std::string dimension; };
struct UiVector { std::string vectorId; std::string purpose; std::string expectedDisposition; std::vector<UiVectorStep> steps; };
struct UiObservation { std::string target; JsonValue value; };
struct UiObservations { std::vector<UiObservation> information, availability, validation, state, feedback, navigation, accessibility; };
struct UiStepTestimony { std::string stepId; std::string semanticAction; std::string target; std::string interactionDisposition; UiObservations observations; };
struct UiVectorResult { std::string vectorId; std::string interactionDisposition; std::vector<UiStepTestimony> steps; };
struct UiTestimony { std::string applicationId; std::string embodimentTarget; std::string authorityDigest; std::string vectorCorpusDigest; std::string executableOrigin; std::vector<UiVectorResult> vectorResults; };
struct UiRequiredInteraction { std::string semanticKind; std::string refId; };
struct UiNativeRealization { std::string semanticKind; std::string refId; std::string nativeRole; std::string nativeLocator; };
struct UiWiringEvidence { std::string applicationId; std::string embodimentTarget; std::string authorityDigest; std::vector<UiRequiredInteraction> requiredInteractions; std::vector<UiNativeRealization> realizedInteractions; std::vector<UiRequiredInteraction> unboundRequiredInteractions; std::vector<UiNativeRealization> inventedInteractions; std::string disposition; };
struct UiViewport { double width{}; double height{}; };
struct UiRenderContext { std::string contextId; UiViewport viewport; double scale{}; std::string theme; bool reducedMotion{}; std::string screenshotDigest; };
struct UiPresentationObservation { std::string dimension; std::string target; JsonValue declaredIntent; std::string disposition; JsonValue nativeEvidence; };
struct UiPresentationTestimony { std::string applicationId; std::string embodimentTarget; std::string authorityDigest; std::string presentationProfileDigest; std::vector<UiRenderContext> renderContexts; std::vector<UiPresentationObservation> observations; std::string platformNativeDisposition; };
struct UiParityGate { std::string disposition; std::vector<std::string> findings; };
struct UiParityEvidence { std::string applicationId; std::vector<std::string> targets; std::string authorityDigest; std::string objectModelDigest; std::string vectorCorpusDigest; std::string experienceCoverageDigest; std::string presentationProfileDigest; std::map<std::string, UiParityGate> gates; std::string crossApplyDisposition; std::string experienceParity; };

}  // namespace sda::ui
