#pragma once

#include "json_value.hpp"

#include <map>
#include <string>
#include <vector>

namespace sda::ui {

using JsonValue = sda::platform::JsonValue;

struct ExperienceCondition { std::string conditionId; std::string assertion; };
struct ExperienceAuthority { std::string experienceId; std::string promise; JsonValue capabilityBinding; std::vector<ExperienceCondition> conditions; };
struct UiStateBinding { std::string stateId; std::string source; std::string path; JsonValue initialValue; };
struct UiInformation { std::string informationId; std::string content; std::string importance; std::string accessibleName; };
struct UiInput { std::string inputId; std::string stateId; std::string label; std::string inputIntent; std::string accessibleName; };
struct ActionAvailability { std::string stateId; std::string operatorName; JsonValue value; bool evaluate(const JsonValue& actual) const; };
struct UiAction { std::string actionId; std::string operationId; std::string label; std::string importance; std::string accessibleName; ActionAvailability availability; bool isAvailable(const JsonValue& actual) const; };
struct UiQueryParameterBinding { std::string parameter; std::string stateId; };
struct UiOperation { std::string operationId; std::string kind; JsonValue arguments; std::vector<UiQueryParameterBinding> parameterBindings; };
struct UiValidationRule { std::string validationId; std::string stateId; std::string rule; std::string message; bool evaluate(const JsonValue& value) const; };
struct UiFeedback { std::string feedbackId; std::string label; std::string stateId; std::string feedbackIntent; std::string accessibleName; };
struct UiCollectionField { std::string fieldId; std::string label; std::string path; };
struct UiCollection { std::string collectionId; std::string stateId; std::string label; std::string accessibleName; std::vector<UiCollectionField> fields; };
struct UiSemanticReference { std::string semanticKind; std::string refId; };
struct UiRegion { std::string regionId; std::string layoutIntent; std::string importance; std::vector<UiSemanticReference> elements; };
struct UiView { std::string viewId; std::string title; std::vector<UiRegion> regions; };
struct PresentationTokens { JsonValue colors; JsonValue spacing; JsonValue typography; JsonValue shape; };
struct PresentationIntent { JsonValue hierarchy; JsonValue actionEmphasis; JsonValue surfaces; JsonValue stateDistinction; JsonValue focus; JsonValue media; JsonValue motion; JsonValue platformAdaptation; };
struct AdaptationProfile { double compactMaximumWidth{}; double wideMinimumWidth{}; std::vector<std::string> compactRegionOrder; std::vector<std::string> standardRegionOrder; std::vector<std::string> wideRegionOrder; std::string selectContext(double width) const; };
struct PresentationProfile { std::string profileId; std::string density; PresentationTokens tokens; PresentationIntent intent; AdaptationProfile adaptation; std::vector<UiView> views; };
struct InteractionAuthority {
  std::vector<UiStateBinding> stateBindings;
  std::vector<UiInformation> information;
  std::vector<UiInput> inputs;
  std::vector<UiAction> actions;
  std::vector<UiOperation> operations;
  std::vector<UiValidationRule> validation;
  std::vector<UiFeedback> feedback;
  std::vector<UiCollection> collections;
  const JsonValue* resolveDefinition(const std::string& semantic_kind, const std::string& ref_id) const;
};
struct ConsumerUiApplication {
  std::string applicationId;
  ExperienceAuthority experience;
  InteractionAuthority interaction;
  PresentationProfile presentation;
  static ConsumerUiApplication admitAuthority(const JsonValue& authority);
};

}  // namespace sda::ui
