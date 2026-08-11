// Code generated from languages/cpp/projection/provider-authority.json; DO NOT EDIT.
#pragma once

#include <any>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace sda::generated {

// Projected from kernel/schemas/semantic-primitives.schema.json#/$defs/contractReference.
struct ContractReference {
  std::string contract_id;
  std::optional<std::string> schema_id = std::nullopt;
  std::optional<std::string> version = std::nullopt;
  std::optional<std::string> digest = std::nullopt;
};

// Projected from kernel/schemas/semantic-primitives.schema.json#/$defs/kernelSpecificationReference.
struct KernelSpecificationReference {
  std::string specification_id;
  std::string version;
  std::optional<std::string> digest = std::nullopt;
};

// Projected from kernel/schemas/user-story.schema.json.
struct UserStory {
  std::string actor;
  std::string intent;
  std::string outcome;
};

// Projected from kernel/schemas/gherkin-binding.schema.json#/$defs/step.
struct GherkinStep {
  std::string semantic_ref;
  std::string text;
};

// Projected from kernel/schemas/gherkin-binding.schema.json.
struct GherkinBinding {
  GherkinStep given;
  GherkinStep when;
  GherkinStep then;
  std::optional<std::string> feature_id = std::nullopt;
};

// Projected from kernel/schemas/interface-binding.schema.json#/properties/kind.
enum class InterfaceKind { semantic, cli, http, sdk, ui, mcp, agent, message, rpc, other };

// Projected from kernel/schemas/interface-binding.schema.json.
struct InterfaceBinding {
  std::string interface_id;
  std::vector<std::string> scenario_ids;
  std::optional<InterfaceKind> kind = std::nullopt;
};

// Projected from kernel/schemas/scenario-input.schema.json.
struct ScenarioInput {
  std::string input_id;
  ContractReference contract;
  std::optional<std::string> semantic_type = std::nullopt;
};

// Projected from kernel/schemas/scenario-event.schema.json.
struct ScenarioEvent {
  std::string event_id;
  std::string execution_authority_id;
  std::optional<std::string> execution_authority_version = std::nullopt;
  std::optional<std::string> execution_authority_digest = std::nullopt;
};

// Projected from kernel/schemas/scenario-outcome.schema.json#/properties/experience.
struct ScenarioOutcomeExperience {
  std::string statement;
};

// Projected from kernel/schemas/scenario-outcome.schema.json.
struct ScenarioOutcome {
  std::string outcome_id;
  ContractReference contract;
  std::optional<ScenarioOutcomeExperience> experience = std::nullopt;
  std::optional<std::string> semantic_type = std::nullopt;
  bool terminal = false;
};

// Projected from kernel/schemas/scenario.schema.json.
struct Scenario {
  std::string scenario_id;
  ScenarioInput input;
  ScenarioEvent event;
  ScenarioOutcome outcome;
  std::optional<std::string> name = std::nullopt;
  std::optional<std::string> description = std::nullopt;
  std::optional<GherkinBinding> gherkin = std::nullopt;
};

// Projected from kernel/schemas/scenario-transition.schema.json#/properties/from.
struct ScenarioTransitionFrom {
  std::string scenario_id;
  std::string outcome_id;
  std::string contract_id;
};

// Projected from kernel/schemas/scenario-transition.schema.json#/properties/to.
struct ScenarioTransitionTo {
  std::string scenario_id;
  std::string input_id;
  std::string contract_id;
};

// Projected from kernel/schemas/scenario-transition.schema.json#/properties/semanticProgress.
enum class SemanticProgress { narrowing, termination };

// Projected from kernel/schemas/scenario-transition.schema.json.
struct ScenarioTransition {
  std::string transition_id;
  ScenarioTransitionFrom from;
  ScenarioTransitionTo to;
  SemanticProgress semantic_progress;
  std::optional<std::string> binding_authority_id = std::nullopt;
};

// Projected from kernel/schemas/scenario-execution.schema.json#/properties/disposition.
enum class Disposition { completed, terminated, rejected, failed };

// Projected from kernel/schemas/scenario-execution.schema.json.
struct ScenarioExecution {
  std::string execution_id;
  std::string scenario_id;
  std::string root_execution_id;
  std::any input;
  ScenarioEvent event;
  std::optional<std::string> parent_execution_id = std::nullopt;
  std::optional<std::any> outcome = std::nullopt;
  std::optional<Disposition> disposition = std::nullopt;
};

// Projected from kernel/schemas/promised-experience.schema.json#/properties/observableConditions/items.
struct PromisedExperienceObservableCondition {
  std::string condition_id;
  std::string statement;
};

// Projected from kernel/schemas/promised-experience.schema.json.
struct PromisedExperience {
  static constexpr std::string_view EXPERIENCE_TYPE = "promised-experience.v1";
  std::string experience_id;
  std::string actor;
  std::string promise;
  std::vector<PromisedExperienceObservableCondition> observable_conditions;
};

// Projected from kernel/schemas/capability.schema.json#/properties/scenarios/items.
struct ScenarioReference {
  std::string scenario_id;
  std::optional<Scenario> scenario = std::nullopt;
};

// Projected from kernel/schemas/capability.schema.json#/properties/mode/items.
enum class CapabilityMode { feature, capability, system };

// Projected from kernel/schemas/capability.schema.json#/properties/background.
struct CapabilityBackground {
  std::string reference;
};

// Projected from kernel/schemas/capability.schema.json.
struct Capability {
  static constexpr std::string_view CAPABILITY_TYPE = "scenario-driven-capability.v1";
  std::string capability_id;
  UserStory user_story;
  std::vector<ScenarioReference> scenarios;
  std::optional<std::string> name = std::nullopt;
  std::optional<std::vector<CapabilityMode>> mode = std::nullopt;
  std::optional<PromisedExperience> experience = std::nullopt;
  std::optional<CapabilityBackground> background = std::nullopt;
  std::optional<std::vector<InterfaceBinding>> interfaces = std::nullopt;
  std::optional<std::vector<ScenarioTransition>> transitions = std::nullopt;
  std::optional<std::string> root_scenario_id = std::nullopt;
};

// Projected from kernel/schemas/language-binding.schema.json#/properties/status.
enum class BindingStatus { declared, implementing };

// Projected from kernel/schemas/language-binding.schema.json#/properties/projectReferences.
struct LanguageBindingProjectReferences {
  std::optional<std::string> contracts = std::nullopt;
  std::optional<std::string> kernel = std::nullopt;
  std::optional<std::string> execution = std::nullopt;
  std::optional<std::string> adapters = std::nullopt;
  std::optional<std::string> generated = std::nullopt;
  std::optional<std::string> conformance_tests = std::nullopt;
};

// Projected from kernel/schemas/language-binding.schema.json.
struct LanguageBinding {
  static constexpr std::string_view BINDING_TYPE = "scenario-kernel-language-binding.v1";
  std::string kernel_specification;
  std::string language;
  std::string implementation_id;
  std::vector<std::string> implements;
  std::string conformance_corpus;
  std::optional<std::string> name = std::nullopt;
  std::optional<BindingStatus> status = std::nullopt;
  std::optional<std::string> implementation_version = std::nullopt;
  std::optional<std::string> implementation_digest = std::nullopt;
  std::optional<LanguageBindingProjectReferences> project_references = std::nullopt;
  std::optional<std::string> created = std::nullopt;
};

}  // namespace sda::generated
