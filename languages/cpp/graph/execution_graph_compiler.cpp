#include "execution_graph_compiler.hpp"

#include <cstddef>
#include <deque>
#include <map>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "execution_graph_validator.hpp"
#include "graph_normalizer.hpp"
#include "transformation_graph_compiler.hpp"

namespace sda::graph {
namespace {

const JsonValue* member(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
}

const JsonValue* nested(const JsonValue& value, std::string_view outer, std::string_view inner) {
  const JsonValue* parent = member(value, outer);
  if (parent == nullptr || !parent->is_object()) return nullptr;
  return parent->as_object().find(inner);
}

std::string text_of(const JsonValue& value, std::string_view key) {
  const JsonValue* found = member(value, key);
  return (found != nullptr && found->is_string()) ? found->as_string() : std::string();
}

std::string nested_text(const JsonValue& value, std::string_view outer, std::string_view inner) {
  const JsonValue* found = nested(value, outer, inner);
  return (found != nullptr && found->is_string()) ? found->as_string() : std::string();
}

const JsonValue& require_object(const JsonValue* value, const std::string& label) {
  if (value == nullptr || !value->is_object()) {
    throw std::runtime_error("GRAPH_COMPILER_INVALID_" + label);
  }
  return *value;
}

const JsonValue& require_object_member(const JsonValue& parent, const std::string& key,
                                       const std::string& label) {
  return require_object(member(parent, key), label);
}

const std::vector<JsonValue>& empty_array() {
  static const std::vector<JsonValue> empty;
  return empty;
}

const std::vector<JsonValue>& require_array(const JsonValue* value, const std::string& label) {
  if (value == nullptr || !value->is_array()) {
    throw std::runtime_error("GRAPH_COMPILER_INVALID_" + label);
  }
  return value->as_array();
}

const std::vector<JsonValue>& require_array_member(const JsonValue& parent, const std::string& key,
                                                   const std::string& label) {
  return require_array(member(parent, key), label);
}

std::string require_text(const JsonValue* value, const std::string& label) {
  if (value == nullptr || !value->is_string() || value->as_string().empty()) {
    throw std::runtime_error("GRAPH_COMPILER_INVALID_" + label);
  }
  return value->as_string();
}

std::string require_text_member(const JsonValue& parent, const std::string& key,
                                const std::string& label) {
  return require_text(member(parent, key), label);
}

std::optional<std::string> optional_text(const JsonValue* value) {
  if (value != nullptr && value->is_string() && !value->as_string().empty()) {
    return value->as_string();
  }
  return std::nullopt;
}

std::optional<std::string> optional_text_member(const JsonValue& parent, const std::string& key) {
  return optional_text(member(parent, key));
}

const std::vector<JsonValue>& optional_array_member(const JsonValue& parent, const std::string& key) {
  const JsonValue* found = member(parent, key);
  return (found != nullptr && found->is_array()) ? found->as_array() : empty_array();
}

bool flag_true(const JsonValue& value, std::string_view key) {
  const JsonValue* found = member(value, key);
  return found != nullptr && found->is_boolean() && found->as_boolean();
}

JsonValue string_array(const std::vector<std::string>& values) {
  JsonValue::Array array;
  array.reserve(values.size());
  for (const std::string& value : values) array.emplace_back(value);
  return JsonValue(std::move(array));
}

std::string js_value_text(const JsonValue& value) {
  switch (value.type()) {
    case JsonValue::Type::Null: return "null";
    case JsonValue::Type::Boolean: return value.as_boolean() ? "true" : "false";
    case JsonValue::Type::Number: return number_text(value.as_number());
    case JsonValue::Type::String: return value.as_string();
    case JsonValue::Type::Array: {
      std::string result;
      const auto& items = value.as_array();
      for (std::size_t index = 0; index < items.size(); ++index) {
        if (index != 0) result.push_back(',');
        result += js_value_text(items[index]);
      }
      return result;
    }
    case JsonValue::Type::Object: return "[object Object]";
  }
  return std::string();
}

struct DeclaredOutcomeVariants {
  std::vector<std::string> variants;
  std::vector<std::pair<std::string, std::string>> classifications;
};

DeclaredOutcomeVariants declared_outcome_variants(const JsonValue* values,
                                                  const std::string& label) {
  DeclaredOutcomeVariants declared;
  for (const JsonValue& value : require_array(values, label)) {
    std::string variant_id;
    if (value.is_string()) {
      variant_id = require_text(&value, label);
    } else {
      const JsonValue& entry = require_object(&value, label);
      variant_id = require_text_member(entry, "variantId", label);
      const JsonValue* classification = member(entry, "classification");
      if (classification != nullptr) {
        const std::string classification_text =
            classification->is_string() ? classification->as_string() : std::string();
        if (!classification->is_string() ||
            (classification_text != "success" && classification_text != "failure")) {
          throw std::runtime_error("GRAPH_COMPILER_INVALID_OUTCOME_CLASSIFICATION: '" +
                                   js_value_text(*classification) + "'.");
        }
        declared.classifications.emplace_back(variant_id, classification_text);
      }
    }
    declared.variants.push_back(std::move(variant_id));
  }
  return declared;
}

void set_outcome_variants(JsonObject& outcome, const DeclaredOutcomeVariants& declared) {
  outcome.set("variants", string_array(declared.variants));
  if (!declared.classifications.empty()) {
    JsonObject classifications;
    for (const auto& [variant_id, classification] : declared.classifications) {
      classifications.set(variant_id, JsonValue(classification));
    }
    outcome.set("variantClassifications", JsonValue(std::move(classifications)));
  }
}

JsonValue object_value(
    std::initializer_list<std::pair<std::string, JsonValue>> entries) {
  JsonObject result;
  for (const auto& [key, value] : entries) result.set(key, value);
  return JsonValue(std::move(result));
}

std::vector<std::string> string_values(const JsonValue& value, std::string_view key) {
  std::vector<std::string> values;
  for (const JsonValue& item : optional_array_member(value, std::string(key))) {
    if (item.is_string()) values.push_back(item.as_string());
  }
  return values;
}

const JsonValue* find_cell(const std::vector<JsonValue>& cells, const std::string& cell_id) {
  for (const JsonValue& cell : cells) {
    if (text_of(cell, "cellId") == cell_id) return &cell;
  }
  return nullptr;
}

JsonValue make_edge(const std::string& edge_id, const std::string& kind, const JsonValue& from_cell,
                    const JsonValue& to_cell, const std::string& authority_digest,
                    const std::string& source_pointer) {
  JsonObject edge;
  edge.set("edgeId", JsonValue(edge_id));
  edge.set("kind", JsonValue(kind));
  JsonObject from;
  from.set("cellId", JsonValue(text_of(from_cell, "cellId")));
  from.set("portId", JsonValue(nested_text(from_cell, "outcome", "portId")));
  edge.set("from", JsonValue(std::move(from)));
  JsonObject to;
  to.set("cellId", JsonValue(text_of(to_cell, "cellId")));
  to.set("portId", JsonValue(nested_text(to_cell, "input", "portId")));
  edge.set("to", JsonValue(std::move(to)));
  edge.set("edgeContractId", JsonValue(nested_text(to_cell, "input", "contractId")));
  edge.set("authorityDigest", JsonValue(authority_digest));
  edge.set("sourcePointers", string_array({source_pointer}));
  if (nested_text(from_cell, "outcome", "contractId") !=
      nested_text(to_cell, "input", "contractId")) {
    edge.set("bindingAuthorityId", JsonValue("binding:" + edge_id));
  }
  return JsonValue(std::move(edge));
}

struct PendingInvocation {
  std::string operationCellId;
  std::string targetScenarioId;
  std::string pointer;
};

}  // namespace

ExecutionGraphCompilation SemanticExecutionGraphCompiler::compile(const JsonValue& sources) const {
  const JsonValue& capability = require_object_member(sources, "capability", "CAPABILITY");
  const std::string capabilityId =
      require_text_member(capability, "capabilityId", "CAPABILITY_ID");
  const std::string rootScenarioId =
      require_text_member(capability, "rootScenarioId", "ROOT_SCENARIO_ID");

  std::string authorityDigest;
  const JsonValue* declaredDigest = member(sources, "authorityDigest");
  if (declaredDigest != nullptr && declaredDigest->is_string()) {
    authorityDigest = declaredDigest->as_string();
  } else {
    authorityDigest = sha256_value(sources);
  }

  const std::vector<JsonValue>& scenarios = require_array_member(sources, "scenarios", "SCENARIOS");
  const std::vector<JsonValue>& transitions =
      require_array_member(sources, "transitions", "TRANSITIONS");
  const std::vector<JsonValue>& execution_authorities =
      require_array_member(sources, "executionAuthorities", "EXECUTION_AUTHORITIES");
  const JsonValue& interface_authority =
      require_object_member(sources, "interfaceAuthority", "INTERFACE_AUTHORITY");
  const std::vector<JsonValue>& bindings =
      require_array(member(interface_authority, "portBindings"), "PORT_BINDINGS");
  const std::vector<JsonValue>& scenario_outcomes =
      optional_array_member(sources, "scenarioOutcomes");
  const std::vector<JsonValue>& semantic_transformations =
      optional_array_member(sources, "semanticTransformations");
  const std::vector<JsonValue>& declared_edge_groups =
      optional_array_member(sources, "edgeGroups");
  const std::vector<JsonValue>& declared_recurrence_authorities =
      optional_array_member(sources, "recurrenceAuthorities");

  std::vector<JsonValue> cells;
  std::vector<JsonValue> edges;
  std::vector<JsonValue> edge_groups;
  std::vector<JsonValue> decompositions;
  std::vector<JsonValue> recurrence_authorities;
  std::vector<JsonValue> required_provider_slots;
  std::vector<PendingInvocation> pending_invocations;
  JsonObject source_map;

  std::map<std::string, DeclaredOutcomeVariants> declared_variants;
  for (const JsonValue& declared : scenario_outcomes) {
    const JsonValue& entry = require_object(&declared, "SCENARIO_OUTCOME");
    const std::string scenario_id =
        require_text_member(entry, "scenarioId", "SCENARIO_OUTCOME_SCENARIO_ID");
    declared_variants[scenario_id] =
        declared_outcome_variants(member(entry, "variants"), "SCENARIO_OUTCOME_VARIANTS");
  }

  std::map<std::string, const JsonValue*> authority_by_scenario;
  for (const JsonValue& authority : execution_authorities) {
    require_object(&authority, "EXECUTION_AUTHORITY");
    authority_by_scenario[require_text_member(authority, "owningScenarioId", "OWNING_SCENARIO_ID")] =
        &authority;
  }

  std::map<std::string, const JsonValue*> binding_by_port;
  for (const JsonValue& binding : bindings) {
    require_object(&binding, "PORT_BINDING");
    binding_by_port[require_text_member(binding, "portId", "PORT_ID")] = &binding;
  }

  std::set<std::string> effect_port_ids = {
      "sda-external-credential-reference-binding-port.v1",
      "sda-governed-http-exchange-port.v1"};
  const auto collect_declared_effect_ports = [&effect_port_ids](const JsonValue& parent) {
    for (const JsonValue& declared : optional_array_member(parent, "eventPorts")) {
      const JsonValue& entry = require_object(&declared, "EVENT_PORT");
      if (optional_text_member(entry, "invocation") == std::optional<std::string>("effects")) {
        effect_port_ids.insert(require_text_member(entry, "platformCapabilityId", "EVENT_PORT_ID"));
      }
    }
  };
  collect_declared_effect_ports(sources);
  const JsonValue* mechanic_registry = member(sources, "mechanicRegistry");
  if (mechanic_registry != nullptr && mechanic_registry->is_object()) {
    collect_declared_effect_ports(*mechanic_registry);
  }

  std::map<std::string, const JsonValue*> transformation_by_id;
  for (const JsonValue& item : semantic_transformations) {
    require_object(&item, "TRANSFORMATION");
    transformation_by_id[require_text_member(item, "id", "TRANSFORMATION_ID")] = &item;
  }

  std::set<std::string> join_target_scenario_ids;
  for (const JsonValue& transition : transitions) {
    require_object(&transition, "TRANSITION");
    if (optional_text_member(transition, "topologyKind") == std::optional<std::string>("join")) {
      const JsonValue& to = require_object_member(transition, "to", "TRANSITION_TO");
      join_target_scenario_ids.insert(require_text_member(to, "scenarioId", "TO_SCENARIO_ID"));
    }
  }

  TransformationGraphCompiler transformation_compiler;

  for (std::size_t scenario_index = 0; scenario_index < scenarios.size(); ++scenario_index) {
    const JsonValue& scenario = require_object(&scenarios[scenario_index], "SCENARIO");
    const std::string scenario_id = require_text_member(scenario, "scenarioId", "SCENARIO_ID");
    const JsonValue& input = require_object_member(scenario, "input", "SCENARIO_INPUT");
    const JsonValue& input_contract = require_object_member(input, "contract", "INPUT_CONTRACT");
    const JsonValue& event = require_object_member(scenario, "event", "SCENARIO_EVENT");
    const JsonValue& outcome = require_object_member(scenario, "outcome", "SCENARIO_OUTCOME");
    const JsonValue& outcome_contract = require_object_member(outcome, "contract", "OUTCOME_CONTRACT");

    const auto authority_it = authority_by_scenario.find(scenario_id);
    if (authority_it == authority_by_scenario.end()) {
      throw std::runtime_error("GRAPH_COMPILER_MISSING_EXECUTION_AUTHORITY: '" + scenario_id + "'.");
    }
    const JsonValue& authority = *authority_it->second;

    const std::string scenario_cell_id = "cell:scenario:" + scenario_id;
    const std::string scenario_pointer = "scenarios#/" + std::to_string(scenario_index);

    DeclaredOutcomeVariants declared_scenario_outcome;
    const auto declared_it = declared_variants.find(scenario_id);
    if (declared_it != declared_variants.end()) {
      declared_scenario_outcome = declared_it->second;
    } else {
      declared_scenario_outcome.variants.push_back(flag_true(outcome, "terminal") ? "TERMINAL"
                                                                                 : "SUCCESS");
    }

    {
      JsonObject scenario_cell;
      scenario_cell.set("cellId", JsonValue(scenario_cell_id));
      scenario_cell.set("semanticAddress", JsonValue(capabilityId + "/scenario/" + scenario_id));
      scenario_cell.set("altitude", JsonValue("scenario"));
      scenario_cell.set("parentCellId", JsonValue());
      JsonObject scenario_input;
      scenario_input.set("portId", JsonValue(scenario_cell_id + ":input"));
      scenario_input.set("contractId",
                         JsonValue(require_text_member(input_contract, "contractId",
                                                       "INPUT_CONTRACT_ID")));
      if (join_target_scenario_ids.count(scenario_id) != 0) {
        scenario_input.set("cardinality", JsonValue("named-product"));
      }
      scenario_cell.set("input", JsonValue(std::move(scenario_input)));
      JsonObject scenario_execution;
      scenario_execution.set("kind", JsonValue("scenario"));
      scenario_execution.set(
          "authorityId",
          JsonValue(require_text_member(event, "executionAuthorityId", "EXECUTION_AUTHORITY_ID")));
      scenario_execution.set("authorityDigest", JsonValue(sha256_value(authority)));
      scenario_execution.set("protocolRef", JsonValue("cell-execution-protocol.v1"));
      scenario_cell.set("execution", JsonValue(std::move(scenario_execution)));
      JsonObject scenario_outcome;
      scenario_outcome.set("portId", JsonValue(scenario_cell_id + ":outcome"));
      scenario_outcome.set("contractId",
                           JsonValue(require_text_member(outcome_contract, "contractId",
                                                         "OUTCOME_CONTRACT_ID")));
      set_outcome_variants(scenario_outcome, declared_scenario_outcome);
      scenario_cell.set("outcome", JsonValue(std::move(scenario_outcome)));
      scenario_cell.set("sourcePointers", string_array({scenario_pointer}));
      scenario_cell.set("sourceAuthorityDigests", string_array({authorityDigest}));
      if (flag_true(outcome, "terminal")) scenario_cell.set("terminal", JsonValue(true));
      cells.push_back(JsonValue(std::move(scenario_cell)));
    }
    source_map.set(scenario_cell_id, string_array({scenario_pointer}));

    const std::vector<JsonValue>& operations =
        require_array_member(authority, "operations", "EXECUTION_OPERATIONS");
    std::vector<std::string> operation_cell_ids;
    for (std::size_t operation_index = 0; operation_index < operations.size(); ++operation_index) {
      const JsonValue& operation = require_object(&operations[operation_index], "EXECUTION_OPERATION");
      const std::optional<std::string> declared_operation_id = optional_text_member(operation, "operationId");
      const std::string operation_id = declared_operation_id.has_value()
                                           ? *declared_operation_id
                                           : scenario_id + ".operation." +
                                                 std::to_string(operation_index + 1);
      const std::optional<std::string> declared_cell_id = optional_text_member(operation, "cellId");
      const std::string operation_cell_id =
          declared_cell_id.has_value() ? *declared_cell_id : "cell:mechanic:" + operation_id;
      operation_cell_ids.push_back(operation_cell_id);
      const std::string operation_pointer =
          "executionAuthorities/" + scenario_id + "/operations/" + std::to_string(operation_index);
      const std::string kind = require_text_member(operation, "kind", "OPERATION_KIND");
      const std::optional<std::string> port_id = optional_text_member(operation, "portId");
      const JsonValue* binding = nullptr;
      if (port_id.has_value()) {
        const auto binding_it = binding_by_port.find(*port_id);
        if (binding_it != binding_by_port.end()) binding = binding_it->second;
      }
      const bool is_for_each = kind == "for-each";
      std::string body_provider_slot_id;
      if (is_for_each) {
        const std::optional<std::string> declared_body =
            optional_text_member(operation, "bodyProviderSlotId");
        body_provider_slot_id =
            declared_body.has_value() ? *declared_body : "slot:" + operation_cell_id + ":body";
      }
      std::string mechanic_id;
      if (is_for_each) {
        mechanic_id = require_text_member(operation, "bodyCapabilityId", "FOR_EACH_BODY_CAPABILITY_ID");
      } else if (kind == "invoke-port") {
        mechanic_id = require_text(binding != nullptr ? member(*binding, "platformCapabilityId")
                                                      : nullptr,
                                   "PLATFORM_CAPABILITY_ID");
      } else {
        mechanic_id = kind;
      }
      const std::optional<std::string> declared_provider_slot =
          is_for_each ? std::optional<std::string>() : optional_text_member(operation, "providerSlotId");
      std::string provider_slot_id;
      if (is_for_each) {
        provider_slot_id = body_provider_slot_id;
      } else {
        provider_slot_id = declared_provider_slot.has_value() ? *declared_provider_slot
                                                              : "slot:" + operation_cell_id;
      }
      std::string operation_input_contract;
      const std::optional<std::string> declared_input_contract =
          optional_text_member(operation, "inputContractId");
      if (declared_input_contract.has_value()) {
        operation_input_contract = *declared_input_contract;
      } else {
        operation_input_contract =
            operation_index == 0
                ? require_text_member(input_contract, "contractId", "INPUT_CONTRACT_ID")
                : "semantic-value.v1";
      }
      std::string operation_outcome_contract;
      const std::optional<std::string> declared_outcome_contract =
          optional_text_member(operation, "outcomeContractId");
      if (declared_outcome_contract.has_value()) {
        operation_outcome_contract = *declared_outcome_contract;
      } else {
        operation_outcome_contract =
            operation_index == operations.size() - 1
                ? require_text_member(outcome_contract, "contractId", "OUTCOME_CONTRACT_ID")
                : "semantic-value.v1";
      }

      DeclaredOutcomeVariants declared_operation_outcome;
      const JsonValue* declared_operation_variants = member(operation, "outcomeVariants");
      if (declared_operation_variants == nullptr) {
        declared_operation_outcome.variants = {"SUCCESS", "FAILURE", "CANCELLED"};
      } else {
        declared_operation_outcome =
            declared_outcome_variants(declared_operation_variants, "OPERATION_OUTCOME_VARIANTS");
      }

      const JsonValue* config = nullptr;
      if (binding != nullptr) {
        config = &require_object_member(*binding, "configuration", "PORT_CONFIGURATION");
      }
      std::optional<std::string> declared_transformation_id;
      if (config != nullptr) declared_transformation_id = optional_text_member(*config, "transformationId");
      const JsonValue* declared_transformation = nullptr;
      if (declared_transformation_id.has_value()) {
        const auto it = transformation_by_id.find(*declared_transformation_id);
        if (it != transformation_by_id.end()) declared_transformation = it->second;
      }
      const JsonValue* inline_expression = nullptr;
      if (config != nullptr && declared_transformation == nullptr &&
          member(*config, "expression") != nullptr) {
        inline_expression = &require_object(member(*config, "expression"),
                                            "TRANSFORMATION_EXPRESSION");
      }
      std::optional<std::string> transformation_id;
      if (declared_transformation_id.has_value()) {
        transformation_id = declared_transformation_id;
      } else if (inline_expression != nullptr && port_id.has_value()) {
        transformation_id = port_id;
      }
      JsonValue owned_transformation;
      const JsonValue* transformation = declared_transformation;
      if (transformation == nullptr && inline_expression != nullptr) {
        owned_transformation = object_value(
            {{"id", JsonValue(transformation_id.has_value() ? *transformation_id : std::string())},
             {"expression", *inline_expression}});
        transformation = &owned_transformation;
      }

      JsonValue cell_binding;
      bool has_cell_binding = false;
      if (binding != nullptr) {
        has_cell_binding = true;
        if (transformation != nullptr) {
          JsonObject merged;
          if (config != nullptr) {
            for (const auto& entry : config->as_object().entries()) merged.set(entry.first, entry.second);
          }
          merged.set("expression", require_object(member(*transformation, "expression"),
                                                  "TRANSFORMATION_EXPRESSION"));
          JsonObject rebuilt;
          for (const auto& entry : binding->as_object().entries()) rebuilt.set(entry.first, entry.second);
          rebuilt.set("configuration", JsonValue(std::move(merged)));
          cell_binding = JsonValue(std::move(rebuilt));
        } else {
          cell_binding = *binding;
        }
      }

      JsonValue configuration;
      {
        JsonObject built;
        for (const auto& entry : operation.as_object().entries()) built.set(entry.first, entry.second);
        if (is_for_each) {
          built.set("bodyProviderSlotId", JsonValue(body_provider_slot_id));
        } else if (has_cell_binding) {
          built.set("binding", cell_binding);
        }
        configuration = JsonValue(std::move(built));
      }

      {
        JsonObject execution;
        execution.set("kind", JsonValue("mechanic"));
        execution.set("authorityId",
                      JsonValue(is_for_each ? std::string("operation:for-each")
                                            : "operation:" + mechanic_id));
        execution.set("authorityDigest", JsonValue(sha256_value(operation)));
        execution.set("protocolRef", JsonValue("cell-execution-protocol.v1"));
        if (!provider_slot_id.empty()) execution.set("providerSlotId", JsonValue(provider_slot_id));
        execution.set("configuration", configuration);

        JsonObject operation_cell;
        operation_cell.set("cellId", JsonValue(operation_cell_id));
        operation_cell.set("semanticAddress",
                           JsonValue(capabilityId + "/scenario/" + scenario_id + "/operation/" +
                                     operation_id));
        operation_cell.set("altitude", JsonValue("mechanic"));
        operation_cell.set("parentCellId", JsonValue(scenario_cell_id));
        JsonObject operation_input;
        operation_input.set("portId", JsonValue(operation_cell_id + ":input"));
        operation_input.set("contractId", JsonValue(operation_input_contract));
        operation_cell.set("input", JsonValue(std::move(operation_input)));
        operation_cell.set("execution", JsonValue(std::move(execution)));
        JsonObject operation_outcome;
        operation_outcome.set("portId", JsonValue(operation_cell_id + ":outcome"));
        operation_outcome.set("contractId", JsonValue(operation_outcome_contract));
        set_outcome_variants(operation_outcome, declared_operation_outcome);
        operation_cell.set("outcome", JsonValue(std::move(operation_outcome)));
        operation_cell.set("sourcePointers", string_array({operation_pointer}));
        operation_cell.set("sourceAuthorityDigests", string_array({authorityDigest}));
        cells.push_back(JsonValue(std::move(operation_cell)));
      }
      source_map.set(operation_cell_id, string_array({operation_pointer}));

      required_provider_slots.push_back(object_value(
          {{"slotId", JsonValue(provider_slot_id)},
           {"cellId", JsonValue(operation_cell_id)},
           {"mechanicId", JsonValue(mechanic_id)},
           {"profileConstraints", string_array({"profile-bound"})}}));

      if (kind == "invoke-scenario") {
        pending_invocations.push_back(PendingInvocation{
            operation_cell_id, require_text_member(operation, "scenarioId", "INVOKED_SCENARIO_ID"),
            operation_pointer});
      }

      if (transformation != nullptr) {
        const JsonValue& root =
            require_object(member(*transformation, "expression"), "TRANSFORMATION_EXPRESSION");
        const TransformationFragment fragment = transformation_compiler.compile(
            transformation_id.has_value() ? *transformation_id : std::string(), root,
            operation_cell_id, sha256_value(*transformation), 10000, operation_id);
        cells.insert(cells.end(), fragment.cells.begin(), fragment.cells.end());
        edges.insert(edges.end(), fragment.edges.begin(), fragment.edges.end());
        edge_groups.insert(edge_groups.end(), fragment.edgeGroups.begin(), fragment.edgeGroups.end());
        recurrence_authorities.insert(recurrence_authorities.end(),
                                      fragment.recurrenceAuthorities.begin(),
                                      fragment.recurrenceAuthorities.end());
        required_provider_slots.insert(required_provider_slots.end(),
                                       fragment.requiredProviderSlots.begin(),
                                       fragment.requiredProviderSlots.end());
        for (std::size_t index = 0; index < fragment.exitCellIds.size(); ++index) {
          const std::string& exit_cell_id = fragment.exitCellIds[index];
          JsonObject return_edge;
          return_edge.set("edgeId", JsonValue("edge:return:" + exit_cell_id + ":" +
                                              operation_cell_id + ":" + std::to_string(index)));
          return_edge.set("kind", JsonValue("return"));
          JsonObject from;
          from.set("cellId", JsonValue(exit_cell_id));
          from.set("portId", JsonValue(exit_cell_id + ":outcome"));
          return_edge.set("from", JsonValue(std::move(from)));
          JsonObject to;
          to.set("cellId", JsonValue(operation_cell_id));
          to.set("portId", JsonValue(operation_cell_id + ":outcome"));
          return_edge.set("to", JsonValue(std::move(to)));
          return_edge.set("edgeContractId", JsonValue(operation_outcome_contract));
          return_edge.set("authorityDigest",
                          JsonValue(sha256_value(object_value(
                              {{"operationCellId", JsonValue(operation_cell_id)},
                               {"exitCellId", JsonValue(exit_cell_id)}}))));
          return_edge.set("sourcePointers", string_array({operation_pointer}));
          edges.push_back(JsonValue(std::move(return_edge)));
        }
        decompositions.push_back(object_value(
            {{"parentCellId", JsonValue(operation_cell_id)},
             {"entryCellIds", string_array(fragment.entryCellIds)},
             {"exitCellIds", string_array(fragment.exitCellIds)},
             {"returnBindingAuthorityId", JsonValue("binding:return:" + operation_cell_id)}}));
      }

      if (kind == "invoke-port" && binding != nullptr &&
          effect_port_ids.count(mechanic_id) != 0) {
        const std::optional<std::string> declared_primitive_profile =
            config != nullptr ? optional_text_member(*config, "primitiveProfileId")
                              : std::optional<std::string>();
        const std::string primitive_profile_id =
            declared_primitive_profile.has_value() ? *declared_primitive_profile : mechanic_id;
        const std::string provider_cell_id = "cell:provider:" + operation_id;
        const std::string physical_cell_id = "cell:physical:" + operation_id;
        const std::string provider_authority_id = "provider:" + mechanic_id;
        const std::string physical_authority_id = "physical:" + primitive_profile_id;
        const std::string descent_authority_digest = sha256_value(object_value(
            {{"operationCellId", JsonValue(operation_cell_id)},
             {"physicalCellId", JsonValue(physical_cell_id)}}));

        JsonObject provider_outcome_cell;
        provider_outcome_cell.set("portId", JsonValue(provider_cell_id + ":outcome"));
        provider_outcome_cell.set("contractId", JsonValue(operation_outcome_contract));
        set_outcome_variants(provider_outcome_cell, declared_operation_outcome);

        JsonObject physical_outcome_cell;
        physical_outcome_cell.set("portId", JsonValue(physical_cell_id + ":outcome"));
        physical_outcome_cell.set("contractId", JsonValue(operation_outcome_contract));
        set_outcome_variants(physical_outcome_cell, declared_operation_outcome);

        JsonObject physical_execution;
        physical_execution.set("kind", JsonValue("physical"));
        physical_execution.set("authorityId", JsonValue(physical_authority_id));
        physical_execution.set(
            "authorityDigest",
            JsonValue(sha256_value(object_value(
                {{"operationCellId", JsonValue(operation_cell_id)},
                 {"primitiveProfileId", JsonValue(primitive_profile_id)}}))));
        physical_execution.set("protocolRef", JsonValue("cell-execution-protocol.v1"));
        physical_execution.set("primitiveProfileId", JsonValue(primitive_profile_id));
        physical_execution.set("providerSlotId", JsonValue("slot:" + physical_cell_id));
        physical_execution.set("configuration", configuration);
        if (!declared_primitive_profile.has_value()) {
          physical_execution.set("observational", JsonValue(true));
        }

        JsonValue provider_cell_value = object_value(
            {{"cellId", JsonValue(provider_cell_id)},
             {"semanticAddress", JsonValue(capabilityId + "/scenario/" + scenario_id +
                                           "/operation/" + operation_id + "/provider")},
             {"altitude", JsonValue("provider")},
             {"parentCellId", JsonValue(operation_cell_id)},
             {"input", object_value({{"portId", JsonValue(provider_cell_id + ":input")},
                                     {"contractId", JsonValue(operation_input_contract)}})},
             {"execution", object_value(
                  {{"kind", JsonValue("provider")},
                   {"authorityId", JsonValue(provider_authority_id)},
                   {"authorityDigest",
                    JsonValue(sha256_value(object_value(
                        {{"operationCellId", JsonValue(operation_cell_id)},
                         {"authorityId", JsonValue(provider_authority_id)}})))},
                   {"protocolRef", JsonValue("cell-execution-protocol.v1")},
                   {"providerSlotId", JsonValue("slot:" + provider_cell_id)},
                   {"configuration", configuration}})},
             {"outcome", JsonValue(std::move(provider_outcome_cell))},
             {"sourcePointers", string_array({operation_pointer})},
             {"sourceAuthorityDigests", string_array({authorityDigest})}});
        JsonValue physical_cell_value = object_value(
            {{"cellId", JsonValue(physical_cell_id)},
             {"semanticAddress", JsonValue(capabilityId + "/scenario/" + scenario_id +
                                           "/operation/" + operation_id + "/physical")},
             {"altitude", JsonValue("physical")},
             {"parentCellId", JsonValue(provider_cell_id)},
             {"input", object_value({{"portId", JsonValue(physical_cell_id + ":input")},
                                     {"contractId", JsonValue(operation_outcome_contract)}})},
             {"execution", JsonValue(std::move(physical_execution))},
             {"outcome", JsonValue(std::move(physical_outcome_cell))},
             {"sourcePointers", string_array({operation_pointer})},
             {"sourceAuthorityDigests", string_array({authorityDigest})}});

        JsonValue descent_edge = make_edge("edge:descent:" + operation_id, "sequence",
                                           provider_cell_value, physical_cell_value,
                                           descent_authority_digest, operation_pointer);
        cells.push_back(std::move(provider_cell_value));
        cells.push_back(std::move(physical_cell_value));
        source_map.set(provider_cell_id, string_array({operation_pointer}));
        source_map.set(physical_cell_id, string_array({operation_pointer}));

        edges.push_back(std::move(descent_edge));
        JsonObject descent_return;
        descent_return.set("edgeId", JsonValue("edge:descent-return:" + operation_id));
        descent_return.set("kind", JsonValue("return"));
        descent_return.set("from", object_value({{"cellId", JsonValue(physical_cell_id)},
                                                 {"portId", JsonValue(physical_cell_id + ":outcome")}}));
        descent_return.set("to", object_value({{"cellId", JsonValue(operation_cell_id)},
                                               {"portId", JsonValue(operation_cell_id + ":outcome")}}));
        descent_return.set("edgeContractId", JsonValue(operation_outcome_contract));
        descent_return.set("authorityDigest", JsonValue(descent_authority_digest));
        descent_return.set("sourcePointers", string_array({operation_pointer}));
        edges.push_back(JsonValue(std::move(descent_return)));

        decompositions.push_back(object_value(
            {{"parentCellId", JsonValue(operation_cell_id)},
             {"entryCellIds", string_array({provider_cell_id})},
             {"exitCellIds", string_array({physical_cell_id})},
             {"returnBindingAuthorityId", JsonValue("binding:return:" + operation_cell_id)}}));
        required_provider_slots.push_back(object_value(
            {{"slotId", JsonValue("slot:" + provider_cell_id)},
             {"cellId", JsonValue(provider_cell_id)},
             {"mechanicId", JsonValue(mechanic_id)},
             {"profileConstraints", string_array({"profile-bound"})}}));
        required_provider_slots.push_back(object_value(
            {{"slotId", JsonValue("slot:" + physical_cell_id)},
             {"cellId", JsonValue(physical_cell_id)},
             {"mechanicId", JsonValue(mechanic_id)},
             {"profileConstraints", string_array({"profile-bound"})}}));
      }
    }

    if (operation_cell_ids.empty()) {
      throw std::runtime_error("GRAPH_COMPILER_EMPTY_EXECUTION_AUTHORITY: '" + scenario_id + "'.");
    }

    for (std::size_t index = 0; index + 1 < operation_cell_ids.size(); ++index) {
      const JsonValue* from_cell = find_cell(cells, operation_cell_ids[index]);
      const JsonValue* to_cell = find_cell(cells, operation_cell_ids[index + 1]);
      edges.push_back(make_edge("edge:sequence:" + scenario_id + ":" + std::to_string(index + 1),
                                "sequence", *from_cell, *to_cell, authorityDigest,
                                "executionAuthorities/" + scenario_id));
    }

    const JsonValue* last_cell = find_cell(cells, operation_cell_ids.back());
    const JsonValue* scenario_cell = find_cell(cells, scenario_cell_id);
    {
      JsonObject return_edge;
      return_edge.set("edgeId", JsonValue("edge:return:" + scenario_id));
      return_edge.set("kind", JsonValue("return"));
      JsonObject from;
      from.set("cellId", JsonValue(text_of(*last_cell, "cellId")));
      from.set("portId", JsonValue(nested_text(*last_cell, "outcome", "portId")));
      return_edge.set("from", JsonValue(std::move(from)));
      JsonObject to;
      to.set("cellId", JsonValue(scenario_cell_id));
      to.set("portId", JsonValue(nested_text(*scenario_cell, "outcome", "portId")));
      return_edge.set("to", JsonValue(std::move(to)));
      return_edge.set("edgeContractId", JsonValue(nested_text(*scenario_cell, "outcome", "contractId")));
      return_edge.set("authorityDigest", JsonValue(authorityDigest));
      return_edge.set("sourcePointers", string_array({scenario_pointer}));
      edges.push_back(JsonValue(std::move(return_edge)));
    }
    decompositions.push_back(object_value(
        {{"parentCellId", JsonValue(scenario_cell_id)},
         {"entryCellIds", string_array({operation_cell_ids.front()})},
         {"exitCellIds", string_array({operation_cell_ids.back()})},
         {"returnBindingAuthorityId", JsonValue("binding:return:" + scenario_id)}}));
  }

  for (const PendingInvocation& invocation : pending_invocations) {
    const JsonValue* parent_cell = find_cell(cells, invocation.operationCellId);
    const JsonValue* target_cell = find_cell(cells, "cell:scenario:" + invocation.targetScenarioId);
    if (parent_cell == nullptr || target_cell == nullptr) {
      throw std::runtime_error("GRAPH_COMPILER_MISSING_INVOKED_SCENARIO: '" +
                               invocation.targetScenarioId + "'.");
    }
    std::set<std::string> reachable_scenario_ids;
    std::deque<std::string> pending_scenario_ids{invocation.targetScenarioId};
    while (!pending_scenario_ids.empty()) {
      const std::string scenario_id = pending_scenario_ids.front();
      pending_scenario_ids.pop_front();
      if (reachable_scenario_ids.count(scenario_id) != 0) continue;
      reachable_scenario_ids.insert(scenario_id);
      for (const JsonValue& transition : transitions) {
        const JsonValue& from = require_object_member(transition, "from", "TRANSITION_FROM");
        const JsonValue& to = require_object_member(transition, "to", "TRANSITION_TO");
        if (require_text_member(from, "scenarioId", "FROM_SCENARIO_ID") == scenario_id) {
          pending_scenario_ids.push_back(require_text_member(to, "scenarioId", "TO_SCENARIO_ID"));
        }
      }
    }
    std::vector<const JsonValue*> exit_cells;
    for (const JsonValue& scenario : scenarios) {
      const JsonValue& candidate = require_object(&scenario, "SCENARIO");
      const std::string scenario_id = require_text_member(candidate, "scenarioId", "SCENARIO_ID");
      const JsonValue& candidate_outcome =
          require_object_member(candidate, "outcome", "SCENARIO_OUTCOME");
      if (reachable_scenario_ids.count(scenario_id) != 0 && flag_true(candidate_outcome, "terminal")) {
        const JsonValue* cell = find_cell(cells, "cell:scenario:" + scenario_id);
        if (cell != nullptr) exit_cells.push_back(cell);
      }
    }
    if (exit_cells.empty()) exit_cells.push_back(target_cell);
    std::vector<std::string> exit_cell_ids;
    for (const JsonValue* exit_cell : exit_cells) {
      const std::string exit_cell_id = text_of(*exit_cell, "cellId");
      exit_cell_ids.push_back(exit_cell_id);
      JsonObject invoke_return;
      invoke_return.set("edgeId",
                        JsonValue("edge:invoke-return:" + invocation.operationCellId + ":" +
                                  exit_cell_id));
      invoke_return.set("kind", JsonValue("return"));
      JsonObject from;
      from.set("cellId", JsonValue(exit_cell_id));
      from.set("portId", JsonValue(nested_text(*exit_cell, "outcome", "portId")));
      invoke_return.set("from", JsonValue(std::move(from)));
      JsonObject to;
      to.set("cellId", JsonValue(text_of(*parent_cell, "cellId")));
      to.set("portId", JsonValue(nested_text(*parent_cell, "outcome", "portId")));
      invoke_return.set("to", JsonValue(std::move(to)));
      invoke_return.set("edgeContractId",
                        JsonValue(nested_text(*parent_cell, "outcome", "contractId")));
      invoke_return.set("authorityDigest",
                        JsonValue(sha256_value(object_value(
                            {{"parent", JsonValue(text_of(*parent_cell, "cellId"))},
                             {"target", JsonValue(exit_cell_id)}}))));
      invoke_return.set("sourcePointers", string_array({invocation.pointer}));
      if (nested_text(*exit_cell, "outcome", "contractId") !=
              nested_text(*parent_cell, "outcome", "contractId") &&
          nested_text(*parent_cell, "outcome", "contractId") != "semantic-value.v1") {
        invoke_return.set("bindingAuthorityId",
                          JsonValue("binding:invoke-return:" + invocation.operationCellId));
      }
      edges.push_back(JsonValue(std::move(invoke_return)));
    }
    decompositions.push_back(object_value(
        {{"parentCellId", JsonValue(text_of(*parent_cell, "cellId"))},
         {"entryCellIds", string_array({text_of(*target_cell, "cellId")})},
         {"exitCellIds", string_array(exit_cell_ids)},
         {"returnBindingAuthorityId", JsonValue("binding:invoke-return:" + invocation.operationCellId)}}));
  }

  for (std::size_t index = 0; index < transitions.size(); ++index) {
    const JsonValue& transition = require_object(&transitions[index], "TRANSITION");
    const JsonValue& from = require_object_member(transition, "from", "TRANSITION_FROM");
    const JsonValue& to = require_object_member(transition, "to", "TRANSITION_TO");
    const JsonValue* from_cell =
        find_cell(cells, "cell:scenario:" + require_text_member(from, "scenarioId", "FROM_SCENARIO_ID"));
    const JsonValue* to_cell =
        find_cell(cells, "cell:scenario:" + require_text_member(to, "scenarioId", "TO_SCENARIO_ID"));
    if (from_cell == nullptr || to_cell == nullptr) {
      throw std::runtime_error("GRAPH_COMPILER_MISSING_TRANSITION_ENDPOINT: '" +
                               text_of(transition, "transitionId") + "'.");
    }
    const std::optional<std::string> declared_topology = optional_text_member(transition, "topologyKind");
    const std::string topology_kind = declared_topology.has_value() ? *declared_topology : "sequence";
    const std::optional<std::string> declared_group = optional_text_member(transition, "edgeGroupId");
    const std::string edge_id = "edge:" + require_text_member(transition, "transitionId", "TRANSITION_ID");

    JsonObject edge;
    edge.set("edgeId", JsonValue(edge_id));
    edge.set("kind", JsonValue(topology_kind));
    JsonObject edge_from;
    edge_from.set("cellId", JsonValue(text_of(*from_cell, "cellId")));
    edge_from.set("portId", JsonValue(nested_text(*from_cell, "outcome", "portId")));
    edge.set("from", JsonValue(std::move(edge_from)));
    JsonObject edge_to;
    edge_to.set("cellId", JsonValue(text_of(*to_cell, "cellId")));
    edge_to.set("portId", JsonValue(nested_text(*to_cell, "input", "portId")));
    edge.set("to", JsonValue(std::move(edge_to)));
    edge.set("edgeContractId", JsonValue(require_text_member(to, "contractId", "TO_CONTRACT_ID")));
    edge.set("authorityDigest", JsonValue(sha256_value(transition)));
    edge.set("sourcePointers", string_array({"transitions#/" + std::to_string(index)}));
    const std::optional<std::string> selects_variant = optional_text_member(transition, "selectsVariant");
    if (selects_variant.has_value()) edge.set("selectsVariant", JsonValue(*selects_variant));
    const std::optional<std::string> binding_authority =
        optional_text_member(transition, "bindingAuthorityId");
    if (binding_authority.has_value()) edge.set("bindingAuthorityId", JsonValue(*binding_authority));
    if (declared_group.has_value()) edge.set("groupId", JsonValue(*declared_group));
    const std::optional<std::string> join_slot = optional_text_member(transition, "joinSlotId");
    if (join_slot.has_value()) edge.set("joinSlotId", JsonValue(*join_slot));
    const std::optional<std::string> recurrence_authority =
        optional_text_member(transition, "recurrenceAuthorityId");
    if (recurrence_authority.has_value()) {
      edge.set("recurrenceAuthorityId", JsonValue(*recurrence_authority));
    }
    edges.push_back(JsonValue(std::move(edge)));
  }

  for (const JsonValue& declared : declared_edge_groups) {
    edge_groups.push_back(require_object(&declared, "EDGE_GROUP"));
  }
  for (const JsonValue& declared : declared_recurrence_authorities) {
    recurrence_authorities.push_back(require_object(&declared, "RECURRENCE_AUTHORITY"));
  }

  JsonObject authority;
  authority.set("capabilityId", JsonValue(capabilityId));
  authority.set("authorityDigest", JsonValue(authorityDigest));
  if (member(sources, "sourceRefs") != nullptr && member(sources, "sourceRefs")->is_array()) {
    authority.set("sourceRefs", string_array(string_values(sources, "sourceRefs")));
  } else {
    authority.set("sourceRefs", string_array({"capability.authority.json"}));
  }

  JsonObject graph;
  graph.set("graphType", JsonValue("sda-semantic-execution-graph.v1"));
  graph.set("graphId", JsonValue("graph:" + capabilityId));
  graph.set("graphVersion", JsonValue("1.0.0"));
  graph.set("rootCellId", JsonValue("cell:scenario:" + rootScenarioId));
  graph.set("authority", JsonValue(std::move(authority)));
  graph.set("cells", JsonValue(std::move(cells)));
  graph.set("edges", JsonValue(std::move(edges)));
  graph.set("decompositions", JsonValue(std::move(decompositions)));
  graph.set("edgeGroups", JsonValue(std::move(edge_groups)));
  graph.set("recurrenceAuthorities", JsonValue(std::move(recurrence_authorities)));
  graph.set("requiredProviderSlots", JsonValue(std::move(required_provider_slots)));

  JsonValue normalized = normalize_graph(JsonValue(std::move(graph)));
  const ValidationResult admission = validate_graph(normalized);
  if (admission.disposition != "ADMITTED") {
    JsonValue::Array serialized;
    for (const ValidationFinding& item : admission.findings) {
      serialized.push_back(object_value({{"code", JsonValue(item.code)},
                                         {"subjectId", JsonValue(item.subjectId)},
                                         {"message", JsonValue(item.message)}}));
    }
    throw std::runtime_error("SEMANTIC_EXECUTION_GRAPH_REJECTED: " +
                             stringify_ordered_json(JsonValue(std::move(serialized))));
  }

  ExecutionGraphCompilation result;
  result.graph = std::move(normalized);
  result.sourceMap = JsonValue(std::move(source_map));
  return result;
}

}  // namespace sda::graph
