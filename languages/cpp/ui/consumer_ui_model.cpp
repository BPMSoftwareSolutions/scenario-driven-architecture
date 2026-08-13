#include "consumer_ui_model.hpp"

#include <stdexcept>

namespace sda::ui {
namespace {

std::string string_member(const JsonValue& value, const std::string& name, std::string fallback = {}) {
  const auto* found = value.optional_member(name);
  return found ? found->as_string(name) : std::move(fallback);
}

JsonValue value_member(const JsonValue& value, const std::string& name, JsonValue fallback = nullptr) {
  const auto* found = value.optional_member(name);
  return found ? *found : std::move(fallback);
}

std::string accessible_name(const JsonValue& value) {
  const auto* accessibility = value.optional_member("accessibility");
  return accessibility ? string_member(*accessibility, "name") : std::string{};
}

std::vector<UiSemanticReference> semantic_references(const JsonValue& values) {
  std::vector<UiSemanticReference> result;
  for (const auto& value : values.as_array()) {
    result.push_back({string_member(value, "semanticKind"), string_member(value, "refId")});
  }
  return result;
}

}  // namespace

bool ActionAvailability::evaluate(const JsonValue& actual) const {
  if (operatorName != "equals") return false;
  return sda::platform::canonicalize_json(actual) == sda::platform::canonicalize_json(value);
}

bool UiAction::isAvailable(const JsonValue& actual) const { return availability.evaluate(actual); }

bool UiValidationRule::evaluate(const JsonValue& value) const {
  if (rule == "required") {
    if (std::holds_alternative<std::nullptr_t>(value.value)) return false;
    if (const auto* text = std::get_if<std::string>(&value.value)) return !text->empty();
    return true;
  }
  if (rule == "json") {
    const auto* text = std::get_if<std::string>(&value.value);
    if (!text || text->empty()) return false;
    try {
      sda::platform::parse_json(*text);
      return true;
    } catch (const std::exception&) {
      return false;
    }
  }
  return false;
}

std::string AdaptationProfile::selectContext(double width) const {
  if (compactMaximumWidth > 0 && width <= compactMaximumWidth) return "compact";
  if (wideMinimumWidth > 0 && width >= wideMinimumWidth) return "wide";
  return "standard";
}

const JsonValue* InteractionAuthority::resolveDefinition(const std::string&, const std::string&) const {
  return nullptr;
}

ConsumerUiApplication ConsumerUiApplication::admitAuthority(const JsonValue& authority) {
  if (authority.member("uiAuthorityType").as_string() != "consumer-ui-authority.v1") {
    throw std::runtime_error("C++ AppKit UI requires consumer-ui-authority.v1");
  }
  ConsumerUiApplication result;
  result.applicationId = authority.member("applicationId").as_string();

  const auto& experience = authority.member("experienceAuthority");
  result.experience.experienceId = experience.member("experienceId").as_string();
  result.experience.promise = string_member(experience, "promise");
  result.experience.capabilityBinding = value_member(experience, "capabilityBinding");
  for (const auto& condition : experience.member("conditions").as_array()) {
    result.experience.conditions.push_back({
        string_member(condition, "conditionId"),
        string_member(condition, "statement", string_member(condition, "assertion"))});
  }

  const auto& interaction = authority.member("interactionAuthority");
  for (const auto& value : interaction.member("stateBindings").as_array()) {
    result.interaction.stateBindings.push_back({
        string_member(value, "stateId"), string_member(value, "source"), string_member(value, "path"),
        value_member(value, "initialValue")});
  }
  for (const auto& value : interaction.member("information").as_array()) {
    result.interaction.information.push_back({string_member(value, "informationId"), string_member(value, "content"),
        string_member(value, "importance"), accessible_name(value)});
  }
  for (const auto& value : interaction.member("inputs").as_array()) {
    result.interaction.inputs.push_back({string_member(value, "inputId"), string_member(value, "stateId"),
        string_member(value, "label"), string_member(value, "inputIntent"), accessible_name(value)});
  }
  for (const auto& value : interaction.member("actions").as_array()) {
    const auto& availability = value.member("availability");
    result.interaction.actions.push_back({string_member(value, "actionId"), string_member(value, "operationId"),
        string_member(value, "label"), string_member(value, "importance"), accessible_name(value),
        ActionAvailability{string_member(availability, "stateId"), string_member(availability, "operator"),
            value.member("availability").member("value")}});
  }
  for (const auto& value : interaction.member("operations").as_array()) {
    UiOperation operation{string_member(value, "operationId"), string_member(value, "kind"), value, {}};
    if (const auto* bindings = value.optional_member("parameterBindings")) {
      for (const auto& binding : bindings->as_array()) {
        operation.parameterBindings.push_back({string_member(binding, "parameter"), string_member(binding, "stateId")});
      }
    }
    result.interaction.operations.push_back(std::move(operation));
  }
  for (const auto& value : interaction.member("validation").as_array()) {
    result.interaction.validation.push_back({string_member(value, "validationId"), string_member(value, "stateId"),
        string_member(value, "rule"), string_member(value, "message")});
  }
  for (const auto& value : interaction.member("feedback").as_array()) {
    result.interaction.feedback.push_back({string_member(value, "feedbackId"), string_member(value, "label"),
        string_member(value, "stateId"), string_member(value, "feedbackIntent"), accessible_name(value)});
  }
  for (const auto& value : interaction.member("collections").as_array()) {
    UiCollection collection{string_member(value, "collectionId"), string_member(value, "stateId"),
        string_member(value, "label"), accessible_name(value), {}};
    if (const auto* fields = value.optional_member("fields")) {
      for (const auto& field : fields->as_array()) {
        collection.fields.push_back({string_member(field, "fieldId"), string_member(field, "label"), string_member(field, "path")});
      }
    }
    result.interaction.collections.push_back(std::move(collection));
  }

  const auto& presentation = authority.member("presentationProfile");
  result.presentation.profileId = presentation.member("profileId").as_string();
  result.presentation.density = presentation.member("density").as_string();
  const auto& tokens = presentation.member("tokens");
  result.presentation.tokens = {value_member(tokens, "colors"), value_member(tokens, "spacing"),
      value_member(tokens, "typography"), value_member(tokens, "shape")};
  const auto& intent = presentation.member("intent");
  result.presentation.intent = {value_member(intent, "hierarchy"), value_member(intent, "actionEmphasis"),
      value_member(intent, "surfaces"), value_member(intent, "stateDistinction"), value_member(intent, "focus"),
      value_member(intent, "media"), value_member(intent, "motion"), value_member(intent, "platformAdaptation")};
  const auto& adaptation = presentation.member("adaptation");
  result.presentation.adaptation.compactMaximumWidth = value_member(adaptation, "compactMaximumWidth", 0).as_number();
  result.presentation.adaptation.wideMinimumWidth = value_member(adaptation, "wideMinimumWidth", 0).as_number();
  for (const auto& view : presentation.member("views").as_array()) {
    UiView parsed{string_member(view, "viewId"), string_member(view, "title"), {}};
    for (const auto& region : view.member("regions").as_array()) {
      parsed.regions.push_back({string_member(region, "regionId"), string_member(region, "layoutIntent"),
          string_member(region, "importance"), semantic_references(region.member("items"))});
    }
    result.presentation.views.push_back(std::move(parsed));
  }
  return result;
}

}  // namespace sda::ui
